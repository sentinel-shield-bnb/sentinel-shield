// A rescue's checks, with no network and no libraries (used by verificar.js; tested in Node).
(function (global) {
  'use strict';
  const { keccak256 } = global.shieldKeccak;

  function hexABytes(h) {
    const s = String(h).replace(/^0x/i, '');
    if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error('invalid hex');
    const b = new Uint8Array(s.length / 2);
    for (let i = 0; i < b.length; i++) b[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
    return b;
  }
  const bytesAHex = (b) => '0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  function concat(...partes) {
    const out = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of partes) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
  // one abi.encode word: an address or bytes32, padded to 32 bytes
  const palabra = (hex) => hexABytes(String(hex).replace(/^0x/i, '').toLowerCase().padStart(64, '0'));
  const utf8 = (t) => new TextEncoder().encode(t);
  const k = keccak256;

  /** seal = keccak256(abi.encode(nonce, keccak256(rules))) */
  const sello = (nonce, reglas) => bytesAHex(k(concat(palabra(nonce), k(utf8(reglas)))));

  /** The vault's CREATE2 address: the same math as ShieldVaultFactory.vaultAddress. */
  function direccionVault({ fabrica, moolah, mercado, prestatario, dueno, sello: s, bytecode }) {
    const sal = k(concat(palabra(mercado), palabra(prestatario), palabra(dueno), palabra(s)));
    const init = concat(hexABytes(bytecode), palabra(moolah), palabra(mercado), palabra(prestatario), palabra(dueno));
    return bytesAHex(k(concat(Uint8Array.of(0xff), hexABytes(fabrica), sal, k(init))).slice(12));
  }

  const TOPICO_CREADA = bytesAHex(k(utf8('VaultCreated(bytes32,address,address,address,bytes32)')));
  const TOPICO_DEFENDIDA = bytesAHex(k(utf8('Defended(address,uint256,uint256,uint256,uint256)')));
  const dir = (palabraHex) => '0x' + palabraHex.replace(/^0x/i, '').slice(-40).toLowerCase();

  /** From a transaction receipt: whether it succeeded, the vault created (with its seal) and the defense done. */
  function leerRecibo(r, { fabrica, vault }) {
    let creada = null;
    let defendida = null;
    for (const l of (r && r.logs) || []) {
      const t = (l.topics || []).map((x) => x.toLowerCase());
      const d = String(l.data || '0x').replace(/^0x/i, '');
      if (l.address.toLowerCase() === fabrica.toLowerCase() && t[0] === TOPICO_CREADA) {
        creada = { mercado: t[1], prestatario: dir(t[2]), dueno: dir(t[3]), vault: dir(d.slice(0, 64)), sello: '0x' + d.slice(64, 128) };
      }
      if (l.address.toLowerCase() === vault.toLowerCase() && t[0] === TOPICO_DEFENDIDA) {
        const w = (i) => BigInt('0x' + d.slice(64 * i, 64 * (i + 1)));
        defendida = { llamador: dir(t[1]), repagado: w(0), participaciones: w(1), deudaAntes: w(2), deudaDespues: w(3) };
      }
    }
    return { ok: Boolean(r) && (r.status === '0x1' || r.status === 1), bloque: r ? parseInt(r.blockNumber, 16) : null, creada, defendida };
  }

  /** Units with 18 decimals -> text, without losing precision. */
  function unidades(v, decimales = 18) {
    const base = 10n ** BigInt(decimales);
    const frac = (v % base).toString().padStart(decimales, '0').replace(/0+$/, '');
    return (v / base).toString() + (frac ? '.' + frac : '');
  }

  /** Decimal text cut (not rounded) to a few decimals, for display: "19.000163…" -> "19.0001". */
  function resumida(texto, cifras = 4) {
    const [entero, frac = ''] = String(texto).split('.');
    const f = frac.slice(0, cifras).replace(/0+$/, '');
    return entero + (f ? '.' + f : '');
  }

  global.shieldComprobar = { sello, direccionVault, leerRecibo, unidades, resumida, TOPICO_CREADA, TOPICO_DEFENDIDA };
})(typeof window !== 'undefined' ? window : globalThis);
