// The desk that lends visitors real money (mesa.mjs): who gets in, what they are told, and the agent's half against a
// chain that is played here. contracts/scripts/integracion-mesa.mjs does the same with the real contracts.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { Interface, getAddress, keccak256, toBeHex } from "ethers";
import { Agente } from "../src/agente.mjs";
import { ORIGEN, USDC_BSC } from "../src/config.mjs";
import { Defensa } from "../src/defensa.mjs";
import { deVisitante, estadoEnclave } from "../src/enclave.mjs";
import { MESA } from "../src/keeper.mjs";
import { ACCIONES_MESA, REGLAS_MESA, enEspera, guardarMesa, leerCuentas, leerMesa, porPrueba, vaultsDeMesa, visita, visitas } from "../src/mesa.mjs";
import { destinosDe } from "../src/politica.mjs";
import { indiceWeb } from "../src/traslado.mjs";
import { ApiFalsa, Autenticador, firmarEnlace, registrar } from "./falso.mjs";

const E18 = 10n ** 18n;
const USDC = "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d";
const DUENO = getAddress("0x" + "d0".repeat(20));
const DESK = getAddress("0x" + "de".repeat(20));
const quien = (n) => getAddress(toBeHex(0xabc000n + BigInt(n), 20));
const iMesa = new Interface(MESA.abi);
const LLTV = { TSLAB: 75, NVDAB: 75, GOOGLB: 70, METAB: 70, SPYB: 85, QQQB: 75, CRCLB: 60, SPCXB: 50 };
/** What `trial deploy` leaves written down. */
const deMesa = () => ({ mesa: DESK, acciones: ACCIONES_MESA.map((a) => ({ ...a, oraculo: quien(1), irm: quien(2), lltv: String(BigInt(LLTV[a.simbolo]) * 10n ** 16n) })), moneda: "usdc", dueno: DUENO, minutos: 30, abierta: false });

/** The agent with a desk that has `dinero` dollars in it, and every loan where the test puts it. */
async function montar({ dinero = 80, reserva = 20n, presupuesto = "20" } = {}) {
  const falsa = new ApiFalsa({});
  falsa.saldoUsdc = reserva * E18;
  const llave = new Autenticador(), salida = [];
  const io = { decir: (t) => salida.push(String(t)), preguntar: async () => { const e = [...salida].reverse().find((l) => l.startsWith(`${ORIGEN}/dueno.html#`)); return e.endsWith("#registro") ? registrar(llave) : firmarEnlace(e, llave); } };
  const datos = mkdtempSync(join(tmpdir(), "shield-mesa-")), web = mkdtempSync(join(tmpdir(), "shield-mesa-web-"));
  // what the chain says, as the test leaves it
  const c = { abiertas: ACCIONES_MESA.map(() => 0), dinero, cuentas: new Map(), llamadas: [], falla: null, sinPrestar: new Set(), sinPrecio: new Set(), leido: 0, preguntas: 0, host: quien(999), t: Date.now() };
  const deMercado = (id) => ACCIONES_MESA.find((a) => a.mercado === id);
  const plan = (args) => {
    const de = (k) => args[args.indexOf(k) + 1], x = c.cuentas.get(de("--prestatario").toLowerCase()), a = deMercado(de("--mercado")), L = LLTV[a.simbolo], l = x?.ltv ?? 0, va = l >= L - 2.5;
    c.args = args;
    assert.equal(x.accion, a.simbolo);
    return { bloque: 1, prestado: { token: USDC, simbolo: "USDC" }, colateral: { simbolo: a.simbolo }, accion_abierta: true, deuda: "18.5", deuda_raw: (185n * E18 / 10n).toString(), prestamo_minimo_raw: (15n * E18).toString(), ltv_pct: l, ltv_previsto_pct: l, caida_pct: 0, disparo_pct: L - 2.5, objetivo_pct: L - 5, lltv_pct: L, decision: va ? "defender" : "esperar", repago: "1.05", repago_raw: (105n * E18 / 100n).toString(), broker: null, senal: null };
  };
  const ag = new Agente({ api: createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch }), io, datos, shield: "/no/existe", ejecutar: async (b, args) => ({ stdout: JSON.stringify(plan(args)) }), esperaMaxMs: 2000, tee: true });
  await ag.registrarDueno();
  await ag.crear({ destinos: ["0x" + "11".repeat(20)], presupuesto, maximo: "10", porHora: 6, monedas: ["usdc"] });
  const saldos = new Map(), recibo = (nombre, args) => ({ logs: [{ address: DESK, ...iMesa.encodeEventLog(nombre, args) }] });
  const keeper = {
    moolah: quien(5), direccion: () => c.host, anteriores: () => [], cartera: () => null, contratos: () => ({ fabrica: "0x" + "fa".repeat(20), fabrica_version: 2 }),
    enviadas: 0,
    leerTurno: async () => (c.leido++, { direccion: c.host, enviadas: keeper.enviadas, numero: 3 + keeper.enviadas, precio: 50_000_000n }),
    enviarRapido: async (contrato, metodo, args, { alFirmar, turno, ...o }) => { keeper.enviadas++; c.turno = turno; alFirmar(`0xf8${turno.numero}`); await c.alFirmar?.(); return keeper.enviarYa(contrato, metodo, args, o); },
    desplegarMesa: async (x) => { c.desplegada = x; return { mesa: DESK, tx: "0x" + "aa".repeat(32), bloque: 5, gas: 1n }; },
    direccionSellada: async ({ sello }) => getAddress("0x" + keccak256(sello).slice(-40)),
    saldoEn: async (v) => saldos.get(v.toLowerCase()) ?? 0n,
    esperarSaldoEn: async (v, token, m) => { saldos.set(v.toLowerCase(), m); return m; },
    crearYDefender: async (x) => { c.llamadas.push(["defend", x.prestatario]); const v = await keeper.direccionSellada(x); saldos.delete(v.toLowerCase()); c.cuentas.get(x.prestatario.toLowerCase()).ltv = 70; return { tx: "0x" + "ef".repeat(32), ruta: "private", bloque: 7, vault: v, creada: true, repagado: x.maximo, deudaAntes: 185n * E18 / 10n, deudaDespues: 185n * E18 / 10n - x.maximo }; },
    enviarYa: async (contrato, metodo, args, { value = 0n } = {}) => {
      c.llamadas.push([metodo, contrato.target ?? null, ...args.map(String), value]);
      if (c.falla) throw new Error(c.falla);
      if (metodo === "open") {
        const [quienes, i] = args, n = c.abiertas[i]++, a = cuentaDe(i, n), prestado = Number(ACCIONES_MESA[i].cantidad);
        c.dinero -= prestado;
        assert.ok(c.dinero >= 0, "the desk lends what it has");
        c.cuentas.set(a.toLowerCase(), { n, accion: ACCIONES_MESA[i].simbolo, prestado, ltv: 0, plazo: Math.floor(c.t / 1000) + 1800 });
        return { hash: "0x" + "01".repeat(32), r: recibo("Opened", [i, n, quienes, a, Math.floor(c.t / 1000) + 1800]) };
      }
      if (metodo === "finish") { c.acaba(contrato.target); return { hash: "0x" + "02".repeat(32), r: { logs: [] } }; }
      return { hash: "0x" + "03".repeat(32), r: { logs: [] } };
    },
  };
  const cuentaDe = (i, n) => quien(5000 + 100 * i + n);
  /** An account closes, by whoever: its money goes back to the desk. */
  c.acaba = (a) => { const x = c.cuentas.get(a.toLowerCase()); if (!x.fin) c.dinero += x.prestado; x.fin = true; };
  const d = new Defensa({ agente: ag, keeper, datos, web, ahora: () => c.t });
  d.mesa.contrato = () => ({ target: DESK, interface: iMesa });
  const responde = (to, i, f, a = []) => {
    const x = c.cuentas.get(String(to).toLowerCase()), deCuenta = (k) => c.cuentas.get(String(k).toLowerCase());
    switch (f) {
      case "opened": return [BigInt(c.abiertas[a[0]])];
      case "accountAt": return [cuentaDe(...a)];
      case "balanceOf": return [String(to) === USDC ? BigInt(c.dinero) * E18 : 0n];
      case "host": return [c.host];
      case "getEthBalance": return [c.gas ?? E18];
      case "TIME": return [1800n];
      case "finished": return x ? [Boolean(x.fin)] : null;
      case "deadline": return x ? [BigInt(x.plazo)] : null;
      case "idToMarketParams": { const y = deMercado(a[0]); return [USDC, y.token, quien(1), quien(2), BigInt(LLTV[y.simbolo]) * 10n ** 16n]; }
      case "getPrice": return c.sinPrecio.has(ACCIONES_MESA.find((y) => y.token === a[0][1]).simbolo) ? null : [400n * 10n ** 36n];
      case "market": return { totalSupplyAssets: 10n ** 6n * E18 + (c.sinPrestar.has(deMercado(a[0]).simbolo) ? 17n : 1000n) * E18, totalBorrowAssets: 10n ** 6n * E18, totalBorrowShares: 10n ** 12n * E18 };
      // 0.0625 shares are worth 25: the debt is what makes the loan-to-value of the test
      case "position": return { collateral: E18 / 16n, borrowShares: BigInt(Math.round((deCuenta(a[1])?.ltv ?? 0) * 100)) * 25n * E18 * 100n };
      default: throw new Error(f);
    }
  };
  d.mesa.leerVarias = async (l) => (c.preguntas++, l.map(([to, i, f, a]) => responde(to, i, f, a)));
  d.ponerModo("real");
  const pedir = (m) => deVisitante({ datos, m, ahora: c.t });
  return { falsa, ag, d, mesa: d.mesa, datos, web, salida, c, cuentaDe, pedir, pasa: (ms) => { c.t += ms; }, politica: () => [...falsa.agentes.values()][0].politica };
}
/** The desk, made and open, for several at once unless the test says otherwise. */
async function abierta(o = {}) {
  const m = await montar(o);
  guardarMesa(m.datos, deMesa());
  await m.mesa.abrirMesa({ vaults: 5, aLaVez: 9, ...o });
  await m.mesa.revisarSitio();
  return m;
}
/** One who comes in and has the account open. */
async function dentro(m, n, share = "TSLAB") {
  const { trial } = m.pedir({ to: quien(n), share });
  assert.equal(await m.mesa.atender(), true);
  return visita(m.datos, trial.id);
}
/** What each share answers: {TSLAB: null, NVDAB: "closed"…}. */
const porAccion = (s) => Object.fromEntries(s.shares.map((a) => [a.symbol, a.reason]));
const todasCon = (r) => Object.fromEntries(ACCIONES_MESA.map((a) => [a.simbolo, r]));

test("opening the desk: one signature for the vaults of the accounts to come, of every share, and no more limits than it needs", async () => {
  const m = await abierta();
  const lista = leerCuentas(m.datos);
  assert.equal(lista.length, 40);
  assert.deepEqual(lista.slice(3, 7).map((x) => [x.accion, x.n, x.prestatario, x.mercado, x.estado]), [[0, 3], [0, 4], [1, 0], [1, 1]].map(([i, n]) => [ACCIONES_MESA[i].simbolo, n, m.cuentaDe(i, n), ACCIONES_MESA[i].mercado, "armado"]));
  assert.equal(new Set(lista.map((x) => x.vault)).size, 40);
  assert.deepEqual(lista.map((x) => [x.caida, x.disparo, x.objetivo, x.dueno]), lista.map(() => [REGLAS_MESA.caida, REGLAS_MESA.disparo, REGLAS_MESA.objetivo, DUENO]));
  const p = m.politica();
  assert.deepEqual(destinosDe(p).sort(), lista.map((x) => x.vault.toLowerCase()).sort());
  assert.deepEqual([p.budget.daily_usd, p.max_actions_per_hour], ["40", 20]);
  const enlaces = () => m.salida.filter((l) => l.startsWith(`${ORIGEN}/dueno.html#`)).length, firmas = enlaces();
  assert.equal(firmas, 3, "one to register, one to make the agent, and one for all the vaults");
  // with enough ready, there is nothing to sign
  assert.deepEqual(await m.mesa.abrirMesa({ vaults: 5 }), { nuevas: 0, listas: 40 });
  assert.equal(enlaces(), firmas);
  // more than fit in one signature take two
  assert.deepEqual(await m.mesa.abrirMesa({ vaults: 11 }), { nuevas: 48, listas: 88 });
  assert.equal(enlaces(), firmas + 2);
  assert.ok(leerCuentas(m.datos).every((x) => x.estado === "armado"));
  // a larger budget than that is left as it was
  const rico = await abierta({ presupuesto: 40 });
  assert.equal(rico.politica().budget.daily_usd, "40");
  assert.equal(visitas(m.datos).length, 0);
});

test("the owner sees what is at the desk, from before it opens, and nobody else does", async () => {
  const m = await montar({ dinero: 0 }), suyo = () => { const x = estadoEnclave({ datos: m.datos, servicio: { hijo: null, falta: () => [], lineas: [] } }).mesa; return x && [x.abierta, x.dinero, x.basta]; };
  assert.equal(suyo(), null);
  guardarMesa(m.datos, deMesa());
  assert.deepEqual(suyo(), [false, null, 26], "made, and not looked at yet");
  await m.mesa.revisarSitio();
  assert.deepEqual(suyo(), [false, 0, 26]);
  m.c.dinero = 26;
  await m.mesa.revisarSitio();
  assert.deepEqual(suyo(), [false, 26, 26]);
  // a node that doesn't answer leaves what was known
  const leer = m.mesa.leerVarias;
  m.mesa.leerVarias = async () => { throw new Error("no answer"); };
  await m.mesa.revisarSitio();
  assert.deepEqual(suyo(), [false, 26, 26]);
  m.mesa.leerVarias = leer;
  assert.deepEqual([m.pedir({}).open, m.pedir({}).reason, JSON.stringify(m.pedir({})).includes("dinero")], [false, "closed", false]);
  await m.mesa.abrirMesa({ vaults: 1 });
  await m.mesa.revisarSitio();
  assert.deepEqual(suyo(), [true, 26, 26]);
  await dentro(m, 1);
  assert.deepEqual([suyo(), m.pedir({}).reason], [[true, 1, 26], "full"]);
});

test("whoever is new here gets nothing out of the door: reasons, limits, and no word about the reserve", async () => {
  const m = await montar();
  assert.deepEqual(m.pedir({}), { open: false, reason: "closed", wait: 0 });
  guardarMesa(m.datos, deMesa());
  assert.equal(m.pedir({ to: quien(1), share: "TSLAB" }).open, false);
  assert.deepEqual(porAccion(m.pedir({})), todasCon("closed"));
  await m.mesa.abrirMesa({ vaults: 5, porHora: 2, aLaVez: 9 });
  // the defense hasn't looked yet
  assert.equal(m.pedir({}).reason, "closed");
  await m.mesa.revisarSitio();
  const { shares, ...s } = m.pedir({});
  assert.deepEqual(s, { open: true, reason: null, wait: 0, tried: 0, minutes: 30, each: 1, desk: DESK });
  assert.deepEqual(shares[0], { symbol: "TSLAB", name: "Tesla", amount: "25", exchange: "Uniswap", id: ACCIONES_MESA[0].mercado, token: ACCIONES_MESA[0].token, oracle: quien(1), irm: quien(2), lltv: "750000000000000000", reason: null });
  assert.deepEqual(shares.map((a) => [a.symbol, a.amount]), [["TSLAB", "25"], ["NVDAB", "25"], ["GOOGLB", "25"], ["METAB", "25"], ["SPYB", "25"], ["QQQB", "25"], ["CRCLB", "30"], ["SPCXB", "35"]]);
  for (const to of ["0x12", 5, null, "0x" + "0".repeat(40), { a: 1 }]) assert.equal(m.pedir({ to, share: "TSLAB" }).reason, "address", String(to));
  for (const share of [undefined, null, "", "AAPLB", "__proto__", 0, { a: 1 }]) assert.deepEqual([m.pedir({ to: quien(1), share }).reason, m.pedir({ to: quien(1), share }).trial], ["share", undefined], String(share));
  const uno = m.pedir({ to: quien(1).toLowerCase(), share: "NVDAB" });
  assert.deepEqual([uno.reason, uno.trial.state, uno.trial.visitor, uno.trial.share], [null, "asked", quien(1), "NVDAB"]);
  // whoever loads the page again has the same one, whatever they choose now
  assert.equal(m.pedir({ to: quien(1), share: "TSLAB" }).trial.id, uno.trial.id);
  assert.equal(m.pedir({ to: quien(2), share: "TSLAB" }).trial.state, "asked");
  // two in this hour, and that is all
  assert.deepEqual([m.pedir({ to: quien(3), share: "TSLAB" }).reason, m.pedir({}).wait], ["wait", 60]);
  m.pasa(20 * 60_000);
  await m.mesa.revisarSitio();
  assert.equal(m.pedir({}).reason, null, "those two were never attended, so they took nobody's place");
  // a trial that doesn't exist, and orders about it
  assert.deepEqual(m.pedir({ id: "x".repeat(22) }), { trial: null });
  for (const id of ["../mesa", "x", 7, "x".repeat(22)]) assert.equal(m.pedir({ id, ask: "defend" }).asked, false);
  // nothing the defense wrote more than five minutes ago counts
  m.pasa(6 * 60_000);
  assert.equal(m.pedir({}).reason, "closed");
  // in simulation, or with the reserve near what is kept for the owner's loan, it takes nobody, and doesn't say why
  m.d.ponerModo("simulacion");
  await m.mesa.revisarSitio();
  assert.equal(m.pedir({}).reason, "closed");
  const pobre = await abierta({ reserva: 6n });
  assert.equal(pobre.pedir({}).reason, "closed");
  const dicho = pobre.pedir({ to: quien(1), share: "TSLAB" });
  assert.deepEqual(Object.keys(dicho), ["open", "reason", "wait", "tried", "minutes", "each", "desk", "shares"]);
  assert.deepEqual(porAccion(dicho), todasCon("closed"));
});

test("a visit from beginning to end: the account, Shield behind it only if it is asked for, one rescue, and the money back", async () => {
  const m = await abierta();
  const p = await dentro(m, 1);
  assert.deepEqual([p.estado, p.numero, p.accion, p.cuenta], ["open", 1, "TSLAB", m.cuentaDe(0, 0)]);
  assert.deepEqual(m.c.llamadas[0], ["open", DESK, quien(1), "0", 160_000_000_000_000n]);
  const donde = m.c.cuentas.get(p.cuenta.toLowerCase());
  // over the line, and nobody has asked for Shield: nothing happens
  donde.ltv = 74.2;
  assert.equal(m.pedir({ id: p.id, ask: "look" }).asked, true);
  assert.equal(await m.mesa.atender(), false);
  assert.equal(m.c.llamadas.length, 1);
  // a line under it, asked for, nothing either
  donde.ltv = 72.4;
  assert.equal(m.pedir({ id: p.id, ask: "defend" }).asked, true);
  assert.equal(await m.mesa.atender(), false);
  const def = m.pedir({ id: p.id }).trial;
  assert.ok(def.defended && !def.rescue);
  const x = leerCuentas(m.datos).find((y) => y.prestatario === p.cuenta);
  assert.ok(!JSON.stringify(m.pedir({ id: p.id })).toLowerCase().includes(x.vault.slice(2).toLowerCase()), "the page is not told the vault before it exists");
  assert.ok(!JSON.stringify(m.pedir({ id: p.id })).includes(x.sello));
  // and over it, a rescue: the watcher is asked without the cover list, for the vault's rules
  donde.ltv = 74.2;
  m.pedir({ id: p.id, ask: "look" });
  assert.equal(m.mesa.apurado(), true);
  const antes = m.falsa.peticiones.length;
  assert.equal(await m.mesa.atender(), true);
  assert.equal(m.mesa.apurado(), false);
  // each question through the mixnet is time that they wait: the rules once, and the balance is the one that was read before
  const hecho = m.falsa.peticiones.slice(antes).map((x) => x.ruta.split("/").at(-1));
  assert.deepEqual(hecho.slice(0, hecho.indexOf("status") + 1), ["policy", "withdraw", "withdraw", "status"]);
  assert.ok(!m.c.args.includes("--cover"));
  const u = m.pedir({ id: p.id }).trial.rescue;
  assert.deepEqual([u.state, u.vault, u.repaid, Object.keys(u.steps)], ["done", x.vault, "1.05", ["seen", "paying", "paid", "done"]]);
  assert.equal(m.falsa.retiradas.length, 1);
  assert.deepEqual([m.falsa.retiradas[0].recipient.toLowerCase(), m.falsa.retiradas[0].asset], [x.vault.toLowerCase(), USDC_BSC]);
  // it is published apart, with all that is needed to check it, and it is not one of the owner's loans
  const pub = JSON.parse(readFileSync(join(m.web, "trials.json"), "utf8")).loans;
  assert.deepEqual( [pub.length, pub[0].trial, pub[0].vault, pub[0].borrower, pub[0].strategy], [1, 1, x.vault, p.cuenta, '{"v":1,"caida":0,"disparo":2.5,"objetivo":5}']);
  assert.ok(indiceWeb(m.web).some((f) => f.name === "trials.json"));
  assert.equal(m.d.prestamos().length, 0);
  assert.equal(JSON.parse(readFileSync(join(m.web, "defensa.json"), "utf8")).loans.length, 0);
  // once is what there is: over the line again, it isn't paid twice
  donde.ltv = 74.2;
  m.pasa(60_000);
  await m.mesa.atender();
  assert.equal(m.falsa.retiradas.length, 1);
  // the visitor closes it, and the vault leaves the rules with the next signature
  m.c.acaba(p.cuenta);
  m.pasa(60_000);
  await m.mesa.atender();
  assert.deepEqual([m.pedir({ id: p.id }).trial.state, m.pedir({ id: p.id }).trial.closedBy], ["closed", "visitor"]);
  assert.equal(m.pedir({ id: p.id, ask: "defend" }).asked, false);
  assert.deepEqual(await m.mesa.abrirMesa({ vaults: 5 }), { nuevas: 1, listas: 40 });
  assert.ok(!destinosDe(m.politica()).includes(x.vault.toLowerCase()));
  const e = estadoEnclave({ datos: m.datos, servicio: { hijo: null, falta: () => [], lineas: [] } }).mesa;
  assert.deepEqual([e.mesa, e.abierta, e.han, e.defendidas, e.dentro], [DESK, true, 1, 1, 0]);
  assert.deepEqual(e.acciones.slice(0, 2), [{ simbolo: "TSLAB", nombre: "Tesla", cantidad: "25", vaults: 5, motivo: null }, { simbolo: "NVDAB", nombre: "NVIDIA", cantidad: "25", vaults: 5, motivo: null }]);
});

test("whoever comes in doesn't wait for the mixnet: the opening is signed with what was read before, and their page has it at once", async () => {
  const m = await abierta({ dinero: 200 }), pide = (n, mas = {}) => m.pedir({ to: quien(n), share: "NVDAB", ...mas }).trial;
  const p = pide(1), antes = [m.c.preguntas, m.c.leido];
  m.c.alFirmar = () => {
    assert.deepEqual([m.c.preguntas, m.c.leido], antes, "nothing is asked between the order and the signature");
    const t = m.pedir({ id: p.id }).trial;
    assert.deepEqual([t.state, t.raw, t.account], ["opening", "0xf83", m.cuentaDe(1, 0)]);
    // its account may be on the chain by now, and its visitor in it: what they ask for is kept
    assert.equal(m.pedir({ id: p.id, ask: "defend" }).asked, true);
  };
  await m.mesa.atender();
  assert.deepEqual([m.pedir({ id: p.id }).trial.state, m.pedir({ id: p.id }).trial.raw], ["open", null]);
  assert.ok(!JSON.stringify(visita(m.datos, p.id)).includes("0xf83"), "it is of no use any more");
  await m.mesa.atender();
  assert.ok(m.pedir({ id: p.id }).trial.defended);
  // it was looked again as soon as it was open, and that serves for the next one
  m.c.alFirmar = null;
  await dentro(m, 2, "NVDAB");
  assert.deepEqual([m.c.turno.numero, m.c.abiertas[1]], [4, 2]);
  // something else has been sent since, or it was too long ago: it is read again
  for (const cambia of [() => { m.d.keeper.enviadas++; }, () => m.pasa(4 * 60_000)]) {
    const leido = m.c.leido, q = pide(3 + m.c.abiertas[1]);
    cambia();
    m.c.alFirmar = () => assert.equal(m.c.leido, leido + 1);
    await m.mesa.atender();
    assert.equal(visita(m.datos, q.id).estado, "open");
    m.c.alFirmar = null;
    await m.mesa.revisarSitio();
  }
  // whoever says that they have BNB isn't given any
  pide(9, { gas: true });
  await m.mesa.atender();
  assert.equal(m.c.llamadas.filter(([x]) => x === "open").at(-1)[4], 0n);
});

test("a pass takes its time, and visitors are attended while it goes on; only one rescue is paid at once", async () => {
  const m = await abierta(), pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const { id } = m.pedir({ to: quien(1), share: "TSLAB" }).trial;
  let acaba;
  const pasada = m.mesa.mientras(new Promise((ok) => { acaba = ok; }));
  for (let i = 0; i < 40 && visita(m.datos, id).estado !== "open"; i++) await pausa(100);
  assert.equal(visita(m.datos, id).estado, "open", "the pass hasn't ended");
  // the owner's loan is being saved: the visitor's is seen, and waits for its turn
  let suelta;
  const suyo = m.d.aSuTurno(() => new Promise((ok) => { suelta = ok; }));
  m.c.cuentas.get(m.cuentaDe(0, 0).toLowerCase()).ltv = 74.2;
  m.pedir({ id, ask: "defend" });
  for (let i = 0; i < 40 && !visita(m.datos, id).rescate; i++) await pausa(100);
  await pausa(300);
  assert.deepEqual([visita(m.datos, id).rescate.estado, m.falsa.retiradas.length], ["seen", 0]);
  suelta();
  await suyo;
  for (let i = 0; i < 40 && visita(m.datos, id).rescate.estado !== "done"; i++) await pausa(100);
  assert.deepEqual([visita(m.datos, id).rescate.estado, m.falsa.retiradas.length], ["done", 1]);
  acaba();
  await pasada;
  await assert.rejects(m.mesa.mientras(Promise.reject(new Error("what the pass says"))), /what the pass says/);
  // a look that began before another one says nothing after it
  const lento = m.mesa.leerVarias;
  let sigue;
  m.mesa.leerVarias = async (l) => { const r = await lento(l); await new Promise((ok) => { sigue = ok; }); return r; };
  const viejo = m.mesa.revisarSitio();
  await pausa(20);
  m.mesa.leerVarias = lento;
  m.c.dinero = 7;
  await m.mesa.revisarSitio();
  sigue();
  await viejo;
  assert.equal(JSON.parse(readFileSync(join(m.datos, "mesa-sitio.json"), "utf8")).dinero, 7);
});

test("the next pass waits for a visitor who is being saved, and only for a while", async () => {
  const m = await abierta(), pasadas = [];
  m.d.pasada = async () => { pasadas.push(Date.now()); };
  let dentro = true, fin = false;
  m.mesa.apurado = () => dentro;
  const va = m.d.bucle({ cadaMs: 1, parar: () => fin }), pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
  await pausa(2600);
  assert.equal(pasadas.length, 1, "somebody is in");
  dentro = false;
  await pausa(1900);
  assert.ok(pasadas.length >= 2, "nobody is");
  // two minutes and a half later it goes on, with them in or not
  const reloj = Date.now;
  dentro = true;
  await pausa(1100);
  const van = pasadas.length;
  Date.now = () => reloj() + 160_000;
  try { await pausa(1500); } finally { Date.now = reloj; }
  assert.ok(pasadas.length > van);
  fin = true;
  await va;
});

test("each share is defended by its own limit, with several in at once", async () => {
  const m = await abierta({ dinero: 90 });
  const tesla = await dentro(m, 1, "TSLAB"), spacex = await dentro(m, 2, "SPCXB"), spy = await dentro(m, 3, "SPYB");
  assert.deepEqual([spacex.cuenta, spy.cuenta, m.c.dinero], [m.cuentaDe(7, 0), m.cuentaDe(4, 0), 5]);
  assert.deepEqual(m.c.llamadas.map((x) => x[3]), ["0", "7", "4"]);
  const de = (p) => m.c.cuentas.get(p.cuenta.toLowerCase());
  for (const p of [tesla, spacex, spy]) m.pedir({ id: p.id, ask: "defend" });
  // the same 60 % is nothing for Tesla, and is over Lista's limit for SpaceX
  de(tesla).ltv = 60; de(spy).ltv = 80; de(spacex).ltv = 47.4;
  assert.equal(await m.mesa.atender(), false);
  de(spacex).ltv = 49.2;
  m.pedir({ id: spacex.id, ask: "look" });
  assert.equal(await m.mesa.atender(), true);
  assert.deepEqual([tesla, spacex, spy].map((p) => m.pedir({ id: p.id }).trial.rescue?.state ?? null), [null, "done", null]);
  assert.equal(JSON.parse(readFileSync(join(m.web, "trials.json"), "utf8")).loans[0].trial, 2);
  // one that Lista has no price for is left alone, and the others aren't
  m.c.sinPrecio.add("TSLAB");
  de(tesla).ltv = 74; de(spy).ltv = 84;
  m.pasa(60_000);
  assert.equal(await m.mesa.atender(), true);
  assert.deepEqual([tesla, spy].map((p) => m.pedir({ id: p.id }).trial.rescue?.state ?? null), [null, "done"]);
});

test("places: as many as the desk's money, each share's vaults, Lista and the reserve reach for", async () => {
  const m = await abierta({ dinero: 60 });
  await dentro(m, 1);
  // 35 left: any share
  assert.deepEqual([m.pedir({}).reason, porAccion(m.pedir({}))], [null, todasCon(null)]);
  // whoever has asked has theirs set apart, before the account is open: 10 left
  const { trial } = m.pedir({ to: quien(2), share: "NVDAB" });
  const s = m.pedir({ to: quien(3), share: "TSLAB" });
  assert.deepEqual([s.reason, s.wait, s.trial, porAccion(s)], ["full", 31, undefined, todasCon("full")]);
  await m.mesa.atender();
  assert.equal(m.pedir({ id: trial.id }).trial.state, "open");
  assert.equal(m.pedir({ to: quien(1), share: "TSLAB" }).trial.state, "open", "who is in is in");
  // the shares that take more need more: with 30 at the desk, all but SpaceX, however long one waits
  const m30 = await abierta({ dinero: 30 });
  assert.deepEqual([m30.pedir({}).reason, porAccion(m30.pedir({}))], [null, { ...todasCon(null), SPCXB: "closed" }]);
  assert.equal(m30.pedir({ to: quien(1), share: "SPCXB" }).reason, "closed");
  await dentro(m30, 1, "CRCLB");
  assert.deepEqual([m30.pedir({}).reason, porAccion(m30.pedir({}))], ["full", { ...todasCon("full"), SPCXB: "closed" }]);
  // and with less than the smallest takes, there is nothing to wait for
  const vacias = await abierta({ dinero: 24 });
  assert.deepEqual([vacias.pedir({}).reason, vacias.pedir({}).wait], ["closed", 0]);
  // one whose vaults have run out, one that Lista has nothing left to lend against, and one it has switched off
  const otra = await abierta({ dinero: 200, vaults: 1, porHora: 9 });
  await dentro(otra, 1, "GOOGLB");
  otra.c.sinPrestar.add("METAB");
  otra.c.sinPrecio.add("QQQB");
  await otra.mesa.revisarSitio();
  assert.deepEqual(porAccion(otra.pedir({})), { ...todasCon(null), GOOGLB: "closed", METAB: "closed", QQQB: "closed" }, "70 % of 25 is more than the 17 that are left for Meta");
  assert.equal(otra.pedir({ to: quien(2), share: "METAB" }).reason, "closed");
  assert.equal(otra.pedir({ to: quien(2), share: "TSLAB" }).reason, null);
  // each one that is in may still cost a rescue: with 8 in the reserve and 5 kept, two of 25 fit and no more
  assert.equal(porPrueba("25"), 1.3);
  const justa = await abierta({ dinero: 200, reserva: 8n });
  await dentro(justa, 1);
  assert.deepEqual(porAccion(justa.pedir({})), { ...todasCon(null), SPCXB: "closed" });
  await dentro(justa, 2);
  assert.equal(justa.pedir({}).reason, "closed");
  // the gas of the owner's rescues comes first too: five of them, and what one visitor takes
  const seca = await abierta();
  for (const [bnb, dice] of [[550_000_000_000_000n, null], [530_000_000_000_000n, "closed"]]) {
    seca.c.gas = bnb;
    await seca.mesa.revisarSitio();
    assert.equal(seca.pedir({}).reason, dice);
  }
  // three times a day for the same wallet
  const vuelve = await abierta({ dinero: 200, porHora: 9, reserva: 40n });
  for (let i = 0; i < 3; i++) { const p = await dentro(vuelve, 1); vuelve.c.acaba(p.cuenta); vuelve.pasa(40_000); await vuelve.mesa.atender(); }
  assert.equal(vuelve.pedir({ to: quien(1), share: "TSLAB" }).reason, "yours");
  assert.equal(vuelve.pedir({ to: quien(2), share: "TSLAB" }).reason, null);
  assert.equal(vuelve.pedir({}).tried, 3);
  // the reserve is read again as soon as the owner opens the desk, and not only when its turn comes
  const vacia = await abierta({ reserva: 5n });
  assert.equal(vacia.pedir({}).reason, "closed");
  vacia.falsa.saldoUsdc = 20n * E18;
  vacia.pasa(60_000);
  await vacia.mesa.revisarSitio();
  assert.equal(vacia.pedir({}).reason, "closed");
  await vacia.mesa.abrirMesa({ vaults: 5 });
  await vacia.mesa.revisarSitio();
  assert.equal(vacia.pedir({}).reason, null);
});

test("one at a time: the next one waits until the money is back, and whoever goes away gives the place up", async () => {
  // with money for eight of them, and nothing said of how many
  const m = await abierta({ dinero: 200, aLaVez: undefined });
  assert.deepEqual([leerMesa(m.datos).aLaVez, leerMesa(m.datos).cadaUno], [1, 1]);
  const { trial } = m.pedir({ to: quien(1), share: "TSLAB" });
  assert.deepEqual([m.pedir({}).reason, m.pedir({}).wait], ["full", 31], "from the moment they ask");
  await m.mesa.atender();
  const s = m.pedir({ to: quien(2), share: "NVDAB" });
  assert.deepEqual([s.reason, s.wait, s.trial, porAccion(s)], ["full", 31, undefined, todasCon("full")]);
  // their page asks how it goes while it is in sight: they stay, whatever they take
  for (let i = 0; i < 12; i++) {
    m.pasa(60_000);
    m.pedir({ id: trial.id });
    await m.mesa.atender();
    await m.mesa.revisarSitio();
  }
  assert.deepEqual([m.pedir({ id: trial.id }).trial.state, m.pedir({}).wait], ["open", 19]);
  // and then it doesn't. Some minutes later the money is back, and the next one comes in
  m.pasa(5.5 * 60_000);
  assert.equal(await m.mesa.atender(), false);
  m.pasa(60_000);
  assert.equal(await m.mesa.atender(), true);
  const c = m.pedir({ id: trial.id }).trial;
  assert.deepEqual([c.state, c.closedBy, c.left, m.c.dinero], ["closed", "shield", true, 200]);
  const q = await dentro(m, 2, "NVDAB");
  assert.equal(q.estado, "open");
  // nobody is sent away in the middle of a rescue, and the end of their time comes for them too
  const va = join(m.datos, "pruebas", `${q.id}.va.json`), { visitante: _1, accion: _2, pedido: _3, id: _4, ...estado } = q;
  writeFileSync(va, JSON.stringify({ ...estado, rescate: { estado: "paying" } }));
  m.pasa(10 * 60_000);
  await m.mesa.atender();
  assert.equal(visita(m.datos, q.id).estado, "open");
  m.pasa(21 * 60_000);
  assert.equal(await m.mesa.atender(), true);
  assert.deepEqual([m.pedir({ id: q.id }).trial.state, m.pedir({ id: q.id }).trial.left], ["closed", false]);
  // if the node doesn't answer when somebody has gone, it is tried again, and not every second
  const r = await dentro(m, 3);
  m.pasa(7 * 60_000);
  m.c.falla = "no answer";
  assert.equal(await m.mesa.atender(), true);
  assert.equal(await m.mesa.atender(), false);
  m.c.falla = null;
  m.pasa(2 * 60_000 + 1000);
  assert.equal(await m.mesa.atender(), true);
  assert.equal(visita(m.datos, r.id).estado, "closed");
  assert.equal(estadoEnclave({ datos: m.datos, servicio: { hijo: null, falta: () => [], lineas: [] } }).mesa.aLaVez, 1);
  // when it is the visitor who gives the money back, the next one doesn't have to wait for the defense's next pass
  const justa = await abierta({ dinero: 26, aLaVez: undefined }), v = await dentro(justa, 1);
  justa.c.acaba(v.cuenta);
  assert.equal(justa.pedir({}).reason, "full");
  justa.pedir({ id: v.id, ask: "look" });
  await justa.mesa.atender();
  assert.deepEqual([justa.pedir({}).reason, justa.pedir({ to: quien(2), share: "NVDAB" }).trial.state], [null, "asked"]);
});

test("once each: whoever has seen their loan saved has had their turn, and whoever hasn't can come back", async () => {
  const m = await abierta({ dinero: 200, porHora: 20 });
  /** A visit that ends when its visitor closes it, with a rescue or without one. */
  const visitar = async (n, { rescate }) => {
    const p = await dentro(m, n);
    if (rescate) {
      m.pedir({ id: p.id, ask: "defend" });
      m.c.cuentas.get(p.cuenta.toLowerCase()).ltv = 74.2;
      await m.mesa.atender();
    }
    m.c.acaba(p.cuenta);
    m.pasa(40_000);
    await m.mesa.atender();
    return m.pedir({ id: p.id }).trial;
  };
  const uno = await visitar(1, { rescate: true });
  assert.deepEqual([uno.state, uno.rescue.state], ["closed", "done"]);
  const s = m.pedir({ to: quien(1), share: "NVDAB" });
  assert.deepEqual([s.open, s.reason, s.trial], [true, "had", undefined]);
  m.pasa(48 * 3_600_000);
  await m.mesa.revisarSitio();
  assert.equal(m.pedir({ to: quien(1).toLowerCase(), share: "TSLAB" }).reason, "had", "nor two days later");
  // one who had to leave halfway
  assert.equal((await visitar(2, { rescate: false })).rescue, null);
  assert.equal((await visitar(2, { rescate: true })).rescue.state, "done");
  assert.equal(m.pedir({ to: quien(2), share: "TSLAB" }).reason, "had");
  // and one that we couldn't save, with the reserve gone: its owner took it out, and it is asked for again after that
  const antes = m.falsa.saldoUsdc, saca = (n) => { m.falsa.saldoUsdc = n; writeFileSync(join(m.datos, "saldos.viejo"), ""); };
  saca(55n * E18 / 10n);
  assert.equal((await visitar(3, { rescate: true })).rescue.state, "failed");
  saca(antes);
  await m.mesa.abrirMesa({ vaults: 5, porHora: 20, cadaUno: 2 });
  await m.mesa.revisarSitio();
  assert.equal((await visitar(3, { rescate: true })).rescue.state, "done");
  // twice each, if the owner says so
  assert.equal(m.pedir({ to: quien(1), share: "TSLAB" }).trial.state, "asked");
});

test("the owner's loan goes first: with the reserve gone, a visitor's rescue isn't paid, and it is said", async () => {
  const m = await abierta();
  const p = await dentro(m, 1);
  m.pedir({ id: p.id, ask: "defend" });
  // another rescue has just been paid
  m.falsa.saldoUsdc = 55n * E18 / 10n;
  m.d._saldos = null;
  m.c.cuentas.get(p.cuenta.toLowerCase()).ltv = 74.2;
  assert.equal(await m.mesa.atender(), true);
  assert.equal(m.falsa.retiradas.length, 0);
  assert.equal(m.pedir({ id: p.id }).trial.rescue.state, "failed");
  assert.ok(!/reserve/i.test(JSON.stringify(m.pedir({ id: p.id }))));
});

test("time is up: the keeper closes it, tries again if it can't, and never leaves an account behind", async () => {
  const m = await abierta();
  const p = await dentro(m, 1);
  m.pasa(29 * 60_000);
  m.pedir({ id: p.id });
  await m.mesa.atender();
  assert.equal(visita(m.datos, p.id).estado, "open");
  m.pasa(2 * 60_000);
  m.c.falla = "Lista is asleep";
  assert.equal(await m.mesa.atender(), true);
  assert.equal(visita(m.datos, p.id).estado, "open");
  assert.equal(await m.mesa.atender(), false, "not again at once");
  m.c.falla = null;
  m.pasa(2 * 60_000 + 1000);
  assert.equal(await m.mesa.atender(), true);
  const c = m.pedir({ id: p.id }).trial;
  assert.deepEqual([c.state, c.closedBy, c.closeTx, c.left], ["closed", "shield", "0x" + "02".repeat(32), false]);
  // the process stops while an account is being opened: it did open, and nobody follows it
  const q = m.pedir({ to: quien(2), share: "NVDAB" }).trial, suya = m.cuentaDe(1, 0);
  writeFileSync(join(m.datos, "pruebas", `${q.id}.va.json`), JSON.stringify({ estado: "opening", cuenta: suya, movido: new Date(m.c.t).toISOString() }));
  await m.d.keeper.enviarYa({ target: DESK }, "open", [quien(2), 1]);
  await m.mesa.retomar();
  assert.equal(visita(m.datos, q.id).estado, "failed");
  m.pasa(31 * 60_000);
  m.mesa._barrido = 0;
  await m.mesa.revisarSitio();
  assert.equal(m.c.cuentas.get(suya.toLowerCase()).fin, true);
  const x = leerCuentas(m.datos).find((y) => y.prestatario === suya);
  assert.equal(x.cerrada, true);
  assert.ok(!vaultsDeMesa(m.datos).includes(x.vault));
  assert.equal(enEspera(m.datos).filter((y) => y.accion === "NVDAB").length, 4);
  assert.ok(existsSync(join(m.datos, "mesa-sitio.json")));
});

test("another desk starts from its own accounts, and what the old ones showed stays published", async () => {
  const m = await abierta();
  const p = await dentro(m, 1);
  m.pedir({ id: p.id, ask: "defend" });
  m.c.cuentas.get(p.cuenta.toLowerCase()).ltv = 74.2;
  await m.mesa.atender();
  m.pedir({ to: quien(2), share: "TSLAB" });
  await m.mesa.desplegar({ dueno: DUENO });
  const [t, , , meta] = m.c.desplegada.acciones;
  assert.deepEqual([m.c.desplegada.acciones.length, t.marketId, t.amount, t.router, meta.router], [8, ACCIONES_MESA[0].mercado, 25n * E18, "0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2", "0x13f4EA83D0bd40E75C8222255bc855a974568Dd4"]);
  assert.match(t.buyPath, /^0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d00006455d398326f99059ff775485246999027b31979550001f45b1910eaad6450e50f816082aa078c41f10c292f$/i);
  assert.match(meta.sellPath, /^0x7425889fe94f9d693e8daefe88bcced6acfef4c00009c455d398326f99059ff775485246999027b31979550000648ac76a51cc950d9822d68b83fe1ad97b32cd580d$/i);
  const nueva = leerMesa(m.datos);
  assert.deepEqual([nueva.acciones[7].lltv, nueva.acciones[7].oraculo], ["500000000000000000", quien(1)]);
  assert.deepEqual([nueva.mesa, nueva.abierta, nueva.minutos, nueva.anteriores], [DESK, false, 30, [DESK]]);
  // the vaults of the old accounts are of no use any more, and the rescue there was can still be checked
  assert.deepEqual(leerCuentas(m.datos).map((x) => [x.prestatario, x.vieja, x.cerrada]), [[p.cuenta, true, true]]);
  assert.deepEqual(vaultsDeMesa(m.datos), []);
  m.d.publicarAhora();
  assert.equal(JSON.parse(readFileSync(join(m.web, "trials.json"), "utf8")).loans.length, 1);
  // a market that isn't what it was stops it before anything is deployed
  const real = m.mesa.leerVarias;
  m.mesa.leerVarias = async (l) => (l[0][2] === "idToMarketParams" ? l.map((x, i) => (i === 3 ? null : [USDC, ACCIONES_MESA[i].token, quien(1), quien(2), 1n])) : real(l));
  m.c.desplegada = null;
  await assert.rejects(m.mesa.desplegar({ dueno: DUENO }), /Meta's market/);
  assert.equal(m.c.desplegada, null);
});
