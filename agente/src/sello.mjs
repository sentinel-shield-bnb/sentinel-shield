// El sello de una vault invisible.
//
//   sello = keccak256(abi.encode(nonce, keccak256(estrategia)))
//
// `nonce` son 32 bytes al azar y `estrategia` el texto JSON con las reglas del rescate (caida prevista,
// disparo y objetivo). La fabrica mete el sello en la sal de CREATE2, asi que la direccion de la vault
// queda ligada a esas reglas: tras un rescate, publicar nonce y estrategia basta para que cualquiera
// compruebe que la vault y sus reglas estaban fijadas antes, cuando el dueno firmo la politica.
import { randomBytes } from "node:crypto";
import { AbiCoder, hexlify, keccak256, toUtf8Bytes } from "ethers";

/** El texto exacto que se sella: siempre con estas claves y en este orden. */
export function estrategiaTexto({ caida, disparo, objetivo }) {
  return JSON.stringify({ v: 1, caida: Number(caida), disparo: Number(disparo), objetivo: Number(objetivo) });
}

export function sellar(nonce, texto) {
  return keccak256(AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32"], [nonce, keccak256(toUtf8Bytes(texto))]));
}

/** Un sello nuevo para estas reglas, con un nonce al azar. */
export function nuevoSello(estrategia) {
  const nonce = hexlify(randomBytes(32));
  const texto = estrategiaTexto(estrategia);
  return { nonce, texto, sello: sellar(nonce, texto) };
}
