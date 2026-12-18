// The seal of an invisible vault.
//
//   seal = keccak256(abi.encode(nonce, keccak256(rules)))
//
// `nonce` is 32 random bytes and `rules` the JSON text of the rescue rules (forecast drop, trigger and
// target). The factory puts the seal in the CREATE2 salt, so the vault's address is bound to those
// rules: after a rescue, publishing the nonce and the rules lets anyone check that the vault and its
// rules were fixed beforehand, when the owner signed the policy.
import { randomBytes } from "node:crypto";
import { AbiCoder, hexlify, keccak256, toUtf8Bytes } from "ethers";

/** The exact text that is sealed: always these keys, in this order. */
export function estrategiaTexto({ caida, disparo, objetivo }) {
  return JSON.stringify({ v: 1, caida: Number(caida), disparo: Number(disparo), objetivo: Number(objetivo) });
}

export function sellar(nonce, texto) {
  return keccak256(AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32"], [nonce, keccak256(toUtf8Bytes(texto))]));
}

/** A new seal for these rules, with a random nonce. */
export function nuevoSello(estrategia) {
  const nonce = hexlify(randomBytes(32));
  const texto = estrategiaTexto(estrategia);
  return { nonce, texto, sello: sellar(nonce, texto) };
}
