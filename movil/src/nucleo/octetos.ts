// Bytes and the ways to write them. A phone's JavaScript engine has no Buffer, and its TextEncoder depends on the version:
// these few functions are the same in all of them, and in Node.

const HEX = "0123456789abcdef";

export function aHex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += HEX[x >> 4]! + HEX[x & 15]!;
  return s;
}

/** Hexadecimal, with or without 0x, to bytes. Throws if it isn't. */
export function deHex(t: string): Uint8Array {
  const s = /^0x/i.test(t) ? t.slice(2) : t;
  if (s.length % 2 || !/^[0-9a-fA-F]*$/.test(s)) throw new Error("not hexadecimal");
  return Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(2 * i, 2 * i + 2), 16));
}

/** Text to UTF-8. */
export function deTexto(t: string): Uint8Array {
  const out: number[] = [];
  for (const c of t) {
    const p = c.codePointAt(0)!;
    if (p < 0x80) out.push(p);
    else if (p < 0x800) out.push(0xc0 | (p >> 6), 0x80 | (p & 63));
    else if (p < 0x10000) out.push(0xe0 | (p >> 12), 0x80 | ((p >> 6) & 63), 0x80 | (p & 63));
    else out.push(0xf0 | (p >> 18), 0x80 | ((p >> 12) & 63), 0x80 | ((p >> 6) & 63), 0x80 | (p & 63));
  }
  return Uint8Array.from(out);
}

const B64U = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** base64url, without the = at the end, as passkeys write everything. */
export function aB64u(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64U[n >> 18]! + B64U[(n >> 12) & 63]! + (i + 1 < b.length ? B64U[(n >> 6) & 63]! : "") + (i + 2 < b.length ? B64U[n & 63]! : "");
  }
  return s;
}

export function deB64u(t: string): Uint8Array {
  if (t.length % 4 === 1 || !/^[A-Za-z0-9_-]*$/.test(t)) throw new Error("not base64url");
  const out: number[] = [];
  let n = 0, bits = 0;
  for (const c of t) {
    n = ((n << 6) | B64U.indexOf(c)) & 0xffffff;
    bits += 6;
    if (bits >= 8) { bits -= 8; out.push((n >> bits) & 255); }
  }
  return Uint8Array.from(out);
}

export function junta(...l: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(l.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of l) { out.set(x, i); i += x.length; }
  return out;
}

export const aNumero = (b: Uint8Array): bigint => (b.length ? BigInt("0x" + aHex(b)) : 0n);

/** A number as bytes, big end first: as many as `n` says, or the fewest it takes. */
export function deNumero(x: bigint, n?: number): Uint8Array {
  if (x < 0n) throw new Error("a negative number");
  let h = x === 0n ? "" : x.toString(16);
  if (h.length % 2) h = "0" + h;
  if (n === undefined) return deHex(h);
  if (h.length > 2 * n) throw new Error("the number does not fit");
  return deHex(h.padStart(2 * n, "0"));
}
