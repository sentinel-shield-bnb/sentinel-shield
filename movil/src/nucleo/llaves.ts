// The wallet's keys, made and kept in the phone. Words nobody else has -> a seed -> the account of BNB Chain that any
// other wallet makes out of the same words (m/44'/60'/0'/0/0), so whoever leaves this app takes their wallet with them.
// The cryptography is @noble's and @scure's: nothing of that is written here.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { HDKey } from "@scure/bip32";
import { entropyToMnemonic, mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { aHex, deHex, deTexto } from "./octetos.ts";

export const CAMINO = "m/44'/60'/0'/0/0";

/** What the phone keeps under Face ID: the key, and the words it comes from if there are any. */
export type Secreto = { v: 1; clave: string; palabras?: string };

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
  const k = HDKey.fromMasterSeed(mnemonicToSeedSync(palabras)).derive(CAMINO).privateKey;
  if (!k) throw new Error("those words make no key");
  return { v: 1, clave: "0x" + aHex(k), palabras };
}

/** A private key as other wallets show it: 64 hexadecimal letters and numbers, with 0x in front or without. */
export function secretoDeClave(t: string): Secreto {
  const s = t.trim().replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(s) || !secp256k1.utils.isValidSecretKey(deHex(s))) throw new Error("that is not a private key");
  return { v: 1, clave: "0x" + s };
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
