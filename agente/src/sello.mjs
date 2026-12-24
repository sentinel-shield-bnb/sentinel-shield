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

/** The steps between the owner's rules and a reserve vault's: the trigger, and the target with it, up to
 * 1 point further below the LLTV, and the forecast drop up to 2 points larger. Never no step at all. */
const PASOS = [0, 0.25, 0.5, 0.75, 1].flatMap((d) => [0, 0.5, 1, 1.5, 2].map((c) => [d, c])).filter(([d, c]) => d || c);

/**
 * Rules for a reserve vault: the owner's, moved by a random step, always toward an earlier defense. A
 * rescue publishes its vault's rules, so by the time a vault's turn comes the ones before it are public:
 * `usadas`, the rules this loan has sealed already (as text, in order), are never taken again. If every
 * step has been used, only the last one is left out.
 */
export function reglasDeReserva({ caida, disparo, objetivo }, { usadas = [], azar = randomInt } = {}) {
  const todas = PASOS.map(([d, c]) => ({ caida: Math.min(Number(caida) + c, 89), disparo: Number(disparo) + d, objetivo: Number(objetivo) + d }));
  const no = new Set([estrategiaTexto({ caida, disparo, objetivo }), ...usadas]);
  const libres = todas.filter((r) => !no.has(estrategiaTexto(r)));
  const entre = libres.length ? libres : todas.filter((r) => estrategiaTexto(r) !== usadas.at(-1));
  return entre[azar(0, entre.length)];
}
