// The TEE attestation: the enclave's side (agente/src/tee.mjs, against a fake dstack socket) and the
// owner's phone side (web/tee.js), which must accept exactly the key, nonce, keeper and app it was
// told about, and nothing else.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createWorkloadKey } from "@near-intents-agent-api/sdk";
import { Dstack, atestar, datosInforme, medirEnclave, reproducirRtmr3, servidorEnclave } from "../src/tee.mjs";

const ctx = { TextEncoder, TextDecoder, crypto: globalThis.crypto };
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../../web/tee.js", import.meta.url), "utf8"), ctx);
vm.runInContext(readFileSync(new URL("../../web/keccak.js", import.meta.url), "utf8"), ctx);
const T = ctx.shieldTee;

const sha384 = (b) => createHash("sha384").update(b).digest();
const TIPO = 134217729;
/** A dstack event, its digest computed here independently (shade-attestation's formula). */
function evento(imr, nombre, payloadHex) {
  const t = Buffer.alloc(4);
  t.writeUInt32LE(TIPO);
  const digest = sha384(Buffer.concat([t, Buffer.from(":"), Buffer.from(nombre), Buffer.from(":"), Buffer.from(payloadHex, "hex")])).toString("hex");
  return { imr, event_type: TIPO, digest, event: nombre, event_payload: payloadHex };
}
function rtmr3(eventos) {
  let mr = Buffer.alloc(48);
  for (const e of eventos.filter((x) => x.imr === 3)) mr = sha384(Buffer.concat([mr, Buffer.from(e.digest, "hex")]));
  return mr.toString("hex");
}
const COMPOSE = createHash("sha256").update('{"docker_compose_file":"shield"}').digest("hex");
const EVENTOS = [
  { imr: 0, event_type: 1, digest: "aa".repeat(48), event: "", event_payload: "" },
  evento(3, "app-id", "11".repeat(20)),
  evento(3, "compose-hash", COMPOSE),
  evento(3, "instance-id", "22".repeat(20)),
  evento(3, "key-provider", Buffer.from('{"name":"kms"}').toString("hex")),
];
const KEEPER = "0x7b9dc56dd96543c5B5E4DdFD8E6D88C26EC1c5d5";
/** The OS measurements of the fake machine, and the app the phone pins for it (tee-app.json). */
const MED = { mrtd: "a1".repeat(48), rtmr0: "b2".repeat(48), rtmr1: "c3".repeat(48), rtmr2: "d4".repeat(48) };
const APP = { compose_hash: COMPOSE, medidas: [{ os: "dstack-prueba", ...MED }], key_provider: { name: "kms" } };
const conMedidas = (o = {}) => ({ mrTd: MED.mrtd, rtMr0: MED.rtmr0, rtMr1: MED.rtmr1, rtMr2: MED.rtmr2, ...o });

/** A fake dstack guest API on a Unix socket: it "signs" by echoing report_data into a fake quote. */
async function dstackFalso() {
  const dir = mkdtempSync(join(tmpdir(), "shield-dstack-"));
  const socket = join(dir, "dstack.sock");
  const pedidos = [];
  const s = createServer((req, res) => {
    let t = "";
    req.on("data", (c) => (t += c));
    req.on("end", () => {
      const b = JSON.parse(t || "{}");
      pedidos.push([req.url, b]);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(req.url === "/GetQuote" ? { quote: "04" + b.report_data, event_log: JSON.stringify(EVENTOS) } : { app_id: "11".repeat(20) }));
    });
  });
  await new Promise((ok) => s.listen(socket, ok));
  return { dstack: new Dstack({ socket, url: null }), pedidos, cerrar: () => s.close() };
}

/** What dcap-qvl would return for the fake quote: its report_data, the log's RTMR3 and the OS measurements. */
const verificarFalso = (estado = "UpToDate", rtmr = rtmr3(EVENTOS), o = {}) => async (quote, collateral) => {
  assert.deepEqual(collateral, { firmado: "por Intel" });
  return { status: estado, advisory_ids: [], reportData: quote.slice(2), rtMr3: rtmr, ...conMedidas(o) };
};

test("the phone's report_data equals the enclave's, for the same key, nonce and keeper", async () => {
  const { publicJwk } = createWorkloadKey("Ed25519");
  const nonce = "ab".repeat(32);
  assert.equal(await T.datosInforme({ nonce, jwk: publicJwk, keeper: KEEPER }), datosInforme({ nonce, jwk: publicJwk, keeper: KEEPER }));
  assert.notEqual(datosInforme({ nonce, jwk: publicJwk, keeper: KEEPER }), datosInforme({ nonce: "cd".repeat(32), jwk: publicJwk, keeper: KEEPER }));
  // the event log replays like dstack's, on the phone and on the server
  assert.equal(await T.reproducirRtmr3(EVENTOS), rtmr3(EVENTOS));
  assert.equal(reproducirRtmr3(EVENTOS), rtmr3(EVENTOS));
  assert.equal(T.eventoUnico(EVENTOS, "compose-hash"), COMPOSE);
  assert.deepEqual({ ...T.proveedorClaves(EVENTOS) }, { name: "kms", id: null });
  // the Onchain KMS selector is allowedComposeHashes(bytes32), by the site's own Keccak
  const k = ctx.shieldKeccak.keccak256(new TextEncoder().encode("allowedComposeHashes(bytes32)"));
  assert.equal(T.SELECTOR_COMPOSE, "0x" + (typeof k === "string" ? k.replace(/^0x/, "") : Buffer.from(k).toString("hex")).slice(0, 8));
});

test("the enclave serves an attestation for the agent's key over the dstack socket, and only GET", async () => {
  const { dstack, pedidos, cerrar } = await dstackFalso();
  const datos = mkdtempSync(join(tmpdir(), "shield-tee-datos-"));
  const web = mkdtempSync(join(tmpdir(), "shield-tee-web-"));
  const { publicJwk, privateJwk } = createWorkloadKey("Ed25519");
  writeFileSync(join(datos, "clave-grant.pendiente.json"), JSON.stringify({ publicJwk, privateJwk }));
  writeFileSync(join(web, "panel.enc"), '{"v":1}');
  const srv = servidorEnclave({ dstack, datos, web, keeper: async () => KEEPER, colateral: async () => ({ firmado: "por Intel" }) });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const nonce = T.nonceNuevo();
    const a = await (await fetch(`${base}/attestation?nonce=${nonce}`)).json();
    assert.deepEqual(a.jwk, publicJwk);
    assert.ok(!JSON.stringify(a).includes(privateJwk.d), "never the private key");
    assert.equal(pedidos.at(-1)[0], "/GetQuote");
    assert.equal(pedidos.at(-1)[1].report_data, datosInforme({ nonce, jwk: publicJwk, keeper: KEEPER }));
    // the phone accepts it
    const r = await T.comprobarAtestacion({ atestacion: a, jwk: publicJwk, keeper: KEEPER, nonce, app: APP, verificarCita: verificarFalso() });
    assert.equal(r.ok, true, JSON.stringify(r.fallos));
    assert.equal(r.compose, COMPOSE);
    // Intel and the TCB, the key and nonce, the OS measurements, RTMR3, the compose hash, the key provider
    assert.equal(r.hechos.length, 6, JSON.stringify(r.hechos));
    assert.deepEqual({ ...r.medidas }, MED);
    // the website files, nothing else, and no writes
    assert.equal(await (await fetch(`${base}/datos/panel.enc`)).text(), '{"v":1}');
    assert.equal((await fetch(`${base}/datos/../clave-grant.pendiente.json`)).status, 404);
    assert.equal((await fetch(`${base}/datos/prestamos.json`)).status, 404);
    assert.equal((await fetch(`${base}/attestation?nonce=${nonce}`, { method: "POST" })).status, 405);
    assert.equal((await fetch(`${base}/attestation?nonce=xyz`)).status, 400);
    // without a key there is nothing to attest
    const vacio = mkdtempSync(join(tmpdir(), "shield-tee-vacio-"));
    await assert.rejects(atestar({ dstack, datos: vacio, keeper: KEEPER, nonce, colateral: async () => ({}) }), /no key yet/);
  } finally {
    srv.close();
    cerrar();
  }
});

test("the phone refuses another key, another nonce, another app, a forged log or a bad TCB", async () => {
  const { dstack, cerrar } = await dstackFalso();
  const datos = mkdtempSync(join(tmpdir(), "shield-tee-datos-"));
  const { publicJwk } = createWorkloadKey("Ed25519");
  writeFileSync(join(datos, "clave-grant.json"), JSON.stringify({ publicJwk }));
  const nonce = T.nonceNuevo();
  const a = await atestar({ dstack, datos, keeper: KEEPER, nonce, colateral: async () => ({ firmado: "por Intel" }) });
  cerrar();
  const comprobar = (o) => T.comprobarAtestacion({ atestacion: a, jwk: publicJwk, keeper: KEEPER, nonce, app: APP, verificarCita: verificarFalso(), ...o });
  assert.equal((await comprobar({})).ok, true);
  const otra = createWorkloadKey("Ed25519").publicJwk;
  // another key provider in the log: the quote's RTMR3 follows the log, so only the provider check stops it
  const conProveedor = (json) => EVENTOS.map((e) => (e.event === "key-provider" ? evento(3, "key-provider", Buffer.from(json).toString("hex")) : e));
  const local = conProveedor('{"name":"local-key-provider"}');
  const otroKms = conProveedor('{"name":"kms","id":"0xbeef"}');
  const casos = [
    [{ jwk: otra }, /another key|does not commit/],
    [{ nonce: T.nonceNuevo() }, /does not commit/],
    [{ keeper: "0x" + "99".repeat(20) }, /does not commit/],
    [{ app: { ...APP, compose_hash: "00".repeat(32) } }, /runs another app/],
    [{ app: { ...APP, compose_hash: null } }, /no published compose hash/],
    [{ app: null }, /no published app/],
    // only the compose hash, as v0.13 pinned it: not enough without the OS measurements
    [{ app: null, composeEsperado: COMPOSE }, /no pinned measurements/],
    [{ app: { ...APP, medidas: [] } }, /no pinned measurements/],
    [{ app: { ...APP, medidas: [{ ...MED, rtmr1: "00".repeat(48) }] } }, /another OS or boot chain/],
    [{ verificarCita: verificarFalso("UpToDate", rtmr3(EVENTOS), { mrTd: "ee".repeat(48) }) }, /another OS or boot chain/],
    [{ verificarCita: verificarFalso("UpToDate", rtmr3(EVENTOS), { rtMr0: undefined }) }, /rebuild dcap\.js/],
    [{ atestacion: { ...a, event_log: JSON.stringify(local) }, verificarCita: verificarFalso("UpToDate", rtmr3(local)) }, /«local-key-provider» key provider, not «kms»/],
    [{ atestacion: { ...a, event_log: JSON.stringify(otroKms) }, verificarCita: verificarFalso("UpToDate", rtmr3(otroKms)), app: { ...APP, key_provider: { name: "kms", id: "cafe" } } }, /another kms/],
    [{ app: { ...APP, app_id: "22".repeat(20) } }, /another app \(app id/],
    [{ verificarCita: verificarFalso("SWHardeningNeeded") }, /TCB «SWHardeningNeeded»; the app accepts UpToDate/],
    [{ verificarCita: verificarFalso("OutOfDate") }, /TCB «OutOfDate»/],
    [{ verificarCita: verificarFalso("UpToDate", "00".repeat(48)) }, /does not replay/],
    [{ verificarCita: async () => { throw new Error("bad signature"); } }, /does not verify: bad signature/],
    [{ atestacion: { ...a, event_log: JSON.stringify(EVENTOS.map((e) => (e.event === "compose-hash" ? { ...e, event_payload: "00".repeat(32) } : e))) } }, /digest does not match/],
    [{ atestacion: { ...a, event_log: JSON.stringify([...EVENTOS, evento(3, "compose-hash", COMPOSE)]) } }, /does not replay|more than one/],
    [{ atestacion: null }, /sent no attestation/],
  ];
  for (const [o, motivo] of casos) {
    const r = await comprobar(o);
    assert.equal(r.ok, false, `${JSON.stringify(Object.keys(o))} must fail`);
    assert.match(r.fallos.join(" "), motivo);
  }
  // a machine that needs a software update passes only if the app lists that status and its advisories
  const conAvisos = (ids) => async (q, c) => ({ ...(await verificarFalso("SWHardeningNeeded")(q, c)), advisory_ids: ids });
  const tolerante = { ...APP, tcb: ["UpToDate", "SWHardeningNeeded"], avisos: ["INTEL-SA-00837"] };
  assert.equal((await comprobar({ app: tolerante, verificarCita: conAvisos(["INTEL-SA-00837"]) })).ok, true);
  assert.match((await comprobar({ app: tolerante, verificarCita: conAvisos(["INTEL-SA-00837", "INTEL-SA-01111"]) })).fallos.join(" "), /advisories the app does not accept: INTEL-SA-01111/);
  // a pinned KMS id that matches
  const rk = await comprobar({ atestacion: { ...a, event_log: JSON.stringify(otroKms) }, verificarCita: verificarFalso("UpToDate", rtmr3(otroKms)), app: { ...APP, key_provider: { name: "kms", id: "0xBEEF" } } });
  assert.equal(rk.ok, true, JSON.stringify(rk.fallos));
});

test("with Phala's Onchain KMS, the phone reads from a public RPC that the app's contract allows the compose hash", async () => {
  const { dstack, cerrar } = await dstackFalso();
  const datos = mkdtempSync(join(tmpdir(), "shield-tee-kms-"));
  const { publicJwk } = createWorkloadKey("Ed25519");
  writeFileSync(join(datos, "clave-grant.json"), JSON.stringify({ publicJwk }));
  const nonce = T.nonceNuevo();
  const a = await atestar({ dstack, datos, keeper: KEEPER, nonce, colateral: async () => ({ firmado: "por Intel" }) });
  cerrar();
  const llamadas = [];
  const cadena = (permitido) => async (url, llamada) => {
    llamadas.push([url, llamada]);
    return "0x" + "0".repeat(63) + (permitido ? "1" : "0");
  };
  // the app contract's address is the app id the enclave logged ("11" × 20 in the fake log)
  const kms = { rpc: "https://mainnet.base.org", app: "0x" + "11".repeat(20) };
  const comprobar = (o) => T.comprobarAtestacion({ atestacion: a, jwk: publicJwk, keeper: KEEPER, nonce, app: { ...APP, kms_onchain: kms }, verificarCita: verificarFalso(), ...o });
  const r = await comprobar({ leerCadena: cadena(true) });
  assert.equal(r.ok, true, JSON.stringify(r.fallos));
  assert.ok(r.hechos.some((h) => h.includes("Onchain KMS contract")));
  // (the call object comes from the page's realm: copied before comparing)
  assert.deepEqual([llamadas[0][0], { ...llamadas[0][1] }], ["https://mainnet.base.org", { to: kms.app, data: T.SELECTOR_COMPOSE + COMPOSE }]);
  assert.match((await comprobar({ leerCadena: cadena(false) })).fallos.join(" "), /does not allow this compose hash/);
  assert.match((await comprobar({ leerCadena: async () => { throw new Error("RPC down"); } })).fallos.join(" "), /cannot be checked: RPC down/);
  assert.match((await comprobar({ leerCadena: cadena(true), app: { ...APP, kms_onchain: { ...kms, app: "0x" + "33".repeat(20) } } })).fallos.join(" "), /not the pinned Onchain KMS app/);
});

test("enclave-measure drafts the pinned app from a checked attestation, and the phone accepts the enclave with it", async () => {
  const { dstack, cerrar } = await dstackFalso();
  const datos = mkdtempSync(join(tmpdir(), "shield-tee-medir-"));
  const { publicJwk } = createWorkloadKey("Ed25519");
  writeFileSync(join(datos, "clave-grant.json"), JSON.stringify({ publicJwk }));
  const origen = "https://abc123-8080.dstack-prod5.phala.network";
  // the enclave as seen over HTTPS: whatever nonce it is asked for
  const pedir = async (url) => {
    const n = new URL(url).searchParams.get("nonce");
    const a = await atestar({ dstack, datos, keeper: KEEPER, nonce: n, colateral: async () => ({ firmado: "por Intel" }) });
    return { json: async () => a };
  };
  try {
    const app = await medirEnclave({ url: origen + "/", fetch: pedir, verificar: verificarFalso(), ahora: Date.parse("2026-12-30T10:00:00Z") });
    assert.equal(app.origen, origen);
    assert.equal(app.compose_hash, COMPOSE);
    assert.equal(app.app_id, "11".repeat(20));
    assert.deepEqual(app.key_provider, { name: "kms" });
    assert.deepEqual(app.medidas, [{ ...MED, medidas_el: "2026-12-30T10:00:00.000Z" }]);
    assert.deepEqual([app.tcb, app.avisos], [["UpToDate"], []]);
    // the phone, with that app, accepts the same enclave
    const nonce = T.nonceNuevo();
    const a = await atestar({ dstack, datos, keeper: KEEPER, nonce, colateral: async () => ({ firmado: "por Intel" }) });
    const r = await T.comprobarAtestacion({ atestacion: a, jwk: publicJwk, keeper: KEEPER, nonce, app, verificarCita: verificarFalso() });
    assert.equal(r.ok, true, JSON.stringify(r.fallos));
    // it refuses an address outside Phala Cloud, a replayed quote and a log that does not replay
    await assert.rejects(medirEnclave({ url: "https://evil.example", fetch: pedir, verificar: verificarFalso() }), /not a Phala Cloud address/);
    const viejo = async () => ({ json: async () => a });
    await assert.rejects(medirEnclave({ url: origen, fetch: viejo, verificar: verificarFalso() }), /does not commit/);
    await assert.rejects(medirEnclave({ url: origen, fetch: pedir, verificar: verificarFalso("UpToDate", "00".repeat(48)) }), /does not replay/);
  } finally {
    cerrar();
  }
});
