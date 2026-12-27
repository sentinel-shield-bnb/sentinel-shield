// The sandbox: one night on a copy of BNB Chain that lives in this page. Lista's lending contract and
// Shield's vaults are the real ones, and the agent decides with the watcher's own plan (abi.js). Two
// things are played by this script: the price of the stock, and the payment that NEAR Intents makes.
// No page in here; tested in Node.
(function (global) {
  'use strict';
  const A = global.shieldAbi;
  const { keccak256 } = global.shieldKeccak;
  const E18 = 10n ** 18n, MAX = 2n ** 256n - 1n;
  /** Shield's default rules: a 10 % drop assumed off-hours, trigger 5 and target 10 points below the limit. */
  const REGLAS = { caida: 10, disparo: 5, objetivo: 10 };
  const P = '(address,address,address,address,uint256)';
  const wei = (n) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
  const num = (x) => Number(x / 10n ** 12n) / 1e6;
  /** The key of one of the copy's extras: a phrase, so nobody's (contracts/scripts/mundo.mjs). */
  const clave = (n) => '0x' + Array.from(keccak256(new TextEncoder().encode('shield sandbox: ' + n)), (b) => b.toString(16).padStart(2, '0')).join('');
  const direccion = (w) => '0x' + w.toString(16).padStart(40, '0');

  /** `base`: mundo.json. `acciones` and `precio`: what the visitor starts with. */
  async function crear(base, { acciones = 75, precio = 135 } = {}) {
    const D = base.direcciones, K = { tu: A.nonceAleatorio(), vecino: A.nonceAleatorio() };
    for (const n of Object.keys(base.cuentas)) K[n] = clave(n);
    const c = await global.shieldEvm.crear({ cadena: base.cadena, estado: base.estado, bloque: base.bloque, hora: base.hora - 900 });
    const quien = { tu: c.direccion(K.tu), vecino: c.direccion(K.vecino), ...base.cuentas };
    const nombre = Object.fromEntries(Object.entries(quien).map(([k, v]) => [v.toLowerCase(), k]));
    const params = [D.usdc, D.nvdab, D.oraculo, D.irm, BigInt(base.lltv)];
    const txs = [], rescates = [], ventas = [];
    const w = { reserva: 0n, inicial: 0n, sellos: [], refugio: direccion(BigInt(A.nonceAleatorio()) >> 96n), precio, cerrada: false };

    /** A transaction, kept in the copy's public record. `que` is what it does, for whoever reads it. */
    async function manda(de, a, datos, que, extra = {}) {
      const r = await c.enviar({ clave: K[de], a, datos });
      const x = { ...r, quien: de, que, ...extra };
      if (r.ok) txs.push(x);
      c.avanzar(1);
      return x;
    }
    const exige = (r) => { if (!r.ok) throw new Error(r.error); return r; };
    const lee = async (a, firma, ...args) => {
      const r = await c.leer({ a, datos: A.llamada(firma, ...args) });
      if (!r.ok) throw new Error(r.error);
      return A.palabras(r.datos);
    };
    const saldo = async (ficha, d) => (await lee(ficha, 'balanceOf(address)', d))[0];

    const acunar = async (ficha, a, n) => exige(await c.enviar({ clave: K.lista, a: ficha, datos: A.llamada('mint(address,uint256)', a, n) }));
    for (const x of ['tu', 'vecino']) {
      await c.dar(quien[x], E18 / 10n);
      if (acciones) await acunar(D.nvdab, quien[x], wei(acciones));
    }
    const [minimo] = await lee(D.moolah, `minLoan(${P})`, params);

    /** Both borrow the same: you, and a neighbour with nobody behind. */
    async function pedir(usd) {
      for (const x of ['tu', 'vecino']) {
        const n = wei(acciones);
        exige(await manda(x, D.nvdab, A.llamada('approve(address,uint256)', D.moolah, n), 'approve'));
        exige(await manda(x, D.moolah, A.llamada(`supplyCollateral(${P},uint256,address,bytes)`, params, n, quien[x], 256n) + A.palabra(0n), 'supply'));
        exige(await manda(x, D.moolah, A.llamada(`borrow(${P},uint256,uint256,address,address)`, params, wei(usd), 0n, quien[x], quien[x]), 'borrow'));
      }
    }

    /** A loan as the chain has it. */
    async function prestamo(x) {
      const [, partes, colateral] = await lee(D.moolah, 'position(bytes32,address)', base.mercado, quien[x]);
      const m = await lee(D.moolah, 'market(bytes32)', base.mercado);
      const [p] = await lee(D.moolah, `getPrice(${P})`, params);
      const deuda = partes === 0n ? 0n : A.deudaDe(partes, m[2], m[3]);
      const valor = (colateral * p) / 10n ** 36n;
      const lltv = BigInt(base.lltv);
      return {
        partes, colateral, deuda, precio: p, acciones: num(colateral), debe: num(deuda),
        ltv: valor > 0n ? (num(deuda) / num(valor)) * 100 : 0,
        limite: colateral > 0n ? num((deuda * E18 * E18) / (colateral * lltv)) : 0, // the price at which it can be liquidated
      };
    }

    /** Money behind your loan. It is off the chain: nothing is sent, and four sealed addresses wait. */
    async function guardar(usd) {
      w.reserva = w.inicial = wei(usd);
      w.sellos = [];
      for (let i = 0; i < 6; i++) {
        const sello = A.nonceAleatorio();
        const [v] = await lee(D.fabrica, 'vaultAddress(bytes32,address,address,bytes32)', base.mercado, quien.tu, w.refugio, sello);
        w.sellos.push({ sello, vault: direccion(v) });
      }
    }

    async function fijar(usd) {
      w.precio = usd;
      exige(await manda('lista', D.oraculo, A.llamada('setPrice(address,uint256)', D.nvdab, BigInt(Math.round(usd * 1e8))), 'price'));
    }

    /** The agent's minute: what it reads, its rules, and the payment and the rescue if they are due. */
    async function vigilar() {
      if (w.reserva <= 0n || !w.sellos.length) return null;
      const l = await prestamo('tu');
      if (l.deuda === 0n) return null;
      const p = A.plan({ colateral: l.colateral, deuda: l.deuda, precio: l.precio, lltv: BigInt(base.lltv), caidaPct: w.cerrada ? REGLAS.caida : 0, disparoPuntos: REGLAS.disparo, objetivoPuntos: REGLAS.objetivo, minimo });
      if (p.decision !== 'defender') return null;
      const paga = p.repago < w.reserva ? p.repago : w.reserva;
      const { sello, vault } = w.sellos.shift();
      const pago = exige(await manda('pagador', D.usdc, A.llamada('transfer(address,uint256)', vault, paga), 'payment', { vault, cantidad: num(paga) }));
      const res = exige(await manda('keeper', D.fabrica, A.llamada('createAndDefend(bytes32,address,address,bytes32,uint256)', base.mercado, quien.tu, w.refugio, sello, paga), 'rescue', { vault, cantidad: num(paga) }));
      w.reserva -= paga;
      const r = { hora: res.hora, precio: w.precio, pagado: num(paga), corto: paga < p.repago, vault, sello, ltvPrevisto: A.aPct(p.ltvPrevisto), antes: l, despues: await prestamo('tu'), pago, res };
      rescates.push(r);
      return r;
    }

    /** Somebody tries to liquidate a loan. Lista's contract decides. */
    async function liquidar(x) {
      const l = await prestamo(x);
      const datos = A.llamada(`liquidate(${P},address,uint256,uint256,bytes)`, params, quien[x], 0n, l.partes, 288n) + A.palabra(0n);
      const prueba = await c.leer({ a: D.moolah, datos, de: quien.cazador });
      if (!prueba.ok) return { ok: false, error: prueba.error };
      const r = exige(await manda('cazador', D.moolah, datos, 'liquidation', { victima: x }));
      const d = await prestamo(x);
      const perdidas = num(l.colateral - d.colateral);
      const v = { ok: true, victima: x, hora: r.hora, precio: w.precio, perdidas, quedan: d.acciones, castigo: perdidas * w.precio - l.debe, pagada: l.debe, tx: r };
      ventas.push(v);
      return v;
    }

    // ----- the practice wallet (usar.js): it signs what the page asks of it, as any other would
    const leer = (a, datos) => c.leer({ a, datos, de: quien.tu });
    const firmar = async (a, datos, que = 'wallet') => exige(await manda('tu', a, datos, que));
    const dar = (usd) => acunar(D.usdc, quien.tu, wei(usd));
    /** The exchange is not in the copy, so it is played too: it takes `n` of one token and gives `sale` of the other. */
    async function cambiar({ vende, compra, n, sale }) {
      const r = await firmar(vende, A.llamada('transfer(address,uint256)', quien.pagador, n), 'swap');
      await acunar(compra, quien.tu, sale);
      return r;
    }

    /** The seals of the addresses that paid, made again from the loan: how many do not match. */
    async function comprobar() {
      let malos = 0;
      for (const r of rescates) if (direccion((await lee(D.fabrica, 'vaultAddress(bytes32,address,address,bytes32)', base.mercado, quien.tu, w.refugio, r.sello))[0]) !== r.vault) malos++;
      return malos;
    }

    /** What anybody can look up: every address with its transactions and balances. */
    async function cuentas() {
      const e = c.volcar(), out = [];
      for (const d of Object.keys(e)) out.push({ direccion: d, quien: nombre[d.toLowerCase()] || null, codigo: !!e[d].codigo, txs: e[d].nonce || 0, usdc: num(await saldo(D.usdc, d)), nvdab: num(await saldo(D.nvdab, d)) });
      return out;
    }

    return {
      cadena: c, quien, params, reglas: REGLAS, txs, rescates, ventas, w, acciones, mercado: base.mercado, direcciones: D,
      pedir, prestamo, guardar, fijar, vigilar, liquidar, comprobar, cuentas, leer, firmar, dar, cambiar,
      usdc: async (x) => num(await saldo(D.usdc, quien[x] || x)), nvdab: async (x) => num(await saldo(D.nvdab, quien[x] || x)),
      cerrar(si) { w.cerrada = si; },
      reloj(hora) { const d = hora - c.hora; if (d > 0) c.avanzar(d); },
      get reserva() { return num(w.reserva); },
    };
  }

  global.shieldMundo = { crear, REGLAS };
})(typeof window !== 'undefined' ? window : globalThis);
