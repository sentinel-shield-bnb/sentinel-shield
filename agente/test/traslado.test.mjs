// What keeps the server and the enclave together after the move: the mirror of the enclave's files,
// the encrypted cover list, and a policy that forgets the vaults sealed outside the enclave.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { Agente } from "../src/agente.mjs";
import { Defensa } from "../src/defensa.mjs";
import { destinosDe } from "../src/politica.mjs";
import { empaquetarTraslado, indiceWeb, leerTraslado, publicarCubierta, reflejar, reunirTraslado, traerCubierta } from "../src/traslado.mjs";
import { ApiFalsa, Autenticador, datosDeEnlace, firmarEnlace, registrar } from "./falso.mjs";

const dir = (n) => mkdtempSync(join(tmpdir(), `shield-${n}-`));
const A = (c) => "0x" + c.repeat(40), H = (c) => "0x" + c.repeat(64);
const ORIGEN = "https://abc-8080.dstack-pha-prod9.phala.network";

/** Serves a folder as the enclave does (/datos/ and /datos/<file>), as `fetch`. */
const deCarpeta = (web, cambiar = (x) => x) => async (u) => {
  const n = new URL(u).pathname.replace("/datos/", "");
  const t = n === "" ? JSON.stringify({ files: indiceWeb(web) }) : existsSync(join(web, n)) ? readFileSync(join(web, n), "utf8") : null;
  return t === null ? new Response("no", { status: 404 }) : new Response(cambiar(t, n));
};

test("the mirror copies only the agent's files, and withdraws those the enclave withdraws", async () => {
  const enclave = dir("web-enclave"), servidor = dir("web-servidor");
  const recarga = `recarga-${"ab".repeat(16)}.json`;
  for (const [n, t] of [["defensa.json", '{"loans":[1]}'], ["panel.enc", '{"v":1}'], ["recibo-op_1234.json", "{}"], [recarga, '{"v":1}'], ["prestamos.json", '{"secreto":1}'], ["defensa.json.tmp", "x"]]) writeFileSync(join(enclave, n), t);
  // the server's own data is not the enclave's to touch
  for (const [n, t] of [["radar.json", "{}"], ["shield.json", "{}"], ["auditor.enc", '{"viejo":1}'], ["defensa.json", '{"loans":[]}']]) writeFileSync(join(servidor, n), t);
  const r = await reflejar({ origen: ORIGEN, web: servidor, fetch: deCarpeta(enclave) });
  assert.deepEqual([r.archivos, r.nuevos, r.estrenos.length, r.retirados.length], [4, 4, 3, 1]);
  assert.deepEqual(readdirSync(servidor).sort(), ["defensa.json", "panel.enc", "radar.json", recarga, "recibo-op_1234.json", "shield.json"].sort());
  assert.equal(readFileSync(join(servidor, "defensa.json"), "utf8"), '{"loans":[1]}');
  assert.equal(statSync(join(servidor, "panel.enc")).mode & 0o777, 0o640);
  // nothing new: nothing written. Rescues and receipts stay even if the enclave no longer offers them
  assert.deepEqual(await reflejar({ origen: ORIGEN, web: servidor, fetch: deCarpeta(enclave) }), { archivos: 4, nuevos: 0, estrenos: [], retirados: [] });
  const vacio = await reflejar({ origen: ORIGEN, web: servidor, fetch: deCarpeta(dir("vacia")) });
  assert.deepEqual([vacio.archivos, vacio.nuevos, vacio.retirados.length], [0, 0, 2]);
  assert.ok(existsSync(join(servidor, "defensa.json")) && existsSync(join(servidor, "recibo-op_1234.json")));
  // an index that names other files, a file that is not JSON, or an address outside Phala Cloud
  const otros = async (u) => (u.endsWith("/datos/") ? new Response('{"files":[{"name":"../radar.json"},{"name":"radar.json"},{"name":5}]}') : new Response("{}"));
  assert.equal((await reflejar({ origen: ORIGEN, web: servidor, fetch: otros })).archivos, 0);
  await assert.rejects(reflejar({ origen: ORIGEN, web: servidor, fetch: deCarpeta(enclave, (t, n) => (n ? "<html>" : t)) }));
  await assert.rejects(reflejar({ origen: "https://evil.example", web: servidor, fetch: otros }), /not a Phala Cloud address/);
});

test("the cover list crosses the website encrypted, and only a well-formed one is used", async () => {
  const datos = dir("servidor"), comp = dir("compartido"), web = dir("web"), enc = dir("enclave");
  const cubierta = join(comp, "cubierta.json"), destino = join(enc, "compartido", "cubierta.json");
  writeFileSync(cubierta, JSON.stringify({ formato: 1, generado_ms: 5, cuentas: [[H("a"), A("b")], [H("a"), A("c")], ["0x1", A("d")], "x"] }));
  assert.equal(publicarCubierta({ cubierta, web }), 0, "without a key there is no enclave to publish it for");
  writeFileSync(join(datos, "agente.json"), JSON.stringify({ agent_id: "agt_00000001" }));
  writeFileSync(join(datos, "contratos.json"), JSON.stringify({ fabrica: A("f") }));
  const t = leerTraslado(empaquetarTraslado(reunirTraslado({ datos, cubierta })));
  assert.equal(publicarCubierta({ cubierta, web }), 2);
  const publicada = readFileSync(join(web, "cubierta.enc"), "utf8");
  assert.ok(!publicada.includes(A("b")) && !publicada.includes("cuentas"));
  assert.equal(publicarCubierta({ cubierta, web }), 2);
  assert.equal(readFileSync(join(web, "cubierta.enc"), "utf8"), publicada, "the same list is not encrypted again each minute");
  utimesSync(cubierta, new Date(), new Date(Date.now() + 5000));
  publicarCubierta({ cubierta, web });
  assert.notEqual(readFileSync(join(web, "cubierta.enc"), "utf8"), publicada);
  // the enclave
  assert.equal(await traerCubierta({ datos: enc, destino, fetch: async () => assert.fail("nothing to ask") }), null);
  writeFileSync(join(enc, "traslado.json"), JSON.stringify({ cubierta: t.cubierta }));
  const pedir = async (u) => (assert.equal(u, "https://shield.h10xindex.xyz/datos/cubierta.enc"), new Response(readFileSync(join(web, "cubierta.enc"), "utf8")));
  assert.equal(await traerCubierta({ datos: enc, destino, fetch: pedir }), 2);
  assert.deepEqual(JSON.parse(readFileSync(destino, "utf8")).cuentas.map((x) => x[1].toLowerCase()), [A("b"), A("c")]);
  const antes = readFileSync(destino, "utf8");
  await assert.rejects(traerCubierta({ datos: enc, destino, fetch: async () => new Response(publicada.replace(/(?<="ct":")./, (c) => (c === "A" ? "B" : "A"))) }));
  await assert.rejects(traerCubierta({ datos: enc, destino, fetch: async () => new Response("", { status: 502 }) }), /HTTP 502/);
  assert.equal(readFileSync(destino, "utf8"), antes, "a list that does not open changes nothing");
});

test("a block with other fields, addresses or a foreign cover list is refused", () => {
  const bueno = { v: 1, tipo: "shield-traslado", agente: { agent_id: "agt_00000001" }, contratos: { fabrica: A("f") }, prestamos: [{ mercado: H("a"), prestatario: A("b"), dueno: A("b") }], historia: [], cubierta: { url: "https://shield.h10xindex.xyz/datos/cubierta.enc", clave: Buffer.alloc(32).toString("base64url") } };
  const leer = (o) => leerTraslado(empaquetarTraslado({ ...bueno, ...o }));
  assert.equal(leer({}).agente.agent_id, "agt_00000001");
  assert.equal(leerTraslado(empaquetarTraslado(bueno).replace(/(.{40})/g, "$1\n")).v, 1, "a terminal may have broken it in lines");
  for (const [o, motivo] of [
    [{ tipo: "otro" }, /not a move/],
    [{ agente: {} }, /names no NEAR agent/],
    [{ contratos: { fabrica: "0x1" } }, /no vault factory/],
    [{ prestamos: [{ mercado: "0x1" }] }, /loan that cannot be read/],
    [{ historia: [{ mercado: H("a"), prestatario: A("b"), dueno: A("b"), gastados: [{ vault: A("c"), sello: H("1"), nonce: H("2"), revelado: null }] }] }, /rescue that cannot be read/],
    [{ cubierta: { ...bueno.cubierta, url: "https://evil.example/x" } }, /not Shield's/],
  ]) assert.throws(() => leer(o), motivo);
  assert.throws(() => leerTraslado("hola"), /copy all of it/);
});

test("inside the enclave, a new policy keeps only the vaults sealed there", async () => {
  const falsa = new ApiFalsa();
  const llave = new Autenticador();
  const salida = [];
  const io = { decir: (t) => salida.push(String(t)), preguntar: async () => { const l = [...salida].reverse().find((x) => x.includes("/dueno.html#")); return l.endsWith("#registro") ? registrar(llave) : firmarEnlace(l, llave); } };
  const nuevo = (tee) => new Agente({ api: createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch }), io, datos, shield: "x", ejecutar: async () => ({ stdout: "{}" }), esperaMaxMs: 2000, tee });
  const datos = dir("politica");
  const ag = nuevo(true);
  await ag.registrarDueno();
  await ag.crear({ destinos: [A("1"), A("2"), A("3")], presupuesto: "50", maximo: "100" });
  // this enclave's vaults: one current, one in reserve, one spent
  writeFileSync(join(datos, "prestamos.json"), JSON.stringify([{ mercado: H("a"), prestatario: A("b"), vault: A("3"), revelado: null, reserva: [{ vault: A("4") }], gastados: [{ vault: A("5") }] }]));
  const d = new Defensa({ agente: ag, keeper: null, datos });
  assert.deepEqual([...d.destinosPropios()], [A("3"), A("4")]);
  await ag.agregarDestinos({ destinos: [A("4")], moneda: "usdc", propios: d.destinosPropios(), lineas: ["x"] });
  const [a] = falsa.agentes.values();
  assert.deepEqual(destinosDe(a.politica), [A("3"), A("4")]);
  const enlace = salida.findLast((l) => l.includes("/dueno.html#"));
  assert.ok((await datosDeEnlace(enlace)).r.includes("The policy stops allowing 2 destinations sealed outside this enclave."));
  // on a server, the policy only grows
  const s = nuevo(false);
  assert.equal(new Defensa({ agente: s, keeper: null, datos }).destinosPropios(), null);
  await s.agregarDestinos({ destinos: [A("6")], moneda: "usdc", propios: null });
  assert.deepEqual(destinosDe(a.politica), [A("3"), A("4"), A("6")]);
});
