// The app's calls to Lista and Uniswap (web/lista.js), against ethers' own encoding.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { AbiCoder, Interface, Transaction, Wallet, getAddress, solidityPacked } from "ethers";

const ctx = { TextEncoder, TextDecoder, crypto: globalThis.crypto };
vm.createContext(ctx);
for (const f of ["keccak.js", "abi.js", "lista.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), ctx);
const L = ctx.shieldLista;
const m = { loan: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", collateral: "0x5b1910eaad6450e50f816082aa078c41f10c292f", oracle: "0x526D09c604A17D98cb1f260a7774A239990dbDfb", irm: "0xFe7dAe87Ebb11a7BEB9F534BB23267992d9cDe7c", lltv: "750000000000000000" };
const YO = "0xFcC4343f766Af57a157BCe775631eaC1736a3b38", MOOLAH = "0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C";
const P = "(address loanToken,address collateralToken,address oracle,address irm,uint256 lltv)";
const E18 = 10n ** 18n;
const pm = [m.loan, m.collateral, m.oracle, m.irm, BigInt(m.lltv)];

test("Lista: leaving shares, borrowing, paying back and taking them out, as its contract reads them", () => {
  const i = new Interface([
    `function supplyCollateral(${P},uint256 assets,address onBehalf,bytes data)`, `function borrow(${P},uint256 assets,uint256 shares,address onBehalf,address receiver)`,
    `function repay(${P},uint256 assets,uint256 shares,address onBehalf,bytes data)`, `function withdrawCollateral(${P},uint256 assets,address onBehalf,address receiver)`,
    "function approve(address,uint256)",
  ]);
  const q = L.lista(MOOLAH);
  assert.equal(q.dejar(m, 3n * E18, YO).to, MOOLAH);
  assert.equal(q.dejar(m, 3n * E18, YO).data, i.encodeFunctionData("supplyCollateral", [pm, 3n * E18, YO, "0x"]));
  assert.equal(q.pedir(m, 18n * E18, YO).data, i.encodeFunctionData("borrow", [pm, 18n * E18, 0n, YO, YO]));
  assert.equal(q.devolver(m, { n: 5n * E18 }, YO).data, i.encodeFunctionData("repay", [pm, 5n * E18, 0n, YO, "0x"]));
  assert.equal(q.devolver(m, { partes: 777n }, YO).data, i.encodeFunctionData("repay", [pm, 0n, 777n, YO, "0x"]));
  assert.equal(q.retirar(m, E18, YO).data, i.encodeFunctionData("withdrawCollateral", [pm, E18, YO, YO]));
  assert.deepEqual({ ...L.aprobar(m.collateral, MOOLAH, 3n) }, { to: m.collateral, data: i.encodeFunctionData("approve", [MOOLAH, 3n]) });
});

test("the exchanges: the way each currency takes, the price asked for and the swap with its deadline", () => {
  const u = L.DINERO.USDT.token, c = L.DINERO.USDC.token, b = L.DINERO.BNB.token, x = m.collateral;
  const [uni, pcs] = L.CASAS;
  assert.equal(L.ruta({ casa: uni, accion: x, comision: 500, con: "USDT" }), solidityPacked(["address", "uint24", "address"], [u, 500, x]));
  assert.equal(L.ruta({ casa: uni, accion: x, comision: 3000, con: "USDC" }), solidityPacked(["address", "uint24", "address", "uint24", "address"], [c, 100, u, 3000, x]));
  assert.equal(L.ruta({ casa: uni, accion: x, comision: 500, con: "BNB" }), solidityPacked(["address", "uint24", "address", "uint24", "address"], [b, 500, u, 500, x]));
  assert.equal(L.ruta({ casa: pcs, accion: x, comision: 2500, con: "USDC", vender: true }), solidityPacked(["address", "uint24", "address", "uint24", "address"], [x, 2500, u, 100, c]));
  const q = new Interface(["function quoteExactInput(bytes path,uint256 amountIn) returns (uint256,uint160[],uint32[],uint256)"]);
  const todos = L.caminos({ accion: x, con: "USDC", n: 25n * E18 });
  assert.equal(todos.length, 8);
  for (const t of todos) {
    assert.equal(t.to, t.casa.precios);
    assert.equal(t.data, q.encodeFunctionData("quoteExactInput", [t.r, 25n * E18]));
  }
  // what they answered on 27 December for 25 USDC of Tesla: Uniswap, a little more
  const sale = (n) => ({ ok: true, data: q.encodeFunctionResult("quoteExactInput", [n, [1n], [0], 130778n]) });
  const no = { ok: false, data: "0x" };
  const g = L.mejor(todos, [sale(63801872410219234n), no, sale(0n), no, sale(63679503021054128n), no, no, no]);
  assert.deepEqual([g.casa.nombre, g.comision, g.sale], ["Uniswap", 500, 63801872410219234n]);
  assert.equal(L.mejor(todos, todos.map(() => no)), null);
  // how far from Lista's price: on 28 December, at 08:07 UTC, 24.95 USDC of NVIDIA and of Google
  const lejos = (sale, precio) => L.distancia({ n: 2495n * 10n ** 16n, sale, precio });
  assert.equal(lejos(180916179403770500n, 137392n * 10n ** 33n).toFixed(1), "0.4");
  assert.equal(lejos(77911609887502060n, 287452527546100606223705740278889850094n).toFixed(1), "11.4");
  assert.ok(lejos(95000000000000000n, 287452527546100606223705740278889850094n) < -8);
  for (const [sale, precio] of [[0n, 1n], [1n, 0n]]) assert.equal(lejos(sale, precio), null);
  const s = new Interface(["function multicall(uint256 deadline,bytes[] data) payable returns (bytes[])", "function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum)) payable returns (uint256)"]);
  for (const { casa, r } of [todos[0], todos[4], { casa: uni, r: L.ruta({ casa: uni, accion: x, comision: 500, con: "USDT" }) }]) {
    const t = L.cambiar({ casa, r, n: 25n * E18, minimo: 6n, quien: YO, hasta: 1_800_000_000, valor: 9n });
    assert.equal(t.to, casa.router);
    assert.equal(t.value, 9n);
    assert.equal(t.data, s.encodeFunctionData("multicall", [1_800_000_000n, [s.encodeFunctionData("exactInput", [[r, YO, 25n * E18, 6n]])]]));
  }
  for (const a of [...L.CASAS.flatMap((k) => [k.precios, k.router]), ...Object.values(L.DINERO).map((d) => d.token)]) assert.equal(getAddress(a), a, "checksummed");
});

// what is signed at the address of a loan, each word of it as the contracts read it
const iLote = new Interface(["function executeBatch((address target,uint256 value,bytes data)[] calls)"]);
const iTodo = new Interface([
  `function supplyCollateral(${P} market,uint256 assets,address onBehalf,bytes data)`, `function borrow(${P} market,uint256 assets,uint256 shares,address onBehalf,address receiver)`,
  `function repay(${P} market,uint256 assets,uint256 shares,address onBehalf,bytes data)`, `function withdrawCollateral(${P} market,uint256 assets,address onBehalf,address receiver)`,
  "function approve(address spender,uint256 amount)", "function transfer(address to,uint256 amount)",
  "function multicall(uint256 deadline,bytes[] data) payable returns (bytes[])", "function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum)) payable returns (uint256)",
]);
/** Each step, read back: [to, name, {its arguments}]. */
const leidos = (pasos) => Array.from(iLote.decodeFunctionData("executeBatch", L.lote(pasos)).calls).map(({ target, value, data }) => {
  assert.equal(value, 0n);
  const x = iTodo.parseTransaction({ data });
  if (x.name !== "multicall") return [target, x.name, x.args.toObject()];
  assert.equal(x.args.data.length, 1);
  return [target, "swap", { hasta: x.args.deadline, ...iTodo.decodeFunctionData("exactInput", x.args.data[0])[0].toObject() }];
});

test("several steps in one transaction: as ethers writes it, whatever there is in each", () => {
  const pasos = [{ to: m.loan, data: "0x1234567890" }, { to: MOOLAH, data: "0x" + "ab".repeat(64), value: 7n }, { to: YO, data: "0x" }];
  assert.equal(L.lote(pasos), iLote.encodeFunctionData("executeBatch", [pasos.map((x) => [x.to, x.value ?? 0n, x.data])]));
  assert.equal(L.lote([]), iLote.encodeFunctionData("executeBatch", [[]]));
  assert.equal(getAddress(L.DELEGADO), L.DELEGADO);
});

test("a loan at its own address: its dollars go straight to where they are hidden, and the way back is one payment", () => {
  const q = L.enUna(MOOLAH), vuelve = "0x1111111111111111111111111111111111111111", [casa] = L.CASAS, r = L.ruta({ casa, accion: m.collateral, comision: 500, con: "USDC" }), v = L.ruta({ casa, accion: m.collateral, comision: 500, con: "USDC", vender: true }), hasta = 1_800_000_000;
  const nada = { usdc: 0n, acciones: 0n, colateral: 0n, partes: 0n, deuda: 0n }, x = { m, yo: YO, vuelve, hasta };
  const token = getAddress(m.collateral), cambio = (path, recipient, amountIn, amountOutMinimum) => ({ hasta: BigInt(hasta), path, recipient, amountIn, amountOutMinimum }), permiso = (spender, amount) => ({ spender, amount });
  const quien = (l, k) => l.find((y) => y[1] === k)[2];
  // opening: what is locked is the least that the swap gives, with what there was; and what is borrowed never touches the address
  const abre = leidos(q.abrir({ ...x, n: 45n * E18, pido: 25n * E18, hay: { ...nada, acciones: 2n }, c: { casa, r, minimo: 300n } }));
  assert.deepEqual(abre.map((y) => `${y[0] === token ? "share" : y[0] === m.loan ? "USDC" : y[0] === MOOLAH ? "Lista" : "exchange"} ${y[1]}`), ["USDC approve", "exchange swap", "share approve", "Lista supplyCollateral", "Lista borrow"]);
  assert.deepEqual(abre[0][2], permiso(casa.router, 45n * E18));
  assert.deepEqual(abre[1][2], cambio(r, YO, 45n * E18, 300n));
  assert.deepEqual(abre[2][2], permiso(MOOLAH, 302n));
  assert.deepEqual([quien(abre, "supplyCollateral").assets, quien(abre, "supplyCollateral").onBehalf], [302n, YO]);
  assert.deepEqual([quien(abre, "borrow").assets, quien(abre, "borrow").shares, quien(abre, "borrow").onBehalf, quien(abre, "borrow").receiver], [25n * E18, 0n, YO, vuelve]);
  // more of it, with nothing new to lock
  assert.deepEqual(leidos(q.pedir({ ...x, dejo: 0n, pido: E18 })).map((y) => y[1]), ["borrow"]);
  // closing: the whole debt by its shares, all the collateral, and one payment of what is sure to be there
  const hay = { usdc: 30n * E18, acciones: 4n, colateral: 396n, partes: 777n, deuda: 25n * E18 }, paga = L.conIntereses(25n * E18), cierra = leidos(q.cerrar({ ...x, hay, c: { casa, r: v, minimo: 40n * E18 } }));
  assert.ok(paga > 25n * E18 && paga < 25n * E18 + E18 / 10n);
  assert.deepEqual(cierra.map((y) => y[1]), ["approve", "repay", "withdrawCollateral", "approve", "swap", "transfer"]);
  assert.deepEqual(cierra[0][2], permiso(MOOLAH, paga));
  assert.deepEqual([quien(cierra, "repay").assets, quien(cierra, "repay").shares, quien(cierra, "repay").onBehalf], [0n, 777n, YO]);
  assert.deepEqual([quien(cierra, "withdrawCollateral").assets, quien(cierra, "withdrawCollateral").receiver], [396n, YO]);
  assert.deepEqual(cierra[3][2], permiso(casa.router, 400n));
  assert.deepEqual(cierra[4][2], cambio(v, YO, 400n, 40n * E18));
  assert.deepEqual(cierra[5][2], { to: vuelve, amount: 70n * E18 - paga });
  assert.equal(cierra.filter((y) => JSON.stringify(Object.values(y[2]), (_, z) => (typeof z === "bigint" ? `${z}` : z)).includes(vuelve)).length, 1, "that address takes one payment and no more");
  // selling what isn't locked, keeping the shares, a part back and what was left there
  assert.deepEqual(leidos(q.cerrar({ ...x, hay: { ...nada, acciones: 9n }, c: { casa, r: v, minimo: 5n } })).map((y) => [y[1], y[2].amount ?? y[2].amountIn]), [["approve", 9n], ["swap", 9n], ["transfer", 5n]]);
  assert.deepEqual(leidos(q.librar({ ...x, hay })).map((y) => y[1]), ["approve", "repay", "withdrawCollateral"]);
  assert.deepEqual(leidos(q.devolver({ ...x, n: 5n * E18 })).map((y) => [y[1], y[2].amount ?? y[2].assets]), [["approve", 5n * E18], ["repay", 5n * E18]]);
  assert.deepEqual(leidos(q.guardar({ ...x, hay: { ...nada, usdc: 3n } })), [[m.loan, "transfer", { to: vuelve, amount: 3n }]]);
});

test("each share has the same number for ever: it is what finds somebody's loan from their words", () => {
  const l = ["0x2c5ae93255b92d59b25cafc9d735eb4c7f45bf5701b4eb71513aa6f1bb4d1a45", "0x0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a", "0x7a65955ee178e358a5a28b5485be9d58ea6b2f8f3f211f961b8ce8fbf7d9728d", "0xb2417cd4f8b62a1a06f43efc0ec7f6c4c6cbe8db65b55717c066b29c96524006", "0x9986fc26a854d69991a695fadf6e6f93e49a39ea7d9528c7b12caf7a5da523da", "0x3af25f66f76bd1024a1d5165bef8a49c30d7c6ef1a2292821551a3adf998e387", "0xadaf17b1970910e49b5c0ec75fcea3ecd52e97de4ca90531b41e4c4cbaf60ba1", "0xe52b068bb5b6225de1800b434bdd465246faea79352000acad88bdff312eab95"];
  assert.deepEqual(l.map(L.numeroDe), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(Object.values(L.DEFIENDE).slice(0, 8), ["Tesla", "NVIDIA", "Google", "Meta", "S&P 500", "Nasdaq 100", "Circle", "SpaceX"]);
  assert.equal(L.numeroDe(l[1].toUpperCase().replace("0X", "0x")), 2);
  assert.equal(L.numeroDe("0x00"), 0);
});

test("the gas that a transaction is signed with: some to spare, and what there is when there is little", () => {
  const precio = 50_000_000n, g = (gas, hay) => L.gasQueCabe({ precio, gas, hay });
  assert.deepEqual({ ...g(100_000n, E18) }, { precioGas: 55_000_000n, gas: 130_000n });
  // a visitor at the desk, on 28 December: 0.00012 BNB to begin with, three transactions done and the money still to give back
  const queda = 120_000_000_000_000n - 1_343_733n * 55_000_000n;
  assert.ok(queda < (690_000n * 13n / 10n) * 55_000_000n);
  assert.deepEqual({ ...g(690_000n, queda) }, { precioGas: precio, gas: 897_000n });
  assert.deepEqual({ ...g(690_000n, 700_000n * precio) }, { precioGas: precio, gas: 700_000n });
  for (const hay of [689_999n * precio, 0n, -1n]) assert.throws(() => g(690_000n, hay), /insufficient funds/);
  assert.match(L.porque(new Error("insufficient funds for gas")), /not enough BNB/);
});

test("of a share with several markets, the one that an agent can defend; and how much is left to lend in each", () => {
  const TSLA = "0x2c5ae93255b92d59b25cafc9d735eb4c7f45bf5701b4eb71513aa6f1bb4d1a45", m = (symbol, loanSymbol, id, borrowedUsd) => ({ symbol, loanSymbol, id, borrowedUsd, decCollateral: 18, decLoan: 18 });
  const l = Array.from(L.mercados({ markets: [m("TSLAB", "USDT", "0xa1", 9e9), m("TSLAB", "USDC", TSLA.toUpperCase().replace("0X", "0x"), 1), m("TSLAB", "USDC", "0xa2", 9e9), m("AAPLB", "USDT", "0xa3", 0)] }));
  assert.deepEqual(l.map((x) => [x.symbol, x.loanSymbol, L.defiende(x)]), [["TSLAB", "USDC", true], ["AAPLB", "USDT", false]]);
  const [q] = L.loQueQueda("0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C", [{ id: TSLA }]), mercado = (pone, piden) => ({ ok: true, data: new AbiCoder().encode(["uint128", "uint128", "uint128", "uint128", "uint128", "uint128"], [pone, 0n, piden, 0n, 0n, 0n]) });
  assert.equal(q.data, new Interface(["function market(bytes32)"]).encodeFunctionData("market", [TSLA]));
  assert.equal(L.queda(mercado(97_338n * E18, 87_312n * E18)), 10_026);
  assert.equal(L.queda(mercado(0n, 0n)), 0, "Apple's, where nobody lends");
  assert.equal(L.queda(mercado(E18, 2n * E18)), 0);
  assert.equal(L.queda({ ok: false, data: "0x" }), null, "no answer isn't none");
});

test("one market per share, amounts as people type them, and what a loan would be", () => {
  const r = { markets: [
    { symbol: "TSLAB", loanSymbol: "USDT", borrowedUsd: 0, decCollateral: 18, decLoan: 18 }, { symbol: "TSLAB", loanSymbol: "USDC", borrowedUsd: 86889.15, decCollateral: 18, decLoan: 18 },
    { symbol: "NVDAB", loanSymbol: "USDC", borrowedUsd: 56286, decCollateral: 18, decLoan: 18 }, { symbol: "AAPLB", loanSymbol: "USDT", borrowedUsd: 0, decCollateral: 18, decLoan: 18 }, { symbol: "AAPLB", loanSymbol: "USDC", borrowedUsd: 0, decCollateral: 18, decLoan: 18 },
    { symbol: "XYZB", loanSymbol: "U", borrowedUsd: 9e9, decCollateral: 18, decLoan: 18 },
  ] };
  assert.deepEqual(Array.from(L.mercados(r), (x) => `${x.symbol} ${x.loanSymbol}`), ["TSLAB USDC", "NVDAB USDC", "AAPLB USDC"]);
  assert.equal(L.atomico("12.5"), 12_500_000_000_000_000_000n);
  assert.equal(L.atomico("0,1"), 100_000_000_000_000_000n);
  assert.equal(L.atomico("7."), 7n * E18);
  assert.equal(L.atomico("1.23456789012345678999"), 1_234_567_890_123_456_789n);
  for (const x of ["", "-1", "1e3", "ten", "1.2.3"]) assert.equal(L.atomico(x), null, x);
  // our loan on 27 December: 29.17 USDC against 0.428 NVDAB, at $141.68 and a limit of 75 %
  const c = L.cuentas({ colateral: 0.428, deuda: 29.17, precio: 141.68, lltv: "750000000000000000" });
  assert.equal(c.ltv.toFixed(1), "48.1");
  assert.equal(c.limite.toFixed(2), "90.87");
  assert.equal(c.caida.toFixed(1), "35.9");
  assert.equal(L.cuentas({ colateral: 1, deuda: 0, precio: 100, lltv: "750000000000000000" }).caida, null);
});

test("an address with its capitals", () => {
  for (const a of [YO, MOOLAH, m.oracle, "0x0000000000000000000000000000000000000001", "0x55d398326f99059fF775485246999027B3197955"]) assert.equal(L.conMayusculas(a.toLowerCase()), getAddress(a.toLowerCase()));
});

test("a wallet from a passkey: the same 32 bytes always give the same account, and what it signs is good for BNB Chain", async () => {
  const c = { ...ctx, crypto: globalThis.crypto, TextEncoder, TextDecoder, setTimeout, clearTimeout, console, performance, location: { hostname: "shield.h10xindex.xyz" } };
  c.globalThis = c;
  vm.createContext(c);
  for (const f of ["keccak.js", "evm.js", "cartera.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), c);
  const secreto = (n) => new Uint8Array(32).fill(n);
  const [a, otra, b] = [await c.shieldCartera.claveDe(secreto(7)), await c.shieldCartera.claveDe(secreto(7)), await c.shieldCartera.claveDe(secreto(8))];
  assert.equal(a, otra);
  assert.notEqual(a, b);
  // written down here so that nobody changes how it is made: it would change everybody's wallet
  assert.equal(a, "0x50f38aab55726fb6a3937f23e21606c6467cda87e08282cbcef3996ba69cccc8");
  const w = new Wallet(a);
  assert.equal(c.shieldEvm.direccion(a), w.address.toLowerCase());
  const tx = { nonce: 3n, precioGas: 55_000_000n, gas: 90_000n, a: MOOLAH.toLowerCase(), valor: 5n, datos: "0x1234" };
  const { cruda, hash } = c.shieldEvm.firmar({ clave: a, cadena: 56, ...tx });
  const leida = Transaction.from(cruda);
  assert.deepEqual([leida.chainId, leida.from, leida.to, leida.nonce, leida.gasPrice, leida.gasLimit, leida.value, leida.data, leida.hash], [56n, w.address, MOOLAH, 3, 55_000_000n, 90_000n, 5n, "0x1234", hash]);
});

test("what went wrong, in words", () => {
  assert.match(L.porque({ code: 4001, message: "MetaMask Tx Signature: User denied transaction signature." }), /You cancelled it/);
  assert.match(L.porque({ code: -32000, message: "insufficient funds for gas * price + value" }), /not enough BNB/);
  assert.match(L.porque({ message: "execution reverted: insufficient collateral" }), /too little for that debt/);
  assert.match(L.porque({ message: "execution reverted: Too little received" }), /price moved/);
  assert.match(L.porque({ message: "execution reverted: remain borrow too low" }), /minimum/);
  assert.match(L.porque({ message: "execution reverted: something new" }), /The contract says no: something new\./);
  assert.match(L.porque(null), /nobody says why/);
});
