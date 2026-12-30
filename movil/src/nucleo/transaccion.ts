// A transaction of BNB Chain, written and signed here. The same bytes as the site's own signer (web/evm.js) makes with the
// same key, which is how it is tested.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { aHex, deHex, deNumero, junta } from "./octetos.ts";

export type Transaccion = { cadena: number; nonce: bigint; precioGas: bigint; gas: bigint; a: string; valor: bigint; datos: string };

type Nodo = Uint8Array | Nodo[];
const largo = (n: number, base: number): Uint8Array => {
  if (n < 56) return Uint8Array.of(base + n);
  const l = deNumero(BigInt(n));
  return junta(Uint8Array.of(base + 55 + l.length), l);
};
/** RLP, the way Ethereum writes lists of bytes. */
export function rlp(x: Nodo): Uint8Array {
  if (x instanceof Uint8Array) return x.length === 1 && x[0]! < 0x80 ? x : junta(largo(x.length, 0x80), x);
  const d = junta(...x.map(rlp));
  return junta(largo(d.length, 0xc0), d);
}

export function firmar(t: Transaccion, clave: string): { cruda: string; hash: string } {
  const campos = [deNumero(t.nonce), deNumero(t.precioGas), deNumero(t.gas), deHex(t.a), deNumero(t.valor), deHex(t.datos)], cadena = BigInt(t.cadena);
  // the chain goes in what is signed: what is for BNB Chain is good for no other (EIP-155)
  const h = keccak_256(rlp([...campos, deNumero(cadena), deNumero(0n), deNumero(0n)]));
  const f = secp256k1.sign(h, deHex(clave), { prehash: false, format: "recovered" });
  const r = BigInt("0x" + aHex(f.subarray(1, 33))), s = BigInt("0x" + aHex(f.subarray(33, 65)));
  const cruda = rlp([...campos, deNumero(cadena * 2n + 35n + BigInt(f[0]!)), deNumero(r), deNumero(s)]);
  return { cruda: "0x" + aHex(cruda), hash: "0x" + aHex(keccak_256(cruda)) };
}
