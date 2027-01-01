// The wallet's keys, made and kept in the phone. Words nobody else has -> a seed -> the account of BNB Chain that any
// other wallet makes out of the same words (m/44'/60'/0'/0/0), so whoever leaves this app takes their wallet with them.
// Each loan has an account of its own, the ones that come after that (m/44'/60'/0'/0/1 and on): nothing on the chain ties
// them to the first one or to each other, and the same words bring them all back, here or in any other wallet.
// The cryptography is @noble's and @scure's: nothing of that is written here.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { HDKey } from "@scure/bip32";
import { entropyToMnemonic, mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { CUANTAS_SUYAS } from "./contratos.ts";
import { aHex, aNumero, deHex, deNumero, deTexto, junta } from "./octetos.ts";

const RAMA = "m/44'/60'/0'/0";
export const CAMINO = `${RAMA}/0`;
/** The order of secp256k1: a key is a number from 1 to one less. */
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** What the phone keeps under Face ID: the key, and the words it comes from if there are any. `rama`: where the keys of the
 * loans come from (64 bytes, a key and a chain code). The wallets of version 1.0 don't have it written down (ramaDe). */
export type Secreto = { v: 1; clave: string; palabras?: string; rama?: string };

/** Twelve words out of 16 random bytes, which the phone's own generator gives (expo-crypto). */
export function palabrasNuevas(azar: Uint8Array): string {
  if (azar.length !== 16) throw new Error("16 random bytes are needed");
  return entropyToMnemonic(azar, wordlist);
}

const CUANTAS = [12, 15, 18, 21, 24];

/** The words as they were typed or pasted: in small letters, one space between them, without numbers or commas. */
export const enLimpio = (t: string): string[] => t.toLowerCase().normalize("NFKD").replace(/[^a-z]+/g, " ").trim().split(" ").filter(Boolean);

/** What is wrong with some words, said so that it can be put right. Null if nothing is. */
export function queFalla(t: string): string | null {
  const l = enLimpio(t);
  if (!l.length) return "Write your words, with a space between them.";
  const rara = l.findIndex((p) => !wordlist.includes(p));
  // the last one may be half typed: it is said only when there are enough
  if (rara >= 0 && (rara < l.length - 1 || CUANTAS.includes(l.length))) return `Word ${rara + 1}, “${l[rara]!.slice(0, 16)}”, isn't one of the list that wallets use. Look at how it is written.`;
  if (!CUANTAS.includes(l.length)) return l.length > 24 ? `There are ${l.length} words, and it is 12 or 24.` : `${l.length} of 12 words${l.length > 12 ? ", or of 24" : ""}.`;
  if (!validateMnemonic(l.join(" "), wordlist)) return "The words are right, but they don't fit together: one is in the place of another, or missing.";
  return null;
}

export function secretoDePalabras(t: string): Secreto {
  const palabras = enLimpio(t).join(" ");
  if (!validateMnemonic(palabras, wordlist)) throw new Error("those words make no wallet");
  const rama = ramaDePalabras(palabras);
  return { v: 1, clave: claveDe(rama, 0), palabras, rama };
}

/** The branch where the accounts of some words are, one after another. */
function ramaDePalabras(palabras: string): string {
  const { privateKey: k, chainCode: c } = HDKey.fromMasterSeed(mnemonicToSeedSync(palabras)).derive(RAMA);
  if (!k || !c) throw new Error("those words make no key");
  return aHex(junta(k, c));
}
/** Where the keys of the loans come from, for a secret that doesn't have it written down. A wallet that was brought by its
 * key has no words: its loans' keys come out of that key, and only this app knows how. */
export function ramaDe(s: Secreto): string {
  if (s.rama) return s.rama;
  if (s.palabras) return ramaDePalabras(s.palabras);
  const b = hkdf(sha256, deHex(s.clave), deTexto("shield-app-v1"), deTexto("loans"), 80);
  return aHex(junta(deNumero((aNumero(b.subarray(0, 48)) % (N - 1n)) + 1n, 32), b.subarray(48)));
}
/** The key number `i` of a branch: 0 is the wallet's, if it comes out of words, and each loan has one from 1 on. */
export function claveDe(rama: string, i: number): string {
  const b = deHex(rama), k = new HDKey({ privateKey: b.slice(0, 32), chainCode: b.slice(32) }).deriveChild(i).privateKey;
  if (!k) throw new Error("there is no key there");
  return "0x" + aHex(k);
}
/** The addresses of the loans, in the order of their shares. */
export const suyasDe = (rama: string): string[] => Array.from({ length: CUANTAS_SUYAS }, (_, i) => direccionDe(claveDe(rama, i + 1)));

/** A private key as other wallets show it: 64 hexadecimal letters and numbers, with 0x in front or without. */
export function secretoDeClave(t: string): Secreto {
  const s = t.trim().replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(s) || !secp256k1.utils.isValidSecretKey(deHex(s))) throw new Error("that is not a private key");
  const sola: Secreto = { v: 1, clave: "0x" + s };
  return { ...sola, rama: ramaDe(sola) };
}

/** An address with the capitals that let a wallet notice a wrong letter (EIP-55). */
export function conMayusculas(a: string): string {
  const s = a.replace(/^0x/i, "").toLowerCase(), h = keccak_256(deTexto(s));
  return "0x" + [...s].map((c, i) => (((h[i >> 1]! >> (i % 2 ? 0 : 4)) & 15) > 7 ? c.toUpperCase() : c)).join("");
}

export function direccionDe(clave: string): string {
  const publica = secp256k1.getPublicKey(deHex(clave), false);
  return conMayusculas(aHex(keccak_256(publica.subarray(1)).subarray(12)));
}

/** Whether a text is an address, and one whose capitals, if it has any, say that no letter is wrong. */
export function esDireccion(t: unknown): t is string {
  if (typeof t !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(t)) return false;
  const s = t.slice(2);
  return s === s.toLowerCase() || s === s.toUpperCase() || conMayusculas(t) === t;
}

export const corta = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;
