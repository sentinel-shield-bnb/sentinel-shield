// The wallet's keys: the same that any other wallet makes out of the same words.
import assert from "node:assert/strict";
import { test } from "node:test";
import { claveDe, conMayusculas, direccionDe, enLimpio, esDireccion, palabrasNuevas, queFalla, ramaDe, secretoDeClave, secretoDePalabras, suyasDe } from "../src/nucleo/llaves.ts";
import { CUANTAS_SUYAS } from "../src/nucleo/contratos.ts";
import { L, evm } from "./sitio.mjs";

// public ones, that every developer's tool has: nobody keeps anything in them
const PRIMERA_DE_CLAVE = "0xA0F3942396a223E06Ee7F6c5fc86411B68A76A47";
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

test("each loan has the next account of the same words, which any other wallet finds", () => {
  const s = secretoDePalabras(DE_TODOS[0][0]);
  assert.deepEqual(suyasDe(ramaDe(s)), ["0x70997970C51812dc3A010C7d01b50e0d17dc79C8", "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", "0x90F79bf6EB2c4f870365E785982E1f101E93b906", "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
    "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc", "0x976EA74026E726554dB657fA54763abd0C3a0aa9", "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955", "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f",
    "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720", "0xBcd4042DE499D14e55001CcbB24a551F3b954096", "0x71bE63f3384f5fb98995898A86B02Fb2426c5788"]);
  assert.equal(claveDe(s.rama, 0), s.clave);
  // a wallet of version 1.0 didn't have that branch written down: it comes out of its words again
  const { rama, ...vieja } = s;
  assert.equal(ramaDe(vieja), rama);
  // one for each thing that the site offers to borrow against, and each keeps its number: Venus's came after the shares
  assert.equal(CUANTAS_SUYAS, Object.keys(L.DEFIENDE).length);
  assert.deepEqual(Object.values(L.DEFIENDE), ["Tesla", "NVIDIA", "Google", "Meta", "S&P 500", "Nasdaq 100", "Circle", "SpaceX", "BNB", "Bitcoin", "Ether"]);
});

test("a wallet brought by its key has an address for each loan too, always the same ones, and no relation to be seen", () => {
  const s = secretoDeClave(DE_TODOS[0][1]), { rama, ...sola } = s, l = suyasDe(rama);
  assert.equal(ramaDe(sola), rama);
  assert.deepEqual(l, suyasDe(ramaDe(secretoDeClave(DE_TODOS[0][1]))));
  assert.equal(new Set([direccionDe(s.clave), ...l, ...suyasDe(ramaDe(secretoDePalabras(DE_TODOS[0][0])))]).size, 23);
  // changing how they come out of the key would leave somebody without theirs
  assert.equal(l[0], PRIMERA_DE_CLAVE);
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
