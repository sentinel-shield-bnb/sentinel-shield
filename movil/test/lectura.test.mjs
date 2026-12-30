// The app reads by itself what it is asked to sign: here, everything that the site writes, and the same with something changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { leer } from "../src/nucleo/lectura.ts";
import { A, E18, L, LISTA, NVIDIA } from "./sitio.mjs";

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
