// The radar page's ABI code and loan math (web/abi.js) against ethers and the watcher's numbers, and
// how it reads an address's loans (web/prestamos.js, which the mixnet page shares): what a visitor's
// browser reads and computes must match what Shield computes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { AbiCoder, Interface, Wallet, hexlify, randomBytes } from "ethers";

const ctx = { TextEncoder, crypto: globalThis.crypto };
vm.createContext(ctx);
for (const f of ["keccak.js", "abi.js", "prestamos.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), ctx);
const A = ctx.shieldAbi;
const abi = AbiCoder.defaultAbiCoder();
const multicall = new Interface(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)"]);
const moolah = new Interface([
  "function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
  "function getPrice((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams) view returns (uint256)",
  "function market(bytes32 id) view returns (uint128, uint128, uint128, uint128, uint128, uint128)",
  "function minLoan((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams) view returns (uint256)",
]);
const otros = new Interface(["function peek(address) view returns (uint256)", "function isEnabled(address) view returns (bool)"]);

test("the browser's calls and Multicall3 encoding are ethers'", () => {
  const id = hexlify(randomBytes(32));
  const quien = Wallet.createRandom().address;
  assert.equal(A.llamada("position(bytes32,address)", id, quien), moolah.encodeFunctionData("position", [id, quien]));
  const params = [Wallet.createRandom().address, Wallet.createRandom().address, Wallet.createRandom().address, Wallet.createRandom().address, 750000000000000000n];
  assert.equal(A.llamada("getPrice((address,address,address,address,uint256))", params), moolah.encodeFunctionData("getPrice", [params]));
  const llamadas = [
    { to: Wallet.createRandom().address, data: moolah.encodeFunctionData("market", [id]) },
    { to: Wallet.createRandom().address, data: "0x" },
    { to: Wallet.createRandom().address, data: hexlify(randomBytes(37)) },
  ];
  const esperado = multicall.encodeFunctionData("aggregate3", [llamadas.map((l) => [l.to, true, l.data])]);
  assert.equal(A.codificarAgregado(llamadas), esperado);
});

test("the browser decodes Multicall3's answer like ethers", () => {
  const resultados = [
    [true, abi.encode(["uint256", "uint128", "uint128"], [0n, 15_390_000_000_000_000_000_000_000n, 287_800_000_000_000_000n])],
    [false, "0x"],
    [true, hexlify(randomBytes(45))],
  ];
  const cruda = multicall.encodeFunctionResult("aggregate3", [resultados]);
  const r = A.decodificarAgregado(cruda);
  // (the page's arrays come from another realm: compare their contents)
  assert.deepEqual(JSON.parse(JSON.stringify(r.map((x) => [x.ok, x.data]))), resultados.map(([ok, d]) => [ok, d.toLowerCase()]));
  assert.deepEqual([...A.palabras(r[0].data)], [0n, 15_390_000_000_000_000_000_000_000n, 287_800_000_000_000_000n]);
});

test("the page's plan gives the watcher's numbers (plan.rs's spec example and the demo loan)", () => {
  const E18 = 10n ** 18n;
  // 85,000 USDT of debt, 1,000 shares at 145, LLTV 62.5 %: LTV 58.62 %, above the 57.5 % trigger; repay 8,875
  const p = A.plan({ colateral: 1000n * E18, deuda: 85_000n * E18, precio: 145n * 10n ** 36n, lltv: 625n * 10n ** 15n, caidaPct: 0, minimo: 15n * E18 });
  assert.equal(p.decision, "defender");
  assert.equal(p.repago, 8_875n * E18);
  assert.equal(A.aPct(p.ltvPrevisto), 58.6207);
  // a 24/7 price 11 % lower defends a loan that is fine at Lista's price (plan.rs's signal test)
  const q = A.plan({ colateral: 1000n * E18, deuda: 75_000n * E18, precio: 145n * 10n ** 36n, lltv: 625n * 10n ** 15n, caidaPct: 0, factor: 0.89 });
  assert.equal(q.decision, "defender");
  assert.equal(A.plan({ colateral: 1000n * E18, deuda: 75_000n * E18, precio: 145n * 10n ** 36n, lltv: 625n * 10n ** 15n, caidaPct: 0 }).decision, "vigilar");
  // the demo loan: 15.39 USDC against 0.2878 NVDAB at 140.6, LLTV 75 %: LTV 38.03 %, liquidated by a 49.3 % drop
  const precio = A.precioMercado(140_60000000n, 1_00000000n, 18, 18);
  const deuda = A.deudaDe(1539n * 10n ** 22n, 1539n * 10n ** 16n, 1539n * 10n ** 22n);
  assert.ok(deuda >= 1539n * 10n ** 16n && deuda <= 1539n * 10n ** 16n + 1n);
  const d = A.plan({ colateral: 2878n * 10n ** 14n, deuda, precio, lltv: 75n * 10n ** 16n, minimo: 15n * E18 });
  assert.equal(d.decision, "vigilar");
  assert.ok(Math.abs(A.aPct(d.ltv) - 38.03) < 0.01);
  assert.ok(Math.abs(d.caidaLiquidacion - 49.29) < 0.01);
  // close to the minimum loan the whole debt goes
  const t = A.plan({ colateral: 1000n * E18, deuda: 20n * E18, precio: 25n * 10n ** 33n, lltv: 75n * 10n ** 16n, minimo: 15n * E18 });
  assert.equal(t.decision, "defender");
  assert.equal(t.total, true);
  assert.equal(t.repago, 20n * E18);
  assert.match(A.nonceAleatorio(), /^0x[0-9a-f]{64}$/);
});

test("an address's loans are read a hundred markets at a time, and a call that fails spoils nothing else", async () => {
  const E18 = 10n ** 18n;
  const quien = Wallet.createRandom().address, usdc = Wallet.createRandom().address;
  const mercados = Array.from({ length: 130 }, (_, i) => ({ id: hexlify(randomBytes(32)), symbol: `S${i}`, loanSymbol: "USDC", loan: usdc, collateral: Wallet.createRandom().address, oracle: Wallet.createRandom().address, irm: Wallet.createRandom().address, lltv: "750000000000000000", decLoan: 18, decCollateral: 18 }));
  const [conUno, sinPrecio] = [mercados[7], mercados[120]];
  const L = ctx.shieldPrestamos.LISTA;
  // a node that answers what the contracts would
  const responder = (to, data) => {
    const f = [moolah, otros].map((x) => x.parseTransaction({ data })).find(Boolean);
    const m = mercados.find((x) => x.id === f.args[0] || x.collateral === f.args[0]?.collateralToken || x.collateral === f.args[0]);
    if (f.name === "position") {
      assert.deepEqual([to, f.args[1]], [L.moolah, quien]);
      const suyo = m === conUno || m === sinPrecio;
      return abi.encode(["uint256", "uint128", "uint128"], suyo ? [0n, 1539n * 10n ** 22n, 2878n * 10n ** 14n] : [0n, 0n, 0n]);
    }
    if (f.name === "market") return abi.encode(Array(6).fill("uint128"), [0n, 0n, 1539n * 10n ** 16n, 1539n * 10n ** 22n, 0n, 0n]);
    if (f.name === "getPrice") return m === sinPrecio ? null : abi.encode(["uint256"], [1406n * 10n ** 35n]);
    if (f.name === "peek") return to !== L.priceOracle || m === sinPrecio ? null : abi.encode(["uint256"], [f.args[0] === usdc ? 1_00000000n : 140_60000000n]);
    if (f.name === "isEnabled") return to === L.marketSwitch ? abi.encode(["bool"], [m !== conUno]) : null;
    return abi.encode(["uint256"], [15n * E18]);
  };
  let preguntas = 0;
  const pedir = async ([{ to, data }, bloque]) => {
    preguntas += 1;
    assert.deepEqual([to, bloque], [ctx.shieldPrestamos.MULTICALL, "latest"]);
    const [llamadas] = multicall.decodeFunctionData("aggregate3", data);
    assert.ok(llamadas.length <= 100);
    return multicall.encodeFunctionResult("aggregate3", [llamadas.map((c) => { const r = responder(c.target, c.callData); return [r !== null, r ?? "0x"]; })]);
  };
  const r = await ctx.shieldPrestamos.leer({ quien, mercados, pedir });
  assert.equal(preguntas, 3); // 130 positions at 100 a time, and everything about the two loans
  assert.deepEqual([...r].map((x) => x.m.symbol), ["S7", "S120"]);
  const [a, b] = r;
  assert.deepEqual([a.colateral, a.deuda, a.estado.precio, a.estado.usdColateral, a.estado.usdPrestado, a.estado.abierta, a.estado.minimo], [2878n * 10n ** 14n, 1539n * 10n ** 16n, 1406n * 10n ** 35n, 140.6, 1, false, 15n * E18]);
  assert.deepEqual([b.estado.precio, b.estado.usdColateral, b.estado.abierta], [0n, null, true], "without a price, it says so instead of making one up");
  assert.deepEqual([...await ctx.shieldPrestamos.leer({ quien, mercados: mercados.slice(20, 40), pedir })], []);
  await assert.rejects(ctx.shieldPrestamos.leer({ quien: "0x123", mercados, pedir }), /not a BNB Chain address/);
});
