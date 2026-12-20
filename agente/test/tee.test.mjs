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
import { Dstack, atestar, datosInforme, servidorEnclave } from "../src/tee.mjs";

const ctx = { TextEncoder, crypto: globalThis.crypto };
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../../web/tee.js", import.meta.url), "utf8"), ctx);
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

/** What dcap-qvl would return for the fake quote: its report_data and the log's RTMR3. */
const verificarFalso = (estado = "UpToDate", rtmr = rtmr3(EVENTOS)) => async (quote, collateral) => {
  assert.deepEqual(collateral, { firmado: "por Intel" });
  return { status: estado, advisory_ids: [], reportData: quote.slice(2), rtMr3: rtmr };
};

test("the phone's report_data equals the enclave's, for the same key, nonce and keeper", async () => {
  const { publicJwk } = createWorkloadKey("Ed25519");
  const nonce = "ab".repeat(32);
  assert.equal(await T.datosInforme({ nonce, jwk: publicJwk, keeper: KEEPER }), datosInforme({ nonce, jwk: publicJwk, keeper: KEEPER }));
  assert.notEqual(datosInforme({ nonce, jwk: publicJwk, keeper: KEEPER }), datosInforme({ nonce: "cd".repeat(32), jwk: publicJwk, keeper: KEEPER }));
  // the event log replays like dstack's
  assert.equal(await T.reproducirRtmr3(EVENTOS), rtmr3(EVENTOS));
  assert.equal(T.eventoUnico(EVENTOS, "compose-hash"), COMPOSE);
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
    const r = await T.comprobarAtestacion({ atestacion: a, jwk: publicJwk, keeper: KEEPER, nonce, composeEsperado: COMPOSE, verificarCita: verificarFalso() });
    assert.equal(r.ok, true, JSON.stringify(r.fallos));
    assert.equal(r.compose, COMPOSE);
    assert.equal(r.hechos.length, 4);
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
  const comprobar = (o) => T.comprobarAtestacion({ atestacion: a, jwk: publicJwk, keeper: KEEPER, nonce, composeEsperado: COMPOSE, verificarCita: verificarFalso(), ...o });
  assert.equal((await comprobar({})).ok, true);
  const otra = createWorkloadKey("Ed25519").publicJwk;
  const casos = [
    [{ jwk: otra }, /another key|does not commit/],
    [{ nonce: T.nonceNuevo() }, /does not commit/],
    [{ keeper: "0x" + "99".repeat(20) }, /does not commit/],
    [{ composeEsperado: "00".repeat(32) }, /runs another app/],
    [{ composeEsperado: null }, /no published compose hash/],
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
});
