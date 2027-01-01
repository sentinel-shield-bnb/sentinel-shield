// The loans on Venus: the page, the agent and the contract say the same of them; the agent works out what to pay as the
// page does it again; and what a wallet signs there is only what the enclave takes.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { AbiCoder, Interface, Wallet, concat, getAddress, keccak256 } from "ethers";
import { MONEDAS, MOOLAH } from "../src/config.mjs";
import { escribirDecision } from "../src/decision.mjs";
import { Guardia } from "../src/guardia.mjs";
import { MERCADOS, reglasPara } from "../src/gente.mjs";
import { FABRICA_VERSION, Keeper } from "../src/keeper.mjs";
import { revisarPasos } from "../src/planes.mjs";
import { elegirCubierta, publicarCubierta } from "../src/traslado.mjs";
import { COMPTROLLER, DEBEN, DEJAN, DESPLEGADOR, MERCADOS_VENUS, PISO, REGLAS_VENUS, VENUS, casaDe, esVenus, idDe, leerCuentas, planDe } from "../src/venus.mjs";

const leer = (f) => readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8");
const ctx = { TextEncoder, TextDecoder, crypto: globalThis.crypto };
vm.createContext(ctx);
for (const f of ["keccak.js", "abi.js", "venus.js", "lista.js", "comprobar.js"]) vm.runInContext(leer(f), ctx);
const { shieldLista: L, shieldVenus: V, shieldComprobar: C, shieldAbi: A } = ctx, contrato = JSON.parse(leer("shieldvault.json"));
const E18 = 10n ** 18n, E36 = 10n ** 36n, USDC = MONEDAS.usdc.token, [BNB, BTC, ETH] = MERCADOS_VENUS;
const TSLAB = MERCADOS.find((x) => x.simbolo === "TSLAB");
const DE = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", VUELVE = "0x1111111111222222222233333333334444444444", OTRO = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";

test("the page, the agent and the contract: the same addresses, the same markets and the same place for each", () => {
  // the addresses come out of the code that is shipped, and the page has them written down
  assert.deepEqual([V.ADAPTADOR, V.FABRICA, V.COMPTROLLER], [VENUS.moolah, VENUS.fabrica, COMPTROLLER]);
  assert.deepEqual(contrato.venus, { fabrica: VENUS.fabrica, moolah: VENUS.moolah });
  assert.equal(contrato.moolah, MOOLAH);
  const suyo = (n) => JSON.parse(readFileSync(new URL(`../contratos/${n}.json`, import.meta.url), "utf8")), { argumentos, ...dos } = suyo("Venus");
  assert.deepEqual(dos, { moolah: VENUS.moolah, fabrica: VENUS.fabrica });
  assert.deepEqual([VENUS.inicial, VENUS.fabricaInicial], ["VenusAdapter", "ShieldVaultFactory"].map((n) => suyo(n).bytecode + argumentos[n]), "what the explorers are given is what they were made with");
  assert.deepEqual(Array.from(V.MERCADOS, (m) => [m.symbol, m.id, m.collateral, m.guarda, m.cobra, m.loan]), MERCADOS_VENUS.map((m) => [m.simbolo, m.mercado, m.token, DEJAN[m.simbolo], DEBEN.USDC, USDC]));
  // they go after Lista's: the place of each is the number of the address where its loan lives
  assert.deepEqual(MERCADOS.map((m) => L.numeroDe(m.mercado)), MERCADOS.map((_, i) => i + 1));
  assert.deepEqual(MERCADOS.slice(-3), MERCADOS_VENUS);
  for (const a of [V.ADAPTADOR, V.FABRICA, ...V.MERCADOS.flatMap((m) => [m.collateral, m.guarda, m.cobra, m.precios])]) assert.equal(getAddress(a), a, "checksummed");
  // what a market is called is the hash of what it is made of, as its contract works it out
  assert.equal(BNB.mercado, idDe([USDC, BNB.token, DEBEN.USDC, DEJAN.WBNB, 0n]));
  assert.ok(MERCADOS_VENUS.every((m) => esVenus(m.mercado) && esVenus(m.mercado.toUpperCase().replace("0X", "0x"))) && !esVenus(TSLAB.mercado));
  assert.deepEqual([casaDe(BNB.mercado), casaDe(TSLAB.mercado)], [VENUS, null]);
  assert.deepEqual([reglasPara(BTC.mercado), reglasPara(TSLAB.mercado)], [REGLAS_VENUS, { caida: 10, disparo: 5, objetivo: 10 }]);
});

test("a vault for a loan there is another one, and the page works its address out as the agent does", () => {
  const datos = mkdtempSync(join(tmpdir(), "shield-venus-")), deLista = "0x93C4565eBB6996BC030525E4a87787A46AdDefED";
  writeFileSync(join(datos, "contratos.json"), JSON.stringify({ fabrica: deLista, fabrica_version: FABRICA_VERSION }));
  const k = new Keeper({ rpc: "http://127.0.0.1:9", datos }), x = { prestatario: DE, dueno: DE, sello: "0x" + "5e".repeat(32) };
  assert.deepEqual([k.fabricaDe(ETH.mercado), k.fabricaDe(TSLAB.mercado)], [VENUS.fabrica, deLista]);
  for (const { mercado } of [BNB, BTC, ETH, TSLAB]) {
    const fabrica = k.fabricaDe(mercado), v = k.direccionLocal(fabrica, { ...x, mercado });
    assert.equal(C.direccionVault({ ...x, mercado, fabrica, moolah: C.casaDe(contrato, fabrica), bytecode: contrato.bytecode }).toLowerCase(), v.toLowerCase());
  }
});

/** A number between two, of a list that is always the same. */
const dado = (() => { let s = 7n; return (a, b) => { s = (s * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n; return a + Number((s >> 16n) % 1_000_000n) / 1e6 * (b - a); }; })();
const raw = (x) => BigInt(Math.round(x * 1e6)) * 10n ** 12n;
/** What Venus says of an account: dollars behind it, how much of them counts, what it owes in USDC and what it owes of anything else. */
const cuenta = (vale, factor, usdc, otra = 0, dolar = 1) => {
  const d = BigInt(Math.round(1e9 / dolar)) * 10n ** 27n, n = raw(usdc);
  return { vale: raw(vale), limite: (raw(vale) * BigInt(Math.round(factor * 1000))) / 1000n, debe: (n * E36) / d + raw(otra), usdc: n, dolar: d, bloque: 9 };
};

test("what the agent pays there, the page works out again from the decision, whatever the account has", () => {
  const cuantas = { defender: 0, total: 0, otras: 0 };
  for (let i = 0; i < 900; i++) {
    const vale = i % 4 ? dado(8, 400) : dado(4, 30), factor = dado(0.5, 0.85), otra = i % 3 ? 0 : dado(0, vale * 0.2), c = cuenta(vale, factor, dado(0.1, Math.max(0.2, vale * factor - otra)), otra, dado(0.995, 1.004));
    const x = { mercado: BNB.mercado, prestatario: DE, vault: VUELVE, simbolo: "WBNB/USDC", ...REGLAS_VENUS }, p = planDe(c, x);
    if (p.decision !== "defender") continue;
    const repago = BigInt(p.repago_raw), margen = p.repago_total ? repago / 50_000n + 10n ** 12n : 0n;
    const d = JSON.parse(escribirDecision({ que: "rescue", x, p, paga: repago + margen, repago, simbolo: "USDC", ahora: 0 }).texto);
    assert.equal(d.loan.venue, "Venus");
    const r = C.rehacerDecision(d, { caida: x.caida, disparo: x.disparo, objetivo: x.objetivo }, A.plan);
    assert.deepEqual([...r.fallos], [], JSON.stringify(d.read));
    assert.equal(r.falto, 0n);
    cuantas.defender++;
    if (p.repago_total) cuantas.total++;
    if (otra) cuantas.otras++;
    // it leaves the loan where the rules say, or without debt; never with cents
    const queda = c.usdc - repago, limite = Number(c.limite) / Number(c.vale);
    assert.ok(queda === 0n || queda >= PISO || otra);
    if (queda) assert.ok(Math.abs((Number(c.debe) - Number(repago) * 1e36 / Number(c.dolar)) / Number(c.vale) - (limite - 0.15)) < 1e-4);
    // and one that pays more than that is found out
    const mas = C.rehacerDecision({ ...d, pay: (repago + margen + 10n ** 15n).toString() }, { caida: 0, disparo: 8, objetivo: 15 }, A.plan);
    assert.deepEqual([...mas.fallos], ["it pays more than it repays"]);
  }
  assert.ok(cuantas.defender > 60 && cuantas.total > 5 && cuantas.otras > 10, JSON.stringify(cuantas));
});

test("when it steps in: eight points under the limit, and an account without prices or debt is no emergency", () => {
  const x = { mercado: BNB.mercado, prestatario: DE, ...REGLAS_VENUS }, de = (ltv) => planDe(cuenta(100, 0.8, ltv), x);
  assert.deepEqual([71.9, 72, 79].map((l) => de(l).decision), ["vigilar", "defender", "defender"]);
  assert.deepEqual([de(72).repago, de(72).disparo_pct, de(72).objetivo_pct, de(72).lltv_pct], ["7", 72, 65, 80]);
  assert.equal(de(0).decision, "sin_deuda");
  assert.equal(planDe({ ...cuenta(100, 0.8, 50), vale: 0n, limite: 0n }, x).decision, "sin_precio");
  // what would be left under five dollars is paid too
  assert.deepEqual([planDe(cuenta(7.5, 0.8, 5.5), x).repago, planDe(cuenta(7.5, 0.8, 5.5), x).repago_total], ["5.5", true]);
});

test("the accounts are asked about together with others, in order, and one that doesn't answer says nothing of the rest", async () => {
  const preguntas = [], otros = Array.from({ length: 14 }, (_, i) => Wallet.createRandom().address);
  const r = await leerCuentas(async (l) => { preguntas.push(l); return l.map(([, , f, a]) => (f === "getPrice" ? [E36] : f === "getBlockNumber" ? [5n] : a[0] === otros[3] ? null : f === "account" ? { vale: 2n, limite: 1n, debe: 1n } : [1n])); }, [DE], otros);
  assert.equal(r.size, 15);
  assert.equal(r.get(otros[3]), null);
  assert.deepEqual(r.get(DE), { vale: 2n, limite: 1n, debe: 1n, usdc: 1n, dolar: E36, bloque: 5 });
  const van = preguntas.flatMap((l) => l.filter(([, , f]) => f === "account").map(([, , , a]) => a[0]));
  assert.deepEqual(van, [...van].sort());
  assert.deepEqual([...van].sort(), [DE, ...otros].map((a) => getAddress(a)).sort());
});

// ----- what is signed at the address of one of these loans
const q = L.enUna(MOOLAH), m = V.de(BNB.mercado), como = { de: DE, mercado: BNB.mercado, token: BNB.token, vuelve: VUELVE }, [casa] = L.CASAS;
const hay = { usdc: 3n * E18, acciones: 2n * E18, colateral: E18, partes: 777n, deuda: 25n * E18, vales: 41n * 10n ** 8n }, x = { m, yo: DE, vuelve: VUELVE, hay, hasta: 1_800_000_000 };
const compra = { casa, r: L.ruta({ casa, accion: m.collateral, comision: 500, con: "USDC" }), minimo: E18 }, venta = { casa, r: L.ruta({ casa, accion: m.collateral, comision: 500, con: "USDC", vender: true }), minimo: 50n * E18 };
const TODO = {
  open: [q.abrir({ ...x, n: 45n * E18, c: compra, pido: 25n * E18 }), true], borrow: [q.pedir({ ...x, dejo: E18, pido: 5n * E18 }), true], repay: [q.devolver({ ...x, n: 5n * E18 }), false],
  close: [q.cerrar({ ...x, c: venta }), true], free: [q.librar(x), false], back: [q.guardar(x), true],
};
const iLote = new Interface(["function executeBatch((address target,uint256 value,bytes data)[] calls)"]);
const iV = new Interface([
  "function mint(uint256 n)", "function enterMarkets(address[] l)", "function borrow(uint256 n)", "function repayBorrow(uint256 n)", "function redeem(uint256 n)", "function redeemUnderlying(uint256 n)", "function approve(address a,uint256 n)", "function transfer(address a,uint256 n)",
  "function borrowBehalf(address a,uint256 n)", "function updateDelegate(address a,bool b)", "function exitMarket(address a)",
]);

test("a loan there, as its contracts read it: locked, said to back the loan, borrowed, and the dollars to where they are hidden", () => {
  const leidos = (pasos) => Array.from(iLote.decodeFunctionData("executeBatch", L.lote(pasos)).calls).map(({ target, data }) => { const y = iV.parseTransaction({ data }); return [getAddress(target), y?.name ?? "swap", y ? [...y.args].map((z) => (Array.isArray(z) ? [...z] : z)) : null]; });
  const abre = leidos(TODO.open[0]), K = DEJAN.WBNB, D = DEBEN.USDC;
  assert.deepEqual(abre.map((y) => y[1]), ["approve", "swap", "approve", "mint", "enterMarkets", "borrow", "transfer"]);
  assert.deepEqual(abre.slice(2), [[BNB.token, "approve", [K, 3n * E18]], [K, "mint", [3n * E18]], [COMPTROLLER, "enterMarkets", [[K]]], [D, "borrow", [25n * E18]], [USDC, "transfer", [VUELVE, 25n * E18]]]);
  // all the debt is paid by asking for all of it, and all that is locked comes out as Venus counts it
  const sale = leidos(TODO.free[0]);
  assert.deepEqual(sale, [[USDC, "approve", [D, L.conIntereses(25n * E18)]], [D, "repayBorrow", [2n ** 256n - 1n]], [K, "redeem", [41n * 10n ** 8n]]]);
  assert.deepEqual(leidos(TODO.repay[0]).map((y) => [y[1], y[2].at(-1)]), [["approve", 5n * E18], ["repayBorrow", 5n * E18]]);
  // Venus refuses some things with a number, and no error
  const dice = (...l) => "0x" + l.map((n) => A.palabra(BigInt(n))).join("");
  assert.deepEqual([dice(0), dice(3), dice(0, 0), "0x"].map(V.niega), [0, 3, 0, 0]);
});

test("the enclave takes what the page writes for a loan there, and nothing else", () => {
  for (const [que, [pasos, vuelve]] of Object.entries(TODO)) {
    assert.equal(revisarPasos(L.lote(pasos), como), vuelve, que);
    if (que === "back") continue;
    // a dollar paid back there is the same whatever backs the debt: it is one debt for all of the address
    for (const y of que === "repay" ? [TSLAB] : [BTC, TSLAB]) assert.throws(() => revisarPasos(L.lote(pasos), { ...como, mercado: y.mercado, token: y.token }), /isn't done from here/, `${que}, for ${y.nombre}`);
    const data = L.lote(pasos), limpio = (a) => a.slice(2).toLowerCase();
    for (const a of [VUELVE, USDC, BNB.token, DEJAN.WBNB, DEBEN.USDC, COMPTROLLER, casa.router]) {
      for (let i = data.indexOf(limpio(a)); i >= 0; i = data.indexOf(limpio(a), i + 40)) assert.throws(() => revisarPasos(data.slice(0, i) + limpio(OTRO) + data.slice(i + 40), como), /isn't done from here/, `${que}: ${a} at ${i}`);
    }
  }
  const mas = (to, f, ...a) => [{ to, data: iV.encodeFunctionData(f, a) }];
  for (const [paso, porque] of [
    [mas(DEBEN.USDC, "borrowBehalf", OTRO, 1n), /nobody knows/], [mas(COMPTROLLER, "updateDelegate", OTRO, true), /nobody knows/], [mas(COMPTROLLER, "exitMarket", DEJAN.WBNB), /nobody knows/],
    [mas(DEJAN.BTCB, "mint", 1n), /isn't the market/], [mas(DEBEN.USDT, "borrow", 1n), /isn't the market/], [mas(COMPTROLLER, "enterMarkets", [DEJAN.WBNB, DEJAN.BTCB]), /isn't the market/],
    [mas(BNB.token, "approve", MOOLAH, 1n), /let take something/], [mas(USDC, "approve", DEJAN.WBNB, 1n), /let take something/], [mas(DEJAN.WBNB, "transfer", OTRO, 1n), /somewhere else/],
  ]) assert.throws(() => revisarPasos(L.lote([...TODO.repay[0], ...paso]), como), porque);
});

test("what the page reads of an account there: its limits, and what the rest of it adds to this loan", () => {
  const abi = AbiCoder.defaultAbiCoder(), ok = (...n) => ({ ok: true, data: abi.encode(n.map(() => "uint256"), n) });
  const de = (vale, limite, debe) => V.respuestas([ok(78n * 10n ** 16n, 80n * 10n ** 16n), ok(raw(vale), raw(limite), raw(debe)), ok(123n), ok(1n), ok(600_000_000n)], { colateral: 2n * E18, deuda: 300n * E18, precio: 450, prestado: 1 });
  const sola = de(900, 720, 300);
  assert.deepEqual([sola.cf, sola.lltv, sola.resto, sola.vales, sola.dentro], [0.78, 80n * 10n ** 16n, 0, 123n, true]);
  assert.ok(sola.anual > 3 && sola.anual < 6, `${sola.anual} % a year`);
  assert.equal(de(1000, 800, 300).resto, -80); // 100 dollars more behind it
  assert.equal(de(900, 720, 350).resto, 50); // and 50 more owed
  assert.equal(V.respuestas([{ ok: false, data: "0x" }, ok(1n, 1n, 1n)], { colateral: 0n, deuda: 0n, precio: 1, prestado: 1 }), null);
  // and the loan as it would be: how much can be borrowed isn't how much can be owed
  const c = L.cuentas({ colateral: 1, deuda: 200, precio: 500, lltv: "800000000000000000", cf: 0.78, resto: 0 });
  assert.equal(c.ltv.toFixed(1), "40.0");
  assert.equal(c.caida.toFixed(1), "50.0");
});

// ----- the agent's half
test("the contracts are put on the chain once, by whoever's first, at the addresses that were signed for beforehand", async () => {
  const datos = mkdtempSync(join(tmpdir(), "shield-venus-k-")), w = Wallet.createRandom(), hay = new Set(), mandadas = [];
  writeFileSync(join(datos, "contratos.json"), JSON.stringify({ fabrica: OTRO, fabrica_version: FABRICA_VERSION }));
  writeFileSync(join(datos, "keeper.json"), JSON.stringify({ address: w.address, clave: w.privateKey }));
  const k = new Keeper({ rpc: "http://127.0.0.1:9", datos });
  k.comprobarRed = async () => {};
  k.tieneCodigo = async (a) => hay.has(a);
  k.proveedor = { estimateGas: async () => 2_000_000n };
  k.cartera = () => ({ reset: () => {}, sendTransaction: async (t) => { mandadas.push(t); hay.add(mandadas.length === 1 ? VENUS.moolah : VENUS.fabrica); return { hash: `0x${mandadas.length}` }; } });
  k.recibo = async () => ({ status: 1 });
  assert.equal(await k.hayVenus(), false);
  assert.deepEqual(await k.desplegarVenus(), ["0x1", "0x2"]);
  assert.deepEqual(mandadas.map((t) => [t.to, t.data, t.gasLimit]), [VENUS.inicial, VENUS.fabricaInicial].map((i) => [DESPLEGADOR, concat(["0x" + "00".repeat(32), i]), 2_400_000n]));
  // CREATE2, done by hand: where that contract puts them
  for (const [a, i] of [[VENUS.moolah, VENUS.inicial], [VENUS.fabrica, VENUS.fabricaInicial]]) assert.equal(getAddress("0x" + keccak256(concat(["0xff", DESPLEGADOR, "0x" + "00".repeat(32), keccak256(i)])).slice(26)), a);
  assert.equal(await k.hayVenus(), true);
  assert.deepEqual(await k.desplegarVenus(), [], "and never again");
  // far more gas than it should take is a sign of something else
  hay.clear();
  k.proveedor = { estimateGas: async () => 30_000_000n };
  await assert.rejects(k.desplegarVenus(), /should take less/);
});

test("the guard asks for them every half an hour until they are there, and only in live mode", async () => {
  const k = { hay: false, n: 0, hayVenus: async () => k.hay, desplegarVenus: async () => { k.n++; if (k.falla) throw new Error("no gas"); k.hay = true; return ["0xab"]; } }, dicho = [], r = { t: 1e12, modo: "ensayo" };
  const g = new Guardia({ defensa: { keeper: k, agente: { decir: (t) => dicho.push(t), datos: tmpdir() }, modo: () => r.modo, datos: tmpdir() }, datos: tmpdir(), ahora: () => r.t });
  assert.deepEqual([await g.venusListo(), k.n], [false, 0]);
  r.modo = "real"; k.falla = true; r.t += 31 * 60_000;
  assert.deepEqual([await g.venusListo(), await g.venusListo(), k.n], [false, false, 1]);
  assert.match(dicho.at(-1), /could not be put on BNB Chain: .*no gas.*Lista go on as always/);
  k.falla = false; r.t += 31 * 60_000;
  assert.deepEqual([await g.venusListo(), await g.venusListo(), k.n], [true, true, 2]);
  assert.match(dicho.at(-1), /bscscan\.com\/tx\/0xab/);
});

test("the radar's last borrowers there cross to the enclave, which draws a few that are always the same", async () => {
  const { traerCubierta, empaquetarTraslado, leerTraslado, reunirTraslado } = await import("../src/traslado.mjs");
  const [datos, comp, web, enc] = ["a", "b", "c", "d"].map((n) => mkdtempSync(join(tmpdir(), `shield-venus-${n}-`))), cubierta = join(comp, "cubierta.json"), destino = join(enc, "cubierta.json");
  const H = (c) => `0x${c.repeat(64)}`, venus = Array.from({ length: 300 }, () => Wallet.createRandom().address);
  const pon = (l, ms) => writeFileSync(cubierta, JSON.stringify({ formato: 1, generado_ms: ms, cuentas: [[H("a"), DE]], venus: l }));
  pon([...venus, "0x12", 7], 5);
  writeFileSync(join(datos, "agente.json"), JSON.stringify({ agent_id: "agt_00000001" }));
  writeFileSync(join(datos, "contratos.json"), JSON.stringify({ fabrica: OTRO }));
  const t = leerTraslado(empaquetarTraslado(reunirTraslado({ datos, cubierta })));
  writeFileSync(join(enc, "traslado.json"), JSON.stringify({ cubierta: t.cubierta }));
  const pedir = async () => new Response(leerEn(join(web, "cubierta.enc"))), leerEn = (f) => readFileSync(f, "utf8"), traer = async () => { publicarCubierta({ cubierta, web }); await traerCubierta({ datos: enc, destino, fetch: pedir }); return JSON.parse(leerEn(destino)).venus; };
  const una = await traer();
  assert.equal(una.length, 14);
  assert.ok(una.every((a) => venus.includes(a)));
  assert.ok(!leerEn(join(web, "cubierta.enc")).includes(una[0].slice(2)));
  // the list moves with each borrower, and the ones it draws hardly do
  const { utimesSync } = await import("node:fs");
  pon([...venus.slice(20), ...Array.from({ length: 20 }, () => Wallet.createRandom().address)], 6);
  utimesSync(cubierta, new Date(), new Date(Date.now() + 5000));
  assert.ok((await traer()).filter((a) => una.includes(a)).length >= 8);
  assert.equal(elegirCubierta([[H("a"), DE]], { propias: [], semilla: Buffer.alloc(32, 7) }).length, 1);
});
