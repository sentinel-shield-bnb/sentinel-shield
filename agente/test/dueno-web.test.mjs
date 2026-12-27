// The owner's page checks on the phone what the passkey would sign (web/reto.js). Here it is held
// against NEAR's own SDK, and against the links the agent really prints: a link from an honest
// server passes, and any change a hacked server could make turns signing off.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { agentCreateCommitment, createAgentApi, jwkThumbprintUri, offchainMessageChallenge, walletRequestChallenge } from "@near-intents-agent-api/sdk";
import { hexlify, randomBytes } from "ethers";
import { Agente } from "../src/agente.mjs";
import { ORIGEN } from "../src/config.mjs";
import { compromisoPolitica, construirPolitica } from "../src/politica.mjs";
import { nuevoSello } from "../src/sello.mjs";
import * as web from "../../web/webauthn.js";
import { ApiFalsa, Autenticador, datosDeEnlace, firmarEnlace, registrar } from "./falso.mjs";

const ctx = { TextEncoder, TextDecoder, crypto: globalThis.crypto, atob, btoa };
vm.createContext(ctx);
for (const f of ["keccak.js", "comprobar.js", "reto.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), ctx);
const R = ctx.shieldReto;
const C = ctx.shieldComprobar;
const contrato = JSON.parse(readFileSync(new URL("../../web/shieldvault.json", import.meta.url), "utf8"));
const copia = (x) => JSON.parse(JSON.stringify(x));

const VAULT = "0x1111111111111111111111111111111111111111";
const FABRICA = "0x93C4565eBB6996BC030525E4a87787A46AdDefED";
const MERCADO = "0x0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a";
const PRESTATARIO = "0xFcC4343f766Af57a157BCe775631eaC1736a3b38";

test("the page's challenges = NEAR's SDK, for wallet requests and off-chain messages", () => {
  const args = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
  const peticiones = [
    { chain_id: "mainnet", signer_id: "dueno.near", nonce: 7, created_at: "2026-12-19T09:00:00Z", timeout_secs: 600,
      request: { external: [{ receiver_id: "custodia.near", actions: [{ action: "function_call", payload: { function_name: "store_wallet_policy", args: args({ agent_policy_hash: "ab".repeat(32) }) } }] }] } },
    { chain_id: "mainnet", signer_id: "x.near", nonce: 4294967295, created_at: "2026-12-19T09:00:00.123456789Z", timeout_secs: 1,
      request: { external: [
        { receiver_id: "a.near", refund_to: "b.near", actions: [{ action: "function_call", payload: { function_name: "freeze", deposit: "1", gas: "30000000000000", gas_weight: "2" } }, { action: "transfer", payload: { amount: "340282366920938463463374607431768211455" } }] },
        { receiver_id: "c.near", actions: [] },
      ] } },
  ];
  for (const w of peticiones) assert.equal(R.retoPeticion(w), walletRequestChallenge(w));
  const mensajes = [
    { chain_id: "mainnet", signer_id: "dueno.near", timestamp: "2026-12-19T09:00:00Z", payload: "grant_issue {\"a\":1}" },
    { chain_id: "mainnet", signer_id: "dueno.near", path: ["a", "ñ"], timestamp: "2026-12-19T09:00:00.5Z", payload: "" },
  ];
  for (const m of mensajes) assert.equal(R.retoMensaje(m), offchainMessageChallenge(m));
});

test("the page's policy hashes = NEAR's SDK and the agent's", async () => {
  const policy = construirPolitica({ destinos: [VAULT], presupuestoDiarioUsd: "20", maximoPorPago: "10" });
  const ids = { tenantId: "t".repeat(64), agentId: "agt_1" };
  assert.equal(await R.compromisoPolitica({ ...ids, revision: 1, policy }), agentCreateCommitment({ ...ids, policy }));
  assert.equal(await R.compromisoPolitica({ ...ids, revision: 4, policy }), compromisoPolitica({ ...ids, revision: 4, policy }));
  const grant = { domain: "near-intents-agent-api.agent-grant.v6", agent_id: "agt_1", expires_at_ms: 1, nonce: "n" };
  assert.equal(await R.compromisoCreacion({ ...ids, policy, grant }), agentCreateCommitment({ ...ids, policy, grant }));
});

/** An agent against the fake API, whose owner signs whatever link the agent printed last. */
async function creado() {
  const falsa = new ApiFalsa();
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
  const ag = new Agente({ api, io, datos: mkdtempSync(join(tmpdir(), "shield-dueno-")), shield: "/no", ejecutar: async () => ({ stdout: "{}" }), esperaMaxMs: 2000 });
  await ag.registrarDueno();
  await ag.crear({ destinos: [VAULT], presupuesto: "20", maximo: "10" });
  return { falsa, ag, salida };
}
const ultimoEnlace = (salida) => datosDeEnlace([...salida].reverse().find((l) => l.includes("dueno.html#z=")));

test("agent creation: the page recomputes the challenge and the policy-and-grant hash", async () => {
  const { salida } = await creado();
  const d = await ultimoEnlace(salida);
  assert.equal(d.v, 2);
  const r = await R.comprobar(d, null);
  assert.equal(r.ok, true, r.fallos.join(" "));
  assert.ok(r.politica.some((l) => l === "Budget: 20 USD per day"));
  assert.ok(r.politica.some((l) => l === "At most 10 USDT per payment"));
  // another policy shown next to the same signature: signing stays off
  const otra = copia(d);
  otra.p.budget.daily_usd = "20000";
  assert.match((await R.comprobar(otra, null)).fallos.join(" "), /does not match the policy shown/);
});

test("protecting a loan: the page recomputes the new vault from its seal and the rules", async () => {
  const { ag, salida, falsa } = await creado();
  const s = nuevoSello({ caida: 10, disparo: 5, objetivo: 10 });
  const vault = C.direccionVault({ fabrica: FABRICA, moolah: contrato.moolah, mercado: MERCADO, prestatario: PRESTATARIO, dueno: PRESTATARIO, sello: s.sello, bytecode: contrato.bytecode });
  const sellada = { v: vault, mercado: MERCADO, prestatario: PRESTATARIO, dueno: PRESTATARIO, nonce: s.nonce, reglas: s.texto, fabrica: FABRICA };
  await ag.agregarDestino({ destino: vault, moneda: "usdc", lineas: ["Protect"], vault: sellada });
  const d = await ultimoEnlace(salida);
  assert.equal(d.t, "policy_update");
  assert.equal(d.rev, 2);
  const r = await R.comprobar(d, contrato);
  assert.equal(r.ok, true, r.fallos.join(" "));
  assert.ok(r.hechos.some((l) => l.includes("new vault's address was recomputed here")));
  assert.ok(r.hechos.includes(`What is paid to it can only repay its loan, or go back to ${PRESTATARIO}.`), r.hechos.join(" | "));
  const nuevo = r.destinos.find((x) => x.nuevo);
  assert.equal(nuevo.address.toLowerCase(), vault);
  assert.match(nuevo.etiqueta, /5 points below the LLTV, back to 10 points below, assuming a 10 % drop/);
  assert.match(r.destinos.find((x) => !x.nuevo).etiqueta, /check it is your own wallet/);

  // what a hacked server could change, each one turns signing off
  const casos = [
    ["other rules for the vault", (x) => { x.vs[0].reglas = x.vs[0].reglas.replace('"disparo":5', '"disparo":1'); }, /does not come from its seal/],
    ["another nonce", (x) => { x.vs[0].nonce = hexlify(randomBytes(32)); }, /does not come from its seal/],
    ["another policy next to the message", (x) => { x.p = { ...R.leerMensaje(x.m.payload).policy, destinations: { mode: "any", list: [] } }; }, /not the one shown|does not match the policy shown/],
    ["another revision", (x) => { x.rev = 3; }, /does not match the policy shown|changes revision/],
    ["another agent", (x) => { x.ag = "agt_otro"; }, /another agent|does not match the policy shown/],
    ["another challenge", (x) => { x.o.challenge = "A".repeat(43); }, /does not hash the message shown/],
    ["another message", (x) => { x.m.payload = x.m.payload.replace('"network":"mainnet"', '"network":"testnet"'); }, /does not hash the message shown/],
    ["no message", (x) => { delete x.m; }, /does not include the message/],
    ["a freeze label", (x) => { x.t = "agent_freeze"; }, /does something else/],
    ["a vault outside the policy", (x) => { const p = R.leerMensaje(x.m.payload).policy; x.p = { ...p, destinations: { ...p.destinations, list: p.destinations.list.filter((y) => y.address !== vault) } }; }, /does not match|not among|not the one shown/],
  ];
  for (const [nombre, cambio, motivo] of casos) {
    const x = copia(d);
    cambio(x);
    const m = await R.comprobar(x, contrato);
    assert.equal(m.ok, false, nombre);
    assert.match(m.fallos.join(" "), motivo, nombre);
  }
  // without the vault contract the new vault cannot be checked: off
  assert.equal((await R.comprobar(copia(d), null)).ok, false);

  // messages NEAR could sign that say something else, with their challenge recomputed: still off
  const firmado = (cambio) => {
    const x = copia(d);
    const o = R.leerMensaje(x.m.payload);
    cambio(o);
    x.m.payload = R.canonico(o);
    x.o.challenge = R.retoMensaje(x.m);
    return x;
  };
  const otros = [
    ["another action", (o) => { o.action = "issue_grant"; }, /asks to issue_grant/],
    ["another agent", (o) => { o.agent_id = "9".repeat(64); }, /for another agent/],
    ["another revision", (o) => { o.expected_revision = 7; }, /changes revision 7/],
    ["the hash tucked into a nested field", (o) => { o.note = { memo: o.target_id }; o.target_id = "0".repeat(64); }, /does not match the policy shown/],
    ["another tenant", (o) => { o.tenant_id = "f".repeat(64); }, /another API account/],
    ["another policy inside the message", (o) => { o.policy.budget.daily_usd = "99999"; }, /policy inside the signed message is not the one shown|does not match the policy shown/],
    ["testnet", (o) => { o.network = "testnet"; }, /for testnet/],
    ["an unknown message format", (o) => { o.domain = "near-intents-agent-api.owner-admin.v3"; }, /format this page does not know/],
  ];
  for (const [nombre, cambio, motivo] of otros) {
    const m = await R.comprobar(firmado(cambio), contrato);
    assert.equal(m.ok, false, nombre);
    assert.match(m.fallos.join(" "), motivo, nombre);
  }
  assert.equal((await R.comprobar(firmado(() => {}), contrato)).ok, true, "the same message, re-encoded, still passes");

  // and the server itself refuses a request whose hash does not commit to the policy
  for (const [trampa, motivo] of [["hash", /target_id/], ["escondido", /target_id/], ["otra-politica", /the policy inside it is not this one/]]) {
    falsa.trampa = trampa;
    const antes = salida.length;
    await assert.rejects(ag.agregarDestino({ destino: "0x3333333333333333333333333333333333333333", moneda: "usdc" }), motivo, trampa);
    assert.ok(!salida.slice(antes).some((l) => l.includes("#z=")), "no signing link");
  }
});

test("the button for everyone: twenty-four vaults and more payments an hour in one signature, that the phone recomputes whole", async () => {
  const { ag, salida } = await creado();
  const vs = Array.from({ length: 24 }, () => {
    const s = nuevoSello({ caida: 10, disparo: 15.5, objetivo: 19.5 });
    const v = C.direccionVault({ fabrica: FABRICA, moolah: contrato.moolah, mercado: MERCADO, prestatario: PRESTATARIO, dueno: PRESTATARIO, sello: s.sello, bytecode: contrato.bytecode });
    return { v, mercado: MERCADO, prestatario: PRESTATARIO, dueno: PRESTATARIO, nonce: s.nonce, reglas: s.texto, fabrica: FABRICA };
  });
  await ag.agregarDestinos({ destinos: vs.map((x) => x.v), moneda: "usdc", vaults: vs, porHora: 20, lineas: ["24 more invisible vaults in reserve"] });
  const enlace = [...salida].reverse().find((l) => l.includes("dueno.html#z="));
  assert.ok(enlace.length < 12_000, `a phone opens it whole: ${enlace.length} characters`);
  const d = await ultimoEnlace(salida);
  const r = await R.comprobar(d, contrato);
  assert.equal(r.ok, true, r.fallos.join(" "));
  assert.equal(r.destinos.filter((x) => x.nuevo).length, 24);
  assert.ok(r.hechos.includes(`What is paid to each of them can only repay its loan, or go back to ${PRESTATARIO}.`));
  // a vault that would give its money back to somebody else says so, because its address comes from that too
  const ajeno = "0x" + "66".repeat(20), s6 = nuevoSello({ caida: 10, disparo: 5, objetivo: 10 });
  const v6 = C.direccionVault({ fabrica: FABRICA, moolah: contrato.moolah, mercado: MERCADO, prestatario: PRESTATARIO, dueno: ajeno, sello: s6.sello, bytecode: contrato.bytecode });
  await ag.agregarDestinos({ destinos: [v6], moneda: "usdc", vaults: [{ v: v6, mercado: MERCADO, prestatario: PRESTATARIO, dueno: ajeno, nonce: s6.nonce, reglas: s6.texto, fabrica: FABRICA }], lineas: ["one more"] });
  const r6 = await R.comprobar(await ultimoEnlace(salida), contrato);
  assert.ok(r6.hechos.some((l) => l.includes(`or go back to ${ajeno}.`)), r6.hechos.join(" | "));
  assert.ok(r.politica.some((l) => /20/.test(l) && /hour/.test(l)), r.politica.join(" | "));
  assert.ok(salida.some((l) => l.includes("At most 20 payments an hour from now on (they were 6)")) || JSON.stringify(d.r).includes("At most 20 payments an hour from now on (they were 6)"));
  // one of them changed by a hacked server, and signing is off
  const otra = copia(d);
  otra.vs[17].reglas = otra.vs[17].reglas.replace("15.5", "5");
  assert.equal((await R.comprobar(otra, contrato)).ok, false);
});

test("freezing by owner message: the page checks the message only asks to freeze this agent", async () => {
  const datos = (action, agente = "agt_1", t = "agent_freeze") => {
    const m = { chain_id: "mainnet", signer_id: "dueno.near", timestamp: "2026-12-19T09:00:00Z", payload: R.canonico({ action, agent_id: agente, nonce: "ab".repeat(32) }) };
    return { v: 2, t, ag: "agt_1", m, o: { challenge: R.retoMensaje(m), rpId: "x" } };
  };
  assert.equal((await R.comprobar(datos("freeze_agent"), null)).ok, true);
  assert.equal((await R.comprobar(datos("unfreeze_agent", "agt_1", "agent_unfreeze"), null)).ok, true);
  assert.match((await R.comprobar(datos("unfreeze_agent"), null)).fallos.join(" "), /does something else/);
  assert.match((await R.comprobar(datos("update_policy_and_freeze"), null)).fallos.join(" "), /does something else/);
  assert.match((await R.comprobar(datos("freeze_agent", "agt_otro"), null)).fallos.join(" "), /another agent/);
});

test("freezing: the page checks the message only calls freeze", async () => {
  const { ag, salida } = await creado();
  await ag.congelar();
  const d = await ultimoEnlace(salida);
  const r = await R.comprobar(d, null);
  assert.equal(r.ok, true, r.fallos.join(" "));
  assert.ok(r.hechos.some((l) => l === "The signed message only calls freeze."));
  const x = copia(d);
  x.t = "agent_unfreeze";
  assert.match((await R.comprobar(x, null)).fallos.join(" "), /does something else/);
});

test("the install check names the policy revision and points to check-signing", async () => {
  const { ag, salida } = await creado();
  await ag.red();
  assert.ok(salida.some((l) => l.startsWith("Policy: revision 1 · APPLIED (signing requests are checked by «check-signing»")));
});

test("check-signing: an unchanged policy request is checked like the owner's page, and nothing is signed", async () => {
  const { ag, salida, falsa } = await creado();
  const firmas = falsa.firmasValidas;
  const r = await ag.comprobarFirma();
  assert.deepEqual(r, { reto: true, hash: true });
  assert.ok(salida.some((l) => l === "    action: update_policy"));
  assert.ok(salida.some((l) => l.includes("matches the message's «target_id», and every other field checks out")));
  assert.ok(salida.some((l) => l.startsWith("The owner's page will accept")));
  assert.equal(falsa.firmasValidas, firmas, "nothing signed");
  falsa.trampa = "hash";
  assert.deepEqual(await ag.comprobarFirma(), { reto: true, hash: false });
});

test("check-signing grant: shows NEAR's grant message for a throwaway key, and signs nothing", async () => {
  const { ag, salida, falsa } = await creado();
  const firmas = falsa.firmasValidas;
  const r = await ag.comprobarFirma({ que: "grant" });
  assert.equal(r.reto, true);
  assert.equal(r.mensaje.domain, "near-intents-agent-api.agent-grant.v6");
  assert.ok(salida.some((l) => l === "    domain: near-intents-agent-api.agent-grant.v6"));
  assert.ok(salida.some((l) => /The key's public part \(x .{10}…\) appears in what the passkey signs/.test(l)));
  assert.equal(falsa.firmasValidas, firmas, "nothing signed");
});

test("key-grant inside a TEE: the link asks the phone to check the enclave, and never says where it is", async () => {
  const { ag, salida } = await creado();
  ag.tee = true;
  await ag.grantConClave();
  const d = await ultimoEnlace(salida);
  // the phone takes the enclave's address from the website's pinned app, not from whoever made the link
  assert.equal(d.tee, true);
  assert.match(d.r[0], /created inside Shield's TEE, which never leaves it/);
  // the grant itself is checked as always; the attestation is checked by the page against the enclave
  assert.equal((await R.comprobar(d, null)).ok, true);
});

test("key-grant: the owner signs a grant bound to a key the server keeps; then the agent signs every request with it, and revoke-token removes the bearer secret", async () => {
  const { ag, salida, falsa } = await creado();
  assert.equal(ag.credencial().tipo, "token");
  const r = await ag.grantConClave();
  // the phone got the key and NEAR's message, and words the grant from them
  const d = await ultimoEnlace(salida);
  assert.equal(d.t, "grant_issue");
  const c = await R.comprobar(d, null);
  assert.equal(c.ok, true, c.fallos.join(" "));
  const huella = jwkThumbprintUri(d.jwk).split(":").pop();
  assert.equal(r.huella, huella);
  assert.ok(c.politica[0].endsWith(huella), "the phone shows the same fingerprint as the server");
  assert.ok(salida.some((l) => l.includes(`same fingerprint: ${huella.slice(0, 16)}`)));
  assert.match(c.hechos.join(" "), /bound to exactly this key/);
  // what a hacked server could change: another key next to the message, or another account inside it
  const otra = copia(d);
  otra.jwk = { ...otra.jwk, x: "B".repeat(43) };
  assert.match((await R.comprobar(otra, null)).fallos.join(" "), /binds another key/);
  const o = R.leerMensaje(d.m.payload);
  o.tenant_id = "f".repeat(64);
  const x = copia(d);
  x.m.payload = R.canonico(o);
  x.o.challenge = R.retoMensaje(x.m);
  assert.match((await R.comprobar(x, null)).fallos.join(" "), /another API account/);
  // the key was tried with a free payment preview, signed by the key
  assert.equal(ag.credencial().tipo, "key");
  assert.ok(falsa.conPrueba >= 1);
  // revoke-token: the old grant is revoked and its token deleted; payments keep working with the key
  const revocados = await ag.revocarToken();
  assert.equal(revocados.length, 1);
  assert.ok(!existsSync(join(ag.datos, "grant.token")));
  falsa.saldo = 1000n * 10n ** 18n;
  const antes = falsa.conPrueba;
  await ag.defender({ destino: "0x1111111111111111111111111111111111111111", cantidad: "1" });
  assert.equal(falsa.conPrueba, antes + 2, "the preview and the payment, each with its own proof");
  await assert.rejects(ag.grantConClave(), /already acts with its own key/);
});

test("key-grant: the server refuses a grant message that binds another key", async () => {
  const { ag, falsa, salida } = await creado();
  falsa.trampa = "otra-clave";
  await assert.rejects(ag.grantConClave(), /binds another credential/);
  assert.ok(!salida.some((l) => l.includes("grant_issue") && l.includes("#z=")));
  assert.equal(ag.credencial().tipo, "token");
});
