// Keccak-256 (Ethereum's hash) and SHA3-256 in plain JavaScript, to check things in the browser with no libraries.
// 64-bit lanes with BigInt: slow for large inputs, plenty for a few kilobytes.
(function (global) {
  'use strict';
  const M = (1n << 64n) - 1n;
  const RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
  ];
  // rotation offsets r[x][y]
  const R = [[0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61], [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]];
  const rotl = (v, n) => (n === 0 ? v : ((v << BigInt(n)) | (v >> BigInt(64 - n))) & M);

  function f(s) {
    const C = new Array(5);
    const B = new Array(25);
    for (let ronda = 0; ronda < 24; ronda++) {
      for (let x = 0; x < 5; x++) C[x] = s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20];
      for (let x = 0; x < 5; x++) {
        const D = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1);
        for (let y = 0; y < 25; y += 5) s[x + y] ^= D;
      }
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], R[x][y]);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 25; y += 5) s[x + y] = B[x + y] ^ (~B[((x + 1) % 5) + y] & M & B[((x + 2) % 5) + y]);
      s[0] ^= RC[ronda];
    }
  }

  /** The sponge with a 256-bit output; `relleno` is 0x01 for Keccak-256 and 0x06 for SHA3-256. */
  function esponja(bytes, relleno) {
    const tasa = 136;
    const s = new Array(25).fill(0n);
    const p = new Uint8Array(Math.ceil((bytes.length + 1) / tasa) * tasa);
    p.set(bytes);
    p[bytes.length] ^= relleno;
    p[p.length - 1] ^= 0x80;
    for (let o = 0; o < p.length; o += tasa) {
      for (let i = 0; i < tasa / 8; i++) {
        let v = 0n;
        for (let b = 7; b >= 0; b--) v = (v << 8n) | BigInt(p[o + i * 8 + b]);
        s[i] ^= v;
      }
      f(s);
    }
    const out = new Uint8Array(32);
    for (let i = 0; i < 4; i++) {
      let v = s[i];
      for (let b = 0; b < 8; b++) {
        out[i * 8 + b] = Number(v & 0xffn);
        v >>= 8n;
      }
    }
    return out;
  }

  /** keccak256(bytes) -> Uint8Array(32), Ethereum's hash */
  const keccak256 = (bytes) => esponja(bytes, 0x01);
  /** sha3_256(bytes) -> Uint8Array(32), FIPS 202 (what NEAR's passkey challenges use) */
  const sha3_256 = (bytes) => esponja(bytes, 0x06);

  global.shieldKeccak = { keccak256, sha3_256 };
})(typeof window !== 'undefined' ? window : globalThis);
