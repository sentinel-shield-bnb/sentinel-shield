// Reading Lista from the browser with no libraries: a minimal ABI encoder for Multicall3, and the
// loan math Shield's watcher uses (the same as plan.rs), in BigInt. Tested in Node.
(function (global) {
  'use strict';
  const { keccak256 } = global.shieldKeccak;

  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const sinPrefijo = (h) => String(h).replace(/^0x/i, '').toLowerCase();
  const selector = (firma) => hex(keccak256(new TextEncoder().encode(firma)).slice(0, 4));

  /** One 32-byte word (hex, no 0x) from an address, a bytes32, a bool or an integer. */
  function palabra(x) {
    if (typeof x === 'bigint' || typeof x === 'number') return BigInt(x).toString(16).padStart(64, '0');
    if (typeof x === 'boolean') return x ? '1'.padStart(64, '0') : '0'.repeat(64);
    const h = sinPrefijo(x);
    if (!/^[0-9a-f]{1,64}$/.test(h)) throw new Error('not a word: ' + x);
    return h.padStart(64, '0');
  }

  /** Calldata of a function whose arguments are all static (addresses, bytes32, integers, static tuples). */
  const llamada = (firma, ...args) => '0x' + selector(firma) + args.flat().map(palabra).join('');

  const AGREGAR = selector('aggregate3((address,bool,bytes)[])');

  /** Multicall3.aggregate3 with allowFailure on every call: [{to, data}] -> calldata. */
  function codificarAgregado(llamadas) {
    const n = llamadas.length;
    const tuplas = llamadas.map(({ to, data }) => {
      const d = sinPrefijo(data);
      const largo = d.length / 2;
      const relleno = d.padEnd(Math.ceil(largo / 32) * 64, '0');
      return palabra(to) + palabra(true) + palabra(96) + palabra(largo) + relleno;
    });
    let desplazamiento = 32 * n;
    const cabezas = tuplas.map((t) => {
      const c = palabra(desplazamiento);
      desplazamiento += t.length / 2;
      return c;
    });
    return '0x' + AGREGAR + palabra(32) + palabra(n) + cabezas.join('') + tuplas.join('');
  }

  /** aggregate3's answer -> [{ok, data}] (data as hex with 0x). */
  function decodificarAgregado(respuesta) {
    const h = sinPrefijo(respuesta);
    const w = (byte) => BigInt('0x' + h.slice(byte * 2, byte * 2 + 64));
    const base = Number(w(0));
    const n = Number(w(base));
    const inicio = base + 32;
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = inicio + Number(w(inicio + 32 * i));
      const ok = w(t) !== 0n;
      const b = t + Number(w(t + 32));
      const largo = Number(w(b));
      out.push({ ok, data: '0x' + h.slice((b + 32) * 2, (b + 32 + largo) * 2) });
    }
    return out;
  }

  /** The words of an answer, as BigInt. */
  function palabras(data) {
    const h = sinPrefijo(data);
    const out = [];
    for (let i = 0; i + 64 <= h.length; i += 64) out.push(BigInt('0x' + h.slice(i, i + 64)));
    return out;
  }

  // --- the loan math (Moolah's rounding, as in crates/lista/src/defensa.rs and plan.rs) ---------
  const WAD = 10n ** 18n;
  const E36 = 10n ** 36n;
  const arriba = (x, y, d) => (x * y + d - 1n) / d;

  /** Borrow shares -> debt, rounding up (Moolah's virtual assets and shares). */
  const deudaDe = (participaciones, totalActivos, totalParticipaciones) => arriba(participaciones, totalActivos + 1n, totalParticipaciones + 10n ** 6n);

  /** Collateral price in the loan token (1e36 scale) from two USD prices with 8 decimals. */
  function precioMercado(usdColateral, usdPrestado, decColateral, decPrestado) {
    if (!usdPrestado) return null;
    const exp = 36 + decPrestado - decColateral;
    if (exp < 0 || exp > 72) return null;
    return (10n ** BigInt(exp) * usdColateral) / usdPrestado;
  }

  /** Percentage points in WAD with 4 decimals: 5 -> 0.05e18. */
  const puntos = (n) => (WAD * BigInt(Math.round(Math.max(0, n) * 1e6))) / 100_000_000n;
  const aPct = (x) => Number((x * 1_000_000n + WAD / 2n) / WAD) / 10_000;

  /**
   * What Shield's watcher would decide for a loan: LTV now and at the forecast price (minus `caidaPct`,
   * and from a lower 24/7 price if `factor` < 1), trigger and target below the LLTV, and the repayment
   * that brings it back to the target (all of it if the rest would fall below Lista's minimum loan).
   */
  function plan({ colateral, deuda, precio, lltv, caidaPct = 10, disparoPuntos = 5, objetivoPuntos = 10, minimo = 0n, factor = null }) {
    const disparo = lltv - puntos(disparoPuntos);
    const objetivo = lltv - puntos(objetivoPuntos);
    const valor = (colateral * precio) / E36;
    if (deuda === 0n) return { decision: 'sin_deuda', disparo, objetivo };
    if (valor === 0n) return { decision: 'sin_precio', disparo, objetivo };
    const ltv = arriba(deuda, WAD, valor);
    let previsto = precio;
    if (factor != null && factor < 1) previsto = (previsto * BigInt(Math.round(factor * 1e6))) / 1_000_000n;
    previsto = (previsto * BigInt(10_000 - Math.round(Math.min(Math.max(caidaPct, 0), 100) * 100))) / 10_000n;
    const valorPrevisto = (colateral * previsto) / E36;
    const ltvPrevisto = valorPrevisto === 0n ? null : arriba(deuda, WAD, valorPrevisto);
    const deudaObjetivo = (valorPrevisto * objetivo) / WAD;
    let repago = deuda > deudaObjetivo ? deuda - deudaObjetivo : 0n;
    let total = false;
    if (repago > 0n && deuda - repago < minimo) {
      repago = deuda;
      total = true;
    }
    const defender = ltvPrevisto != null && ltvPrevisto >= disparo && repago > 0n;
    // the drop that makes it liquidatable now: 1 - LTV / LLTV
    const caidaLiquidacion = ltv >= lltv ? 0 : (1 - aPct(ltv) / aPct(lltv)) * 100;
    return { decision: defender ? 'defender' : 'vigilar', ltv, ltvPrevisto, disparo, objetivo, valor, valorPrevisto, repago, total, caidaLiquidacion };
  }

  /** A fresh random nonce (32 bytes), from the browser's own generator. */
  function nonceAleatorio() {
    const b = new Uint8Array(32);
    (global.crypto || globalThis.crypto).getRandomValues(b);
    return '0x' + hex(b);
  }

  global.shieldAbi = { selector, palabra, llamada, codificarAgregado, decodificarAgregado, palabras, deudaDe, precioMercado, plan, aPct, puntos, nonceAleatorio, WAD };
})(typeof window !== 'undefined' ? window : globalThis);
