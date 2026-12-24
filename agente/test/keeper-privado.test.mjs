// The keeper never hands the shared BSC RPC a loan's seal before a rescue: the sealed address is
// computed here, and a rescue is simulated and its gas estimated only on the private RPC.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AbiCoder, Interface, Wallet, getAddress } from "ethers";
import { FABRICA, GAS_ENVIO_PRIVADO, Keeper, motivo } from "../src/keeper.mjs";

const FAB = "0x93C4565eBB6996BC030525E4a87787A46AdDefED";
const USDT = "0x55d398326f99059fF775485246999027B3197955";
const iF = new Interface(FABRICA.abi);
const abi = AbiCoder.defaultAbiCoder();
const REAL = { mercado: "0x" + "aa".repeat(32), prestatario: "0x" + "33".repeat(20), dueno: "0x" + "44".repeat(20), sello: "0x" + "5e".repeat(32) };

/** A keeper with a saved v2 factory and a key, and fake RPCs set by each test. */
function keeperDe() {
  const datos = mkdtempSync(join(tmpdir(), "shield-keeper-"));
  writeFileSync(join(datos, "contratos.json"), JSON.stringify({ fabrica: FAB, fabrica_version: 2 }));
  const w = Wallet.createRandom();
  writeFileSync(join(datos, "keeper.json"), JSON.stringify({ address: w.address, clave: w.privateKey }));
  return new Keeper({ rpc: "http://127.0.0.1:9", datos, envio: "http://127.0.0.1:9" });
}

test("the sealed address is computed here: the factory is checked once, with a made-up loan, never with a real seal", async () => {
  const k = keeperDe();
  const llamadas = [];
  k.proveedor = {
    call: async (tx) => {
      llamadas.push(tx);
      const [mercado, prestatario, dueno, sello] = iF.decodeFunctionData("vaultAddress", tx.data);
      return abi.encode(["address"], [k.direccionLocal(FAB, { mercado, prestatario, dueno, sello })]);
    },
  };
  const v = await k.direccionSellada(REAL);
  assert.equal(v, k.direccionLocal(FAB, REAL));
  await k.direccionSellada({ ...REAL, sello: "0x" + "5f".repeat(32) });
  assert.equal(llamadas.length, 1, "the factory is checked once");
  const texto = JSON.stringify(llamadas.map((t) => [t.to ?? null, t.data ?? null, t.from ?? null])).toLowerCase();
  for (const secreto of ["aa".repeat(32), "33".repeat(20), "44".repeat(20), "5e".repeat(32), "5f".repeat(32)]) {
    assert.ok(!texto.includes(secreto), `the RPC never sees ${secreto.slice(0, 8)}…`);
  }
  // a factory that computes other addresses is refused
  const otro = keeperDe();
  otro.proveedor = { call: async () => abi.encode(["address"], ["0x" + "99".repeat(20)]) };
  await assert.rejects(otro.direccionSellada(REAL), /does not match this version's bytecode/);
});

test("a rescue is simulated and its gas estimated only on the private RPC", async () => {
  const k = keeperDe();
  const compartido = [];
  const rpcCompartido = { call: async () => (compartido.push("call"), Promise.reject(new Error("the shared RPC must not be asked"))) };
  k.proveedor = rpcCompartido;
  const privado = [];
  k.envio = {
    call: async (tx) => (privado.push(["call", tx]), "0x" + "00".repeat(64)),
    estimateGas: async (tx) => (privado.push(["estimateGas", tx]), 1_000_000n),
  };
  const f = k.fabrica();
  const desde = k.cartera().signer.address;
  const args = [REAL.mercado, getAddress(REAL.prestatario), getAddress(REAL.dueno), REAL.sello, 10n];
  assert.equal(await k.simular(f, "createAndDefend", args), true);
  const pet = await f.createAndDefend.populateTransaction(...args);
  assert.equal(await k.gasPrivado(pet, desde), 1_200_000n, "the private estimate plus 20 %");
  assert.deepEqual(privado.map(([n]) => n), ["call", "estimateGas"]);
  assert.equal(getAddress(privado[0][1].from), desde, "simulated as the keeper");
  assert.deepEqual(compartido, []);
  // a revert is the contract's answer: it stops the rescue
  k.envio.call = async () => { throw Object.assign(new Error("execution reverted"), { code: "CALL_EXCEPTION" }); };
  await assert.rejects(k.simular(f, "createAndDefend", args), (e) => e.code === "CALL_EXCEPTION");
  // a private RPC that cannot simulate or estimate: no verdict (its revert protection covers the send) and the fixed gas
  k.envio.call = async () => { throw Object.assign(new Error("the method eth_call does not exist"), { code: "UNSUPPORTED_OPERATION" }); };
  k.envio.estimateGas = async () => { throw new Error("method not found"); };
  assert.equal(await k.simular(f, "createAndDefend", args), null);
  assert.equal(await k.gasPrivado(pet, desde), GAS_ENVIO_PRIVADO);
  assert.deepEqual(compartido, [], "never the shared RPC");
  // with no private RPC (BSC_SEND_RPC_URL=public) the transaction goes public anyway: simulated there
  k.envio = null;
  rpcCompartido.call = async () => (compartido.push("call"), "0x" + "00".repeat(64));
  assert.equal(await k.simular(f, "createAndDefend", args), true);
  assert.deepEqual(compartido, ["call"]);
});

test("a private RPC that only sends does not stop a rescue: only the contract's own answer does", async () => {
  // a real HTTP server, because ethers turns any error of these two methods into the same exception
  let respuesta = {};
  let estado = 200;
  const vistos = [];
  const servidor = createServer((req, res) => {
    let cuerpo = "";
    req.on("data", (c) => (cuerpo += c)).on("end", () => {
      const j = JSON.parse(cuerpo);
      vistos.push(j.method);
      res.statusCode = estado;
      res.setHeader("content-type", "application/json");
      res.end(estado === 200 ? JSON.stringify({ jsonrpc: "2.0", id: j.id, ...respuesta }) : "no");
    });
  });
  await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
  const datos = mkdtempSync(join(tmpdir(), "shield-keeper-"));
  writeFileSync(join(datos, "contratos.json"), JSON.stringify({ fabrica: FAB, fabrica_version: 2 }));
  const w = Wallet.createRandom();
  writeFileSync(join(datos, "keeper.json"), JSON.stringify({ address: w.address, clave: w.privateKey }));
  const k = new Keeper({ rpc: "http://127.0.0.1:9", datos, envio: `http://127.0.0.1:${servidor.address().port}` });
  const f = k.fabrica();
  const args = [REAL.mercado, getAddress(REAL.prestatario), getAddress(REAL.dueno), REAL.sello, 10n];
  const pet = await f.createAndDefend.populateTransaction(...args);
  try {
    for (const error of [
      { code: -32601, message: "the method eth_estimateGas does not exist/is not available" },
      { code: -32005, message: "limit exceeded" },
      { code: -32000, message: "header not found" },
    ]) {
      respuesta = { error };
      assert.equal(await k.simular(f, "createAndDefend", args), null, error.message);
      assert.equal(await k.gasPrivado(pet, w.address), GAS_ENVIO_PRIVADO, error.message);
    }
    estado = 403;
    assert.equal(await k.simular(f, "createAndDefend", args), null, "HTTP 403");
    assert.equal(await k.gasPrivado(pet, w.address), GAS_ENVIO_PRIVADO, "HTTP 403");
    estado = 200;
    const sinFondos = iF.getError("NoFunds") ? iF.encodeErrorResult("NoFunds", []) : new Interface(["error NoFunds()"]).encodeErrorResult("NoFunds", []);
    for (const error of [{ code: 3, message: "execution reverted", data: sinFondos }, { code: -32000, message: "execution reverted" }]) {
      respuesta = { error };
      await assert.rejects(k.simular(f, "createAndDefend", args), (e) => !error.data || /NoFunds/.test(motivo(e)));
      await assert.rejects(k.gasPrivado(pet, w.address));
    }
    assert.ok(vistos.includes("eth_call") && vistos.includes("eth_estimateGas"));
  } finally {
    k.cerrar();
    servidor.close();
  }
});

test("a sealed vault's balance at rescue time is asked to the private RPC first", async () => {
  const k = keeperDe();
  const quien = [];
  const rpc = (nombre, valor) => ({ call: async () => (quien.push(nombre), abi.encode(["uint256"], [valor])) });
  k.proveedor = rpc("shared", 1n);
  k.envio = rpc("private", 2n);
  const vault = "0x" + "77".repeat(20);
  assert.equal(await k.saldoEn(vault, USDT, { privado: true }), 2n);
  assert.equal(await k.saldoEn(vault, USDT), 1n, "without the option, the shared RPC (as before)");
  k.envio = { call: async () => { quien.push("private"); throw new Error("method not found"); } };
  assert.equal(await k.saldoEn(vault, USDT, { privado: true }), 1n, "a private RPC that does not read: the shared one");
  assert.deepEqual(quien, ["private", "shared", "private", "shared"]);
});

test("a node that is down fails at once, one of another chain is refused, and each node is asked once which chain it is", async () => {
  let estado = 502, cadena = 56;
  const pedidas = [];
  const srv = createServer((q, r) => {
    let c = "";
    q.on("data", (x) => (c += x));
    q.on("end", () => {
      const { id, method } = JSON.parse(c);
      pedidas.push(method);
      r.writeHead(estado, { "content-type": "application/json" });
      r.end(estado === 200 ? JSON.stringify({ jsonrpc: "2.0", id, result: method === "eth_chainId" ? "0x" + cadena.toString(16) : "0x10" }) : "down");
    });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const k = keeperDe();
  k.usarNodo(url);
  try {
    const t = Date.now();
    await assert.rejects(k.saldo(REAL.dueno), /502/);
    await assert.rejects(k.comprobarRed(), /502/);
    assert.ok(Date.now() - t < 5000, "it does not wait for the node to come back");
    await new Promise((ok) => setTimeout(ok, 1200));
    assert.deepEqual(pedidas, ["eth_getBalance", "eth_chainId"], "nor asks it again by itself");
    [estado, cadena] = [200, 97];
    await assert.rejects(k.comprobarRed(), /the RPC is for chain 97, not chain 56/);
    cadena = 56;
    await k.comprobarRed();
    await k.comprobarRed();
    assert.equal(await k.saldo(REAL.dueno), 16n);
    k.usarNodo(`${url}/other`);
    await k.comprobarRed();
    assert.equal(pedidas.filter((m) => m === "eth_chainId").length, 4);
  } finally {
    k.cerrar();
    srv.close();
  }
});
