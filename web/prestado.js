// «My loan», with real money of ours. A contract on BNB Chain (contracts/src/ShieldTrial.sol) lends the visitor some 25
// dollars for half an hour, in an account that only they drive and that nothing can leave but back to the contract.
// With it they buy the share they choose, borrow against it on Lista, put Shield behind the loan, take it too far on
// purpose and see Shield save it. The visitor signs with their own wallet, which can be made there and then with Face
// ID. The enclave opens the account, pays its gas and stands behind the loan (agente/src/mesa.mjs).
//
// The page asks the enclave how it goes, and everything about the loan it reads from BNB Chain by itself.
(function () {
  'use strict';
  if (document.documentElement.dataset.movil) return; // the app for phones is only for one's own money (movil.js)
  const U = window.shieldUsar, L = window.shieldLista, A = window.shieldAbi, C = window.shieldCartera;
  const { E, el, $, num, dos, usd, cto, corta, enlace, pausa } = U;
  /** One of the desk's shares, as the rest of the app knows Lista's markets. */
  const mercado = (a) => ({ symbol: a.symbol, loanSymbol: 'USDC', id: a.id, loan: L.DINERO.USDC.token, collateral: a.token, oracle: a.oracle, irm: a.irm, lltv: a.lltv, decLoan: 18, decCollateral: 18 });
  /** Shield steps in 2.5 points under Lista's limit (mesa.mjs), and the visitor is taken a little over that line. What
   * the page suggests at first leaves some way to go. */
  const limite = (m) => Number(m.lltv) / 1e18, linea = (m) => limite(m) - 0.025, demasiado = (m) => limite(m) - 0.008, propone = (m) => limite(m) * 0.83;
  /** What the contract says no with, by the first bytes of each error. */
  const ERRORES = Object.fromEntries([['Over()', 'The half hour is over: the money is on its way back.'], ['OnlyVisitor()', 'Another wallet opened this account, and only that one can move it.'], ['NotThatMuch()', 'There is less than that in the account.'],
    ['PayBackFirst()', 'Shares are bought before borrowing: what is borrowed stays there, to be paid back.'], ['NoMoreSwaps()', 'This account has swapped enough. Give the money back and open another one.'], ['TooSoon()', 'Only you can close it before its time.']].map(([f, t]) => [A.selector(f), t]));
  const YA = ['You have had your turn.', ' It is one each, so that there is one for everybody. With your own money you can do it all again, as often as you like.'];
  const NO = {
    address: 'That wallet has no address that we can lend to.', yours: 'That is three times today with the same wallet. Come back tomorrow, or put your own money in it.', failed: 'The account could not be opened. Try again in a minute.',
    had: YA.join(''),
    share: 'Choose a share first.', full: (m) => `Somebody is trying it now, and it is one at a time. Your turn comes in ${m} minute${m === 1 ? '' : 's'} at the most. Leave this page open: it will say.`, wait: (m) => `There has been a lot of people in the last hour. There is room again in ${m} minute${m === 1 ? '' : 's'}.`, closed: 'It takes nobody right now. The practice wallet does the same, with money that is not real.',
  };
  const no = (s) => {
    if (s.reason !== 'share' && (s.shares || []).some((a) => !a.reason)) return 'That one is not to be had right now. Choose another.';
    const x = NO[s.reason] || NO.closed;
    return typeof x === 'function' ? x(s.wait || 1) : x;
  };

  // ----- the enclave
  let origen = null, sitio = null; // `sitio`, what there is for a visitor now: `apuntar`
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

  /** Asked again when the connection is cut, as a phone does when its owner looks at another app. The enclave gives each wallet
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
  const CERCA = 4.5, QUEDA = 5n * 10n ** 16n, lejos = new Map();
  let rutas = null, mirado = 0, mirando = Promise.resolve();
  async function mirarPrecios() {
    const s = sitio, k = s && s.desk && s.shares ? U.enBnb(s.desk) : null;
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
      const r = await k.varias(ve.flatMap((i) => [{ to: k.contratos.moolah, data: A.llamada('getPrice((address,address,address,address,uint256))', L.params(mercado(s.shares[i]))) }, L.cuanto(rutas.l[i].casa, rutas.l[i].r, n[i])]));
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

  /** The trial that this browser has going on: its number, whose it is, and the key if the wallet lives in this page. */
  const LUGAR = 'shield.prestado';
  const guardado = () => { try { const x = JSON.parse(localStorage.getItem(LUGAR)); return x && x.id && x.quien ? x : null; } catch (e) { return null; } };
  const guardar = (x) => { try { x ? localStorage.setItem(LUGAR, JSON.stringify(x)) : localStorage.removeItem(LUGAR); } catch (e) { /* private browsing: a reload starts again */ } };

  /** How many times this browser has seen a loan of ours saved. The enclave counts them by wallet, and here it is easy to
   * make another. */
  const TURNOS = 'shield.turnos';
  const turnos = () => { try { return Number(localStorage.getItem(TURNOS)) || 0; } catch (e) { return 0; } };
  const otroTurno = () => { try { localStorage.setItem(TURNOS, String(turnos() + 1)); } catch (e) { /* private browsing: the enclave still counts */ } };
  const tuvo = () => !!sitio && turnos() >= (sitio.each || 1);

  // ----- the visitor's own wallet, that signs
  const deClave = (clave) => ({ ...U.enBnb(U.direccionDe(clave), { clave }), de: { clave } });
  /**
   * The one made with Face ID; if this device can't, the one that is connected; if there is none, one of this page,
   * whose key (`dePagina`) is kept in this browser while the trial lasts: it holds the gas and nothing else.
   */
  async function firmante({ sinCara = false } = {}) {
    await U.guion('evm.js');
    const g = guardado();
    if (g && g.clave) return { ...deClave(g.clave), dePagina: g.clave };
    if (!sinCara && (await U.conPasaporte)) {
      await U.guion('qr.js');
      try {
        const x = C.guardada() ? await C.abrir(U.direccionDe) : await C.crear(U.direccionDe);
        return { ...deClave(x.clave), propia: true };
      } catch (e) { if (e.name === 'NotAllowedError') throw e; /* a passkey that opens no wallet: the next way */ }
    }
    const w = !sinCara && [...U.carteras.values()][0];
    if (w) {
      const [quien] = (await w.p.request({ method: 'eth_requestAccounts' })) || [];
      if (!quien) throw new Error('Your wallet gave no account.');
      return U.enBnb(quien, w);
    }
    const clave = '0x' + Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, '0')).join('');
    return { ...deClave(clave), dePagina: clave };
  }

  // ----- coming in
  function paso(i, dice = '') {
    const t = ['Your wallet', `A contract lends it ${elegida() ? elegida().amount : 25} USDC`, 'BNB Chain has it'];
    $('abriendo').replaceChildren(...t.map((x, k) => el('li', { class: k < i ? 'si' : k === i ? 'ahora' : null }, el('strong', {}, x), el('span', {}, k === i ? dice : ''))));
  }
  /**
   * While the money comes: for how long, a bar that never says it is there before it is, and what to do meanwhile, which is
   * nothing. It is some seconds, or a minute if the mixnet is slow. Returns how to stop it.
   */
  function contar() {
    const t0 = Date.now(), barra = el('i'), t = el('p', { class: 'pista', 'aria-live': 'polite' }), hora = el('b', { class: 'n' });
    $('avance').replaceChildren(el('div', { class: 'avance' }, barra), t);
    $('b-prestado').textContent = 'On its way…';
    $('prestado-t').hidden = true;
    let dicho = '';
    const pinta = () => {
      const s = (Date.now() - t0) / 1000, frase = s < 12 ? 'It is real money, on its way to you. A few seconds.' : s < 60 ? "It is taking a little longer, up to a minute. Don't close or reload this page: it is on its way." : 'It is slow today, and still on its way. If you reload the page, it waits for you.';
      barra.style.width = `${Math.round(100 * (1 - Math.exp(-s / 9)))}%`;
      hora.textContent = mmss(s);
      if (frase !== dicho) { dicho = frase; t.replaceChildren(hora, ` ${frase}`); }
    };
    pinta();
    const reloj = setInterval(pinta, 500);
    return () => { clearInterval(reloj); $('avance').replaceChildren(); $('prestado-t').hidden = false; };
  }
  async function empezar(opciones) {
    const b = $('b-prestado');
    if (b.disabled) return;
    b.disabled = true;
    $('prestado-sin').hidden = true;
    U.fallo('');
    let para = () => {};
    try {
      paso(0, U.CON === 'a passkey' || (opciones && opciones.sinCara) ? '' : U.CON);
      const w = await firmante(opciones);
      paso(1);
      para = contar();
      E.viene = $('b-nueva').disabled = true;
      U.pintarNueva();
      const g = guardado(), mia = g && g.quien.toLowerCase() === w.quien.toLowerCase() ? (await insistir({ id: g.id })).trial : null;
      let t = mia && mia.state === 'open' ? mia : null;
      if (!t) {
        await mirando;
        if (lejos.has(E.elegida)) { apuntar(sitio); throw new Error(no({ reason: 'price', shares: sitio.shares })); }
        const r = await insistir({ to: w.quien, share: E.elegida, gas: await conGas(w.quien) });
        if (r.shares) apuntar(r);
        if (!r.trial) throw new Error(no(r));
        t = r.trial;
      }
      guardar({ id: t.id, quien: w.quien, ...(w.dePagina ? { clave: w.dePagina } : {}) });
      // the enclave opens it through the mixnet, that takes its time. It gives the page the transaction too, signed already,
      // and from here it is in a block in a second or two: nobody has to wait for the enclave to see it there
      const esta = async () => (await U.rpc('eth_getCode', [t.account, 'latest']).catch(() => '0x')) !== '0x';
      let llevada = null, hay = false;
      for (const t0 = Date.now(); t.state !== 'open' && !hay; await pausa(600)) {
        if (t.state === 'failed' || t.state === 'closed' || Date.now() - t0 > 180_000) { guardar(null); throw new Error(NO.failed); }
        if (t.raw && t.raw !== llevada) { llevada = t.raw; paso(2); await U.rpc('eth_sendRawTransaction', [t.raw]).catch(() => {}); }
        hay = !!llevada && (await esta());
        if (!hay) t = (await insistir({ id: t.id })).trial || t;
      }
      paso(2);
      // the public node that answers this page may be a block or two behind
      for (let i = 0; i < 20 && !hay; i++) { hay = await esta(); if (!hay) await pausa(1000); }
      t = abiertaYa(t);
      history.replaceState(null, '', location.pathname);
      $('abriendo').replaceChildren();
      const a = sitio && sitio.shares.find((x) => x.symbol === t.share);
      if (!a) throw new Error('The enclave does not say which share this is. Try again in a minute.');
      E.elegida = t.share;
      await U.entrar({ ...U.enBnb(t.account), probar: probar(w), enviar: w.enviar, esperar: w.esperar, modo: modo(t, w, a) }, 'Lent to you');
      seguir();
    } catch (e) {
      $('abriendo').replaceChildren();
      const cancelado = e.name === 'NotAllowedError';
      $('prestado-sin').hidden = !cancelado;
      U.fallo(cancelado ? 'It was cancelled, or it took too long. Nothing happened.' : /fetch|load failed|network/i.test(e.message) ? "The enclave doesn't answer. It may be restarting: try again in a minute." : L.porque(e));
    } finally { para(); E.viene = b.disabled = $('b-nueva').disabled = false; U.pintarNueva(); pintarEntrada(); }
  }
  /** As the page has it from the moment its account exists, though the enclave hasn't seen it on the chain yet. */
  function abiertaYa(t) {
    if (t.state !== 'opening') return t;
    const antes = trial && trial.id === t.id ? trial : null;
    return { ...t, state: 'open', deadline: t.deadline || (antes && antes.deadline) || new Date(Date.now() + sitio.minutes * 60_000).toISOString() };
  }
  /** Whether a wallet has BNB enough for all of it, by what the public node says: then the desk gives it none. */
  async function conGas(quien) {
    try {
      const [precio, hay] = await Promise.all([U.rpc('eth_gasPrice', []), U.rpc('eth_getBalance', [quien, 'latest'])]);
      return BigInt(hay) >= BigInt(precio) * 3_600_000n;
    } catch (e) { return false; }
  }
  const probar = (w) => async (tx) => {
    try { return await w.probar(tx); } catch (e) {
      const t = /Too little received/i.test(e.message) ? `The exchange is over 5% away from Lista's price for ${U.enFrase(E.m)} now, and the contract doesn't take that. Give the money back and choose another one: this go doesn't count.`
        : ERRORES[String((e.data && e.data.data) || e.data || '').slice(2, 10)];
      throw t ? new Error(t) : e;
    }
  };

  // ----- what changes in the app when the money is ours
  let trial = null; // what the enclave last said of it
  let desde = null; // since when the visitor waits for the rescue
  let tenia = null; // the most that this loan has had at Lista, {acciones, deuda}
  const con = (firma, ...x) => ({ to: trial.account, data: A.llamada(firma, ...x) });
  function modo(t, w, a) {
    trial = t;
    desde = tenia = null;
    const m = mercado(a);
    return {
      mercado: m, propone: propone(m), hasta: demasiado(m), queda: 5n * 10n ** 16n, w,
      defendida: () => !!trial.defended,
      aviso: () => [`${m.symbol} is a bStock, a token backed by real ${U.respaldo(m)}. The contract buys it on ${a.exchange} with our money and keeps it: you only decide what it does, and you never hold it. Its issuer doesn't offer it in some countries, among them the United States and the European Union.`],
      async cotizar(n) {
        // the contract itself says what it would get, and doesn't take a price 5 % worse than Lista's
        const r = await E.cadena.probar(con('buy(uint256)', n));
        return { casa: { nombre: a.exchange }, sale: A.palabras(r)[0] };
      },
      comprar: (n) => [{ t: `Buy ${dos(num(n))} USDC of ${U.enFrase(m)}`, tx: () => con('buy(uint256)', n) }],
      pedir: (acciones, deuda) => [{ t: acciones ? `Lock them at Lista${deuda ? `, and borrow ${dos(num(deuda))} USDC` : ''}` : `Borrow ${dos(num(deuda))} USDC`, tx: () => con('borrow(uint256,uint256)', acciones, deuda) }],
      defensa: pintarDefensa,
      cierre: pintarCierre,
      fuera() { trial = null; vuelta++; $('pago').value = '25'; preguntar(); },
    };
  }

  // ----- following it
  let vuelta = 0;
  /** Asks the enclave while the trial lasts: often while something is about to happen, and seldom otherwise. */
  async function seguir() {
    const yo = ++vuelta;
    for (;;) {
      const r = trial && trial.rescue, prisa = trial && trial.defended && (desde || (r && r.state !== 'done' && r.state !== 'failed'));
      await pausa(prisa ? 1500 : 6000);
      if (yo !== vuelta || !trial || !E.cadena || !E.cadena.modo) return;
      if (document.hidden && !prisa) continue;
      const x = await pedir({ id: trial.id }).then((y) => y.trial).catch(() => null), n = x && trial && x.id === trial.id ? abiertaYa(x) : null;
      if (!n) continue;
      const antes = JSON.stringify([trial.state, trial.defended, trial.rescue]);
      trial = { ...n, defended: n.defended || trial.defended }; // the enclave takes a second to write down that Shield was asked for
      if (JSON.stringify([n.state, trial.defended, n.rescue]) === antes) continue;
      if (n.rescue && n.rescue.state === 'done') desde = null;
      if (n.state === 'closed') return acabado(null);
      if (!E.ocupado) await U.leer().catch(() => {});
      else if (E.pestana === 'defender') pintarDefensa($('p-defender'));
    }
  }
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  setInterval(() => {
    if (!trial || !E.cadena || !E.cadena.modo) return;
    const queda = (Date.parse(trial.deadline) - Date.now()) / 1000;
    $('plazo').textContent = trial.state !== 'open' ? '' : queda > 0 ? `Yours for ${mmss(queda)} more` : 'Time is up: the money is going back';
    const r = $('p-defender').querySelector('.reloj');
    if (r && desde) r.textContent = mmss((Date.now() - desde) / 1000);
  }, 500);

  // ----- Shield behind it
  const parrafo = (...x) => el('p', { class: 'pista' }, ...x);
  const boton = (t, f, clase = 'boton') => { const b = el('button', { type: 'button', class: clase }, t); b.addEventListener('click', f); return b; };
  const tx = (h, t) => enlace(`https://bscscan.com/tx/${h}`, t);
  function pintarDefensa(caja) {
    const d = E.de, c = U.cuentas(), r = trial.rescue;
    // only the end takes shares out of Lista, or pays: with fewer there or nothing owed, and the loan's dollars still here,
    // Lista has sold them
    if (!tenia || d.colateral >= tenia.acciones) tenia = { acciones: d.colateral, deuda: d.deuda };
    if ((d.colateral < tenia.acciones * 0.999 || (d.colateral && !d.deuda)) && num(d.dinero.USDC) > 1 && !(r && ['seen', 'paying', 'paid'].includes(r.state))) return pintarVendido(caja, r && r.state === 'done');
    if (!d.deuda && !(r && r.state === 'done')) { caja.replaceChildren(parrafo('There is nothing to defend yet. Buy the shares and borrow against them first.')); return; }
    if (r && r.state === 'done') return pintarSalvado(caja, r);
    if (r && r.state === 'failed') {
      caja.replaceChildren(el('p', { class: 'suceso' }, "Shield couldn't do it this time."), parrafo('Its own owner’s loan goes first, and it may have needed the reserve. Yours is not in danger: Lista only takes the shares over its limit. You can bring it back by giving the money back.'), boton('Give it back', () => U.abrir('cerrar')));
      return;
    }
    if (!trial.defended) {
      const b = boton('Defend it', async () => {
        b.disabled = true;
        U.fallo('');
        try {
          const x = await pedir({ id: trial.id, ask: 'defend' });
          if (!x.asked) throw new Error('This trial is over.');
          trial = { ...x.trial, defended: x.trial.defended || new Date().toISOString() };
          U.pintar();
        } catch (e) { b.disabled = false; U.fallo(L.porque(e)); }
      });
      caja.replaceChildren(
        el('p', { class: 'suceso' }, `Everyone can see that your loan breaks at ${usd(c.limite)}.`),
        parrafo('Put Shield behind it. It is the same agent that defends our own loan: it pays from a confidential balance in NEAR Intents, to an address that nobody can find beforehand. Nothing to sign.'), b);
      return;
    }
    const ltv = (d.deuda * d.prestado) / c.valor;
    // over the line, or a rescue that has begun: it is on its way
    if (r || ltv >= linea(E.m)) {
      desde = desde || Date.now();
      return pintarEspera(caja, r, c, ltv);
    }
    desde = null;
    const falta = Math.max(0.1, Math.floor(((c.valor * demasiado(E.m)) / d.prestado - d.deuda) * 100) / 100);
    const n = L.atomico(falta.toFixed(2));
    const b = boton(`Go too far: borrow $${dos(falta)} more`, () => U.firmar([{ t: `Borrow ${dos(falta)} USDC more`, tx: () => con('borrow(uint256,uint256)', 0n, n) }], () => {
      desde = Date.now();
      pedir({ id: trial.id, ask: 'look' }).catch(() => {});
      U.pintar();
    }));
    b.disabled = E.ocupado;
    caja.replaceChildren(
      el('p', { class: 'suceso' }, 'Shield is behind it. Look at the public record: nothing says so.'),
      parrafo('Now take it too far, on purpose, to see it work. With this much more you would owe ', el('b', {}, `${(demasiado(E.m) * 100).toFixed(1)}%`), ` of what the shares are worth, and Lista takes them at ${c.lltv.toFixed(0)}%. Shield should pay within two minutes. The money is ours: you have nothing to lose.`), b);
  }

  /** The price got to the limit, and Lista sold the shares before anybody paid, or after the one rescue that a visit has. */
  function pintarVendido(caja, salvado) {
    const d = E.de, cuesta = (tenia.acciones - d.colateral) * d.precio - (tenia.deuda - d.deuda), n = U.enFrase(E.m);
    caja.replaceChildren(
      el('p', { class: 'suceso' }, `Lista sold ${d.deuda ? 'some of ' : ''}your shares${salvado ? '' : ' first'}.`),
      parrafo(`${n[0].toUpperCase()}${n.slice(1)} fell to the limit of your loan${salvado ? ' again, and Shield pays once for each visit' : trial.defended ? ' before Shield had paid' : ', and Shield was not behind it'}. The money was ours, so it costs you nothing${cuesta > 0.1 ? `, and us some ${usd(cuesta)}: what Lista gives to whoever pays such a loan off` : ''}.`),
      parrafo('That is what Shield is for. It pays our own loan down points before the limit, and not at the edge, where you had taken this one on purpose.'),
      boton('Give the money back', () => U.abrir('cerrar')));
  }

  /** The rescue, step by step, as the enclave tells it. */
  function pintarEspera(caja, r, c, ltv) {
    const n = ['seen', 'paying', 'paid', 'done'].indexOf(r ? r.state : '');
    const pasos = [
      ['Shield sees it', n >= 0 ? 'It reads the loan again, and it is due.' : 'It reads the loans every few seconds.', n > 0],
      ['NEAR Intents pays a sealed vault', n >= 2 ? 'Paid, to an address with no history.' : n === 1 ? 'From a confidential balance. You will see which address when its vault exists.' : '', n > 1],
      ['The vault appears and pays your debt', n === 2 ? 'In one transaction, sent straight to those who build the blocks.' : '', n > 2],
    ];
    const actual = pasos.findIndex(([, , hecho]) => !hecho);
    const li = pasos.map(([t, q, hecho], i) => el('li', { class: hecho ? 'si' : i === actual ? 'ahora' : null }, el('strong', {}, t), q ? el('span', {}, q) : null));
    caja.replaceChildren(
      el('p', { class: 'suceso' }, `You owe ${(ltv * 100).toFixed(1)}% of what they are worth. Now, hands off.`),
      parrafo(`It breaks if ${U.enFrase()} falls ${c.caida.toFixed(1)}%, to ${usd(c.limite)}. It usually takes Shield between one and two minutes.`),
      el('p', { class: 'reloj', role: 'timer', 'aria-live': 'off' }, mmss(desde ? (Date.now() - desde) / 1000 : 0)), el('ol', { class: 'pasos' }, li));
  }

  function pintarSalvado(caja, r) {
    const d = E.de, l = Number(E.m.lltv) / 1e18, acciones = d.colateral, rompe = (deuda) => usd((Number(deuda) * d.prestado) / (acciones * l));
    const prueba = el('a', { class: 'boton secundario', href: `verificar.html#vault=${r.vault}` }, 'Check it yourself');
    caja.replaceChildren(
      el('p', { class: 'suceso' }, `Shield paid ${dos(Number(r.repaid))} ${r.asset} of your debt. You did nothing.`),
      acciones ? parrafo('Your loan broke at ', el('b', {}, rompe(r.debtBefore)), ', and now it breaks at ', el('b', {}, rompe(r.debtAfter)), '. No share was sold. Until that moment, nothing on BNB Chain said whether anybody was behind it.') : parrafo('No share was sold. Until that moment, nothing on BNB Chain said whether anybody was behind it.'),
      parrafo(r.paymentTx ? [tx(r.paymentTx, 'The payment'), ', '] : null, tx(r.rescueTx, 'the rescue'), ' and ', enlace(`https://bscscan.com/address/${r.vault}`, 'the vault'), ', on BscScan. The proof takes a minute or two to get to this site.'),
      el('div', { class: 'dos-botones' }, trial.state === 'open' ? boton('Give the money back', () => U.abrir('cerrar')) : null, prueba));
  }

  // ----- giving it back
  function pintarCierre() {
    const d = E.de, hay = num(d.dinero.USDC) + (d.acciones + d.colateral) * d.precio - d.deuda;
    $('acabar-t').textContent = `${d.deuda ? `The contract pays the ${dos(d.deuda)} USDC back, takes the shares out of Lista, sells them` : d.colateral || d.acciones ? 'The contract takes the shares out, sells them' : 'The contract gives us back what is there'}${d.deuda || d.colateral || d.acciones ? ' and gives us back what is left' : ''}, some ${dos(hay)} USDC. One signature. If you leave it, it does it by itself when the time is up.`;
    $('b-acabar').disabled = E.ocupado;
  }
  $('f-acabar').addEventListener('submit', (e) => {
    e.preventDefault();
    if (E.ocupado || !trial) return;
    let hash = null;
    tenia = null;
    const w = E.cadena.modo.w, enviar = E.cadena.enviar;
    E.cadena.enviar = async (x) => (hash = await enviar(x));
    U.firmar([{ t: 'Pay the loan, sell the shares and give it all back', tx: () => con('finish()') }], () => { pedir({ id: trial.id, ask: 'look' }).catch(() => {}); acabado(hash, w); });
  });
  /** It is over: by the visitor's hand (`hash`), or by the contract's when the time was up. */
  function acabado(hash, w = E.cadena && E.cadena.modo && E.cadena.modo.w) {
    const r = trial && trial.rescue && trial.rescue.state === 'done' ? trial.rescue : null, cierre = hash || (trial && trial.closeTx), lejos = !hash && trial && trial.left;
    guardar(null);
    if (r) otroTurno();
    U.salir();
    const mia = conCara = !!(w && w.propia);
    $('fin').hidden = false;
    $('fin').replaceChildren(
      el('p', { class: 'suceso' }, hash ? 'It is all back. Thank you.' : lejos ? 'You were away for a while, and the money went back for the next one.' : 'Your half hour is over, and the money went back by itself.'),
      parrafo(cierre ? [tx(cierre, 'The transaction'), '. '] : null, r ? 'A loan at its limit, saved by somebody that nobody could see, with real money and on mainnet. ' : 'You can start again whenever you want. ', mia ? 'The wallet you made is yours to keep.' : ''),
      el('div', { class: 'dos-botones' }, r ? el('a', { class: 'boton', href: `verificar.html#vault=${r.vault}` }, 'Check the rescue') : boton('Start again', () => { $('fin').hidden = true; preguntar(); }),
        mia ? boton('Use my own money', () => { $('fin').hidden = true; pintarEntrada(); U.entrar({ ...U.enBnb(w.quien, w.de), propia: true }, 'Your wallet'); }, 'boton secundario') : null));
    pintarEntrada();
    window.scrollTo(0, 0);
  }

  // ----- the door
  const elegida = () => sitio && sitio.shares && sitio.shares.find((a) => a.symbol === E.elegida);
  /** The shares to choose from. What the enclave says of each changes while the page is open: they stay where they are. */
  function pintarAcciones() {
    const caja = $('acciones'), l = sitio.shares, hay = [...caja.querySelectorAll('input')];
    if (hay.map((x) => x.value).join() !== l.map((a) => a.symbol).join()) {
      for (const x of caja.querySelectorAll('label')) x.remove();
      caja.append(...l.map((a) => el('label', {}, el('input', { type: 'radio', name: 'cual', value: a.symbol }), window.shieldAccion(a.symbol), el('span', {}, U.nombre(a)))));
    }
    if (!elegida() || (elegida().reason && l.some((a) => !a.reason))) E.elegida = (l.find((a) => !a.reason) || l[0]).symbol;
    for (const x of caja.querySelectorAll('input')) {
      const a = l.find((y) => y.symbol === x.value);
      x.disabled = !!a.reason;
      x.checked = a.symbol === E.elegida;
      x.parentNode.title = a.reason ? 'Not right now' : '';
    }
    const cuales = (x) => x.map((a) => U.nombre(a)).join(', ').replace(/, ([^,]*)$/, ' and $1');
    const lejos2 = l.filter((a) => a.reason === 'price'), secas = l.filter((a) => a.reason && a.reason !== 'price');
    const porque = [lejos2.length && `${cuales(lejos2)}, too far from Lista's price`, secas.length && `${cuales(secas)}, with nothing left to lend on ${secas.length > 1 ? 'them' : 'it'}`].filter(Boolean);
    $('acciones-no').textContent = porque.length ? `Not right now: ${porque.join('; ')}.` : '';
    $('acciones-no').hidden = !$('acciones-no').textContent;
    if (!E.cadena) U.semana(E.elegida);
  }
  $('acciones').addEventListener('change', (e) => { E.elegida = e.target.value; U.fallo(''); pintarEntrada(); });
  /** Whether the one who has just finished came in with their own wallet, and what the door was showing. */
  let conCara = false, puerta = 'false,false,false';
  function pintarEntrada() {
    const g = guardado(), s = sitio, b = $('b-prestado');
    const hay = !!s && (s.open || !!(g && g.vivo)), sigue = !!(g && g.vivo), ya = hay && !sigue && tuvo(), acabo = !$('fin').hidden, estado = [hay, ya, acabo].join();
    if (puerta !== estado) {
      puerta = estado;
      const ofrece = acabo || (hay && !ya);
      $('prestado').hidden = !hay || acabo; // one thing at a time
      b.hidden = ya;
      // with money of ours to try, the visitor's own comes after, folded
      $('suya').hidden = acabo && conCara;
      $('suya').classList.toggle('mirar', ofrece);
      $('suya').open = !ofrece;
      $('b-ensayo').textContent = ofrece ? 'Or practise first' : 'Try it with a practice wallet';
    }
    if (!hay || acabo) return;
    $('acciones').hidden = sigue || ya || !!s.reason;
    if ($('acciones').hidden) $('acciones-no').hidden = true;
    if (ya) { $('prestado-t').replaceChildren(el('b', {}, YA[0]), YA[1]); return; }
    // whoever has been waiting for their turn is told, even from another tab
    const llego = esperaba && !s.reason && !sigue;
    if (s.reason === 'full') esperaba = true;
    document.title = llego ? 'Your turn · Shield' : TITULO;
    if (!sigue) pintarAcciones();
    const a = elegida(), mas = a && Number(a.amount) > Math.min(...s.shares.map((x) => Number(x.amount)));
    b.textContent = sigue ? 'Go on with our money' : `Try it with $${a.amount} of ours`;
    b.disabled = !sigue && !!s.reason;
    $('prestado-t').textContent = sigue ? (Date.parse(g.vivo) ? `It is yours for ${mmss(Math.max(0, (Date.parse(g.vivo) - Date.now()) / 1000))} more.` : 'It is on its way to you, or there already.') : s.reason ? no(s)
      : `${llego ? 'It is your turn: the money is back. ' : ''}Real money, on BNB Chain, lent for ${s.minutes} minutes.${mas ? ` It is more than with the others because Lista lends less against ${U.enFrase(a)}.` : ''} Buy ${U.enFrase(a)} with it, borrow against it, go too far on purpose and watch Shield save the loan. One go each, and if you go away for some minutes it passes to the next one.`;
  }
  /** Somebody who found the place taken, and the page's own title for when they stop waiting. */
  let esperaba = false;
  const TITULO = document.title;
  /** Whether there is a place now, and whether this browser left one half done. */
  async function preguntar() {
    try {
      apuntar(await pedir({}));
      const g = guardado();
      if (g) {
        const t = (await pedir({ id: g.id })).trial;
        // one that was on its way when the page was loaded again is still theirs
        if (t && ['asked', 'opening', 'open'].includes(t.state)) guardar({ ...g, vivo: t.deadline || 'on its way' });
        else {
          if (t && t.rescue && t.rescue.state === 'done') otroTurno(); // it was closed while this page was away
          guardar(null);
        }
      }
    } catch (e) { sitio = null; }
    if (E.cadena) return;
    pintarEntrada();
    if (!sitio || !sitio.open || tuvo()) return;
    await (mirando = mirarPrecios());
    if (E.cadena || !sitio || $('abriendo').hasChildNodes()) return;
    apuntar(sitio);
    pintarEntrada();
  }
  $('b-prestado').addEventListener('click', () => { $('fin').hidden = true; empezar(); });
  $('b-sin').addEventListener('click', () => empezar({ sinCara: true }));
  preguntar();
  let tic = 0;
  setInterval(() => {
    const espera = sitio && sitio.reason === 'full' && !tuvo(); // the one who waits is told sooner, and in another tab too
    if (!E.cadena && (espera || (!document.hidden && ++tic % 2 === 0)) && !$('prestado').querySelector(':focus-visible') && !$('abriendo').hasChildNodes()) preguntar();
  }, 15_000);
})();
