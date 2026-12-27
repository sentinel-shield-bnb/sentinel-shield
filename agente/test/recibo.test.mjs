// NEAR's payment receipts and the decisions they commit to, end to end: from the payment to the
// website, where web/near.js (the bundle the browser runs) checks them.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import vm from "node:vm";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { getAddress, keccak256 } from "ethers";
import { Agente } from "../src/agente.mjs";
import { main } from "../src/cli.mjs";
import { USDC_BSC } from "../src/config.mjs";
import { NOTA } from "../src/decision.mjs";
import { Defensa } from "../src/defensa.mjs";
import { LOG_ORIGEN, TESTIGO_CLAVE, cabezaTestigo, comprobarPrueba, referenciaDe, reunirPrueba } from "../src/recibo.mjs";
import { ApiFalsa, Autenticador, firmarEnlace, registrar } from "./falso.mjs";
import { RegistroFalso } from "./registro-falso.mjs";

const E18 = 10n ** 18n;
const VAULT = "0x1111111111111111111111111111111111111111";
const TERMINOS = { type: "withdraw", asset: USDC_BSC, recipient: VAULT, chain: "bsc", confidential: true, reference: "sha256:" + "0".repeat(64), amount_out: "5", max_amount_in: "6", destination_tx_hash: "0x1" };

const original = globalThis.fetch;
let registro;
beforeEach(() => {
  registro = new RegistroFalso({ hojas: 300 });
  globalThis.fetch = (url) => registro.fetch(url);
});
after(() => {
  globalThis.fetch = original;
});

/** The website's scripts, as the browser loads them. */
function navegador(...archivos) {
  const w = {};
  w.window = w;
  const c = vm.createContext(Object.assign(w, { TextEncoder, TextDecoder, URL, crypto, atob, btoa, console }));
  for (const f of archivos) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), c, { filename: f });
  return w;
}

test("a receipt is checked against the log, kept with its proof, and checked again without asking anyone", async () => {
  for (const [antes, despues] of [[0, 0], [1, 0], [255, 1], [256, 700], [70_000, 900]]) {
    registro = new RegistroFalso({ hojas: antes });
    const recibo = registro.emitir(TERMINOS, { id: "op_a" });
    registro.crecer(despues);
    const p = await reunirPrueba(recibo, { clave: registro.clave });
    registro.pedidas.length = 0;
    const v = await comprobarPrueba(JSON.parse(JSON.stringify(p)), { clave: registro.clave });
    assert.deepEqual([v.id, v.hoja, v.hojas, v.terminos.amount_out], ["op_a", BigInt(antes), BigInt(antes + 1 + despues), "5"]);
    assert.equal(registro.pedidas.length, 0, "nothing is asked to NEAR");
    // and the browser's bundle says the same
    const w = navegador("near.js");
    const b = await w.shieldNear.comprobarPrueba(p, { clave: registro.clave });
    assert.deepEqual([b.id, b.hoja, b.hojas], [v.id, v.hoja, v.hojas]);
  }
});

test("the first rescue paid with ZEC on mainnet: NEAR's own receipts, checked by the code that the browser runs", async () => {
  // as published on 27 December 2026. Nothing here is a stand-in: the log, its witness and the key are NEAR's
  const { loan: L, payment, sale } = JSON.parse(readFileSync(new URL("./mainnet/rescue-with-zec.json", import.meta.url), "utf8"));
  const w = navegador("keccak.js", "comprobar.js", "abi.js", "near.js"), C = w.shieldComprobar, u = L.lastRescue;
  const pago = await w.shieldNear.comprobarPrueba(payment), venta = await w.shieldNear.comprobarPrueba(sale);
  assert.deepEqual([pago.id, pago.hoja, venta.id, venta.hoja], [u.nearOperation, 22_438n, u.collateral.nearOperation, 22_429n]);
  const pasos = [...C.revisarPago(L, u, pago, payment.decision, { referenciaDe: w.shieldNear.referenciaDe, plan: w.shieldAbi.plan, aPct: w.shieldAbi.aPct, dia: (x) => x }), ...C.revisarVenta(u, venta, pago, payment.decision)];
  assert.deepEqual(pasos.map((x) => [x.titulo, x.ok]), [
    ["NEAR's log holds the payment", true], ["It came from a confidential balance", true], ["The decision came before the payment", true], ["The decision follows the sealed rules", true],
    ["ZEC nobody had seen was sold for it", true], ["This sale, and for this rescue", true],
  ]);
  // the sealed rules give that address, and no other
  const contrato = JSON.parse(readFileSync(new URL("../../web/shieldvault.json", import.meta.url), "utf8"));
  assert.equal(C.sello(L.nonce, L.strategy), L.seal);
  assert.equal(getAddress(C.direccionVault({ fabrica: L.factory, mercado: L.market, prestatario: L.borrower, dueno: L.owner, sello: L.seal, ...contrato })), L.vault);
  // and another sale, or the same one with a figure changed, proves nothing
  assert.equal([...C.revisarVenta({ ...u, collateral: { ...u.collateral, nearOperation: "op_other" } }, venta, pago, payment.decision)][0].ok, false);
  await assert.rejects(w.shieldNear.comprobarPrueba(JSON.parse(JSON.stringify(sale).replace("1211020", "1211021"))));
});

test("a proof that was touched, or signed by another witness, proves nothing", async () => {
  const recibo = registro.emitir(TERMINOS);
  registro.crecer(600);
  const p = await reunirPrueba(recibo, { clave: registro.clave });
  const [hoja] = Object.keys(p.tiles);
  const otra = Buffer.from(p.tiles[hoja], "base64");
  otra[32 * 5] ^= 1;
  const casos = {
    "another amount": { ...p, receipt: { ...p.receipt, terms: p.receipt.terms.replace('"5"', '"5000"') } },
    "another recipient": { ...p, receipt: { ...p.receipt, terms: p.receipt.terms.replace(VAULT, "0x" + "2".repeat(40)) } },
    "another leaf": { ...p, receipt: { ...p.receipt, leaf_index: "7" } },
    "another opening": { ...p, receipt: { ...p.receipt, opening: p.receipt.opening.replace("op_prueba", "op_prueb4") } },
    "a changed tile": { ...p, tiles: { ...p.tiles, [hoja]: otra.toString("base64") } },
    "a missing tile": { ...p, tiles: {} },
    "another head": { ...p, witness: { ...p.witness, payload: p.witness.payload.replace(/\\n\d+\\n/, "\\n900\\n") } },
    "no witness": { ...p, witness: null },
    "another witness's signature": { ...p, witness: registro.testigo("0".repeat(64), new RegistroFalso().secreto) },
  };
  for (const [nombre, x] of Object.entries(casos)) {
    await assert.rejects(comprobarPrueba(x, { clave: registro.clave }), nombre);
    await assert.rejects(navegador("near.js").shieldNear.comprobarPrueba(x, { clave: registro.clave }), nombre);
  }
  // with NEAR's real key pinned, a log of ours proves nothing either
  await assert.rejects(comprobarPrueba(p), /witness did not sign/);
  assert.throws(() => cabezaTestigo(registro.testigo("1".repeat(64)), { clave: registro.clave, nonce: "2".repeat(64) }), /another question/);
  assert.throws(() => cabezaTestigo(new RegistroFalso({ origen: "evil.example/log" }).testigo("1".repeat(64)), {}), /did not sign/);
  assert.deepEqual([LOG_ORIGEN, TESTIGO_CLAVE.length], ["api.agentsonintents.com/log", 64]);
});

// --- from a rescue to the website ----------------------------------------------------------------

const MERCADO = "0x" + "aa".repeat(32);
const PRESTATARIO = "0x3333333333333333333333333333333333333333";
const abi = navegador("keccak.js", "abi.js").shieldAbi;

/** The watcher's plan for a loan of `deuda` USDC against `acciones` shares at `precio`, as its JSON. */
function vigilante({ deuda = 23_800_123_456_789_012_345n, acciones = 287_800_000_000_000_000n, precio = 1414n * 10n ** 35n, fuera = true, factor = null } = {}) {
  return (args) => {
    const de = (n) => Number(args[args.indexOf(n) + 1]);
    const caida = fuera ? de("--caida") : 0;
    const lltv = 75n * 10n ** 16n;
    const p = abi.plan({ colateral: acciones, deuda, precio, lltv, caidaPct: caida, disparoPuntos: de("--disparo-puntos") || 5, objetivoPuntos: de("--objetivo-puntos") || 10, minimo: 15n * E18, factor });
    return {
      bloque: 140_906_247, colateral: { simbolo: "NVDAB", cantidad_raw: acciones.toString() }, prestado: { token: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", simbolo: "USDC" },
      accion_abierta: true, fuera_de_horario: fuera, deuda: "23.8", deuda_raw: deuda.toString(), precio_raw: precio.toString(), lltv_raw: lltv.toString(), prestamo_minimo_raw: (15n * E18).toString(),
      ltv_pct: abi.aPct(p.ltv), ltv_previsto_pct: abi.aPct(p.ltvPrevisto), caida_pct: caida, disparo_pct: abi.aPct(p.disparo), objetivo_pct: abi.aPct(p.objetivo), lltv_pct: 75,
      decision: p.decision, repago: "x", repago_raw: p.repago.toString(), broker: null,
      senal: factor ? { mercado: "xyz:NVDA", precio_usd: 134.3, diferencia_pct: -5, usada: true, factor } : null,
    };
  };
}

function keeperFalso() {
  const saldos = new Map();
  const k = {
    contratos: () => ({ fabrica: "0x" + "fa".repeat(20), fabrica_version: 2 }),
    direccionSellada: async ({ sello }) => getAddress("0x" + keccak256(sello).slice(-40)),
    saldoEn: async (v) => saldos.get(v.toLowerCase()) ?? 0n,
    esperarSaldoEn: async (v, _t, m) => { saldos.set(v.toLowerCase(), m); return m; },
    crearYDefender: async (x) => {
      const v = (await k.direccionSellada(x)).toLowerCase();
      const repagado = saldos.get(v) < x.maximo ? saldos.get(v) : x.maximo;
      return { tx: "0x" + "ef".repeat(32), ruta: "private", bloque: 7, vault: getAddress(v), creada: true, repagado, deudaAntes: 23n * E18, deudaDespues: 23n * E18 - repagado };
    },
    saldos,
  };
  return k;
}

async function conDefensa(plan = vigilante()) {
  const falsa = new ApiFalsa();
  falsa.registro = registro;
  falsa.saldoUsdc = 50n * E18;
  const llave = new Autenticador();
  const salida = [];
  const io = { decir: (t) => salida.push(String(t)), preguntar: async () => { const l = [...salida].reverse().find((x) => x.includes("/dueno.html#")); return l.endsWith("#registro") ? registrar(llave) : firmarEnlace(l, llave); } };
  const datos = mkdtempSync(join(tmpdir(), "shield-recibo-"));
  const web = mkdtempSync(join(tmpdir(), "shield-web-"));
  let ver = plan;
  const ag = new Agente({ api: createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch }), io, datos, shield: "x", ejecutar: async (_b, args) => ({ stdout: JSON.stringify(ver(args)) }), esperaMaxMs: 2000 });
  // the service checks receipts against the stand-in's key, not NEAR's
  const recibo = ag.recibo.bind(ag);
  ag.recibo = (id) => recibo(id, { clave: registro.clave });
  await ag.registrarDueno();
  await ag.crear({ destinos: [VAULT], presupuesto: "500", maximo: "100" });
  let t = Date.parse("2026-12-26T03:00:00Z");
  const keeper = keeperFalso();
  const d = new Defensa({ agente: ag, keeper, datos, web, ahora: () => t, azar: () => 0.5 });
  const publico = () => JSON.parse(readFileSync(join(web, "defensa.json"), "utf8")).loans;
  return { d, falsa, datos, web, salida, keeper, publico, avanzar: (ms) => (t += ms), cambiar: (p) => (ver = p) };
}

const herramientas = () => {
  const w = navegador("keccak.js", "comprobar.js", "abi.js", "near.js");
  const extra = { referenciaDe: w.shieldNear.referenciaDe, plan: w.shieldAbi.plan, aPct: w.shieldAbi.aPct, dia: (x) => x };
  return {
    C: w.shieldComprobar,
    // what verificar.js does with a published payment: [title, result] of each check
    async revisar(L, pago, prueba) {
      const v = await w.shieldNear.comprobarPrueba(prueba, { clave: registro.clave });
      return [...w.shieldComprobar.revisarPago(L, pago, v, prueba.decision, extra)].map((p) => [p.titulo, p.ok, p.detalle]);
    },
  };
};

test("a rescue publishes NEAR's receipt and the decision whose hash the payment carried, and the browser checks both", async () => {
  const { d, falsa, datos, web, salida, publico } = await conDefensa();
  const x = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, disparo: 11, objetivo: 14 });
  d.ponerModo("real");
  const e = Object.values(await d.ciclo())[0];
  assert.equal(e.error, null);
  const [pago] = falsa.retiradas;
  // NEAR is told neither the rules, nor the forecast, nor which loan it is for
  assert.equal(pago.reference, referenciaDe(e.ultima.decision));
  assert.equal(pago.note, NOTA);
  const pedido = JSON.stringify(falsa.peticiones.filter((p) => p.ruta.endsWith("/withdraw")).map((p) => p.cuerpo));
  for (const secreto of [MERCADO, PRESTATARIO, x.sello, x.nonce, "NVDAB", "orecast LTV", "trigger", JSON.parse(e.ultima.decision).salt]) assert.ok(!pedido.includes(secreto), `NEAR is not told ${secreto}`);

  // the log does not cover the payment yet: the rescue is published without its receipt
  assert.equal(await d.recogerRecibos(), 0);
  assert.equal(publico()[0].lastRescue.proof, null);
  registro.crecer(40);
  assert.equal(await d.recogerRecibos(), 1);
  assert.equal(await d.recogerRecibos(), 0, "asked once");
  assert.ok(salida.some((l) => l === `NEAR's receipt for ${e.ultima.op} checked against its log and kept.`));
  assert.equal(statSync(join(datos, "recibos", `${e.ultima.op}.json`)).mode & 0o777, 0o600);
  await d.ciclo();
  const L = publico()[0];
  assert.equal(L.lastRescue.proof, `recibo-${e.ultima.op}.json`);
  const archivo = join(web, L.lastRescue.proof);
  assert.equal(statSync(archivo).mode & 0o777, 0o640);
  const prueba = JSON.parse(readFileSync(archivo, "utf8"));
  assert.deepEqual(Object.keys(prueba).sort(), ["decision", "receipt", "tiles", "witness"]);
  const texto = readFileSync(archivo, "utf8");
  for (const v of x.reserva) assert.ok(!texto.toLowerCase().includes(v.vault.toLowerCase()), "reserve vaults stay private");

  const { revisar } = herramientas();
  const u = { nearOperation: L.lastRescue.nearOperation, paymentTx: L.lastRescue.paymentTx };
  const pasos = await revisar(L, u, prueba);
  assert.deepEqual(pasos.map((p) => p.slice(0, 2)), [
    ["NEAR's log holds the payment", true],
    ["It came from a confidential balance", true],
    ["The decision came before the payment", true],
    ["The decision follows the sealed rules", true],
  ]);
  assert.match(pasos[3][2], /At block 140,906,247 the loan owed 23\.8 USDC, 58\.5% of its collateral\. With the 10% drop the rules assume, that is 65\.0%, over the 64\.0% trigger\./);

  // the same check from a clone of the repository, with no key: from the published file, then the live log
  const dicho = [];
  await main(["receipt", archivo], { io: { decir: (t) => dicho.push(t) }, registro: { clave: registro.clave } });
  assert.match(dicho[0], new RegExp(`^Receipt checked: payment of ${e.ultima.pagado.replace(".", "\\.")} USDC to ${L.vault.toLowerCase()} on bsc, from a confidential balance, settled `));
  assert.ok(dicho.includes("The decision published with it is the one whose hash the payment carried."));
  assert.ok(dicho.at(-1).startsWith("Asked now, NEAR's log still holds it"));
  registro.caido = true;
  await main(["receipt", archivo], { io: { decir: (t) => dicho.push(t) }, registro: { clave: registro.clave } });
  assert.ok(dicho.at(-1).endsWith("The check above stands without it."));
  registro.caido = false;
  await assert.rejects(main(["receipt", archivo], { io: { decir() {} } }), /witness did not sign/, "with NEAR's own key, a log of ours proves nothing");

  // a decision written afterwards, or a receipt of another payment, is told apart
  const falseada = prueba.decision.replace('"stockOnLista":"on"', '"stockOnLista":"off"');
  assert.deepEqual((await revisar(L, u, { ...prueba, decision: falseada })).map((p) => p[1]), [true, true, false, true]);
  assert.equal((await revisar({ ...L, vault: VAULT }, u, prueba))[0][1], false);
  assert.equal((await revisar(L, { ...u, nearOperation: "op_otra" }, prueba))[0][1], false);
  assert.equal((await revisar(L, { ...u, paymentTx: "0x" + "12".repeat(32) }, prueba))[0][1], false);
  // rules other than the sealed ones, or a repayment its readings do not call for
  assert.match((await revisar({ ...L, strategy: '{"v":1,"caida":12,"disparo":11,"objetivo":14}' }, u, prueba))[3][2], /its rules are not the sealed ones/);
});

test("the decision is computed again from its own readings: 24/7 price, New York open, and a wrong amount", async () => {
  const { C } = herramientas();
  for (const [nombre, plan, caida] of [["with a lower 24/7 price", vigilante({ factor: 0.9511 }), 10], ["during the session, with no drop", vigilante({ fuera: false, deuda: 29n * E18 }), 0]]) {
    const { d } = await conDefensa(plan);
    await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, disparo: 11, objetivo: 14 });
    d.ponerModo("real");
    const u = Object.values(await d.ciclo())[0].ultima;
    const x = JSON.parse(u.decision);
    assert.equal(x.plan.assumedDropPct, caida, nombre);
    const reglas = { caida: 10, disparo: 11, objetivo: 14 };
    const r = C.rehacerDecision(x, reglas, abi.plan);
    assert.deepEqual([...r.fallos], [], nombre);
    assert.equal(r.plan.repago.toString(), x.plan.repay);
    const mal = { ...x, plan: { ...x.plan, repay: (BigInt(x.plan.repay) - 1n).toString() } };
    assert.match(C.rehacerDecision(mal, reglas, abi.plan).fallos.join(), /call for repaying/);
    assert.match(C.rehacerDecision({ ...x, plan: { ...x.plan, assumedDropPct: 20 } }, reglas, abi.plan).fallos.join(), /assumes a 20% drop/);
  }
});

test("a payment smaller than the plan is explained", async () => {
  const { d, falsa, web, publico, avanzar } = await conDefensa();
  falsa.saldoUsdc = 12n * E18 / 10n;
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, disparo: 11, objetivo: 14 });
  d.ponerModo("real");
  const u = Object.values(await d.ciclo())[0].ultima;
  assert.equal(u.pagado, "1.18", "all that fits in 1.2 with NEAR's fee");
  registro.crecer(10);
  assert.equal(await d.recogerRecibos(), 1);
  avanzar(60_000);
  await d.ciclo();
  const L = publico()[0];
  const { C, revisar } = herramientas();
  const prueba = JSON.parse(readFileSync(join(web, L.lastRescue.proof), "utf8"));
  const pasos = await revisar(L, { nearOperation: L.lastRescue.nearOperation, paymentTx: L.lastRescue.paymentTx }, prueba);
  assert.deepEqual(pasos.map((p) => p[1]), [true, true, true, true]);
  assert.match(pasos[3][2], /the repayment is the same: 1\.4\d+ USDC\. This payment covered 1\.18 of it: the reserve held no more, or its owner's signed rules let no more out at once\.$/);
  // paying more than what is missing is never right
  const x = JSON.parse(prueba.decision);
  assert.match(C.rehacerDecision({ ...x, vaultHeld: E18.toString() }, { caida: 10, disparo: 11, objetivo: 14 }, abi.plan).fallos.join(), /pays more than it repays/);
});

test("money set aside: its receipt is kept while the vault is invisible and published only with the rescue", async () => {
  const sinPeligro = vigilante({ deuda: 20n * E18 });
  const { d, datos, web, publico, avanzar, cambiar, keeper } = await conDefensa(sinPeligro);
  const x = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, disparo: 11, objetivo: 14 });
  d.ponerAdelanto({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "4" });
  d.ponerModo("real");
  await d.ciclo();
  avanzar(25 * 3600_000);
  const e = Object.values(await d.ciclo())[0];
  assert.equal(e.adelanto.pagado.cantidad, "4");
  keeper.saldos.set(x.vault.toLowerCase(), 4n * E18); // it arrived
  registro.crecer(10);
  assert.equal(await d.recogerRecibos(), 1);
  assert.deepEqual(readdirSync(join(datos, "recibos")), [`${e.adelanto.pagado.op}.json`]);
  await d.ciclo();
  assert.deepEqual(readdirSync(web), ["defensa.json"], "nothing on the website while the vault is invisible");
  assert.deepEqual(publico(), []);
  // the price falls: the rescue uses what was set aside, and now its receipt is public
  cambiar(vigilante());
  await d.ciclo();
  const L = publico()[0];
  assert.equal(L.vault, x.vault);
  assert.deepEqual([L.lastRescue.nearOperation, L.lastRescue.proof], [null, null], "no payment on the day of the rescue");
  const ad = L.lastRescue.prefunded;
  assert.equal(ad.proof, `recibo-${e.adelanto.pagado.op}.json`);
  const pasos = await herramientas().revisar(L, ad, JSON.parse(readFileSync(join(web, ad.proof), "utf8")));
  assert.deepEqual(pasos.map((p) => p.slice(0, 2)), [
    ["NEAR's log holds the payment", true],
    ["It came from a confidential balance", true],
    ["The decision came before the payment", true],
    ["Decided as money set aside", null],
  ]);
});

test("NEAR's log failing never stops the defense: it is said once and asked again later; a payment with no receipt is not asked twice", async () => {
  const { d, falsa, salida, avanzar, publico } = await conDefensa();
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, disparo: 11, objetivo: 14 });
  d.ponerModo("real");
  await d.ciclo();
  registro.crecer(3);
  registro.caido = true;
  assert.equal(await d.recogerRecibos(), 0);
  assert.equal(await d.recogerRecibos(), 0);
  assert.equal(salida.filter((l) => l.includes("could not be read, trying again later")).length, 1);
  registro.caido = false;
  assert.equal(await d.recogerRecibos(), 0, "not before ten minutes");
  avanzar(11 * 60_000);
  assert.equal(await d.recogerRecibos(), 1);
  // an operation NEAR has no receipt for (made before its log)
  falsa.registro = null;
  await d.ciclo();
  assert.equal(await d.recogerRecibos(), 1);
  assert.ok(salida.some((l) => /^NEAR has no receipt for op_\w+ \(UNLOGGED\)\.$/.test(l)));
  const antes = falsa.peticiones.length;
  assert.equal(await d.recogerRecibos(), 0);
  assert.equal(falsa.peticiones.length, antes);
  await d.ciclo();
  assert.equal(publico().at(-1).lastRescue.proof, null);
});

test("the service's passes never wait for NEAR's log or for a top-up", async () => {
  const { d } = await conDefensa();
  let pasadas = 0;
  let al_lado = 0;
  d.ciclo = async () => { pasadas += 1; };
  d.recogerRecibos = () => { al_lado += 1; return new Promise(() => {}); }; // an answer that never comes
  await d.bucle({ cadaMs: 1, parar: () => pasadas >= 2 });
  assert.deepEqual([pasadas, al_lado], [2, 1], "two passes went by, and only one was asking");
});
