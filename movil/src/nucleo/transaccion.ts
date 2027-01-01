// A transaction of BNB Chain, written and signed here. The same bytes as the site's own signer (web/evm.js) makes with the
// same key, which is how it is tested.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { aHex, deHex, deNumero, junta } from "./octetos.ts";

export type Transaccion = { cadena: number; nonce: bigint; precioGas: bigint; gas: bigint; a: string; valor: bigint; datos: string;
  /** The contract that the address acts as from this transaction on, to do several things at once (EIP-7702). */
  delega?: string };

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

const conClave = (h: Uint8Array, clave: string) => {
  const f = secp256k1.sign(h, deHex(clave), { prehash: false, format: "recovered" });
  return { par: BigInt(f[0]!), r: BigInt("0x" + aHex(f.subarray(1, 33))), s: BigInt("0x" + aHex(f.subarray(33, 65))) };
};
/** One that hands the address over to `delega`, which the address signs too, for the number that comes after this one. */
function firmarConDelega(t: Transaccion & { delega: string }, clave: string): { cruda: string; hash: string } {
  const cadena = deNumero(BigInt(t.cadena)), permiso = [cadena, deHex(t.delega), deNumero(t.nonce + 1n)], p = conClave(keccak_256(junta(Uint8Array.of(0x05), rlp(permiso))), clave);
  const campos = [cadena, deNumero(t.nonce), deNumero(t.precioGas), deNumero(t.precioGas), deNumero(t.gas), deHex(t.a), deNumero(t.valor), deHex(t.datos), [], [[...permiso, deNumero(p.par), deNumero(p.r), deNumero(p.s)]]];
  const f = conClave(keccak_256(junta(Uint8Array.of(0x04), rlp(campos))), clave), cruda = junta(Uint8Array.of(0x04), rlp([...campos, deNumero(f.par), deNumero(f.r), deNumero(f.s)]));
  return { cruda: "0x" + aHex(cruda), hash: "0x" + aHex(keccak_256(cruda)) };
}

export function firmar(t: Transaccion, clave: string): { cruda: string; hash: string } {
  if (t.delega) return firmarConDelega({ ...t, delega: t.delega }, clave);
  const campos = [deNumero(t.nonce), deNumero(t.precioGas), deNumero(t.gas), deHex(t.a), deNumero(t.valor), deHex(t.datos)], cadena = BigInt(t.cadena);
  // the chain goes in what is signed: what is for BNB Chain is good for no other (EIP-155)
  const h = keccak_256(rlp([...campos, deNumero(cadena), deNumero(0n), deNumero(0n)]));
  const { par, r, s } = conClave(h, clave), cruda = rlp([...campos, deNumero(cadena * 2n + 35n + par), deNumero(r), deNumero(s)]);
  return { cruda: "0x" + aHex(cruda), hash: "0x" + aHex(keccak_256(cruda)) };
}
