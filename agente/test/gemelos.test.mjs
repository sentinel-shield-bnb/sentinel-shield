// Two loans at the edge of Lista's limit, one with Shield behind it and one with nothing: what is written down of them.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AbiCoder, keccak256 } from "ethers";
import { AL_BORDE, COLA_MS, CON, DESCANSO_MS, Gemelos, LISTA, MERCADO, PASO_MS, VARIAS, deShield, leerPar, preguntar, seguir } from "../src/gemelos.mjs";

const E18 = 10n ** 18n, SIN = "0x1111111111111111111111111111111111111111", BOVEDA = "0x2222222222222222222222222222222222222222", LIQUIDADOR = "0x3333333333333333333333333333333333333333";
const wei = (x) => BigInt(Math.round(x * 1e12)) * 10n ** 6n, tema = (d) => `0x${d.slice(2).toLowerCase().padStart(64, "0")}`;

/** A node of BNB Chain with Lista's market in it: `x`, what it says. Each block is a second. */
function nodo(x) {
  x.logs = []; x.pedidos = [];
  const PARTES = 10n ** 6n; // shares of debt for each unit of it
  const pone = (n, indexados, datos) => x.logs.push({ blockNumber: `0x${x.bloque.toString(16)}`, transactionHash: keccak256(`0x${(x.logs.length + 1).toString(16).padStart(4, "0")}`), topics: [LISTA.getEvent(n).topicHash, MERCADO.id, ...indexados], data: AbiCoder.defaultAbiCoder().encode(datos[0], datos[1]), address: "0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C" });
  x.pide = (quien, usdc) => { x[quien].debe += usdc; pone("Borrow", [tema(quien === "con" ? CON : SIN), tema(quien === "con" ? CON : SIN)], [["address", "uint256", "uint256"], [quien === "con" ? CON : SIN, wei(usdc), 1n]]); };
  x.paga = (quien, usdc, por) => { x[quien].debe -= usdc; pone("Repay", [tema(por), tema(quien === "con" ? CON : SIN)], [["uint256", "uint256"], [wei(usdc), 1n]]); };
  x.liquida = (quien) => { const d = x[quien].debe, a = (d * 1.0811) / x.precio; x[quien].debe = 0; x[quien].acciones -= a; pone("Liquidate", [tema(LIQUIDADOR), tema(quien === "con" ? CON : SIN)], [["uint256", "uint256", "uint256", "uint256", "uint256"], [wei(d), 1n, wei(a), 0n, 0n]]); };
  x.pedir = async (method, params) => {
    x.pedidos.push(method);
    if (x.caido) throw new Error("the node is down");
    if (method === "eth_getLogs") { if (x.sordo) throw new Error("no events today"); const [{ fromBlock, toBlock, topics }] = params; assert.equal(topics[1], MERCADO.id); return x.logs.filter((l) => BigInt(l.blockNumber) >= BigInt(fromBlock) && BigInt(l.blockNumber) <= BigInt(toBlock) && topics[0].includes(l.topics[0])); }
    if (method === "eth_getBlockByNumber") return { timestamp: params[0] };
    assert.equal(method, "eth_call");
    const [calls] = VARIAS.decodeFunctionData("aggregate3", params[0].data);
    const r = calls.map((c) => {
      const i = [LISTA, VARIAS].find((y) => y.getFunction(c.callData.slice(0, 10))), f = i.getFunction(c.callData.slice(0, 10)), a = i.decodeFunctionData(f, c.callData);
      const da = { position: () => { const q = a.user === CON ? x.con : x.sin; return [0n, wei(q.debe) * PARTES, wei(q.acciones)]; }, market: () => [0n, 0n, 1000n * E18, 1000n * E18 * PARTES, 0n, 0n], getPrice: () => [wei(x.precio) * E18], getBlockNumber: () => [BigInt(x.bloque)], getCurrentBlockTimestamp: () => [BigInt(x.bloque)] }[f.name]();
      return [true, i.encodeFunctionResult(f, da)];
    });
    return VARIAS.encodeFunctionResult("aggregate3", [r]);
  };
  return x;
}
const partida = () => nodo({ bloque: 1_800_000_000, precio: 135.55, con: { debe: 30.1, acciones: 0.428116 }, sin: { debe: 15.2, acciones: 0.17752 } });
const archivo = () => join(mkdtempSync(join(tmpdir(), "gemelos-")), "gemelos.json");

test("the pair is read as Lista sees it", async () => {
  const x = partida(), p = await leerPar({ pedir: x.pedir, con: CON, sin: SIN });
  assert.ok(Math.abs(p.con.debt - 30.1) < 1e-4 && Math.abs(p.con.shares - 0.428116) < 1e-9 && Math.abs(p.precio - 135.55) < 1e-9);
  assert.ok(Math.abs(p.con.ltv - (30.1 / (0.428116 * 135.55)) * 100) < 1e-3);
  assert.equal(p.t, 1_800_000_000_000);
  // the debt is rounded up, as the contract does, and a wallet with nothing has nothing
  x.sin = { debe: 0, acciones: 0 };
  assert.deepEqual((await leerPar({ pedir: x.pedir, con: CON, sin: SIN })).sin, { debt: 0, shares: 0, ltv: 0 });
});

test("a morning: both go to the edge, Shield pays for one, and Lista's liquidators take the other", async () => {
  const x = partida(), ruta = archivo(), dicho = [], g = new Gemelos({ pedir: x.pedir, archivo: ruta, sin: SIN, decir: (t) => dicho.push(t) });
  let p = await g.mirar();
  assert.match(g.contar(p)[0], /owes 30\.10 USDC on 0\.4281 NVDAB, 51\.87 % of what they are worth\. Lista's limit, 75 %, is at \$93\.74 a share: 30\.84 % under today's \$135\.55/);
  assert.equal(p.espera, DESCANSO_MS, "far from the limit, once a minute");
  assert.deepEqual(g.j.edge, { with: null, without: null });
  x.bloque += 60; x.pide("con", 13.1); x.bloque += 20;
  p = await g.mirar();
  assert.equal(p.espera, PASO_MS, "at the edge, every twenty seconds");
  assert.ok(75 - p.con.ltv < AL_BORDE && g.j.edge.with === x.bloque * 1000 && g.j.edge.without === null);
  x.bloque += 90; x.paga("con", 11.4, BOVEDA); x.pide("sin", 2.7); x.bloque += 5;
  p = await g.mirar();
  const [pedido, pagado, otro] = g.j.events;
  assert.deepEqual([pedido.what, pedido.who, pedido.usdc], ["borrowed", "with", 13.1]);
  assert.ok(pagado.what === "repaid" && pagado.by === BOVEDA && deShield(pagado, CON));
  assert.equal((pagado.t - pedido.t) / 1000, 110);
  assert.ok(otro.who === "without" && g.j.edge.without && p.espera === PASO_MS);
  // the price goes under the limit of the second one, and somebody takes it
  x.precio = 134.1; x.bloque += 600;
  p = await g.mirar(); assert.ok(p.sin.ltv > 75 && p.espera === PASO_MS && /over Lista's limit, 75 %: its shares can be taken now/.test(g.contar(p)[1]));
  x.bloque += 10; x.liquida("sin"); x.bloque += 10;
  p = await g.mirar();
  const fin = g.j.events.at(-1);
  assert.deepEqual([fin.what, fin.who, fin.usdc], ["liquidated", "without", 17.9]);
  assert.equal(fin.by, LIQUIDADOR);
  assert.ok(Math.abs(fin.shares * 134.1 - 17.9 * 1.0811) < 1e-3, "the shares taken are worth the debt and Lista's incentive");
  assert.ok(p.sin.debt === 0 && p.sin.shares > 0 && g.j.over === null && p.espera !== null, "it goes on looking for a while");
  x.bloque += COLA_MS / 1000;
  p = await g.mirar();
  assert.equal(p.espera, null);
  assert.equal(g.j.over, fin.t);
  const j = JSON.parse(readFileSync(ruta, "utf8"));
  assert.deepEqual(j, g.j);
  assert.ok(j.points.every((q) => q.length === j.columns.length) && j.points.every((q, i) => !i || q[0] > j.points[i - 1][0]));
  assert.ok(dicho.some((t) => /paid by Shield 11\.40 USDC/.test(t)) && dicho.some((t) => /With nothing: liquidated 17\.90 USDC/.test(t)));
});

test("a quiet stretch keeps few points, and the line goes straight up where something happens", async () => {
  const x = partida(), g = new Gemelos({ pedir: x.pedir, archivo: archivo(), sin: SIN });
  for (let i = 0; i < 10; i++) { await g.mirar(); x.bloque += 60; }
  assert.equal(g.j.points.length, 2, "one at the start and another after five minutes");
  x.pide("con", 13.1);
  await g.mirar();
  const [antes, ahora] = g.j.points.slice(-2);
  assert.ok(ahora[0] - antes[0] === 60_000 && antes[4] < 31 && ahora[4] > 43, "the look before the change is there too");
});

test("started again, it goes on where it was; with another pair, it starts again", async () => {
  const x = partida(), ruta = archivo(), g = new Gemelos({ pedir: x.pedir, archivo: ruta, sin: SIN });
  await g.mirar(); x.bloque += 30; x.pide("sin", 2.7); x.bloque += 30;
  const h = new Gemelos({ pedir: x.pedir, archivo: ruta, sin: SIN });
  await h.mirar();
  assert.equal(h.j.events.length, 1, "what happened meanwhile isn't lost");
  await new Gemelos({ pedir: x.pedir, archivo: ruta, sin: SIN }).mirar();
  assert.equal(JSON.parse(readFileSync(ruta, "utf8")).events.length, 1, "nor told twice");
  assert.equal(new Gemelos({ pedir: x.pedir, archivo: ruta, sin: BOVEDA }).j.points.length, 0);
  writeFileSync(ruta, "{broken");
  assert.equal(new Gemelos({ pedir: x.pedir, archivo: ruta, sin: SIN }).j.points.length, 0);
  assert.throws(() => new Gemelos({ pedir: x.pedir, archivo: ruta, sin: CON }), /the same one/);
  assert.throws(() => new Gemelos({ pedir: x.pedir, archivo: ruta, sin: "0xfcC4343f766Af57a157BCe775631eaC1736a3b38" }), /a letter wrong/);
});

test("a node that gives no events doesn't stop it, and a node that is down is asked again", async () => {
  const x = partida(), dicho = [], g = new Gemelos({ pedir: x.pedir, archivo: archivo(), sin: SIN, decir: (t) => dicho.push(t) });
  x.sordo = true;
  await g.mirar(); x.bloque += 60; x.pide("con", 13.1); x.bloque += 1; await g.mirar();
  assert.ok(g.j.points.length >= 2 && !g.j.events.length && dicho.filter((t) => /WARNING/.test(t)).length === 1);
  x.sordo = false; x.bloque += 20; await g.mirar();
  assert.equal(g.j.events.length, 1, "they come later");
  // the loop: a failure waits a minute, and it ends by itself
  const esperas = [], log = [];
  x.caido = true;
  await seguir(g, { decir: (...t) => log.push(...t), dormir: async (ms) => { esperas.push(ms); x.bloque += ms / 1000; if (esperas.length === 1) { x.caido = false; x.pide("sin", 2.7); } if (esperas.length === 3) x.liquida("sin"); } });
  assert.ok(esperas[0] === DESCANSO_MS && esperas.includes(PASO_MS) && /WARNING: the node is down/.test(log[0]) && g.j.over);
  const n = x.pedidos.length;
  assert.equal(await seguir(g, { decir: () => {}, dormir: async () => assert.fail("it waited") }), null, "over is over");
  assert.equal(x.pedidos.length, n);
});

test("a private node's address never goes in a message", async () => {
  const url = "https://node.example/secret-key";
  const p = preguntar(url, { fetch: async () => ({ status: 200, json: async () => ({ error: { message: `no such key at ${url}` } }) }) });
  await assert.rejects(p("eth_call", []), (e) => !e.message.includes("secret-key") && /did not answer eth_call/.test(e.message));
  await assert.rejects(preguntar(url, { fetch: async () => ({ status: 502, json: async () => { throw new Error("no"); } }) })("eth_call", []), /HTTP 502/);
});

test("the website reads what is written here", () => {
  const g = new Gemelos({ pedir: async () => null, archivo: archivo(), sin: SIN }), js = readFileSync(new URL("../../web/gemelos.js", import.meta.url), "utf8");
  const pide = [...new Set([...js.matchAll(/p\[i\.(\w+)\]/g)].map((x) => x[1]))];
  assert.ok(pide.length >= 8);
  for (const c of pide) assert.ok(g.j.columns.includes(c), `the page asks for «${c}», and nobody writes it`);
  assert.ok(js.includes(MERCADO.id), "and it is the same market");
});
