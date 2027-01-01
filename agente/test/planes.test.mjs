// What the enclave takes signed for the address of a loan: everything that the page writes, and nothing that sends money
// anywhere else.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { AbiCoder, Interface, Wallet, keccak256 } from "ethers";
import { MONEDAS, MOOLAH } from "../src/config.mjs";
import { MERCADOS } from "../src/gente.mjs";
import { DELEGADO, leerFirmada, revisarPasos } from "../src/planes.mjs";

const ctx = { TextEncoder, TextDecoder, crypto: globalThis.crypto };
vm.createContext(ctx);
for (const f of ["keccak.js", "abi.js", "lista.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), ctx);
const L = ctx.shieldLista, E18 = 10n ** 18n, USDC = MONEDAS.usdc.token, q = L.enUna(MOOLAH);
const DE = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", VUELVE = "0x1111111111222222222233333333334444444444", OTRO = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
// NVIDIA's market on Lista, as it is on BNB Chain: its number is the hash of these five
const NVDA = MERCADOS.find((x) => x.simbolo === "NVDAB"), m = { loan: USDC, collateral: NVDA.token, oracle: "0x526D09c604A17D98cb1f260a7774A239990dbDfb", irm: "0xFe7dAe87Ebb11a7BEB9F534BB23267992d9cDe7c", lltv: "750000000000000000" };
const como = { de: DE, mercado: NVDA.mercado, token: NVDA.token, vuelve: VUELVE }, [casa, otra] = L.CASAS;
const hay = { usdc: 3n * E18, acciones: 2n * E18, colateral: E18, partes: 777n, deuda: 25n * E18 }, x = { m, yo: DE, vuelve: VUELVE, hay, hasta: 1_800_000_000 };
const compra = { casa, r: L.ruta({ casa, accion: m.collateral, comision: 500, con: "USDC" }), minimo: E18 }, venta = { casa: otra, r: L.ruta({ casa: otra, accion: m.collateral, comision: 2500, con: "USDC", vender: true }), minimo: 50n * E18 };
/** Everything that is done there, as the page writes it, and whether money comes back. */
const TODO = {
  open: [q.abrir({ ...x, n: 45n * E18, c: compra, pido: 25n * E18 }), true], buy: [q.comprar({ ...x, n: 45n * E18, c: compra }), false], borrow: [q.pedir({ ...x, dejo: E18, pido: 5n * E18 }), true],
  sell: [q.cerrar({ ...x, hay: { ...hay, colateral: 0n, partes: 0n, deuda: 0n }, c: venta }), true], close: [q.cerrar({ ...x, c: venta }), true], repay: [q.devolver({ ...x, n: 5n * E18 }), false],
  free: [q.librar(x), false], rest: [[...q.librar(x), L.enviar(USDC, VUELVE, E18)], true], back: [q.guardar(x), true],
};

test("the market of a loan is the hash of what it is made of: the eight of them that are Lista's, as it has them", () => {
  const limites = { TSLAB: 75, NVDAB: 75, GOOGLB: 70, METAB: 70, SPYB: 85, QQQB: 75, CRCLB: 60, SPCXB: 50 }, hash = (x) => keccak256(AbiCoder.defaultAbiCoder().encode(["address", "address", "address", "address", "uint256"], Object.values(x)));
  assert.equal(hash(m), NVDA.mercado);
  const deLista = MERCADOS.filter((x) => !x.venus);
  assert.equal(deLista.length, 8);
  for (const x of deLista) assert.equal(hash({ ...m, collateral: x.token, lltv: BigInt(limites[x.simbolo]) * 10n ** 16n }), x.mercado, x.simbolo);
});

test("everything that the page writes is taken, for that loan and no other", () => {
  for (const [que, [pasos, vuelve]] of Object.entries(TODO)) {
    assert.equal(revisarPasos(L.lote(pasos), como), vuelve, que);
    // dollars that go back are the same for any of their loans
    if (que === "back") continue;
    const otro = MERCADOS.find((y) => y.simbolo === "TSLAB");
    assert.throws(() => revisarPasos(L.lote(pasos), { ...como, mercado: otro.mercado, token: otro.token }), /isn't done from here/, `${que}, for another share`);
    assert.throws(() => revisarPasos(L.lote(pasos), { ...como, de: OTRO }), /isn't done from here/, `${que}, from another address`);
  }
});

test("with any of its addresses changed for somebody else's, it isn't", () => {
  const limpio = (a) => a.slice(2).toLowerCase();
  let cambios = 0;
  for (const [que, [pasos]] of Object.entries(TODO)) {
    const data = L.lote(pasos);
    for (const a of [DE, VUELVE, USDC, NVDA.token, MOOLAH, casa.router, otra.router, m.oracle, m.irm]) {
      for (let i = data.indexOf(limpio(a)); i >= 0; i = data.indexOf(limpio(a), i + 40)) {
        cambios++;
        assert.throws(() => revisarPasos(data.slice(0, i) + limpio(OTRO) + data.slice(i + 40), como), /isn't done from here/, `${que}: ${a} at ${i}`);
      }
    }
  }
  assert.ok(cambios > 90, `${cambios} changes tried`);
});

test("nor with one step more, whatever it is", () => {
  const i = new Interface(["function approve(address,uint256)", "function transfer(address,uint256)", "function transferFrom(address,address,uint256)", "function setAuthorization(address,bool)", "function executeBatch((address,uint256,bytes)[])"]);
  const mas = [
    [{ to: USDC, data: i.encodeFunctionData("transfer", [OTRO, 1n]) }, /somewhere else/], [{ to: NVDA.token, data: i.encodeFunctionData("transfer", [VUELVE, 1n]) }, /somewhere else/], [{ to: USDC, data: i.encodeFunctionData("approve", [OTRO, 1n]) }, /let take something/],
    [{ to: OTRO, data: i.encodeFunctionData("approve", [MOOLAH, 1n]) }, /let take something/], [{ to: USDC, data: i.encodeFunctionData("transferFrom", [DE, OTRO, 1n]) }, /nobody knows/], [{ to: MOOLAH, data: i.encodeFunctionData("setAuthorization", [OTRO, true]) }, /nobody knows/],
    [{ to: DE, data: i.encodeFunctionData("executeBatch", [[]]) }, /nobody knows|isn't/], [{ to: OTRO, data: "0x" }, /nobody knows/], [{ to: VUELVE, data: "0x", value: 1n }, /sends BNB/], [{ ...L.enviar(USDC, VUELVE, 1n), value: 1n }, /sends BNB/], [L.enviar(USDC, VUELVE, 1n), /one payment only/],
  ];
  for (const [paso, porque] of mas) assert.throws(() => revisarPasos(L.lote([...TODO.close[0], paso]), como), porque);
  assert.throws(() => revisarPasos(L.lote(TODO.open[0]), { ...como, vuelve: null }), /somebody else/);
  for (const d of ["0x", "0x34fcd5be", "0x12345678", L.lote(TODO.open[0]).slice(0, 900)]) assert.throws(() => revisarPasos(d, como), /isn't done from here/);
});

test("the whole of it, signed: the same bytes that the phone reads", async () => {
  const w = new Wallet("0x" + "5c".repeat(32)), yo = w.address, pasos = q.abrir({ ...x, yo, n: 45n * E18, c: compra, pido: 25n * E18 });
  const cruda = await w.signTransaction({ type: 4, chainId: 56, nonce: 0, to: yo, data: L.lote(pasos), value: 0n, gasLimit: L.GAS_DE.open, maxFeePerGas: 55_000_000n, maxPriorityFeePerGas: 55_000_000n, authorizationList: [await w.authorize({ address: DELEGADO, nonce: 1, chainId: 56 })] });
  assert.ok(cruda.length < 24_000);
  assert.equal(revisarPasos(leerFirmada(cruda, { de: yo }).data, { ...como, de: yo }), true);
});
