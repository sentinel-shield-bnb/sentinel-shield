// The app reads by itself what it is asked to sign: here, everything that the site writes, and the same with something changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { leer } from "../src/nucleo/lectura.ts";
import { A, E18, L, LISTA, NVIDIA, V } from "./sitio.mjs";

const YO = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", OTRO = "0x00000000000000000000000000000000DeaDBeef";
const TESLA = "0x5b1910eAaD6450E50f816082Aa078C41F10C292f", { USDC, USDT, BNB } = L.DINERO;
const de = (t) => leer({ a: t.to, datos: t.data, valor: t.value ?? 0n }, YO);
const m = (x) => x.toLowerCase();
const camino = (a, b, casa) => L.caminosEntre({ de: a, a: b, n: E18 }).filter((x) => x.casa === casa).at(-1).r;
const cambio = (casa, a, b, mas = {}) => L.cambiar({ casa, r: camino(a, b, casa), n: 20n * E18, minimo: 7n, quien: YO, hasta: 1_900_000_000, ...mas });

test("a swap, of any token into any other, at both exchanges", () => {
  for (const casa of L.CASAS) for (const [a, b] of [[USDC.token, NVIDIA.collateral], [NVIDIA.collateral, USDT.token], [NVIDIA.collateral, TESLA], [USDT.token, USDC.token]]) {
    const l = de(cambio(casa, a, b));
    assert.deepEqual([l.tipo, l.nombre, l.ajeno], ["cambio", casa.nombre, false]);
    assert.deepEqual([l.da, l.recibe], [[{ token: m(a), n: 20n * E18 }], [{ token: m(b), n: 7n }]]);
  }
});

test("BNB goes in with the transaction, and comes out unwrapped", () => {
  for (const casa of L.CASAS) {
    const entra = de(cambio(casa, BNB.token, NVIDIA.collateral, { valor: 20n * E18 }));
    assert.deepEqual([entra.tipo, entra.da, entra.recibe, entra.ajeno], ["cambio", [{ token: null, n: 20n * E18 }], [{ token: m(NVIDIA.collateral), n: 7n }], false]);
    const sale = de(cambio(casa, NVIDIA.collateral, BNB.token, { nativo: true }));
    assert.deepEqual([sale.tipo, sale.da, sale.recibe, sale.ajeno], ["cambio", [{ token: m(NVIDIA.collateral), n: 20n * E18 }], [{ token: null, n: 7n }], false]);
    // more BNB than what is swapped would stay in the exchange, for whoever picks it up
    assert.equal(de(cambio(casa, BNB.token, NVIDIA.collateral, { valor: 21n * E18 })).tipo, "desconocido");
    assert.equal(de(cambio(casa, USDC.token, NVIDIA.collateral, { valor: 1n })).tipo, "desconocido");
  }
});

test("a swap that pays somebody else is said to", () => {
  const [casa] = L.CASAS;
  assert.equal(de(cambio(casa, USDC.token, NVIDIA.collateral, { quien: OTRO })).ajeno, true);
  assert.equal(de(cambio(casa, USDC.token, BNB.token, { quien: OTRO, nativo: true })).ajeno, true);
  // left inside the exchange, and nobody takes it out
  assert.equal(de(cambio(casa, USDC.token, NVIDIA.collateral, { quien: "0x" + "2".padStart(40, "0") })).ajeno, true);
  // the same call at a contract that isn't an exchange
  const t = cambio(casa, USDC.token, NVIDIA.collateral);
  assert.equal(de({ ...t, to: OTRO }).tipo, "desconocido");
});

test("the four moves of a loan", () => {
  const q = L.lista(LISTA), prestan = m(NVIDIA.loan), accion = m(NVIDIA.collateral);
  const casos = [
    [q.dejar(NVIDIA, 3n * E18, YO), "dejar", [{ token: accion, n: 3n * E18 }], []],
    [q.pedir(NVIDIA, 15n * E18, YO), "pedir", [], [{ token: prestan, n: 15n * E18, todo: false }]],
    [q.devolver(NVIDIA, { n: 5n * E18 }, YO), "devolver", [{ token: prestan, n: 5n * E18, todo: false }], []],
    [q.devolver(NVIDIA, { partes: 777n }, YO), "devolver", [{ token: prestan, n: 0n, todo: true }], []],
    [q.retirar(NVIDIA, E18, YO), "retirar", [], [{ token: accion, n: E18 }]],
  ];
  for (const [t, tipo, da, recibe] of casos) {
    const l = de(t);
    assert.deepEqual([l.tipo, l.da, l.recibe, l.ajeno, l.nombre], [tipo, da, recibe, false, "Lista"]);
  }
  // the same for somebody else, or in a market that takes its prices from who knows where
  for (const t of [q.dejar(NVIDIA, E18, OTRO), q.pedir(NVIDIA, E18, OTRO), q.devolver(NVIDIA, { n: 1n }, OTRO), q.retirar(NVIDIA, E18, OTRO)]) assert.equal(de(t).ajeno, true);
  for (const t of [q.dejar({ ...NVIDIA, oracle: OTRO }, E18, YO), q.pedir({ ...NVIDIA, oracle: OTRO }, E18, YO)]) assert.equal(de(t).ajeno, true);
  // borrowing for oneself and sending it to another one
  const pide = q.pedir(NVIDIA, E18, YO).data;
  assert.equal(de({ to: LISTA, data: pide.slice(0, -40) + m(OTRO).slice(2) }).ajeno, true);
  // leaving the shares and calling something else on the way
  const deja = q.dejar(NVIDIA, E18, YO).data;
  assert.equal(de({ to: LISTA, data: deja.slice(0, -64) + "1".padStart(64, "0") + "aa".padEnd(64, "0") }).tipo, "desconocido");
});

test("letting somebody take a token: only the exchanges and Lista, and never for ever", () => {
  for (const [quien, nombre] of [[L.CASAS[0].router, "Uniswap"], [L.CASAS[1].router, "PancakeSwap"], [LISTA, "Lista"]]) {
    const l = de(L.aprobar(USDC.token, quien, 20n * E18));
    assert.deepEqual([l.tipo, l.nombre, l.ajeno, l.da[0].n], ["permiso", nombre, false, 20n * E18]);
    assert.equal(de(L.aprobar(USDC.token, quien, 2n ** 256n - 1n)).ajeno, true);
  }
  assert.deepEqual([de(L.aprobar(USDC.token, OTRO, 1n)).tipo, de(L.aprobar(USDC.token, OTRO, 1n)).ajeno], ["permiso", true]);
});

test("sending, which is always for somebody else", () => {
  const t = { to: USDC.token, data: A.llamada("transfer(address,uint256)", OTRO, 5n * E18) };
  assert.deepEqual(de(t), { tipo: "envio", da: [{ token: m(USDC.token), n: 5n * E18 }], recibe: [], quien: m(OTRO), nombre: null, ajeno: true });
  const b = de({ to: OTRO, data: "0x", value: 7n });
  assert.deepEqual([b.tipo, b.da, b.quien, b.ajeno], ["envio", [{ token: null, n: 7n }], m(OTRO), true]);
});

test("anything else isn't known, and nothing makes it fail", () => {
  const raras = ["0x12345678", "0x1234", "0x095ea7b3", "0xa9059cbb" + "ff".repeat(64), A.llamada("setApprovalForAll(address,bool)", OTRO, 1n), A.llamada("transferFrom(address,address,uint256)", YO, OTRO, 1n), A.llamada("permit(address,address,uint256)", YO, OTRO, 1n)];
  for (const a of [OTRO, USDC.token, LISTA, L.CASAS[0].router]) for (const datos of raras) { const l = leer({ a, datos, valor: 0n }, YO); assert.deepEqual([l.tipo, l.ajeno], ["desconocido", true], `${a} ${datos.slice(0, 12)}`); assert.ok(l.porque); }
  // what the site writes, cut anywhere, is nothing
  const t = cambio(L.CASAS[1], USDC.token, NVIDIA.collateral), texto = (x) => JSON.stringify(de({ ...t, data: x }), (k, v) => (typeof v === "bigint" ? String(v) : v)), bien = texto(t.data);
  for (let i = 10; i < t.data.length; i += 64) assert.equal(de({ ...t, data: t.data.slice(0, i) }).tipo, "desconocido");
  // and a change in who gets it, how much goes, the least that comes or any of the two tokens is never read as if it were the same
  const via = camino(USDC.token, NVIDIA.collateral, L.CASAS[1]).slice(2), donde = t.data.indexOf(via), cambia = (i) => t.data.slice(0, i) + (t.data[i] === "1" ? "2" : "1") + t.data.slice(i + 1);
  assert.ok(donde > 0);
  for (const [que, i] of Object.entries({ quien: donde - 193, cuanto: donde - 129, minimo: donde - 65, primera: donde + 39, ultima: donde + via.length - 1 })) assert.notEqual(texto(cambia(i)), bien, que);
});

// ----- several steps in one transaction, at the address of a loan
const VUELVE = "0x2222222222222222222222222222222222222222", q = L.enUna(LISTA), casa = L.CASAS[1], HASTA = 1_900_000_000;
const c = { casa, r: camino(USDC.token, NVIDIA.collateral, casa), minimo: 2n * E18 }, venta = { casa, r: camino(NVIDIA.collateral, USDC.token, casa), minimo: 40n * E18 };
const hay = { usdc: 35n * E18, acciones: E18, colateral: 3n * E18, partes: 9n * 10n ** 24n, deuda: 30n * E18 };
const junta = (pasos, a = YO) => leer({ a, datos: L.lote(pasos), valor: 0n }, YO);

test("the whole of a loan in one transaction: bought, locked, borrowed, and where the dollars go", () => {
  const l = junta(q.abrir({ m: NVIDIA, yo: YO, vuelve: VUELVE, n: 30n * E18, c, hay, pido: 16n * E18, hasta: HASTA }));
  assert.deepEqual([l.tipo, l.quien, l.ajeno], ["varias", m(YO), true]);
  assert.deepEqual(l.pasos.map((x) => x.tipo), ["permiso", "cambio", "permiso", "dejar", "pedir"]);
  const [, compra, , deja, pide] = l.pasos;
  assert.deepEqual([compra.da, compra.recibe, compra.ajeno], [[{ token: m(USDC.token), n: 30n * E18 }], [{ token: m(NVIDIA.collateral), n: 2n * E18 }], false]);
  assert.equal(deja.da[0].n, 3n * E18); // what it will buy at least, and what there was
  assert.deepEqual([pide.recibe[0].n, pide.para], [16n * E18, VUELVE]);
  assert.ok(l.pasos.filter((x) => x.tipo === "permiso").every((x) => !x.ajeno));
});

test("and the whole way back: paid, out, sold, and all of it in one payment", () => {
  const l = junta(q.cerrar({ m: NVIDIA, yo: YO, vuelve: VUELVE, hay, c: venta, hasta: HASTA }));
  assert.deepEqual(l.pasos.map((x) => x.tipo), ["permiso", "devolver", "retirar", "permiso", "cambio", "envio"]);
  const sale = l.pasos.at(-1);
  // the sale's minimum and what is left of what came to pay the debt with
  assert.deepEqual([sale.quien, sale.da[0].n], [VUELVE, 40n * E18 + 35n * E18 - L.conIntereses(30n * E18)]);
  assert.equal(l.pasos[4].da[0].n, 4n * E18);
  for (const [pasos, tipos] of [
    [q.comprar({ m: NVIDIA, yo: YO, n: 30n * E18, c, hasta: HASTA }), ["permiso", "cambio"]], [q.vender({ m: NVIDIA, vuelve: VUELVE, n: E18, c: venta, hasta: HASTA }), ["permiso", "cambio"]],
    [q.pedir({ m: NVIDIA, yo: YO, vuelve: VUELVE, dejo: E18, pido: 16n * E18 }), ["permiso", "dejar", "pedir"]], [q.devolver({ m: NVIDIA, yo: YO, n: 5n * E18 }), ["permiso", "devolver"]],
    [q.librar({ m: NVIDIA, yo: YO, hay }), ["permiso", "devolver", "retirar"]], [q.guardar({ m: NVIDIA, vuelve: VUELVE, hay }), ["envio"]],
  ]) assert.deepEqual(junta(pasos).pasos.map((x) => x.tipo), tipos);
  // what is bought and stays is nobody else's business; what is sold goes straight to the hidden balance
  assert.equal(junta(q.comprar({ m: NVIDIA, yo: YO, n: 30n * E18, c, hasta: HASTA })).ajeno, false);
  assert.equal(junta(q.vender({ m: NVIDIA, vuelve: VUELVE, n: E18, c: venta, hasta: HASTA })).pasos[1].para, VUELVE);
});

test("anything strange among the steps, and none of it is known", () => {
  const bien = q.abrir({ m: NVIDIA, yo: YO, vuelve: VUELVE, n: 30n * E18, c, hay, pido: 16n * E18, hasta: HASTA });
  const mal = [[...bien, { to: OTRO, data: "0x12345678" }], [{ to: YO, data: L.lote(bien) }], [], Array.from({ length: 13 }, () => bien[0]), [{ ...bien[1], value: 1n }, ...bien.slice(2)]];
  for (const l of mal) assert.equal(junta(l).tipo, "desconocido");
  // the same steps asked of anybody else's address
  assert.equal(junta(bien, OTRO).tipo, "desconocido");
  const d = L.lote(bien);
  for (const roto of [d.slice(0, -64), d.replace("34fcd5be", "b61d27f6"), d.slice(0, 74) + "ff" + d.slice(76), d.slice(0, 10) + "f".repeat(64) + d.slice(74)]) assert.equal(leer({ a: YO, datos: roto, valor: 0n }, YO).tipo, "desconocido");
  // and letting somebody unknown take the money, in the middle, is seen
  assert.equal(junta([L.aprobar(USDC.token, OTRO, E18), ...bien]).pasos[0].ajeno, true);
});

test("the moves of a loan on Venus, one by one: all of them for whoever signs", () => {
  for (const x of V.MERCADOS) {
    const q = L.casa(x, LISTA), prestan = m(x.loan), deja = m(x.collateral);
    for (const [t, tipo, da, recibe] of [
      [q.dejar(x, 3n * E18, YO), "dejar", [{ token: deja, n: 3n * E18 }], []],
      [q.entrar(), "usar", [], [{ token: deja, n: 0n, todo: true }]],
      [q.pedir(x, 15n * E18, YO), "pedir", [], [{ token: prestan, n: 15n * E18 }]],
      [q.devolver(x, { n: 5n * E18 }, YO), "devolver", [{ token: prestan, n: 5n * E18, todo: false }], []],
      [q.devolver(x, { partes: 777n }, YO), "devolver", [{ token: prestan, n: (1n << 256n) - 1n, todo: true }], []],
      [q.retirar(x, E18, YO), "retirar", [], [{ token: deja, n: E18 }]],
      [q.retirar(x, E18, YO, 4970630n), "retirar", [], [{ token: deja, n: 0n, todo: true }]],
    ]) {
      const l = de(t);
      assert.deepEqual([l.tipo, l.da, l.recibe, l.ajeno, l.nombre], [tipo, da, recibe, false, "Venus"]);
    }
    for (const quien of [q.toma, q.cobra]) { const l = de(L.aprobar(x.collateral, quien, E18)); assert.deepEqual([l.tipo, l.nombre, l.ajeno], ["permiso", "Venus", false]); }
    // the same calls at the wrong one of its contracts, or in the name of something that isn't here
    assert.equal(de({ ...q.pedir(x, E18), to: q.toma }).tipo, "desconocido");
    assert.equal(de({ ...q.dejar(x, E18), to: q.cobra }).tipo, "desconocido");
    assert.equal(de({ to: q.entrar().to, data: q.entrar().data.slice(0, -40) + OTRO.slice(2) }).tipo, "desconocido");
    assert.equal(de({ to: q.toma, data: A.llamada("transfer(address,uint256)", OTRO, E18) }).tipo, "desconocido", "what Venus keeps could be sent to somebody else");
  }
});

test("BNB turns into its token and back, one for one", () => {
  const w = m(L.DINERO.BNB.token), ida = de(V.envolver(E18)), vuelta = de(V.desenvolver(E18));
  assert.deepEqual([ida.tipo, ida.da, ida.recibe, ida.ajeno], ["envolver", [{ token: null, n: E18 }], [{ token: w, n: E18 }], false]);
  assert.deepEqual([vuelta.tipo, vuelta.da, vuelta.recibe, vuelta.ajeno], ["envolver", [{ token: w, n: E18 }], [{ token: null, n: E18 }], false]);
  assert.equal(de({ ...V.envolver(E18), to: OTRO }).tipo, "desconocido");
});

test("a whole loan on Venus in one transaction, and the whole way back", () => {
  const [x] = V.MERCADOS, [casa] = L.CASAS, q = L.enUna(LISTA), VUELVE = "0x5e5E5e5E5E5e5E5E5E5e5E5E5E5e5e5E5e5E5e5E", yo = YO, hay = { usdc: 0n, acciones: 0n, colateral: 0n, partes: 0n, deuda: 0n, vales: 0n };
  const c = { casa, r: camino(USDC.token, x.collateral, casa), minimo: E18 / 20n }, lote = (l) => leer({ a: yo, datos: L.lote(l), valor: 0n }, yo);
  const ida = lote(q.abrir({ m: x, yo, vuelve: VUELVE, n: 25n * E18, c, pido: 12n * E18, hay, hasta: 1_900_000_000 }));
  assert.deepEqual(ida.pasos.map((p) => p.tipo), ["permiso", "cambio", "permiso", "dejar", "usar", "pedir", "envio"]);
  assert.deepEqual([ida.ajeno, ida.pasos.at(-1).quien, ida.pasos.at(-1).da], [true, m(VUELVE), [{ token: m(x.loan), n: 12n * E18 }]]);
  const vuelta = lote(q.cerrar({ m: x, yo, vuelve: VUELVE, c: { ...c, r: camino(x.collateral, USDC.token, casa), minimo: 22n * E18 }, hay: { ...hay, usdc: 13n * E18, colateral: E18 / 20n, partes: 12n * E18 * 10n ** 6n, deuda: 12n * E18, vales: 4970630n }, hasta: 1_900_000_000 }));
  assert.deepEqual(vuelta.pasos.map((p) => p.tipo), ["permiso", "devolver", "retirar", "permiso", "cambio", "envio"]);
  assert.ok(vuelta.pasos.slice(0, -1).every((p) => !p.ajeno), "only the last one is for somebody else");
});
