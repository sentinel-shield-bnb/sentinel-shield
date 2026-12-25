// Zcash addresses, read here before any money leaves for one: a typo has to be found out, and NEAR
// Intents pays a unified address (u1…) at its Orchard receiver, so it must have one. ZIP 316 and 173.
import { createHash } from "node:crypto";
import { blake2b } from "@noble/hashes/blake2.js";

const B32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BECH32M = 0x2bc830a3;

function polimodulo(v) {
  let c = 1;
  for (const x of v) {
    const t = c >>> 25;
    c = ((c & 0x1ffffff) << 5) ^ x;
    for (const [i, g] of [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].entries()) if ((t >>> i) & 1) c ^= g;
  }
  return c >>> 0;
}

/** The bytes of a bech32m text with this prefix, or null if its checksum does not hold. */
function deBech32m(t, prefijo) {
  const s = t === t.toUpperCase() ? t.toLowerCase() : t;
  const i = s.lastIndexOf("1");
  if (s.slice(0, i) !== prefijo) return null;
  const v = [...s.slice(i + 1)].map((c) => B32.indexOf(c));
  if (v.length < 7 || v.includes(-1)) return null;
  const p = [...prefijo].map((c) => c.charCodeAt(0));
  if (polimodulo([...p.map((x) => x >> 5), 0, ...p.map((x) => x & 31), ...v]) !== BECH32M) return null;
  const out = [];
  let acc = 0;
  let bits = 0;
  for (const x of v.slice(0, -6)) {
    acc = ((acc << 5) | x) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 255);
    }
  }
  return bits >= 5 || (acc & ((1 << bits) - 1)) ? null : Uint8Array.from(out);
}

const marca = (letra, ...b) => Uint8Array.from([...`UA_F4Jumble_${letra}`].map((c) => c.charCodeAt(0)).concat(b));
const xor = (a, b) => a.map((x, i) => x ^ b[i]);

/** F4Jumble backwards: every byte of a unified address depends on all the others. */
export function desbarajar(m) {
  const nl = Math.min(64, m.length >> 1);
  const nr = m.length - nl;
  const H = (i, u) => blake2b(u, { dkLen: nl, personalization: marca("H", i, 0, 0) });
  const G = (i, u) => {
    const o = new Uint8Array(Math.ceil(nr / 64) * 64);
    for (let j = 0; j * 64 < nr; j++) o.set(blake2b(u, { dkLen: 64, personalization: marca("G", i, j & 255, j >> 8) }), j * 64);
    return o.subarray(0, nr);
  };
  const c = m.slice(0, nl);
  const d = m.slice(nl);
  const y = xor(c, H(1, d));
  const x = xor(d, G(1, y));
  const a = xor(y, H(0, x));
  const b = xor(x, G(0, a));
  return Uint8Array.from([...a, ...b]);
}

const RECEPTORES = { 0: "transparent", 1: "transparent", 2: "sapling", 3: "orchard" };

/** What a unified address holds, or null if it isn't one. */
function receptores(t) {
  const crudo = deBech32m(t, "u");
  if (!crudo || crudo.length < 48) return null;
  const b = desbarajar(crudo);
  const cola = b.slice(-16);
  if (cola[0] !== 0x75 || cola.slice(1).some((x) => x)) return null;
  const fin = b.length - 16;
  const que = [];
  let i = 0;
  // a number of Bitcoin's: one byte, or a mark and the two or four that follow
  const numero = () => {
    const n = b[i] === 0xfd ? 2 : b[i] === 0xfe ? 4 : 0;
    const v = n ? b.slice(i + 1, i + 1 + n).reduce((s, x, k) => s + x * 256 ** k, 0) : b[i];
    i += 1 + n;
    return v;
  };
  while (i < fin) {
    const tipo = numero();
    const largo = numero();
    i += largo;
    que.push(RECEPTORES[tipo] ?? `type ${tipo}`);
  }
  return i === fin ? que : null;
}

function esTransparente(t) {
  let n = 0n;
  for (const c of t) {
    const i = B58.indexOf(c);
    if (i < 0) return false;
    n = n * 58n + BigInt(i);
  }
  const b = Buffer.from(n.toString(16).padStart(52, "0"), "hex");
  if (b.length !== 26) return false;
  const h = (x) => createHash("sha256").update(x).digest();
  return h(h(b.subarray(0, 22))).subarray(0, 4).equals(b.subarray(22)) && b[0] === 0x1c && [0xb8, 0xbd].includes(b[1]);
}

/**
 * {ok, blindada, motivo}: whether NEAR Intents can pay this Zcash address, and whether what arrives stays
 * in the shielded pool.
 */
export function direccionZcash(t) {
  const s = String(t ?? "").trim();
  if (/^u1/i.test(s)) {
    const r = receptores(s);
    if (!r) return { ok: false, motivo: "that Zcash address has a typo: copy it again from your wallet" };
    if (!r.includes("orchard")) return { ok: false, motivo: `NEAR Intents pays a unified address at its Orchard receiver, and this one only has ${r.join(" and ")}: ask your wallet for another` };
    return { ok: true, blindada: true };
  }
  if (/^t[13]/.test(s)) return esTransparente(s) ? { ok: true, blindada: false } : { ok: false, motivo: "that Zcash address has a typo: copy it again from your wallet" };
  if (/^zu1/i.test(s)) return { ok: false, motivo: "that is Zcash's newer kind of address (zu1…), which NEAR Intents may not know: ask your wallet for one that starts with u1" };
  if (/^zs1/i.test(s)) return { ok: false, motivo: "NEAR Intents does not pay Sapling addresses (zs1…): give a unified one, u1…" };
  return { ok: false, motivo: "that is not a Zcash address (u1…)" };
}
