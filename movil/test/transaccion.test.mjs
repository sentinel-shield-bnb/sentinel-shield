// What the app signs, byte for byte as the site's own signer does with the same key.
import assert from "node:assert/strict";
import { test } from "node:test";
import { firmar, rlp } from "../src/nucleo/transaccion.ts";
import { aHex, deTexto } from "../src/nucleo/octetos.ts";
import { L, NVIDIA, LISTA, E18, evm } from "./sitio.mjs";

const CLAVE = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", YO = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

test("the same transaction as web/evm.js, whatever it is", () => {
  const q = L.lista(LISTA), datos = ["0x", "0x00", "0x7f", "0x80", L.aprobar(NVIDIA.loan, LISTA, 20n * E18).data, q.dejar(NVIDIA, E18, YO).data, q.pedir(NVIDIA, E18, YO).data];
  const numeros = [[0n, 0n], [1n, 1n], [127n, 128n], [128n, 255n], [256n, 65_536n], [70_000n, 5n * E18]];
  for (const d of datos) for (const [nonce, valor] of numeros) {
    const x = { cadena: 56, nonce, precioGas: 50_000_000n + nonce, gas: 210_000n, a: LISTA, valor, datos: d };
    const suya = evm.firmar({ ...x, clave: CLAVE });
    assert.deepEqual(firmar(x, CLAVE), { cruda: suya.cruda, hash: suya.hash });
  }
});

test("lists of bytes as Ethereum's paper has them", () => {
  const r = (x) => aHex(rlp(x));
  assert.equal(r(deTexto("dog")), "83646f67");
  assert.equal(r([deTexto("cat"), deTexto("dog")]), "c88363617483646f67");
  assert.equal(r(new Uint8Array()), "80");
  assert.equal(r([]), "c0");
  assert.equal(r(Uint8Array.of(15)), "0f");
  assert.equal(r(Uint8Array.of(4, 0)), "820400");
  assert.equal(r([[], [[]], [[], [[]]]]), "c7c0c1c0c3c0c1c0");
  assert.equal(r(deTexto("Lorem ipsum dolor sit amet, consectetur adipisicing elit")).slice(0, 6), "b8384c");
});
