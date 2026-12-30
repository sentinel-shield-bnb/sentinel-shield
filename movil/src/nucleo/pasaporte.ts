// The wallet's passkey. Shield's enclave and NEAR Intents know the owner of an agent by a passkey: a P-256 key that signs
// as WebAuthn says. In a browser it is the device's. In this app it comes out of the wallet's own key, so the same words
// that bring the wallet back bring its agent back too, on any phone.
import { p256 } from "@noble/curves/nist.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { aB64u, aNumero, deHex, deNumero, deTexto, junta } from "./octetos.ts";

/** The order of P-256: a key is a number from 1 to one less. */
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
/** What goes before a P-256 public key to write it as SPKI, which is how it travels. */
const SPKI = deHex("3059301306072a8648ce3d020106082a8648ce3d030107034200");
/** Changing it would change the passkey of every wallet, and leave their agents without an owner. */
const SAL = deTexto("shield-app-v1");

export type Pasaporte = { id: string; publica: string; clave: Uint8Array };

export function pasaporteDe(clave: string): Pasaporte {
  const de = (para: string, n: number) => hkdf(sha256, deHex(clave), SAL, deTexto(para), n);
  // 48 bytes for a key of 32: so no key is likelier than another
  const suya = deNumero((aNumero(de("passkey", 48)) % (N - 1n)) + 1n, 32);
  return { id: aB64u(de("credential", 32)), publica: aB64u(junta(SPKI, p256.getPublicKey(suya, false))), clave: suya };
}

export type Firma = { id: string; clientDataJSON: string; authenticatorData: string; signature: string };

/** What a browser gives after navigator.credentials.get, over `reto`, for the site at `origen`. */
export function firmarReto({ pasaporte, reto, rpId, origen }: { pasaporte: Pasaporte; reto: Uint8Array; rpId: string; origen: string }): Firma {
  const cliente = deTexto(JSON.stringify({ type: "webauthn.get", challenge: aB64u(reto), origin: origen, crossOrigin: false }));
  // whose site it is; that its owner was there and was recognised; and a counter that such passkeys leave at zero
  const datos = junta(sha256(deTexto(rpId)), Uint8Array.of(0x05, 0, 0, 0, 0));
  const firma = p256.sign(junta(datos, sha256(cliente)), pasaporte.clave, { format: "der" });
  return { id: pasaporte.id, clientDataJSON: aB64u(cliente), authenticatorData: aB64u(datos), signature: aB64u(firma) };
}

/** The text whose hash is signed to open the private line with the enclave (web/canal.js). It can only be that. */
const SESION = /^shield-sesion-v1\|[A-Za-z0-9_-]{80,100}\|[A-Za-z0-9_-]{80,100}\|[A-Za-z0-9_-]{16,128}$/;
/** What to sign to open that line, or null if the text isn't of one. */
export const retoDeSesion = (mensaje: unknown): Uint8Array | null => (typeof mensaje === "string" && SESION.test(mensaje) ? sha256(deTexto(mensaje)) : null);
