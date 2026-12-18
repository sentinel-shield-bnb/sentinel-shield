// Las comprobaciones de un rescate, sin red y sin librerias (las usa verificar.js; se prueban en Node).
(function (global) {
  'use strict';
  const { keccak256 } = global.shieldKeccak;

  function hexABytes(h) {
    const s = String(h).replace(/^0x/i, '');
    if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error('hex no valido');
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
  // una palabra de abi.encode: direccion o bytes32, alineada a 32 bytes
  const palabra = (hex) => hexABytes(String(hex).replace(/^0x/i, '').toLowerCase().padStart(64, '0'));
  const utf8 = (t) => new TextEncoder().encode(t);
  const k = keccak256;

  /** sello = keccak256(abi.encode(nonce, keccak256(reglas))) */
  const sello = (nonce, reglas) => bytesAHex(k(concat(palabra(nonce), k(utf8(reglas)))));

  /** Direccion CREATE2 de la vault: la misma cuenta que ShieldVaultFactory.vaultAddress. */
  function direccionVault({ fabrica, moolah, mercado, prestatario, dueno, sello: s, bytecode }) {
    const sal = k(concat(palabra(mercado), palabra(prestatario), palabra(dueno), palabra(s)));
    const init = concat(hexABytes(bytecode), palabra(moolah), palabra(mercado), palabra(prestatario), palabra(dueno));
    return bytesAHex(k(concat(Uint8Array.of(0xff), hexABytes(fabrica), sal, k(init))).slice(12));
  }

  const TOPICO_CREADA = bytesAHex(k(utf8('VaultCreated(bytes32,address,address,address,bytes32)')));
  const TOPICO_DEFENDIDA = bytesAHex(k(utf8('Defended(address,uint256,uint256,uint256,uint256)')));
  const dir = (palabraHex) => '0x' + palabraHex.replace(/^0x/i, '').slice(-40).toLowerCase();

  /** De un recibo de transaccion: si salio bien, la vault creada (con su sello) y la defensa hecha. */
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

  /** Unidades con 18 decimales -> texto, sin perder precision. */
  function unidades(v, decimales = 18) {
    const base = 10n ** BigInt(decimales);
    const frac = (v % base).toString().padStart(decimales, '0').replace(/0+$/, '');
    return (v / base).toString() + (frac ? '.' + frac : '');
  }

  global.shieldComprobar = { sello, direccionVault, leerRecibo, unidades, TOPICO_CREADA, TOPICO_DEFENDIDA };
})(typeof window !== 'undefined' ? window : globalThis);
