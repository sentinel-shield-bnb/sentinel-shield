// The verification page (web/keccak.js and web/comprobar.js) against ethers and the agent's seal:
// what the browser computes must be exactly what Shield computes and deploys.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { AbiCoder, Interface, Wallet, concat, getCreate2Address, hexlify, keccak256, randomBytes } from "ethers";
import { nuevoSello } from "../src/sello.mjs";

const ctx = { TextEncoder };
vm.createContext(ctx);
for (const f of ["keccak.js", "comprobar.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), ctx);
const C = ctx.shieldComprobar;
const web = JSON.parse(readFileSync(new URL("../../web/shieldvault.json", import.meta.url), "utf8"));
const contrato = (n) => JSON.parse(readFileSync(new URL(`../contratos/${n}.json`, import.meta.url), "utf8"));
const abi = AbiCoder.defaultAbiCoder();

test("the browser's keccak256 = ethers'", () => {
  for (const n of [0, 1, 135, 136, 137, 500, 5178]) {
    const b = randomBytes(n);
    assert.equal("0x" + Buffer.from(ctx.shieldKeccak.keccak256(b)).toString("hex"), keccak256(b));
  }
});

test("the browser recomputes the seal and the vault address like the agent and the factory", () => {
  assert.equal(web.bytecode, contrato("ShieldVault").bytecode, "the page's bytecode is the deployed one");
  const s = nuevoSello({ caida: 15, disparo: 6, objetivo: 12 });
  assert.equal(C.sello(s.nonce, s.texto), s.sello);
  assert.notEqual(C.sello(s.nonce, s.texto.replace("15", "16")), s.sello, "other rules, another seal");
  const p = { fabrica: Wallet.createRandom().address, moolah: web.moolah, mercado: hexlify(randomBytes(32)), prestatario: Wallet.createRandom().address, dueno: Wallet.createRandom().address, sello: s.sello };
  const sal = keccak256(abi.encode(["bytes32", "address", "address", "bytes32"], [p.mercado, p.prestatario, p.dueno, p.sello]));
  const init = concat([web.bytecode, abi.encode(["address", "bytes32", "address", "address"], [p.moolah, p.mercado, p.prestatario, p.dueno])]);
  assert.equal(C.direccionVault({ ...p, bytecode: web.bytecode }), getCreate2Address(p.fabrica, sal, keccak256(init)).toLowerCase());
});

test("reads the deployed vault with its seal and the defense from a receipt", () => {
  const fab = new Interface(contrato("ShieldVaultFactory").abi);
  const vau = new Interface(contrato("ShieldVault").abi);
  const fabrica = Wallet.createRandom().address;
  const vault = Wallet.createRandom().address;
  const [mercado, sello] = [hexlify(randomBytes(32)), hexlify(randomBytes(32))];
  const [prestatario, dueno] = [Wallet.createRandom().address, Wallet.createRandom().address];
  const log = (iface, address, nombre, args) => ({ address, ...iface.encodeEventLog(iface.getEvent(nombre), args) });
  const r = {
    status: "0x1", blockNumber: "0x857a4b2",
    logs: [
      log(fab, fabrica, "VaultCreated", [mercado, prestatario, dueno, vault, sello]),
      log(vau, vault, "Defended", [fabrica, 2n * 10n ** 18n, 123n, 19n * 10n ** 18n, 17n * 10n ** 18n]),
    ],
  };
  const x = C.leerRecibo(r, { fabrica, vault });
  assert.equal(x.ok, true);
  assert.equal(x.bloque, 0x857a4b2);
  assert.deepEqual({ ...x.creada }, { mercado, prestatario: prestatario.toLowerCase(), dueno: dueno.toLowerCase(), vault: vault.toLowerCase(), sello });
  assert.equal(C.unidades(x.defendida.repagado), "2");
  assert.equal(C.unidades(x.defendida.deudaDespues), "17");
  assert.equal(C.resumida("19.000163304769969273"), "19.0001");
  assert.equal(C.resumida("2"), "2");
  assert.equal(C.resumida("17.5000"), "17.5");
  assert.equal(C.leerRecibo({ ...r, status: "0x0" }, { fabrica, vault }).ok, false);
  assert.equal(C.leerRecibo(r, { fabrica: vault, vault: fabrica }).creada, null, "another factory does not count");
});
