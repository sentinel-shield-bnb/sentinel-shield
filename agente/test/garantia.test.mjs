// The invisible collateral: ZEC that waits in the confidential reserve and is sold only when the loan needs it.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { getAddress, keccak256 } from "ethers";
import { Agente } from "../src/agente.mjs";
import { alertasDe } from "../src/alertas.mjs";
import { main } from "../src/cli.mjs";
import { ORIGEN, USDC_BSC, USDT_BSC, ZEC_ASSET } from "../src/config.mjs";
import { Defensa, proximoRescate } from "../src/defensa.mjs";
import { leerDepositos, vistaDePagina } from "../src/depositos.mjs";
import { Garantia, leerVentas } from "../src/garantia.mjs";
import { datosAuditor, datosPanel } from "../src/panel.mjs";
import { cambiaZec, deAtomico } from "../src/politica.mjs";
import { comprobarPrueba, referenciaDe } from "../src/recibo.mjs";
import { ApiFalsa, Autenticador, datosDeEnlace, firmarEnlace, registrar } from "./falso.mjs";
import { RegistroFalso } from "./registro-falso.mjs";

const E18 = 10n ** 18n;
const VAULT = "0x1111111111111111111111111111111111111111";
const MERCADO = "0x" + "aa".repeat(32);
const PRESTATARIO = "0x3333333333333333333333333333333333333333";
const USDC_TOKEN = "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d";
const U1 = "u1pg2aaph7jp8rpf6yhsza25722sg5fcn3vaca6ze27hqjw7jvvhhuxkpcg0ge9xh6drsgdkda8qjq5chpehkcpxf87rnjryjqwymdheptpvnljqqrjqzjwkc2ma6hcq666kgwfytxwac8eyex6ndgr6ezte66706e3vaqrd25dzvzkc69kw0jgywtd0cmq52q5lkw6uh7hyvzjse8ksx";
const wei = (x) => BigInt(Math.round(x * 1e6)) * 10n ** 12n;

const ctx = { TextEncoder, TextDecoder, crypto: globalThis.crypto, atob, btoa };
vm.createContext(ctx);
for (const f of ["keccak.js", "comprobar.js", "reto.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), ctx);

/** A loan like ours: it owes 29.17 USDC, its line is at 70 % and its target at 65 %. `o.repago` is what a rescue takes. */
const planDe = (o) => (args) => ({
  bloque: 141_771_359, prestado: { token: USDC_TOKEN, simbolo: "USDC" }, colateral: { simbolo: "NVDAB", cantidad_raw: "428000000000000000" }, precio_raw: "1", lltv_raw: "750000000000000000",
  accion_abierta: true, fuera_de_horario: false, deuda: String(o.deuda ?? 29.17), deuda_raw: wei(o.deuda ?? 29.17).toString(), prestamo_minimo_raw: (15n * E18).toString(),
  ltv_pct: 48.3, ltv_previsto_pct: o.decision === "defender" ? 71.2 : 48.3, caida_pct: 0, disparo_pct: 70, objetivo_pct: 65, lltv_pct: 75,
  decision: o.decision ?? "vigilar", repago: String(o.repago ?? 0), repago_raw: wei(o.repago ?? 0).toString(), broker: null, args,
});

function keeperFalso(o) {
  const k = {
    saldos: new Map(), hechos: [],
    contratos: () => ({ fabrica: "0x" + "fa".repeat(20), fabrica_version: 2 }),
    direccionSellada: async ({ sello }) => getAddress("0x" + keccak256(sello).slice(-40)),
    saldoEn: async (v) => k.saldos.get(v.toLowerCase()) ?? 0n,
    esperarSaldoEn: async (v, _t, m) => { k.saldos.set(v.toLowerCase(), m); return m; },
    crearYDefender: async (x) => {
      const v = (await k.direccionSellada(x)).toLowerCase();
      const repagado = [k.saldos.get(v) ?? 0n, x.maximo].reduce((a, b) => (a < b ? a : b));
      k.hechos.push(deAtomico(repagado));
      const antes = wei(o.deuda ?? 29.17);
      return { tx: "0x" + "ef".repeat(31) + k.hechos.length.toString().padStart(2, "0"), ruta: "private", bloque: 7, vault: getAddress(v), creada: true, repagado, deudaAntes: antes, deudaDespues: antes - repagado };
    },
  };
  return k;
}

/** An agent like ours, with `dolares` USDC and `zec` ZEC (atomic) in its reserve, and its loan protected. */
async function montar({ dolares = 3, zec = 0n, encendida = true, registro = null, vaults = 4 } = {}) {
  const falsa = new ApiFalsa();
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const llave = new Autenticador();
  const m = { falsa, api, o: {}, salida: [], respuestas: [], enlaces: [], t: Date.parse("2026-12-29T15:00:00Z") };
  m.io = {
    decir: (...t) => m.salida.push(...t.map(String)),
    preguntar: async (q) => {
      if (!/Paste the block/.test(q)) return m.respuestas.shift();
      const enlace = [...m.salida].reverse().find((l) => l.startsWith(`${ORIGEN}/dueno.html#`));
      if (enlace.endsWith("#registro")) return registrar(llave);
      m.enlaces.push(enlace);
      return firmarEnlace(enlace, llave);
    },
  };
  m.datos = mkdtempSync(join(tmpdir(), "shield-garantia-"));
  m.web = mkdtempSync(join(tmpdir(), "shield-garantia-web-"));
  m.ag = new Agente({ api, io: m.io, datos: m.datos, shield: "/no", ejecutar: async (_, args) => ({ stdout: JSON.stringify(planDe(m.o)(args)) }), esperaMaxMs: 1500 });
  await m.ag.registrarDueno();
  await m.ag.crear({ destinos: [VAULT], presupuesto: "20", maximo: "10", porHora: 20, monedas: ["usdc"] });
  // as on mainnet: trial runs are refused while the rules don't allow a change, and budgets are kept
  Object.assign(falsa, { saldo: 0n, saldoUsdc: wei(dolares), saldoZec: zec, presupuesta: true, ordena: true, enCadena: true, ensayoEstricto: true, registro });
  m.keeper = keeperFalso(m.o);
  m.d = new Defensa({ agente: m.ag, keeper: m.keeper, datos: m.datos, web: m.web, ahora: () => m.t });
  m.g = m.d.garantia;
  m.g.pausaMs = 5;
  m.politica = () => [...falsa.agentes.values()][0].politica;
  m.gastar = (x) => { [...falsa.agentes.values()][0].gastado = x; };
  await m.d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, vaults });
  if (encendida) await m.g.encender();
  m.d.ponerModo("real");
  m.enlaces.length = m.salida.length = falsa.peticiones.length = 0;
  m.cambios = () => (falsa.cambios ?? []).map((c) => [c.origin_asset === ZEC_ASSET ? "sell" : "buy", Number(c.origin_asset === ZEC_ASSET ? deAtomico(c.amount, 8) : deAtomico(c.amount))]);
  m.pagos = () => falsa.retiradas.map((c) => deAtomico(c.amount_out ?? c.amount));
  m.pasos = () => falsa.peticiones.filter((p) => p.metodo === "POST" && /\/(swap|withdraw)$/.test(p.ruta) && !p.cuerpo?.dry).map((p) => p.ruta.split("/").at(-1));
  m.dicho = () => m.salida.join("\n");
  m.publico = () => JSON.parse(readFileSync(join(m.web, "defensa.json"), "utf8")).loans;
  return m;
}

test("«zec on»: one signature lets the agent change ZEC inside the balance, and nothing new can leave it", async () => {
  const m = await montar({ encendida: false });
  const antes = structuredClone(m.politica());
  await m.g.encender();
  assert.equal(m.enlaces.length, 1);
  const p = m.politica();
  assert.deepEqual([...p.actions].sort(), ["swap", "withdraw"]);
  assert.deepEqual([...p.assets].sort(), [USDC_BSC, ZEC_ASSET]);
  assert.deepEqual(p.destinations, antes.destinations, "the same sealed vaults and nobody else");
  assert.equal(p.limits.per_transaction[USDC_BSC], antes.limits.per_transaction[USDC_BSC]);
  // enough ZEC for the largest payment even if its price halves: 10 × 1.05 / (612.4 / 2)
  assert.equal(p.limits.per_transaction[ZEC_ASSET], "3429132");
  assert.equal(p.budget.daily_usd, "40", "a sale and the payment it is for both count: 20 and twice the largest payment");
  assert.equal(p.max_actions_per_hour, 20);
  assert.match(m.dicho(), /NEAR's rules don't say what a change may buy, nor at what price\. .* They could take none of it\./);
  // the phone words it from what it signs
  const r = await ctx.shieldReto.comprobar(await datosDeEnlace(m.enlaces[0]), null, []);
  assert.equal(r.ok, true, r.fallos.join(" "));
  assert.ok(r.politica.some((l) => /change money inside the confidential balance/i.test(l) && /not what it buys, nor at what price/.test(l)), r.politica.join("\n"));
  assert.ok(r.politica.some((l) => /At most 0\.03429132 ZEC at once/.test(l)));
  await assert.rejects(m.g.encender(), /already on/);
});

test("it stays on when the owner signs other rules, and it is what it was when it is turned off", async () => {
  const m = await montar({ encendida: false });
  const antes = structuredClone(m.politica());
  await m.g.encender();
  // more sealed vaults, and a whole new set of rules
  await m.d.resellar({ mercado: MERCADO, prestatario: PRESTATARIO, vaults: 2 });
  assert.ok(cambiaZec(m.politica()));
  assert.equal(m.politica().budget.daily_usd, "40");
  assert.equal(m.politica().limits.per_transaction[ZEC_ASSET], "3429132");
  await m.ag.cambiar({ destinos: m.politica().destinations.list.map((d) => d.address), presupuesto: "50", maximo: "12", porHora: 20, monedas: ["usdc"] });
  assert.ok(cambiaZec(m.politica()));
  assert.equal(m.politica().budget.daily_usd, "50");
  await m.g.apagar();
  assert.equal(cambiaZec(m.politica()), false);
  assert.deepEqual(m.politica().actions, antes.actions);
  assert.deepEqual(m.politica().assets, antes.assets);
  assert.equal(m.politica().budget.daily_usd, "20");
  assert.equal(m.ag.garantia(), null);
  assert.equal(m.politica().destinations.list.length, antes.destinations.list.length + 2);
});

test("signed, and the answer lost on its way: asked again, there is nothing more to sign", async () => {
  const m = await montar({ encendida: false });
  const firmar = m.ag.firmarPolitica.bind(m.ag);
  m.ag.firmarPolitica = async (...a) => { await firmar(...a); throw new Error("socket hang up"); };
  await assert.rejects(m.g.encender(), /hang up/);
  assert.equal(m.ag.garantia(), null);
  m.ag.firmarPolitica = firmar;
  await m.g.encender();
  assert.equal(m.enlaces.length, 1);
  assert.equal(m.ag.garantia().antes.diario, "20");
  assert.equal(m.ag.garantia().tope, "3429132");
});

test("the dollars reach: the rescue leaves at once, and ZEC is sold afterwards to have the next one ready", async () => {
  const m = await montar({ dolares: 3, zec: 1_200_000n });
  Object.assign(m.o, { decision: "defender", repago: 2 });
  await m.d.ciclo();
  assert.deepEqual(m.pasos(), ["withdraw"], "nothing is sold while the loan waits");
  assert.deepEqual(m.keeper.hechos, ["2"]);
  assert.equal(m.publico()[0].lastRescue.collateral, null);
  // a quiet pass: about 0.98 USDC left, and the next rescue may take 29.17 × (1 − 65/70) × 1.3
  Object.assign(m.o, { decision: "vigilar", deuda: 27.17 });
  m.t += 60_000;
  await m.d.ciclo();
  const [[lado, vendido]] = m.cambios();
  assert.equal(lado, "sell");
  const quiere = 27.17 * (1 - 65 / 70) * 1.3 * 1.1;
  assert.ok(Number(deAtomico(m.falsa.saldoUsdc)) >= quiere, `${deAtomico(m.falsa.saldoUsdc)} of ${quiere}`);
  assert.ok(vendido * 612.4 < quiere - 0.9 + 0.2, "what it takes and no more");
  assert.equal(leerVentas(m.datos)[0].para, "refill");
  // and it is not done again while the dollars are there
  m.t += 6 * 60_000;
  await m.d.ciclo();
  assert.equal(m.cambios().length, 1);
});

test("the dollars don't reach: ZEC is sold for the whole rescue, and the decision names the sale", async () => {
  const registro = new RegistroFalso();
  const m = await montar({ dolares: 3, zec: 2_000_000n, registro });
  Object.assign(m.o, { decision: "defender", repago: 6 });
  await m.d.ciclo();
  assert.deepEqual(m.pasos(), ["swap", "withdraw"]);
  assert.deepEqual(m.keeper.hechos, ["6"]);
  const v = leerVentas(m.datos)[0];
  assert.equal(v.estado, "done");
  assert.equal(v.entera, true);
  // what it brings covers the payment and its fee, and leaves the dollars there were for the next one
  assert.ok(BigInt(v.entra) >= wei(6.3) && BigInt(v.entra) < wei(6.6), v.por);
  assert.ok(m.falsa.saldoUsdc >= wei(3), "the dollars that were there are for the next one");
  assert.match(m.dicho(), /Invisible collateral: 0\.0\d+ ZEC sold for 6\.\d+ USDC, inside the confidential balance\. Nothing of it shows on BNB Chain\./);
  // the sale can be checked by anyone: the payment carries the hash of a decision that names it
  registro.publicar();
  const recibo = m.ag.recibo.bind(m.ag);
  const [{ fetch }] = [globalThis];
  globalThis.fetch = registro.fetch;
  try {
    m.ag.recibo = (op) => recibo(op, { clave: registro.clave, origen: registro.origen });
    assert.equal(await m.d.recogerRecibos(), 2);
    m.d.publicar(JSON.parse(readFileSync(join(m.datos, "defensa-estado.json"), "utf8")), "real");
    const u = m.publico()[0].lastRescue;
    assert.deepEqual({ ...u.collateral, at: null }, { asset: "ZEC", sold: deAtomico(v.pide.amount, 8), bought: deAtomico(v.entra), at: null, nearOperation: v.op, proof: `recibo-${v.op}.json` });
    const lee = (n) => JSON.parse(readFileSync(join(m.web, n), "utf8"));
    const pago = lee(u.proof), venta = lee(u.collateral.proof);
    const de = { clave: registro.clave, origen: registro.origen };
    const [vp, vv] = [await comprobarPrueba(pago, de), await comprobarPrueba(venta, de)];
    assert.equal(vp.terminos.reference, referenciaDe(pago.decision));
    const d = JSON.parse(pago.decision);
    assert.deepEqual({ ...d.sold, at: null }, { asset: "ZEC", amount: v.pide.amount, for: "USDC", got: v.entra, nearOperation: vv.id, at: null });
    assert.equal(vv.terminos.type, "swap");
    assert.equal(vv.terminos.confidential, true);
    assert.equal(vv.terminos.amount, d.sold.amount);
    assert.ok(vv.hoja < vp.hoja, "the sale came first");
    // and so does the visitor's browser
    const pasos = ctx.shieldComprobar.revisarVenta(u, vv, vp, pago.decision);
    assert.ok(pasos.every((p) => p.ok === true), JSON.stringify(pasos));
    assert.match(pasos.map((p) => p.detalle).join(" "), /0\.0\d+ ZEC .*6\.\d+ USDC/);
    // another sale, or one that came later, doesn't pass
    assert.equal(ctx.shieldComprobar.revisarVenta(u, { ...vv, id: "op_other" }, vp, pago.decision).every((p) => p.ok), false);
    assert.equal(ctx.shieldComprobar.revisarVenta(u, { ...vv, hoja: vp.hoja + 1n }, vp, pago.decision).every((p) => p.ok), false);
  } finally {
    globalThis.fetch = fetch;
  }
});

test("a rescue over the limit of each payment, with too few dollars: ZEC is sold for what one payment takes, and the rest goes next", async () => {
  // 12 USDC due, and a signed limit of 10
  const m = await montar({ dolares: 3.92, zec: 2_600_000n });
  Object.assign(m.o, { decision: "defender", deuda: 42.1, repago: 12.07 });
  const e = Object.values(await m.d.ciclo())[0];
  assert.equal(e.error, null);
  assert.deepEqual([m.pagos(), m.pasos()], [["9.8"], ["swap", "withdraw"]]);
  assert.deepEqual([e.ultima.luego, e.ultima.corto], ["2.27", null]);
  const v = leerVentas(m.datos).at(-1);
  assert.deepEqual([v.entera, v.contada], [true, true]);
  assert.equal(JSON.parse(e.ultima.decision).pay, wei(9.8).toString());
  assert.equal(m.publico().at(-1).lastRescue.collateral.nearOperation, v.op, "and it is told with the rescue that it paid for");
  // the rest, a minute later, with the dollars that are left
  Object.assign(m.o, { deuda: 32.3, repago: 2.27 });
  m.t += 60_000;
  await m.d.ciclo();
  assert.deepEqual(m.pagos(), ["9.8", "2.27"]);
});

test("neither reaches: all the ZEC is sold, the loan takes what there is, and nothing is told of the sale", async () => {
  const m = await montar({ dolares: 1.5, zec: 300_000n });
  Object.assign(m.o, { decision: "defender", repago: 6 });
  await m.d.ciclo();
  assert.deepEqual(m.pasos(), ["swap", "withdraw"]);
  assert.equal(m.falsa.saldoZec, 0n);
  // 1.5 and some 1.83: what fits, less the fee and the 1 % of room, in whole cents
  assert.ok(Number(m.keeper.hechos[0]) > 3.2 && Number(m.keeper.hechos[0]) < 3.35, m.keeper.hechos[0]);
  const u = JSON.parse(readFileSync(join(m.datos, "defensa-estado.json"), "utf8"))[`${MERCADO}:${PRESTATARIO}`].ultima;
  assert.equal(u.venta, null, "it would say how little there was");
  assert.equal(JSON.parse(u.decision).sold, undefined);
  assert.ok(Number(u.corto) > 2.6);
});

test("the last two dollars don't come from the ZEC if it is off: everything is as it was", async () => {
  const m = await montar({ dolares: 1.5, zec: 2_000_000n, encendida: false });
  Object.assign(m.o, { decision: "defender", repago: 6 });
  await m.d.ciclo();
  assert.deepEqual(m.pasos(), ["withdraw"]);
  assert.equal(m.falsa.saldoZec, 2_000_000n);
  assert.match(m.dicho(), /the reserve holds less than this rescue needs/);
});

test("a bad price: a rescue takes up to 15 % worse than NEAR's, and everything else 4 %", async () => {
  const m = await montar({ dolares: 3, zec: 3_000_000n });
  Object.assign(m.o, { decision: "defender", repago: 6 });
  m.falsa.cambioPorMil = 880n;
  await m.d.ciclo();
  assert.deepEqual(m.keeper.hechos, ["6"]);
  assert.equal(leerVentas(m.datos)[0].peor, 12);
  // worse than that: nothing is sold, and the dollars there are go as far as they can
  m.falsa.cambioPorMil = 800n;
  m.falsa.saldoUsdc = wei(2);
  m.t += 11 * 60_000;
  await m.d.ciclo();
  assert.equal(m.cambios().length, 1);
  assert.match(m.dicho(), /could not be sold for this rescue: the price is 20\.0 % worse than NEAR's own \(at most 15 % is taken\)/);
  assert.ok(Number(m.keeper.hechos[1]) > 1.9 && Number(m.keeper.hechos[1]) < 2);
  // a quiet pass doesn't take a bad price either, and waits an hour before looking again
  Object.assign(m.o, { decision: "vigilar" });
  m.falsa.cambioPorMil = 940n;
  m.t += 60_000;
  await m.d.ciclo();
  assert.equal(m.cambios().length, 1);
  assert.match(m.dicho(), /The next rescue isn't in dollars yet: no ZEC could be sold for it now \(the price is 6\.0 % worse/);
  const dichos = m.salida.length;
  m.t += 6 * 60_000;
  await m.d.ciclo();
  assert.equal(m.salida.length, dichos, "it says it once");
});

test("the price moves between the trial and the sale: nothing is sold at that one, and the next one takes it", async () => {
  const m = await montar({ dolares: 0, zec: 3_000_000n });
  Object.assign(m.o, { decision: "defender", repago: 6 });
  m.falsa.salto = [960n];
  await m.d.ciclo();
  assert.deepEqual(m.pasos(), ["swap", "swap", "withdraw"]);
  assert.equal(m.cambios().length, 1);
  assert.deepEqual(leerVentas(m.datos).map((v) => v.estado), ["failed", "done"]);
  assert.deepEqual(m.keeper.hechos, ["6"]);
});

test("NEAR's answer lost on its way: the next pass asks for the same sale, and nothing is sold twice", async () => {
  const m = await montar({ dolares: 0, zec: 3_000_000n });
  Object.assign(m.o, { decision: "defender", repago: 6 });
  m.falsa.corta = "/swap";
  await m.d.ciclo();
  assert.deepEqual(m.keeper.hechos, []);
  assert.match(m.dicho(), /still being sold/);
  assert.equal(leerVentas(m.datos)[0].estado, "asking");
  m.t += 60_000;
  await m.d.ciclo();
  assert.equal(m.falsa.cambios.length, 1, "sold once");
  assert.deepEqual(m.keeper.hechos, ["6"]);
  const u = m.publico()[0].lastRescue;
  assert.ok(u.collateral?.nearOperation, "and its rescue still says which sale paid for it");
});

test("a sale that NEAR takes long to finish: the rescue waits for it a minute at a time, and it doesn't hold it for ever", async () => {
  const m = await montar({ dolares: 0, zec: 4_000_000n });
  m.ag.esperar = async (id) => m.api.getStatus(id);
  Object.assign(m.o, { decision: "defender", repago: 6 });
  m.falsa.lento = true;
  await m.d.ciclo();
  assert.match(m.dicho(), /still being sold/);
  // it ends, and the next pass pays the whole rescue with it
  m.t += 60_000;
  for (const op of m.falsa.ops.values()) if (op.tipo === "swap") op.status = "SUCCESS";
  m.falsa.lento = false;
  await m.d.ciclo();
  assert.equal(m.falsa.cambios.length, 1);
  assert.deepEqual(m.keeper.hechos, ["6"]);
  // one that never ends: after five minutes another one is made, and the stuck one stays written down
  m.falsa.lento = true;
  m.falsa.saldoUsdc = 0n;
  m.t += 11 * 60_000;
  await m.d.ciclo();
  assert.equal(m.falsa.cambios.length, 2);
  m.falsa.lento = false;
  for (let i = 0; i < 6; i++) {
    m.t += 60_000;
    m.falsa.saldoUsdc = 0n; // the simulator hands over the dollars at once; here they never came
    await m.d.ciclo();
    if (m.keeper.hechos.length > 1) break;
  }
  assert.equal(m.falsa.cambios.length, 3);
  assert.deepEqual(m.keeper.hechos, ["6", "6"]);
  assert.ok(leerVentas(m.datos).some((v) => v.estado === "stuck"));
});

test("the sale went through and the payment didn't: the next pass pays with it, sells nothing more and tells of it", async () => {
  const m = await montar({ dolares: 0, zec: 3_000_000n });
  Object.assign(m.o, { decision: "defender", repago: 6 });
  const esperar = m.keeper.saldoEn;
  const pagar = m.ag.defender.bind(m.ag);
  let n = 0;
  m.ag.defender = async (x) => { if (++n === 2) throw new Error("the node is down"); return pagar(x); };
  await m.d.ciclo();
  assert.deepEqual(m.keeper.hechos, []);
  assert.equal(m.falsa.cambios.length, 1);
  m.t += 60_000;
  await m.d.ciclo();
  assert.equal(m.falsa.cambios.length, 1);
  assert.deepEqual(m.keeper.hechos, ["6"]);
  assert.equal(m.publico()[0].lastRescue.collateral.nearOperation, leerVentas(m.datos)[0].op);
  // the next rescue is not told with it again
  m.t += 11 * 60_000;
  m.falsa.saldoUsdc = wei(9);
  await m.d.ciclo();
  assert.equal(m.publico()[1].lastRescue.collateral, null);
  assert.equal(typeof esperar, "function");
});

test("a guest's rescue is paid with dollars only, and the ZEC counts for what the loan keeps", async () => {
  const m = await montar({ dolares: 4, zec: 0n });
  const x = m.d.prestamos()[0];
  const e = { plan: { decision: "vigilar", margen: "14.17", moneda: "USDC", deuda: "29.17", disparo: 70, objetivo: 65 } };
  const admite = (usdc, cuenta) => m.d.admiteInvitado(x, e, "0.25", { disponible: { usdc: String(usdc) }, zec: cuenta === null ? null : { cuenta } });
  assert.equal(admite(4, null), false, "without ZEC, the last five dollars are the loan's");
  assert.equal(admite(5.25, null), true);
  assert.equal(admite(4, 5), true, "with ZEC behind, only what the next rescue takes");
  assert.equal(admite(2.9, 5), false, `the next rescue stays in dollars: ${proximoRescate(e.plan)}`);
  assert.equal(admite(4, 0.5), false, "and a little ZEC is not enough to touch the rest");
});

test("today's budget: what is left of it is for a rescue, not for having the next one ready", async () => {
  const m = await montar({ dolares: 0.5, zec: 2_000_000n });
  m.gastar(36.5);
  await m.d.ciclo();
  assert.equal(m.cambios().length, 0);
  assert.match(m.dicho(), /today's budget is kept for it/);
  m.gastar(0);
  m.t += 61 * 60_000;
  await m.d.ciclo();
  assert.equal(m.cambios().length, 1);
});

test("two processes at once: one sells and the other finds it done", async () => {
  const m = await montar({ dolares: 0, zec: 3_000_000n });
  const otro = new Garantia({ ag: m.ag, datos: m.datos, ahora: () => m.t, pausaMs: 5 });
  const [a, b] = await Promise.all([m.g.vender({ necesita: wei(6), m: { clave: "usdc", asset: USDC_BSC, simbolo: "USDC", decimales: 18 } }), otro.vender({ necesita: wei(6), m: { clave: "usdc", asset: USDC_BSC, simbolo: "USDC", decimales: 18 } })]);
  assert.equal(m.falsa.cambios.length, 1);
  assert.deepEqual([a, b].map((r) => Boolean(r.venta)).sort(), [false, true]);
  assert.ok(!existsSync(join(m.datos, "venta.lock")));
  // one left behind by a process that died is not for ever
  writeFileSync(join(m.datos, "venta.lock"), "");
  const { utimesSync } = await import("node:fs");
  utimesSync(join(m.datos, "venta.lock"), new Date(0), new Date(0));
  assert.ok((await m.g.vender({ necesita: wei(9), m: { clave: "usdc", asset: USDC_BSC, simbolo: "USDC", decimales: 18 } })).venta);
});

test("the owner's orders: how it is, turning dollars into ZEC and back, and off with ZEC still inside", async () => {
  const m = await montar({ dolares: 15 });
  const orden = async (...args) => { m.salida.length = 0; const c = await main(args, { io: m.io, api: m.api }); return [c, m.dicho()]; };
  process.env.SHIELD_AGENTE_DATOS = m.datos;
  process.env.SHIELD_WEB_DATOS = m.web;
  try {
    await m.d.ciclo();
    let [c, t] = await orden("zec");
    assert.match(t, /on since 2026-12-29\. There is no ZEC in it yet: «deposit --from zec --keep»/);
    assert.match(t, /In dollars: 0 USDT and 15 USDC\. The next rescue would take some 2\.71, and it always waits in dollars\./);
    [c, t] = await orden("zec", "buy", "--amount", "10");
    assert.equal(c, 0);
    assert.match(t, /Done, inside the confidential balance: 10 USDC for 0\.0162\d+ ZEC, 0\.3 % under NEAR's price · operation op_/);
    await assert.rejects(orden("zec", "buy", "--amount", "4"), /that would leave 1\.00 USDC, and the next rescue should wait in dollars: it takes some 2\.71\. At most 2\.29 can go into ZEC now/);
    [, t] = await orden("zec");
    assert.match(t, /0\.0162\d+ ZEC, some 9\.97 USD at 612\.40 each\. Shield counts on half of that, 4\.98/);
    [, t] = await orden("balance");
    assert.match(t, /And in ZEC, your invisible collateral: 0\.0162\d+ ZEC, about 9\.97 USD/);
    [, t] = await orden("zec", "sell", "--amount", "3");
    assert.match(t, /Done, .* ZEC for 3\.0\d* USDC/);
    assert.ok(m.falsa.saldoUsdc >= wei(8));
    // off: it offers to sell what is left first
    m.respuestas.push("sell");
    [, t] = await orden("zec", "off");
    assert.match(t, /Once this is off, the agent can neither sell them nor send them anywhere/);
    assert.equal(m.falsa.saldoZec, 0n);
    assert.equal(cambiaZec(m.politica()), false);
    [, t] = await orden("zec");
    assert.match(t, /The invisible collateral is off: your reserve waits in dollars\./);
    await assert.rejects(orden("zec", "buy", "--amount", "2"), /not on: «zec on»/);
    await assert.rejects(orden("zec", "fly"), /zec on, zec off, zec buy, zec sell/);
  } finally {
    delete process.env.SHIELD_AGENTE_DATOS;
    delete process.env.SHIELD_WEB_DATOS;
  }
});

test("a top-up in ZEC that stays in ZEC: only once the rules can sell it, and its page says so", async () => {
  const m = await montar({ encendida: false });
  await assert.rejects(m.ag.deposito({ origen: "zec", guardar: true }), /«zec on» first/);
  await m.g.encender();
  await assert.rejects(m.ag.deposito({ origen: "usdc", red: "base", guardar: true }), /only ZEC from Zcash/);
  m.salida.length = 0;
  const r = await m.ag.deposito({ origen: "zec", cantidad: "0.012", guardar: true });
  const pide = m.falsa.peticiones.filter((p) => p.ruta.endsWith("/deposit")).at(-1).cuerpo;
  assert.deepEqual(pide, { origin_asset: ZEC_ASSET, amount: "1200000" }, "with no other currency to land as");
  assert.match(m.dicho(), /It stays in ZEC in the agent's confidential balance, as your loan's invisible collateral/);
  m.falsa.abonar(r.correlation_id, { recibido: "1200000" });
  m.falsa.ops.get(r.correlation_id).detalles.deposited_amount = "1200000";
  await m.d.revisarDepositos();
  const [d] = leerDepositos(join(m.datos, "depositos.json"));
  assert.equal(d.llega, "ZEC");
  assert.equal(d.recibido, "0.012");
  assert.equal(d.abonado, "0.012", "what arrives is what there is");
  const v = vistaDePagina(d);
  assert.deepEqual([v.lands, v.step, v.credited], ["ZEC", "credited", "0.012"]);
  assert.match(m.dicho(), /Top-up: 0\.012 ZEC arrived and stays in ZEC, in the confidential reserve\./);
});

test("the ZEC goes back to its owner as it came, with nothing to change on the way", async () => {
  const m = await montar({ dolares: 3, zec: 2_000_000n });
  const antes = structuredClone(m.politica());
  process.env.SHIELD_AGENTE_DATOS = m.datos;
  try {
    await main(["cash-out", "--to", U1, "--amount", "0.01", "--asset", "zec"], { io: m.io, api: m.api, recarga: () => ({ tantear: async () => { throw new Error("nobody asks"); } }) });
  } finally {
    delete process.env.SHIELD_AGENTE_DATOS;
  }
  assert.equal(m.falsa.cambios, undefined);
  assert.deepEqual(m.falsa.retiradas.map((c) => [c.asset, c.chain, c.recipient, c.amount]), [[ZEC_ASSET, "zec", U1, "1000000"]]);
  assert.equal(m.falsa.saldoZec, 1_000_000n);
  assert.equal(m.enlaces.length, 2);
  const juego = (p) => ({ ...p, actions: [...p.actions].sort(), assets: [...p.assets].sort() });
  assert.deepEqual(juego(m.politica()), juego(antes), "the rules are what they were, with the invisible collateral on");
  assert.match(m.dicho(), /The reserve keeps 0\.01 ZEC\. And 0 USDT and 3 USDC, which is what the next rescue is paid with\./);
});

test("dollars sent to Zcash with the invisible collateral on: only they are changed, and the kept ZEC stays", async () => {
  const m = await montar({ dolares: 8, zec: 2_000_000n });
  const antes = structuredClone(m.politica());
  process.env.SHIELD_AGENTE_DATOS = m.datos;
  try {
    await main(["cash-out", "--to", U1, "--amount", "5"], { io: m.io, api: m.api, recarga: () => ({ tantear: async (x) => (x.cantidad * 997n) / 6_124_000n / 1_000_000_000n - 47_000n }) });
  } finally {
    delete process.env.SHIELD_AGENTE_DATOS;
  }
  assert.deepEqual(m.cambios().map(([l, x]) => [l, x]), [["buy", 5]]);
  assert.equal(m.falsa.saldoZec, 2_000_000n);
  const juego = (p) => ({ ...p, actions: [...p.actions].sort(), assets: [...p.assets].sort() });
  assert.deepEqual(juego(m.politica()), juego(antes));
});

test("the panel, the auditor and the alerts count half of the ZEC, and see what nobody should have put there", async () => {
  const m = await montar({ dolares: 1, zec: 2_000_000n });
  m.falsa.otros = [["nep141:junk.near", "JUNK", 5n * E18]];
  const s = await m.d.leerSaldos({ yaMismo: true });
  assert.equal(s.zec.cantidad, "0.02");
  assert.equal(s.zec.valor.toFixed(2), "12.25");
  assert.equal(s.zec.cuenta.toFixed(2), "6.12");
  assert.deepEqual(s.otros, ["JUNK"]);
  // what a top-up from another network or a change can leave isn't strange, and «balance» says what it is
  const deBase = "nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near";
  m.falsa.otros = [[deBase, "USDC", 17_250n, 6, 1], ["nep245:v2_1.omni.hot.tg:56_junk", "USDC", 2n * E18, 18, 1], ["nep141:wrap.near", "wNEAR", E18 / 10n, 18, 3.2]];
  assert.deepEqual((await m.d.leerSaldos({ yaMismo: true })).otros, []);
  await m.ag.saldo();
  const dicho = m.salida.slice(-3);
  assert.equal(dicho[0], `And 0.01725 USDC of Base's (${deBase}), left over from a top-up or a change. It is yours, and Shield doesn't pay with it.`);
  assert.match(dicho[1], /^And 2 USDC of BNB Chain's /);
  assert.match(dicho[2], /^And 0\.1 wNEAR, about 0\.32 USD /);
  m.falsa.otros = [["nep141:junk.near", "JUNK", 5n * E18, 18, 0.5]];
  assert.deepEqual((await m.d.leerSaldos({ yaMismo: true })).otros, ["JUNK"], "over a dollar, it is");
  const saldos = { ...s, consultado: new Date(m.t).toISOString() };
  const base = { version: "0", modo: "real", ahora: m.t, prestamos: m.d.prestamos(), estado: {}, saldos };
  const p = datosPanel(base);
  assert.equal(p.saldos.zec.cantidad, "0.02");
  assert.ok(p.avisos.some((a) => /JUNK/.test(a.texto)));
  assert.equal(datosAuditor({ ...base, acceso: {} }).reserva.rango_usd.desde, 0, "1 dollar and 6.12: under ten");
  assert.equal(datosAuditor({ ...base, saldos: { ...saldos, disponible: { usdt: "0", usdc: "5" } }, acceso: {} }).reserva.rango_usd.desde, 10);
  // the reserve is not low while the ZEC covers the next rescue
  const estado = { [`${MERCADO}:${PRESTATARIO}`]: { plan: { moneda: "USDC" }, leido: new Date(m.t).toISOString(), ultima: { tx_rescate: "0x1", que: "rescue", pagado: "2.1", repagado: "2.1", deuda_antes: "29", deuda_despues: "27", moneda: "USDC" } } };
  const de = (mas, visto) => alertasDe({ prestamos: m.d.prestamos(), estado, saldos: { ...s, otros: [], ...mas }, vivo: true, ahora: m.t, visto });
  const { visto } = de({}, null);
  assert.deepEqual(de({}, visto).mensajes, []);
  assert.match(de({ zec: null }, visto).mensajes[0].titulo, /running low/);
  assert.match(de({ otros: ["JUNK"] }, visto).mensajes[0].texto, /JUNK/);
  // and a rescue that sold some says how much
  estado[`${MERCADO}:${PRESTATARIO}`].ultima = { tx_rescate: "0x2", que: "rescue", pagado: "2.1", repagado: "2.1", deuda_antes: "29", deuda_despues: "27", moneda: "USDC", venta: { vendido: "0.00351", comprado: "2.14" } };
  assert.match(de({}, visto).mensajes[0].texto, /It sold 0\.0035 of your ZEC for it\. No shares sold\./);
});

test("NEAR gives no price with the balance: it is taken from its public list, and without any nothing is sold", async () => {
  const m = await montar({ dolares: 0, zec: 3_000_000n });
  m.falsa.sinPrecios = true;
  Object.assign(m.o, { decision: "defender", repago: 6 });
  await m.d.ciclo();
  assert.deepEqual(m.keeper.hechos, ["6"]);
  m.api.getTokens = async () => [];
  assert.match((await m.g.vender({ necesita: wei(9), m: { clave: "usdc", asset: USDC_BSC, simbolo: "USDC", decimales: 18 } })).motivo, /no price for ZEC/);
  assert.equal(USDT_BSC.startsWith("nep141:"), true);
});
