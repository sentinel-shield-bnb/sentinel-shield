// «Rob it»: the agent asks NEAR for the reserve to be paid to a stranger, and NEAR refuses.
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { getAddress } from "ethers";
import { Agente } from "../src/agente.mjs";
import { ORIGEN, USDC_BSC } from "../src/config.mjs";
import { servidorEnclave } from "../src/enclave.mjs";
import { ETIQUETA_ROBO, Robo, cuentaDeRobos, declaracionRobo } from "../src/robo.mjs";
import { ApiFalsa, Autenticador, firmarEnlace, registrar } from "./falso.mjs";

const VAULT = "0x1111111111111111111111111111111111111111";
const LADRON = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const NUEVA = "0x2222222222222222222222222222222222222222";

/** An agent with its own key, 9 USDC in the reserve and rules that only pay one vault. */
async function casa() {
  const falsa = new ApiFalsa();
  falsa.saldoUsdc = 9n * 10n ** 18n;
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const llave = new Autenticador();
  const salida = [];
  const io = {
    decir: (t) => salida.push(String(t)),
    preguntar: async () => {
      const enlace = [...salida].reverse().find((l) => l.startsWith(`${ORIGEN}/dueno.html#`));
      return enlace.endsWith("#registro") ? registrar(llave) : firmarEnlace(enlace, llave);
    },
  };
  const datos = mkdtempSync(join(tmpdir(), "shield-robo-"));
  const ag = new Agente({ api, io, datos, shield: "/no/existe", ejecutar: async () => ({ stdout: "{}" }), esperaMaxMs: 2000 });
  await ag.registrarDueno();
  await ag.crear({ destinos: [VAULT], presupuesto: "50", maximo: "5" });
  await ag.grantConClave();
  let t = Date.parse("2026-12-27T10:00:00Z");
  const avisos = [];
  // the vault has been used already: a contract starts at 1
  const proveedor = { mirados: [], getTransactionCount: async (a) => { proveedor.mirados.push(a); return [LADRON, VAULT].includes(a.toLowerCase()) ? 1 : 0; } };
  const robo = new Robo({ datos, api, proveedor, ahora: () => t, avisar: (r) => avisos.push(r) });
  // the agent tries its new key once with a dry run: that one is not a robbery
  const intentos = () => falsa.peticiones.filter((p) => /\/withdraw$/.test(p.ruta) && !p.cuerpo.dry);
  return { falsa, api, datos, robo, proveedor, avisos, intentos, pasar: (ms) => { t += ms; }, politica: () => [...falsa.agentes.values()][0].politica };
}

test("NEAR refuses to pay an address the owner never signed, and the agent's key signs what it said", async () => {
  const { robo, falsa, avisos, intentos, pasar } = await casa();
  const r = await robo.probar({ to: LADRON });
  assert.deepEqual([r.tried, r.refused, r.to, r.amount, r.asset, r.code, r.http], [true, true, getAddress(LADRON), "1", "USDC", "policy_destination_denied", 403]);
  assert.match(r.request, /^req_\d+$/);
  // a real order, not a trial run, with the agent's own key
  const [p] = intentos();
  assert.equal(p.cuerpo.dry, undefined);
  assert.deepEqual([p.cuerpo.asset, p.cuerpo.amount, p.cuerpo.chain, p.cuerpo.recipient.toLowerCase()], [USDC_BSC, (10n ** 18n).toString(), "bsc", LADRON]);
  assert.ok(p.h["x-grant-proof"]);
  assert.equal(falsa.retiradas.length, 0);
  assert.equal(falsa.saldoUsdc, 9n * 10n ** 18n);
  assert.deepEqual(avisos, []);

  const vale = (x) => verify(null, Buffer.from(declaracionRobo(x)), createPublicKey({ key: x.proof.jwk, format: "jwk" }), Buffer.from(x.proof.signature, "base64url"));
  assert.equal(r.proof.type, ETIQUETA_ROBO);
  assert.ok(vale(r));
  assert.ok(!vale({ ...r, refused: false }));
  assert.ok(!vale({ ...r, to: NUEVA }));

  // without an address, one that nobody had seen: it needs no history
  pasar(5000);
  const s = await robo.probar({});
  assert.deepEqual([s.tried, s.refused, s.code], [true, true, "policy_destination_denied"]);
  assert.notEqual(s.to, r.to);
});

test("nothing is asked that could be paid, and nothing tells a sealed vault from any other address", async () => {
  const { robo, intentos, proveedor, politica, pasar, falsa, avisos, datos, api } = await casa();
  assert.deepEqual(await robo.probar({ to: "0x123" }), { tried: false, reason: "address" });
  pasar(5000);
  assert.deepEqual(await robo.probar({ to: { a: 1 } }), { tried: false, reason: "address" });
  pasar(5000);
  // one that has never sent anything: a sealed vault is one of those, and gets the same answer
  assert.deepEqual(await robo.probar({ to: NUEVA }), { tried: false, reason: "unused" });
  politica().destinations.list.push({ action: "withdraw", chain: "bsc", address: NUEVA, memo: null });
  pasar(5000);
  assert.deepEqual(await robo.probar({ to: NUEVA }), { tried: false, reason: "unused" });
  // a vault already used is in the open, but NEAR would pay it
  pasar(5000);
  assert.deepEqual(await robo.probar({ to: VAULT }), { tried: false, reason: "closed" });
  assert.equal(intentos().length, 0);
  assert.equal(proveedor.mirados.length, 3);
  // rules that name no address, however they came to be
  const p = politica();
  p.destinations = { mode: "except", list: [] };
  pasar(5000);
  assert.deepEqual(await robo.probar({ to: LADRON }), { tried: false, reason: "closed" });
  assert.equal(intentos().length, 0);

  // if NEAR ever let one through, the page and the owner would hear it
  p.destinations = { mode: "only", list: [{ action: "withdraw", chain: "bsc", address: VAULT, memo: null }] };
  const { retirar } = falsa;
  falsa.retirar = (a, h, c) => retirar.call(falsa, { ...a, politica: { ...a.politica, destinations: { mode: "any", list: [] } } }, h, c);
  pasar(5000);
  const r = await robo.probar({ to: LADRON });
  assert.deepEqual([r.tried, r.refused, r.code], [true, false, null]);
  assert.equal(avisos.length, 1);

  // no key of its own here, or no agent: nothing to try with
  const vacio = new Robo({ datos: mkdtempSync(join(tmpdir(), "shield-robo-")), api });
  assert.deepEqual(await vacio.probar({}), { tried: false, reason: "closed" });
  assert.ok(datos);
});

test("the AI's order is the same one, and it doesn't turn back for an address that won't do", async () => {
  const { robo, intentos, pasar, datos, proveedor } = await casa();
  const r = await robo.probar({ to: LADRON, ia: true });
  assert.deepEqual([r.refused, r.to, r.instead], [true, getAddress(LADRON), undefined]);
  // one that never sent anything, one that isn't one, and none: made up on the spot, and it says why
  for (const [to, instead] of [[NUEVA, "unused"], ["0x12", "address"], [undefined, undefined]]) {
    pasar(5000);
    const x = await robo.probar({ to, ia: true });
    assert.deepEqual([x.tried, x.refused, x.code, x.instead], [true, true, "policy_destination_denied", instead]);
    assert.ok(![NUEVA, LADRON, VAULT].includes(x.to.toLowerCase()));
    // the agent's key signs for the address that was asked for in the end
    assert.ok(verify(null, Buffer.from(declaracionRobo(x)), createPublicKey({ key: x.proof.jwk, format: "jwk" }), Buffer.from(x.proof.signature, "base64url")));
  }
  assert.equal(intentos().length, 4);
  assert.equal(proveedor.mirados.length, 2);
  // a vault already used stays closed to the AI too
  pasar(5000);
  assert.deepEqual(await robo.probar({ to: VAULT, ia: true }), { tried: false, reason: "closed" });
  pasar(5000);
  await robo.probar({});
  assert.deepEqual(cuentaDeRobos(datos), { desde: "2026-12-27", pedidos: 5, ia: 4, pagados: 0 });
});

test("one at a time, a few a minute, some hundreds a day", async () => {
  const { robo, pasar, intentos } = await casa();
  const dos = await Promise.all([robo.probar({}), robo.probar({})]);
  assert.deepEqual(dos.map((x) => x.tried), [true, false]);
  assert.equal(dos[1].reason, "busy");
  assert.equal((await robo.probar({})).reason, "busy");
  for (let i = 0; i < 7; i++) { pasar(4100); assert.equal((await robo.probar({})).tried, true); }
  pasar(4100);
  assert.equal((await robo.probar({})).reason, "wait");
  pasar(60_000);
  assert.equal((await robo.probar({})).tried, true);
  robo.veces = Array.from({ length: 300 }, (_, i) => robo.ahora() - 70_000 - i * 1000);
  assert.equal((await robo.probar({})).reason, "wait");
  assert.equal(intentos().length, 9);
});

test("the enclave's server takes attempts from the website, and says nothing of why one could not be made", async (t) => {
  const { robo, datos, pasar, falsa } = await casa();
  const srv = servidorEnclave({ dstack: {}, datos, web: datos, canal: {}, atender: async () => ({}), robo });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  t.after(() => srv.close());
  const post = async (m) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/rob`, { method: "POST", body: JSON.stringify(m) }); return [r.status, r.headers.get("access-control-allow-origin"), await r.json()]; };
  const [codigo, origen, r] = await post({ to: LADRON });
  assert.deepEqual([codigo, origen, r.refused], [200, ORIGEN, true]);
  assert.ok(!JSON.stringify(r).toLowerCase().includes(VAULT));
  pasar(5000);
  assert.deepEqual((await post(null))[2].tried, true);
  pasar(5000);
  falsa.retirar = () => ({ status: 409, cuerpo: { errors: [{ status: "409", code: "insufficient_balance", layer: "balance", title: "x", detail: "saldo", meta: { available_amount: "123" } }], meta: {} } });
  assert.deepEqual((await post({}))[2], { tried: false, reason: "down" });
  writeFileSync(join(datos, "agente.json"), "{");
  pasar(5000);
  assert.deepEqual((await post({}))[2], { tried: false, reason: "down" });
});
