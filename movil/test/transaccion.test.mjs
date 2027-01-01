// What the app signs, byte for byte as the site's own signer does with the same key.
import assert from "node:assert/strict";
import { test } from "node:test";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { firmar, rlp } from "../src/nucleo/transaccion.ts";
import { aHex, deHex, deTexto } from "../src/nucleo/octetos.ts";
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

test("one that hands the address over, byte for byte as ethers 6.17 writes and signs it", () => {
  const datos = L.lote([L.aprobar(NVIDIA.loan, LISTA, E18), L.lista(LISTA).pedir(NVIDIA, E18, YO, LISTA)]), x = { cadena: 56, precioGas: 55_000_000n, gas: 1_400_000n, a: YO, valor: 0n, datos, delega: L.DELEGADO.toLowerCase() };
  const DE_ETHERS = { 0: "0x741fdac004fa92f3a7075f269730a2bbcbc05a795b64333e6bf287d986c14c78", 1: "0xc0a0bb580ab87a9e5b547bbfad0b9b107d2c2db33a06ddcaf6b7cae62a85d99e", 127: "0x2d89cc4ffdb4df7cb1ee9b6919efb4d6114ea91d0bbb820d4486e02560486706", 300: "0x3da688b9615d4c4a65dc75845755f362b063cda3ed66466a0c029d5de88fbd7f" };
  for (const [nonce, hash] of Object.entries(DE_ETHERS)) {
    const s = firmar({ ...x, nonce: BigInt(nonce) }, CLAVE);
    assert.equal(s.hash, hash);
    assert.equal("0x" + aHex(keccak_256(deHex(s.cruda))), hash);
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
