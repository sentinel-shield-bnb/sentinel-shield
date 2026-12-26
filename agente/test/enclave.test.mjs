// The owner's channel into the enclave, with both of its real ends: the phone's (web/canal.js) and the
// enclave's (src/canal.mjs, src/enclave.mjs). The orders run as they do there, each in its own process,
// against the stand-in Agent API served over HTTP; dstack is a fake socket and Intel's signature a stub.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { AbiCoder } from "ethers";
import * as wa from "../../web/webauthn.js";
import { Canal as Telefono } from "../../web/canal.js";
import { Agente } from "../src/agente.mjs";
import { Canal, SESION_OCIOSA_MS, comprobarPasskey, huellaDueno, retoSesion } from "../src/canal.mjs";
import { main } from "../src/cli.mjs";
import { RP_ID } from "../src/config.mjs";
import { Ordenes, Servicio, atencion, servidorEnclave } from "../src/enclave.mjs";
import { Keeper } from "../src/keeper.mjs";
import { leerTraslado } from "../src/traslado.mjs";
import { ApiFalsa, Autenticador, CLAVE_LARGA, firmarEnlace, registrar } from "./falso.mjs";

const CLI = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
const b64u = (b) => Buffer.from(b).toString("base64url");
/** What the console asks the passkey for: any passkey of this site, with Face ID. */
const conPasskey = (llave, origen) => async (reto) =>
  wa.respuestaDeFirma(llave.firmar({ challenge: reto, rpId: RP_ID, allowCredentials: [], userVerification: "required" }, origen)).response;
const huella = (llave) => huellaDueno(b64u(llave.spki));

async function servir(o) {
  const srv = servidorEnclave({
    dstack: { quote: async (d) => ({ quote: "04" + d, event_log: "[]" }), compose: async () => null },
    datos: mkdtempSync(join(tmpdir(), "shield-enc-")), web: mkdtempSync(join(tmpdir(), "shield-enc-web-")), colateral: async () => ({}), ...o,
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { origen: `http://127.0.0.1:${srv.address().port}`, cerrar: () => srv.close() };
}
const nuevoNonce = () => b64u(crypto.getRandomValues(new Uint8Array(24))).replace(/./g, (c) => c.charCodeAt(0).toString(16)).slice(0, 64);
const atestacion = async (origen, nonce) => (await fetch(`${origen}/attestation?nonce=${nonce}`)).json();
async function desbloquear(origen, llave, donde) {
  const nonce = nuevoNonce();
  return Telefono.abrir({ origen, atestacion: await atestacion(origen, nonce), nonce, firmar: conPasskey(llave, donde) });
}

test("the owner's passkey, known only by its hash, opens a session; what travels is unreadable on the way", async () => {
  const llave = new Autenticador();
  const canal = new Canal({ duenoSha256: huella(llave) });
  const vistos = [];
  const { origen, cerrar } = await servir({ canal, atender: async (m) => (vistos.push(m), { eco: m.texto?.toUpperCase() ?? null }) });
  // everything on the wire, as the gateway or the network would see it
  const cable = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u, i) => {
    const r = await real(u, i);
    cable.push(i?.body ?? "", await r.clone().text());
    return r;
  };
  try {
    const t = await desbloquear(origen, llave);
    assert.equal(t.saludo.ok, true);
    assert.equal((await t.pedir({ op: "x", texto: "una clave secreta" })).eco, "UNA CLAVE SECRETA");
    // several at once arrive in order
    assert.deepEqual((await Promise.all(["a", "b", "c"].map((texto) => t.pedir({ texto })))).map((r) => r.eco), ["A", "B", "C"]);
    assert.ok(!cable.join("").toLowerCase().includes("secreta"));
    assert.deepEqual(vistos.map((m) => m.texto), ["una clave secreta", "a", "b", "c"]);
  } finally {
    globalThis.fetch = real;
    cerrar();
  }
});

test("another passkey, another site, no Face ID, a used nonce or another challenge open nothing", async () => {
  const llave = new Autenticador();
  const canal = new Canal({ duenoSha256: huella(llave) });
  const { origen, cerrar } = await servir({ canal, atender: async () => ({}) });
  try {
    await assert.rejects(desbloquear(origen, new Autenticador()), /that passkey is not the owner's/);
    await assert.rejects(desbloquear(origen, llave, "https://shield.h10xindex.xyz.evil.example"), /signed on https:\/\/shield\.h10xindex\.xyz\.evil\.example/);
    assert.equal(canal.sesiones.size, 0);
    // the same signature again, or for an enclave that was not asked: refused
    const nonce = nuevoNonce();
    const a = await atestacion(origen, nonce);
    const buena = await Telefono.abrir({ origen, atestacion: a, nonce, firmar: conPasskey(llave) });
    assert.ok(buena.s);
    await assert.rejects(Telefono.abrir({ origen, atestacion: a, nonce, firmar: conPasskey(llave) }), /ask for a new attestation first/);
    await assert.rejects(Telefono.abrir({ origen, atestacion: a, nonce: nuevoNonce(), firmar: conPasskey(llave) }), /ask for a new attestation first/);
    // a relay that puts its own key in the middle: the passkey signed for the enclave it saw
    const n2 = nuevoNonce();
    const b = await atestacion(origen, n2);
    const falsa = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
    const punto = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(falsa.x, "base64url"), Buffer.from(falsa.y, "base64url")]));
    await assert.rejects(Telefono.abrir({ origen, atestacion: { ...b, canal: punto }, nonce: n2, firmar: conPasskey(llave) }), /signed something else/);
  } finally {
    cerrar();
  }
  // the assertion's own fields
  const reto = retoSesion({ canal: canal.publica, epk: "e", nonce: "n" });
  const firma = await conPasskey(llave)(reto);
  const quien = { reto, duenoSha256: huella(llave) };
  assert.equal(comprobarPasskey({ firma, ...quien }), true);
  const sinUV = Buffer.from(firma.authenticatorData, "base64url");
  sinUV[32] = 0x01;
  const casos = [
    [{ ...firma, authenticatorData: b64u(sinUV) }, /Face ID/],
    [{ ...firma, authenticatorData: b64u(Buffer.alloc(37)) }, /another site/],
    [{ ...firma, clientDataJSON: b64u("{}") }, /something else/],
    [{ ...firma, signature: b64u(Buffer.from("3006020101020101", "hex")) }, /not the owner's/],
    [{ ...firma, signature: "AAAA" }, /cannot be read/],
    [null, /cannot be read/],
  ];
  for (const [f, motivo] of casos) assert.throws(() => comprobarPasskey({ firma: f, ...quien }), motivo);
  // Safari and Chrome give the same key in SPKI; the hash is of that, whoever wrote it
  assert.equal(huella(llave), createHash("sha256").update(llave.spki).digest("hex"));
});

test("messages cannot be repeated, reordered, altered or read after the session ends", async () => {
  const llave = new Autenticador();
  let ahora = Date.now();
  const canal = new Canal({ duenoSha256: huella(llave), ahora: () => ahora });
  let veces = 0;
  const { origen, cerrar } = await servir({ canal, atender: async (m) => { veces += 1; if (m.op === "mal") throw new Error("a private reason"); return {}; } });
  const crudo = (c) => fetch(`${origen}/canal`, { method: "POST", body: JSON.stringify(c) });
  const real = globalThis.fetch;
  try {
    const t = await desbloquear(origen, llave);
    let ultimo;
    globalThis.fetch = (u, i) => { if (String(u).endsWith("/canal")) ultimo = JSON.parse(i.body); return real(u, i); };
    await t.pedir({ op: "bien" });
    globalThis.fetch = real;
    assert.equal(veces, 1);
    assert.equal((await crudo(ultimo)).status, 409, "the same message again");
    assert.equal((await crudo({ ...ultimo, n: 7 })).status, 400, "its number is sealed with it");
    assert.equal((await crudo({ ...ultimo, n: 9, ct: ultimo.ct.replace(/^./, (c) => (c === "A" ? "B" : "A")) })).status, 400);
    assert.equal((await crudo({ ...ultimo, s: "otra" })).status, 401);
    assert.equal(veces, 1);
    // noise did not close the owner's session, and an order's error comes back as text
    await assert.rejects(t.pedir({ op: "mal" }), /a private reason/);
    ahora += SESION_OCIOSA_MS + 1;
    await assert.rejects(t.pedir({ op: "bien" }), /unlock again/);
    // guesses are slowed down
    for (let i = 0; i < 25; i++) await fetch(`${origen}/sesion`, { method: "POST", body: '{"nonce":"x"}' });
    assert.equal((await fetch(`${origen}/sesion`, { method: "POST", body: '{"nonce":"x"}' })).status, 429);
  } finally {
    globalThis.fetch = real;
    cerrar();
  }
  assert.throws(() => new Canal({ duenoSha256: "" }), /SHIELD_OWNER/);
});

/** The stand-in Agent API over HTTP, for the orders' processes. */
async function apiPorHttp(falsa) {
  const s = createServer(async (req, res) => {
    let cuerpo = "";
    for await (const x of req) cuerpo += x;
    const r = await falsa.fetch(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, ...(cuerpo ? { body: cuerpo } : {}) });
    res.writeHead(r.status, { "content-type": "application/json" });
    res.end(await r.text());
  });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${s.address().port}`, cerrar: () => s.close() };
}

/** A node of BNB Chain with nothing on it but Shield's factory. */
async function nodoConFabrica(fabrica) {
  const k = new Keeper({ rpc: "http://127.0.0.1:1", datos: tmpdir() });
  const s = createServer(async (req, res) => {
    let t = "";
    for await (const x of req) t += x;
    const q = JSON.parse(t), [mercado, prestatario, dueno, sello] = q.method === "eth_call" ? AbiCoder.defaultAbiCoder().decode(["bytes32", "address", "address", "bytes32"], `0x${q.params[0].data.slice(10)}`) : [];
    const result = q.method === "eth_chainId" ? "0x38" : q.method === "eth_call" ? AbiCoder.defaultAbiCoder().encode(["address"], [k.direccionLocal(fabrica, { mercado, prestatario, dueno, sello })]) : "0x0";
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: q.id, result }));
  });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${s.address().port}`, cerrar: () => { k.proveedor.destroy(); s.close(); } };
}

test("the whole move, from the phone: secrets, the server's block, the agent's key made inside, the server's key revoked", async () => {
  const falsa = new ApiFalsa();
  falsa.saldo = 5n * 10n ** 18n;
  const api = await apiPorHttp(falsa);
  const llave = new Autenticador();
  // --- the server: an agent with its own key, a published rescue and a vault still sealed
  const servidor = mkdtempSync(join(tmpdir(), "shield-servidor-"));
  const salida = [];
  const io = { decir: (t) => salida.push(String(t)), preguntar: async () => { const l = [...salida].reverse().find((x) => x.includes("/dueno.html#")); return l.endsWith("#registro") ? registrar(llave) : firmarEnlace(l, llave); } };
  const ag = new Agente({ api: createAgentApi({ apiKey: "clave-de-prueba", baseUrl: api.url }), io, datos: servidor, shield: "x", ejecutar: async () => ({ stdout: "{}" }), esperaMaxMs: 2000 });
  await ag.registrarDueno();
  const { agent_id } = await ag.crear({ destinos: ["0x" + "1".repeat(40)], presupuesto: "50", maximo: "100" });
  await ag.grantConClave();
  await ag.revocarToken();
  const A = (c) => "0x" + c.repeat(40), H = (c) => "0x" + c.repeat(64);
  const vault = (c, revelado) => ({ vault: A(c), fabrica: A("f"), sello: H(c), nonce: H("9"), estrategia: '{"v":1}', caida: 10, disparo: 5, objetivo: 10, revelado });
  writeFileSync(join(servidor, "contratos.json"), JSON.stringify({ fabrica: A("f"), fabrica_version: 2 }));
  writeFileSync(join(servidor, "prestamos.json"), JSON.stringify([{
    mercado: H("a"), prestatario: A("b"), dueno: A("b"), simbolo: "NVDAB/USDC", moneda: "usdc", estado: "armado", ...vault("c", null),
    reserva: [{ ...vault("d", null), estado: "armado" }], gastados: [{ ...vault("e", { cuando: "2026-12-18T20:00:00Z", tx: H("1") }), ultima: { op: "op_publica", repagado: "1.6" } }],
  }]));
  writeFileSync(join(servidor, "panel.key"), "x");
  const env = (raiz, extra = {}) => ({
    ...process.env, SHIELD_API: api.url, SHIELD_AGENTE_ENV: join(raiz, "config/agente.env"), SHIELD_ENV: join(raiz, "config/shield.env"), SHIELD_COPILOTO_ENV: join(raiz, "config/copiloto.env"),
    SHIELD_AGENTE_DATOS: join(raiz, "agente"), SHIELD_WEB_DATOS: join(raiz, "web"), SHIELD_CUBIERTA: join(raiz, "compartido/cubierta.json"), SHIELD_BIN: join(raiz, "shield"), ...extra,
  });
  const exportado = await new Promise((ok, mal) => {
    let t = "";
    const h = fork(CLI, ["export"], { silent: true, env: env(servidor, { SHIELD_AGENTE_DATOS: servidor }) });
    h.stdout.on("data", (x) => (t += x));
    h.stderr.on("data", (x) => (t += x));
    h.on("close", (c) => (c ? mal(new Error(t)) : ok(t)));
  });
  const bloque = exportado.split("\n").find((l) => l.length > 200);
  const t = JSON.stringify(leerTraslado(bloque));
  // nothing the server could use or an observer could plan around: no sealed vault, no key
  for (const c of ["c", "d"]) assert.ok(!t.includes(A(c)) && !t.includes(H(c)), `the sealed vault ${c} stays behind`);
  assert.ok(t.includes(A("e")) && t.includes("op_publica") && t.includes(agent_id));
  assert.ok(!/privateJwk|"d":/.test(t));

  // --- a BNB Chain node that only knows the factory: it is asked once, with made-up values
  const FABRICA_BNB = "0x93C4565eBB6996BC030525E4a87787A46AdDefED";
  const nodo = await nodoConFabrica(FABRICA_BNB);
  // --- the enclave
  const raiz = mkdtempSync(join(tmpdir(), "shield-enclave-"));
  for (const d of ["agente", "web", "compartido"]) mkdirSync(join(raiz, d));
  writeFileSync(join(raiz, "shield"), "#!/bin/sh\necho '{}'\n");
  chmodSync(join(raiz, "shield"), 0o755);
  const suyo = env(raiz, { SHIELD_ENCLAVE: "1", SHIELD_CANAL: "1" });
  const guardado = { ...process.env };
  Object.assign(process.env, suyo);
  const datos = join(raiz, "agente");
  let reinicios = 0;
  const servicio = Object.assign(new Servicio({ datos, lanzar: () => fork(CLI, ["help"], { silent: true, env: suyo }), esperaMs: 50 }), {});
  const ordenes = new Ordenes({ alTerminar: (args, c) => { if (c === 0 && ["secret", "import"].includes(args[0])) { reinicios += 1; servicio.reiniciar(); } } });
  const canal = new Canal({ duenoSha256: huella(llave) });
  const { origen, cerrar } = await servir({ canal, datos, web: join(raiz, "web"), atender: atencion({ datos, ordenes, servicio }) });
  try {
    const tel = await desbloquear(origen, llave);
    /** Runs an order as the console does: reads until it asks or ends, and answers with `contestar`. */
    const orden = async (args, contestar = null) => {
      const { id } = await tel.pedir({ op: "correr", args });
      const lineas = [];
      for (let i = 0; i < 400; i++) {
        const r = await tel.pedir({ op: "leer", id, desde: lineas.length });
        lineas.push(...r.lineas);
        if (r.pregunta) await tel.pedir({ op: "responder", id, texto: await contestar(lineas, r.pregunta) });
        if (r.fin) return { codigo: r.fin.codigo, texto: lineas.map((l) => l.e ?? l).join("\n"), errores: lineas.filter((l) => l.e) };
        await new Promise((ok) => setTimeout(ok, 25));
      }
      throw new Error(`${args.join(" ")} never ended`);
    };
    let e = (await tel.pedir({ op: "estado" })).estado;
    assert.deepEqual([e.agente, e.clave, e.secretos, e.defensa], [null, false, { "agent-api": false, "bsc-rpc": false, "near-ai": false }, "waiting for the Agent API key, the BNB Chain RPC URL, the agent (import)"]);
    // the secrets: asked as such (the console hides them), saved in there, never said back
    let secreta = null;
    assert.equal(CLAVE_LARGA.length, 522);
    for (const [mala, motivo] of [["shield-enclave: abcdefghijkl", /a space or a quote inside/], ["abc", /too short/], ["a".repeat(9000), /too long/]]) {
      const n = await orden(["secret", "set", "agent-api"], async () => mala);
      assert.equal(n.codigo, 1);
      assert.match(n.texto, motivo);
    }
    let r = await orden(["secret", "set", "agent-api"], async (_l, p) => ((secreta = p.secreto), CLAVE_LARGA));
    assert.deepEqual([r.codigo, secreta], [0, true]);
    assert.ok(!r.texto.includes(CLAVE_LARGA.slice(0, 20)));
    assert.equal((await orden(["secret", "set", "bsc-rpc"], async () => "http://sin-tls.example")).codigo, 1);
    assert.equal((await orden(["secret", "set", "bsc-rpc"], async () => "https://bsc.example/v1/abc")).codigo, 0);
    // the server's block; anything else is refused
    assert.match((await orden(["import"], async () => "AAAA")).texto, /not the block «export» prints/);
    assert.equal((await orden(["import"], async () => bloque)).codigo, 0);
    assert.equal(reinicios, 3);
    assert.match((await orden(["import"], async () => bloque)).texto, /already has its agent/);
    e = (await tel.pedir({ op: "estado" })).estado;
    assert.deepEqual([e.agente, e.traslado, e.prestamos], [agent_id, [{ mercado: H("a"), prestatario: A("b"), dueno: A("b"), simbolo: "NVDAB/USDC", moneda: "usdc" }], []]);
    // the agent's key: made in here, signed on the phone after it has checked the enclave
    let link;
    r = await orden(["key-grant"], async (lineas) => {
      link = lineas.find((l) => typeof l === "string" && l.includes("/dueno.html#"));
      // while the signature is pending, the attestation already commits to the new key
      assert.ok((await atestacion(origen, nuevoNonce())).jwk?.x);
      return firmarEnlace(link, llave);
    });
    assert.equal(r.codigo, 0, r.texto);
    const firmada = await wa.descomprimir(new URL(link).hash.slice(3));
    assert.equal(firmada.tee, true);
    assert.equal(firmada.jwk.x, JSON.parse(readFileSync(join(datos, "clave-grant.json"), "utf8")).publicJwk.x);
    assert.match(r.texto, /key created inside Shield's TEE/);
    assert.equal((await tel.pedir({ op: "estado" })).estado.vale, true, "NEAR accepts the key made in here");
    // the server's key still worked until now
    assert.equal(await ag.probarCredencial(), true);
    r = await orden(["revoke-others"]);
    assert.match(r.texto, /Revoked 1 other grant .*only the key in here can act/);
    await assert.rejects(ag.probarCredencial());
    assert.equal((await tel.pedir({ op: "estado" })).estado.unica, true);
    // an order that fails says why, in red, and does not leave the console waiting
    r = await orden(["vault"]);
    assert.deepEqual([r.codigo, r.errores.length], [1, 1]);
    assert.match(r.errores[0].e, /ERROR: vault needs --market/);
    for (const o of ["watch", "enclave", "mirror", "export"]) await assert.rejects(tel.pedir({ op: "correr", args: [o] }), /does not run from here/);
    // the panel's link travels only through the channel
    r = await orden(["panel"]);
    assert.match(r.texto, /panel\.html#k=[\w-]{43}/);
    // one at a time, and a question can be left
    const { id } = await tel.pedir({ op: "correr", args: ["secret", "set", "near-ai"] });
    await assert.rejects(tel.pedir({ op: "correr", args: ["loans"] }), /still running/);
    await tel.pedir({ op: "parar", id });
    for (let i = 0; i < 100 && !(await tel.pedir({ op: "leer", id })).fin; i++) await new Promise((ok) => setTimeout(ok, 20));
    assert.ok((await tel.pedir({ op: "leer", id })).fin);
    assert.equal((await tel.pedir({ op: "estado" })).orden, null);
    assert.ok((await tel.pedir({ op: "registro" })).lineas.length > 0, "the defense's log, only for the owner");
    // the button for everyone, from the phone: one signature for more sealed vaults and more payments an hour
    writeFileSync(join(raiz, "config/shield.env"), `BSC_RPC_URL=${nodo.url}\n`);
    const guardarEn = (n, x) => writeFileSync(join(datos, n), JSON.stringify(x));
    guardarEn("contratos.json", { fabrica: FABRICA_BNB, fabrica_version: 2 });
    guardarEn("prestamos.json", [{ mercado: H("a"), prestatario: A("b"), dueno: A("b"), simbolo: "NVDAB/USDC", moneda: "usdc", estado: "armado", ...vault("c", null), fabrica: FABRICA_BNB, caida: 10, disparo: 15, objetivo: 19, reserva: [{ ...vault("d", null), estado: "armado" }] }]);
    const publico = async (ruta, m = {}) => (await fetch(`${origen}${ruta}`, { method: "POST", body: JSON.stringify(m) })).json();
    assert.deepEqual(await publico("/live"), { valid: false });
    falsa.saldoUsdc = 9n * 10n ** 18n;
    r = await orden(["guest", "open", "--vaults", "3"], async (lineas) => firmarEnlace(lineas.findLast((l) => typeof l === "string" && l.includes("/dueno.html#")), llave));
    assert.equal(r.codigo, 0, r.texto);
    assert.match(r.texto, /open to everyone until .*: 60 rescues of 0\.25 USDC/);
    const vista = await publico("/live");
    assert.deepEqual([vista.valid, vista.open, vista.amount, vista.left], [true, true, "0.25", 60]);
    e = (await tel.pedir({ op: "estado" })).estado;
    assert.deepEqual([e.invitados.map((i) => [i.nombre, i.publico, i.usos, i.hechos]), e.boton.porHora, e.prestamos[0].reserva], [[["Everyone", true, 60, 0]], 10, 4]);
    const enNear = [...falsa.agentes.values()][0].politica;
    assert.deepEqual([enNear.max_actions_per_hour, enNear.destinations.list.length], [20, 3], "the three new ones: the two that were there had never been signed");
    // and the robbery, with the key made in here: NEAR says no, and the answer is signed by that key
    const robo = await publico("/rob");
    assert.deepEqual([robo.tried, robo.refused, robo.code, robo.proof.jwk.x], [true, true, "policy_destination_denied", firmada.jwk.x]);
    assert.equal((await orden(["guest", "close"])).codigo, 0);
    assert.deepEqual(await publico("/live"), { valid: false });
    // if the server takes the defense back, the console knows that nothing in here can pay
    await createAgentApi({ apiKey: "clave-de-prueba", baseUrl: api.url }).revokeGrant(agent_id, JSON.parse(readFileSync(join(datos, "clave-grant.json"), "utf8")).grantId);
    assert.equal((await tel.pedir({ op: "estado" })).estado.vale, false);
    assert.ok(!existsSync(join(raiz, "config/copiloto.env")));
  } finally {
    servicio.parar();
    cerrar();
    api.cerrar();
    nodo.cerrar();
    for (const k of Object.keys(process.env)) if (!(k in guardado)) delete process.env[k];
  }
});

test("take-over: the enclave leaves the server without a key and without vaults; the server gets both back with two signatures, and the enclave's key stops working", async () => {
  const falsa = new ApiFalsa();
  falsa.saldo = 5n * 10n ** 18n;
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const llave = new Autenticador();
  const A = (c) => "0x" + c.repeat(40), H = (c) => "0x" + c.repeat(64);
  const vault = (c) => ({ vault: A(c), fabrica: A("f"), sello: H(c), nonce: H("9"), estrategia: '{"v":1}', caida: 10, disparo: 5, objetivo: 10, estado: "armado" });
  const prestamo = (v, r) => ({ mercado: H("a"), prestatario: A("b"), dueno: A("b"), simbolo: "NVDAB/USDC", moneda: "usdc", revelado: null, ...vault(v), reserva: [vault(r)], gastados: [] });
  /** One place the agent can run in, with what it says and how many times the owner signs. */
  const lugar = (tee) => {
    const datos = mkdtempSync(join(tmpdir(), "shield-lugar-"));
    const x = { datos, salida: [], firmas: 0 };
    x.io = { decir: (t) => x.salida.push(String(t)), preguntar: async () => { x.firmas += 1; const l = [...x.salida].reverse().find((t) => t.includes("/dueno.html#")); return l.endsWith("#registro") ? registrar(llave) : firmarEnlace(l, llave); } };
    x.ag = new Agente({ api, io: x.io, datos, shield: "x", ejecutar: async () => ({ stdout: "{}" }), esperaMaxMs: 2000, tee });
    x.orden = async (...args) => {
      Object.assign(x, { salida: x.salida.splice(0, 0), firmas: 0 });
      process.env.SHIELD_AGENTE_DATOS = datos;
      if (tee) process.env.SHIELD_ENCLAVE = "1";
      try {
        await main(args, { io: { decir: (t) => x.salida.push(String(t)), preguntar: x.io.preguntar }, api });
      } finally {
        delete process.env.SHIELD_ENCLAVE;
      }
      return x.salida.join("\n");
    };
    return x;
  };
  const antes = process.env.SHIELD_AGENTE_DATOS;
  const politica = () => [...falsa.agentes.values()][0].politica.destinations.list.map((d) => d.address);
  try {
    const servidor = lugar(false), enclave = lugar(true);
    await servidor.ag.registrarDueno();
    const { agent_id } = await servidor.ag.crear({ destinos: [A("c"), A("d")], presupuesto: "50", maximo: "100", monedas: ["usdc"] });
    await servidor.ag.grantConClave();
    writeFileSync(join(servidor.datos, "prestamos.json"), JSON.stringify([prestamo("c", "d")]));
    assert.match(await servidor.orden("take-over"), /key here is valid[\s\S]*its 2 sealed vaults are in the signed rules[\s\S]*Only this agent/);
    assert.equal(servidor.firmas, 0);
    // the enclave has the agent's id, its own vaults and, once it takes over, its own key
    writeFileSync(join(enclave.datos, "agente.json"), JSON.stringify({ agent_id }));
    writeFileSync(join(enclave.datos, "prestamos.json"), JSON.stringify([prestamo("1", "2")]));
    const e = await enclave.orden("take-over");
    assert.equal(enclave.firmas, 2, "the key and the vaults");
    assert.match(e, /The policy stops allowing 2 destinations sealed outside this enclave[\s\S]*Revoked 1 other grant/);
    assert.deepEqual(politica(), [A("1"), A("2")]);
    await assert.rejects(servidor.ag.probarCredencial());
    // back to the server: its key was revoked and its vaults are no longer in the rules
    const s = await servidor.orden("take-over");
    assert.equal(servidor.firmas, 2);
    assert.match(s, /was revoked or has expired: a new one takes its place[\s\S]*2 vaults of NVDAB\/USDC are in the rules again[\s\S]*Revoked 1 other grant[\s\S]*Only this agent/);
    assert.deepEqual(politica().sort(), [A("1"), A("2"), A("c"), A("d")]);
    assert.equal(await servidor.ag.probarCredencial(), true);
    await assert.rejects(enclave.ag.probarCredencial());
    // nothing missing, nothing to sign
    await servidor.orden("take-over");
    assert.equal(servidor.firmas, 0);
    // an expired key counts as none
    [...falsa.agentes.values()][0].claves.at(-1).caduca = "2026-01-01T00:00:00Z";
    assert.equal(await servidor.ag.claveVale(), false);
  } finally {
    if (antes === undefined) delete process.env.SHIELD_AGENTE_DATOS;
    else process.env.SHIELD_AGENTE_DATOS = antes;
  }
});
