// The wallet's keys: the same that any other wallet makes out of the same words.
import assert from "node:assert/strict";
import { test } from "node:test";
import { conMayusculas, direccionDe, enLimpio, esDireccion, palabrasNuevas, queFalla, secretoDeClave, secretoDePalabras } from "../src/nucleo/llaves.ts";
import { evm } from "./sitio.mjs";

// public ones, that every developer's tool has: nobody keeps anything in them
const DE_TODOS = [
  ["test test test test test test test test test test test junk", "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"],
  ["abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about", null, "0x9858EfFD232B4033E47d90003D41EC34EcaEda94"],
];

test("words give the account that MetaMask or Trust Wallet give", () => {
  for (const [palabras, clave, direccion] of DE_TODOS) {
    const s = secretoDePalabras(palabras);
    if (clave) assert.equal(s.clave, clave);
    assert.equal(direccionDe(s.clave), direccion);
    assert.equal(s.palabras, palabras);
    assert.equal(evm.direccion(s.clave).toLowerCase(), direccion.toLowerCase());
  }
});

test("new words: twelve, that fit together, and a different wallet for each 16 bytes", () => {
  const a = palabrasNuevas(new Uint8Array(16)), b = palabrasNuevas(Uint8Array.from({ length: 16 }, (_, i) => i * 7 + 1));
  assert.equal(a, DE_TODOS[1][0]);
  assert.equal(b.split(" ").length, 12);
  assert.equal(queFalla(b), null);
  assert.notEqual(secretoDePalabras(a).clave, secretoDePalabras(b).clave);
  assert.throws(() => palabrasNuevas(new Uint8Array(8)));
});

test("words are taken as people paste them, and what is wrong is said", () => {
  const [bien] = DE_TODOS[0];
  assert.deepEqual(enLimpio("  1. Test\n2. TEST,  3) test "), ["test", "test", "test"]);
  assert.equal(secretoDePalabras(bien.toUpperCase().replace(/ /g, "\n  ")).clave, DE_TODOS[0][1]);
  assert.equal(queFalla(bien), null);
  assert.match(queFalla(""), /Write your words/);
  assert.match(queFalla("test tset test"), /Word 2, “tset”/);
  assert.equal(queFalla("test test tes"), "3 of 12 words."); // the last one is still being typed
  assert.match(queFalla(bien.replace("junk", "test")), /don't fit together/);
  assert.match(queFalla(`${bien} ${bien} test`), /25 words/);
  assert.throws(() => secretoDePalabras(bien.replace("junk", "test")));
});

test("a private key, with 0x or without; and nothing else is one", () => {
  const [, clave, direccion] = DE_TODOS[0];
  for (const t of [clave, clave.slice(2), `  ${clave.toUpperCase().replace("0X", "0x")}\n`]) assert.equal(direccionDe(secretoDeClave(t).clave), direccion);
  assert.equal(secretoDeClave(clave).palabras, undefined);
  const N = "fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141";
  for (const t of ["", "0x", clave.slice(0, -1), `${clave}0`, "0".repeat(64), N, direccion]) assert.throws(() => secretoDeClave(t), /not a private key/);
});

test("an address with a wrong letter is noticed", () => {
  const a = DE_TODOS[0][2];
  assert.equal(conMayusculas(a.toLowerCase()), a);
  assert.ok(esDireccion(a) && esDireccion(a.toLowerCase()) && esDireccion("0x" + a.slice(2).toUpperCase()));
  assert.ok(!esDireccion(a.replace("F39", "f39").replace("f39F", "f39f")));
  for (const x of [null, 1, "", a.slice(0, -1), a + "0", a.slice(2)]) assert.ok(!esDireccion(x));
});
