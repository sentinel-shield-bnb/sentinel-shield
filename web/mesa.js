// A loan to try Shield with, for the visit (visita.js), and nothing of the page in here. There are two, and they answer the
// same things: one is real, and the other is on a copy of BNB Chain.
//
// The real one is money of ours. A contract on BNB Chain (contracts/src/ShieldTrial.sol) lends the visitor some 25 dollars
// for half an hour, in an account that only they drive and that nothing can leave but back to the contract. There is no
// wallet to bring, nor anything to sign: a key made in this page drives the account. The enclave opens it, pays its gas and
// stands behind the loan (agente/src/mesa.mjs). The page asks the enclave how it goes, and everything about the loan it
// reads from BNB Chain by itself.
//
// The copy is for whoever finds the other one taken, or has had their turn. It runs in the page (mundo.js): Lista's contract
// and Shield's are the real ones, and the price, the exchange and the payment of NEAR Intents are played.
(function () {
  'use strict';
  const B = window.shieldBnb, L = window.shieldLista, A = window.shieldAbi, P = window.shieldPrestamos;
  const { pausa } = B, num = (x) => L.numero(x), PARAMS = '(address,address,address,address,uint256)';
  const dos = (x) => (Math.floor(x * 100 + 1e-9) / 100).toFixed(2);
  const nombre = (m) => window.shieldNombre(m.symbol), enFrase = (m) => nombre(m).replace(/^(?=Nasdaq|S&P|Gold)/, 'the ');
  const mercado = (a) => ({ symbol: a.symbol, loanSymbol: 'USDC', id: a.id, loan: L.DINERO.USDC.token, collateral: a.token, oracle: a.oracle, irm: a.irm, lltv: a.lltv, decLoan: 18, decCollateral: 18 });
  /** Shield steps in 2.5 points under Lista's limit (mesa.mjs), and the visitor is taken a little over that line. What is
   * borrowed at first leaves some way to go. */
  const limite = (m) => Number(m.lltv) / 1e18, linea = (m) => limite(m) - 0.025, demasiado = (m) => limite(m) - 0.008, propone = (m) => limite(m) * 0.83;
  /** Cents that stay in the account, for what the contract rounds. */
  const QUEDA = 5n * 10n ** 16n;
  /** What the contract says no with, by the first bytes of each error. */
  const ERRORES = Object.fromEntries([['Over()', 'The half hour is over: the money is on its way back.'], ['OnlyVisitor()', 'Another page opened this account, and only that one can move it.'], ['NotThatMuch()', 'There is less than that in the account.'],
    ['PayBackFirst()', 'Shares are bought before borrowing: what is borrowed stays there, to be paid back.'], ['NoMoreSwaps()', 'This account has swapped enough.'], ['TooSoon()', 'Only you can close it before its time.']].map(([f, t]) => [A.selector(f), t]));

  // ----- the enclave
  let origen = null, sitio = null; // `sitio`, what there is for a visitor now: `mirar`
  async function pedir(m) {
    if (!origen) {
      const r = await fetch('tee-app.json', { cache: 'no-store' });
      const o = r.ok ? String((await r.json()).origen).replace(/\/+$/, '') : '';
      if (!/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(o)) throw new Error('This website names no enclave that can be trusted.');
      origen = o;
    }
    const r = await fetch(`${origen}/trial`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m) });
    if (r.status === 429) throw new Error('Too many questions at once. Try again in a minute.');
    if (!r.ok) throw new Error('The enclave did not take it. Try again in a minute.');
    return r.json();
  }
  /** Asked again when the connection is cut, as a phone does when its owner looks at another app. The enclave gives each key
   * the account that it has already, so nothing comes twice. */
  async function insistir(m, veces = 8) {
    for (;;) {
      try { return await pedir(m); } catch (e) { if (!(e instanceof TypeError) || --veces < 0) throw e; }
      await pausa(1200);
    }
  }

  // ----- the exchange
  /**
   * The contract neither buys nor sells more than 5 % away from Lista's price (`MAX_LOSS_BPS`), and there is little money
   * in some of these pools: whoever moves one can leave it further away than that for a while. A visitor could not buy that
   * share, or could not sell it at the end, so it isn't offered. The page asks BNB Chain by itself, once a minute.
   */
  const CERCA = 4.5, lejos = new Map();
  let rutas = null, mirado = 0;
  async function mirarPrecios() {
    const s = sitio, k = s && s.desk && s.shares ? B.enBnb(s.desk) : null;
    if (!k || Date.now() - mirado < 60_000) return;
    mirado = Date.now();
    try {
      if (!rutas || rutas.de !== s.desk) {
        const r = await k.varias(s.shares.map((a, i) => ({ to: s.desk, data: A.llamada('route(uint256,bool)', i, false) })));
        rutas = { de: s.desk, l: r.map((x) => {
          const [router, , largo] = x.ok ? A.palabras(x.data) : [], casa = largo && L.CASAS.find((c) => BigInt(c.router) === router);
          return casa ? { casa, r: `0x${x.data.slice(194, 194 + 2 * Number(largo))}` } : null; // after the router, where the bytes start and how many they are
        }) };
      }
      const n = s.shares.map((a) => L.atomico(a.amount) - QUEDA), ve = s.shares.map((a, i) => i).filter((i) => rutas.l[i]);
      const r = await k.varias(ve.flatMap((i) => [{ to: k.contratos.moolah, data: A.llamada(`getPrice(${PARAMS})`, L.params(mercado(s.shares[i]))) }, L.cuanto(rutas.l[i].casa, rutas.l[i].r, n[i])]));
      const uno = (x) => (x.ok && x.data.length > 2 ? A.palabras(x.data)[0] : 0n);
      lejos.clear();
      ve.forEach((i, j) => {
        const d = L.distancia({ n: n[i], sale: uno(r[2 * j + 1]), precio: uno(r[2 * j]) });
        if (d === null || Math.abs(d) > CERCA) lejos.set(s.shares[i].symbol, d);
      });
    } catch (e) { /* nobody answers: they are all offered, and the contract looks at the price by itself */ }
  }
  /** What the enclave says of the place, and what the exchanges do of each share. */
  function apuntar(r) {
    for (const a of r.shares || []) if (!a.reason && lejos.has(a.symbol)) a.reason = 'price';
    if (r.open && !r.reason && r.shares && r.shares.every((a) => a.reason)) r.reason = 'closed';
    sitio = r;
  }

  // ----- what this browser keeps
  /** The loan that it has going on: its number, whose it is, and the key that drives it. */
  const LUGAR = 'shield.prestado';
  const guardado = () => { try { const x = JSON.parse(localStorage.getItem(LUGAR)); return x && x.id && x.quien && x.clave ? x : null; } catch (e) { return null; } };
  const guardar = (x) => { try { x ? localStorage.setItem(LUGAR, JSON.stringify(x)) : localStorage.removeItem(LUGAR); } catch (e) { /* private browsing: a reload starts again */ } };
  /** How many times it has seen a loan of ours saved. The enclave counts them by key, and here it is easy to make another. */
  const TURNOS = 'shield.turnos';
  const turnos = () => { try { return Number(localStorage.getItem(TURNOS)) || 0; } catch (e) { return 0; } };
  const otroTurno = () => { try { localStorage.setItem(TURNOS, String(turnos() + 1)); } catch (e) { /* private browsing: the enclave still counts */ } };

  /** What there is for a visitor now: {open, reason, wait, minutes, shares, tuvo, mio}. `mio`: one of theirs that is still open. */
  async function mirar() {
    apuntar(await pedir({}));
    let mio = null;
    const g = guardado();
    if (g) {
      const t = (await pedir({ id: g.id })).trial;
      if (t && ['asked', 'opening', 'open'].includes(t.state)) mio = t;
      else { if (t && t.rescue && t.rescue.state === 'done') otroTurno(); guardar(null); } // it was closed while this page was away
    }
    return { ...sitio, mio, tuvo: turnos() >= (sitio.each || 1) };
  }

  // ----- the real one
  /** What the loan is, out of what the chain says: dollars and shares in the account, what is locked and what is owed. */
  const cuentas = (d, m) => ({ ...d, ...L.cuentas({ colateral: d.colateral, deuda: d.deuda, precio: d.precio, lltv: m.lltv }) });
  async function leerDe(k, m, quien) {
    const c = k.contratos, [u, s, pos, mk, gp] = (await k.varias([L.saldo(m.loan, quien), L.saldo(m.collateral, quien), { to: c.moolah, data: A.llamada('position(bytes32,address)', m.id, quien) }, { to: c.moolah, data: A.llamada('market(bytes32)', m.id) }, { to: c.moolah, data: A.llamada(`getPrice(${PARAMS})`, L.params(m)) }]))
      .map((x) => (x.ok && x.data.length > 2 ? A.palabras(x.data) : null));
    if (!pos || !mk || !gp) throw new Error("Lista's contract does not answer about this share right now.");
    return cuentas({ usdcRaw: u ? u[0] : 0n, usdc: u ? num(u[0]) : 0, accionesRaw: s ? s[0] : 0n, acciones: s ? num(s[0]) : 0, colateral: num(pos[2]), deuda: pos[1] ? num(A.deudaDe(pos[1], mk[2], mk[3])) : 0, precio: Number(gp[0]) / 1e36 }, m);
  }
  const claveNueva = () => '0x' + Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, '0')).join('');
  /** Whether a key has BNB enough for all of it, by what the public node says: then the desk gives it none. */
  async function conGas(quien) {
    try {
      const [precio, hay] = await Promise.all([B.rpc('eth_gasPrice', []), B.rpc('eth_getBalance', [quien, 'latest'])]);
      return BigInt(hay) >= BigInt(precio) * 3_600_000n;
    } catch (e) { return false; }
  }
  /** As the page has it from the moment its account exists, though the enclave hasn't seen it on the chain yet. */
  const abiertaYa = (t, antes) => (t.state !== 'opening' ? t : { ...t, state: 'open', deadline: t.deadline || (antes && antes.deadline) || new Date(Date.now() + ((sitio && sitio.minutes) || 30) * 60_000).toISOString() });

  /** Our money, lent: the one that this browser left half done, or a new one against `simbolo`. `dice(text)`: how it goes. */
  async function prestado(simbolo, dice = () => {}) {
    await B.guion('evm.js');
    const g = guardado(), clave = (g && g.clave) || claveNueva(), quien = L.conMayusculas(window.shieldEvm.direccion(clave)), w = B.enBnb(quien, { clave });
    const mia = g ? (await insistir({ id: g.id })).trial : null;
    let t = mia && ['asked', 'opening', 'open'].includes(mia.state) ? mia : null;
    if (!t) {
      if (lejos.has(simbolo)) throw Object.assign(new Error('no'), { no: 'price' });
      const r = await insistir({ to: quien, share: simbolo, gas: await conGas(quien) });
      if (r.shares) apuntar(r);
      if (!r.trial) throw Object.assign(new Error('no'), { no: r.reason || 'closed', wait: r.wait });
      t = r.trial;
    }
    guardar({ id: t.id, quien, clave });
    // the enclave opens it through the mixnet, that takes its time. It gives the page the transaction too, signed already,
    // and from here it is in a block in a second or two: nobody has to wait for the enclave to see it there
    const esta = async () => (await B.rpc('eth_getCode', [t.account, 'latest']).catch(() => '0x')) !== '0x';
    let llevada = null, hay = false;
    for (const t0 = Date.now(); t.state !== 'open' && !hay; await pausa(600)) {
      if (t.state === 'failed' || t.state === 'closed' || Date.now() - t0 > 180_000) { guardar(null); throw new Error('The account could not be opened. Try again in a minute.'); }
      if (t.raw && t.raw !== llevada) { llevada = t.raw; await B.rpc('eth_sendRawTransaction', [t.raw]).catch(() => {}); }
      hay = !!llevada && (await esta());
      if (!hay) { t = (await insistir({ id: t.id })).trial || t; const s = (Date.now() - t0) / 1000; dice(s < 12 ? '' : s < 60 ? 'Up to a minute. Leave this page open' : 'It is slow today, and still on its way'); }
    }
    // the public node that answers this page may be a block or two behind
    for (let i = 0; i < 20 && !hay; i++) { hay = await esta(); if (!hay) await pausa(1000); }
    t = abiertaYa(t, null);
    const a = ((sitio && sitio.shares) || []).find((x) => x.symbol === t.share);
    if (!a) throw new Error('The enclave does not say which share this is. Try again in a minute.');
    return deVerdad({ t, a, w });
  }

  function deVerdad({ t, a, w }) {
    const m = mercado(a), cuenta = L.conMayusculas(t.account), k = { ...B.enBnb(cuenta) }, con = (firma, ...x) => ({ to: t.account, data: A.llamada(firma, ...x) });
    /** Tried on the chain, signed with the key of this page, and waited for. The node may not have seen the step before yet. */
    async function manda(tx, seguido = false) {
      for (let v = 0; ; v++) {
        try { await w.probar(tx); break; } catch (e) {
          const no = /Too little received/i.test(e.message) ? `The exchange is over 5% away from Lista's price for ${enFrase(m)} now, and the contract doesn't take that. Give the money back and choose another one: this go doesn't count.` : ERRORES[String((e.data && e.data.data) || e.data || '').slice(2, 10)];
          if (no) throw new Error(no);
          if (!seguido || v >= 5) throw e;
          await pausa(1500);
        }
      }
      const hash = await w.enviar(tx);
      await w.esperar(hash);
      return hash;
    }
    let tenia = null;
    const p = {
      real: true, m, cuenta, nombre: nombre(m), enFrase: enFrase(m), casa: a.exchange, presta: Number(a.amount),
      hasta: () => Date.parse(t.deadline), prueba: () => t,
      leer: async () => { const d = await leerDe(k, m, cuenta); if (!tenia || d.colateral >= tenia.colateral) tenia = d; return d; },
      async comprar() { const d = await p.leer(); return manda(con('buy(uint256)', d.usdcRaw - QUEDA), true); },
      async pedir() { const d = await p.leer(), v = d.acciones * d.precio, n = L.atomico(dos(Math.max(15.01, v * propone(m)))); await manda(con('borrow(uint256,uint256)', d.accionesRaw, n), true); },
      async defender() {
        const x = await insistir({ id: t.id, ask: 'defend' });
        if (!x.asked) throw new Error('This trial is over.');
        t = { ...x.trial, defended: x.trial.defended || new Date().toISOString() };
      },
      falta: (d) => Math.max(0.1, Math.floor((d.valor * demasiado(m) - d.deuda) * 100) / 100),
      async demasiado() { const d = await p.leer(); await manda(con('borrow(uint256,uint256)', 0n, L.atomico(p.falta(d).toFixed(2))), true); pedir({ id: t.id, ask: 'look' }).catch(() => {}); },
      /** What the enclave says of it now. What had been said stays if nobody answers. */
      async preguntar() {
        const x = await pedir({ id: t.id }).then((y) => y.trial).catch(() => null);
        if (x && x.id === t.id) { const n = abiertaYa(x, t); t = { ...n, defended: n.defended || t.defended }; } // the enclave takes a second to write down that Shield was asked for
        return t;
      },
      /** Whether the loan is so close to the limit that Shield has to pay. */
      cerca: (d) => d.valor > 0 && d.deuda / d.valor >= linea(m),
      /** Lista has sold shares of it: there are fewer, or nothing is owed, and the loan's dollars are still here. */
      vendida: (d) => !!tenia && (d.colateral < tenia.colateral * 0.999 || (d.colateral > 0 && !d.deuda)) && d.usdc > 1 && !(t.rescue && ['seen', 'paying', 'paid', 'done'].includes(t.rescue.state)),
      /** All of it back to the contract, which closes it by itself when the time is up. */
      async acabar() {
        if (t.state !== 'open') { p.soltar(); return null; }
        const hash = await manda(con('finish()'));
        pedir({ id: t.id, ask: 'look' }).catch(() => {});
        p.soltar();
        return hash;
      },
      soltar() { if (t.rescue && t.rescue.state === 'done') otroTurno(); guardar(null); },
    };
    return p;
  }

  // ----- the copy
  async function copia() {
    await B.guion('evm.js');
    await B.guion('mundo.js');
    const de = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [base, sitioWeb] = await Promise.all([fetch('mundo.json').then((r) => r.json()), de('datos/shield.json')]);
    const serie = (((sitioWeb && sitioWeb.stocks) || []).find((x) => x.symbol === 'NVDAB') || {}).series, precio = Math.round(((serie && serie.filter((x) => x[1] != null).at(-1)) || [0, 140])[1] * 100) / 100;
    const D = base.direcciones, w = await window.shieldMundo.crear(base, { acciones: 0, precio });
    await w.fijar(precio);
    await w.dar(25);
    const m = { symbol: 'NVDAB', loanSymbol: 'USDC', id: base.mercado, loan: D.usdc, collateral: D.nvdab, oracle: D.oraculo, irm: D.irm, lltv: base.lltv, decLoan: 18, decCollateral: 18 };
    // one thing at a time: the copy's machine can't read while it writes
    let cola = Promise.resolve();
    const turno = (f) => { const r = cola.then(f); cola = r.catch(() => {}); return r; };
    const yo = w.quien.tu, k = { contratos: { moolah: D.moolah }, varias: (ll) => turno(async () => { const out = []; for (const x of ll) { const r = await w.leer(x.to, x.data); out.push({ ok: r.ok, data: r.datos || '0x' }); } return out; }) };
    const q = L.casa(m, D.moolah), t = { state: 'open', defended: null, rescue: null }, firmar = async (tx) => { await pausa(500); return (await turno(() => w.firmar(tx.to, tx.data))).hash; };
    const p = {
      real: false, m, cuenta: yo, nombre: nombre(m), enFrase: enFrase(m), casa: '', presta: 25, hasta: () => Infinity, prueba: () => t,
      leer: () => leerDe(k, m, yo),
      // the copy has no exchange: this page plays it, at the oracle's price and with Uniswap's fee for these shares
      async comprar() { const n = (await p.leer()).usdcRaw - QUEDA, precio8 = BigInt(Math.round(precio * 1e8)); await pausa(400); return (await turno(() => w.cambiar({ vende: m.loan, compra: m.collateral, n, sale: (((n * 10n ** 8n) / precio8) * 9995n) / 10_000n }))).hash; },
      async pedir() { const d = await p.leer(), n = L.atomico(dos(Math.max(15.01, d.acciones * d.precio * propone(m)))); await firmar(L.aprobar(m.collateral, q.toma, d.accionesRaw)); await firmar(q.dejar(m, d.accionesRaw, yo)); await firmar(q.pedir(m, n, yo)); },
      async defender() { await pausa(400); await turno(() => w.guardar(12)); t.defended = new Date().toISOString(); },
      falta: (d) => Math.max(0.1, Math.floor((d.valor * demasiado(m) - d.deuda) * 100) / 100),
      async demasiado() {
        const d = await p.leer();
        await firmar(q.pedir(m, L.atomico(p.falta(d).toFixed(2)), yo));
        // what the enclave does with a real one, in the time that it takes to read it
        (async () => {
          const antes = (await p.leer()).deuda;
          for (const state of ['seen', 'paying', 'paid']) { await pausa(state === 'seen' ? 2600 : 2200); t.rescue = { state }; }
          const r = await turno(() => w.vigilar()), despues = (await p.leer()).deuda;
          t.rescue = r ? { state: 'done', repaid: String(r.pagado), asset: 'USDC', debtBefore: String(antes), debtAfter: String(despues), vault: r.vault, rescueTx: null } : { state: 'failed' };
        })();
      },
      preguntar: async () => t, cerca: (d) => d.valor > 0 && d.deuda / d.valor >= linea(m), vendida: () => false, acabar: async () => null, soltar() {},
    };
    return p;
  }

  window.shieldMesa = { mirar, mirarPrecios: async () => { await mirarPrecios(); if (sitio) apuntar(sitio); return sitio; }, prestado, copia, cuanto: (a) => Math.floor((Number(a.amount) - 0.05) * 0.995 * propone(a)), nombre };
})();
