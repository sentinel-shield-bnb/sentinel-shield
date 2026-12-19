// The seal of an invisible vault.
//
//   seal = keccak256(abi.encode(nonce, keccak256(rules)))
//
// `nonce` is 32 random bytes and `rules` the JSON text of the rescue rules (forecast drop, trigger and
// target). The factory puts the seal in the CREATE2 salt, so the vault's address is bound to those
// rules: after a rescue, publishing the nonce and the rules lets anyone check that the vault and its
// rules were fixed beforehand, when the owner signed the policy.
import { randomBytes, randomInt } from "node:crypto";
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

/**
 * Rules for a reserve vault: the owner's rules moved by a random step, always toward an earlier
 * defense: the trigger up to 1 point further below the LLTV (target moved with it) and the forecast
 * drop up to 2 points larger. Once a rescue publishes one vault's rules, the next vault's are not
 * exactly those.
 */
export function reglasDeReserva({ caida, disparo, objetivo }, azar = randomInt) {
  const d = azar(0, 3) * 0.5;
  const c = azar(0, 3);
  return { caida: Math.min(Number(caida) + c, 89), disparo: Number(disparo) + d, objetivo: Number(objetivo) + d };
}
