// The visit, for judges and for anybody in a hurry: Shield in four steps, one on each screen. Borrow with our money, put the
// loan in danger and see it saved, try to rob what saved it, and check all of it. The loan is mesa.js's, real or on a copy;
// the robbery is robo.js's and the checks are verificar.js's, brought here when their turn comes.
(function () {
  'use strict';
  const M = window.shieldMesa, B = window.shieldBnb, APP = window.shieldApp;
  const $ = (id) => document.getElementById(id), { pausa } = B;
  const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function el(tag, attrs, ...hijos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) e.setAttribute(k, v);
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) e.append(h instanceof Node ? h : String(h));
    return e;
  }
  const dos = (x) => Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), usd = (x) => `$${dos(x)}`;
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const porque = (e) => (/fetch|load failed|network/i.test(e.message) ? "The enclave doesn't answer. Try again in a minute." : window.shieldLista.porque(e));
  const TITULO = document.title;

  // ----- from one step to another
  const V = { paso: 1, p: null, vault: null, copia: false }; // `p`, the loan that the visitor has; `vault`, the one that saved it
  const CUAL = { borrow: 1, danger: 2, rob: 3, check: 4, end: 5 };
  function ir(n, foco = true) {
    V.paso = n;
    for (let i = 1; i <= 5; i++) $('paso-' + i).hidden = i !== n;
    for (const b of $('tramos').children) { const i = Number(b.value); b.toggleAttribute('data-hecho', i < n); if (i === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); }
    $('b-saltar').textContent = n > 4 ? 'Start again' : 'Skip this step';
    history.replaceState(null, '', `#${Object.keys(CUAL)[n - 1]}`);
    if (n === 5) $('l5').hidden = !(V.p && !V.p.real);
    scrollTo(0, 0);
    if (foco) $('t' + n).focus({ preventScroll: true });
    (ENTRA[n] || (() => {}))();
  }
  $('b-saltar').addEventListener('click', () => (V.paso > 4 ? deNuevo() : ir(V.paso + 1)));
  for (const b of $('tramos').children) b.addEventListener('click', () => ir(Number(b.value)));
  function deNuevo() { if (!V.p || V.p.rescatado) { V.p = null; V.vault = null; } $('b1').hidden = false; $('abriendo').replaceChildren(); ir(1); mirar(); }

  // ----- 1. a loan with our money
  let sitio = null, elegida = null, esperaba = false, haciendo = false;
  const acciones = () => (sitio && sitio.shares) || [];
  /** What can be done now: our money, or the copy and why. */
  const como = () => (!sitio || !sitio.open ? 'cerrado' : sitio.mio ? 'mio' : sitio.tuvo ? 'ya' : sitio.reason === 'full' || sitio.reason === 'wait' ? 'lleno' : sitio.reason ? 'cerrado' : 'si');
  const minutos = (n) => `${n} minute${n === 1 ? '' : 's'}`;
  function pintarAcciones(c) {
    const caja = $('acciones'), l = acciones().length ? acciones() : [{ symbol: 'NVDAB', amount: '25', lltv: '750000000000000000' }], hay = [...caja.querySelectorAll('input')];
    if (hay.map((x) => x.value).join() !== l.map((a) => a.symbol).join()) {
      for (const x of caja.querySelectorAll('label')) x.remove();
      caja.append(...l.map((a) => el('label', {}, el('input', { type: 'radio', name: 'cual', value: a.symbol }), window.shieldAccion(a.symbol), el('span', {}, M.nombre(a)))));
    }
    // the copy has one market, NVIDIA's
    const libre = (a) => (c === 'si' ? !a.reason : a.symbol === 'NVDAB');
    if (!l.some((a) => a.symbol === elegida && libre(a))) elegida = (l.find((a) => a.symbol === 'NVDAB' && libre(a)) || l.find(libre) || l[0]).symbol;
    for (const x of caja.querySelectorAll('input')) { const a = l.find((y) => y.symbol === x.value); x.disabled = !libre(a) || haciendo; x.checked = a.symbol === elegida; x.parentNode.title = c === 'si' && a.reason ? 'Not right now' : ''; }
    const no = c === 'si' ? l.filter((a) => a.reason) : [], cuales = no.map(M.nombre).join(', ').replace(/, ([^,]*)$/, ' and $1');
    $('acciones-no').textContent = no.length ? `Not right now: ${cuales}. ${no.some((a) => a.reason === 'price') ? "Their price is too far from Lista's, or there is" : 'There is'} nothing left to lend on ${no.length > 1 ? 'them' : 'it'}.` : '';
    $('acciones-no').hidden = !no.length;
  }
  function pintarPaso1() {
    if (haciendo || (V.p && V.paso === 1)) return;
    const c = como(), a = acciones().find((x) => x.symbol === elegida) || null;
    pintarAcciones(c);
    const otra = acciones().find((x) => x.symbol === elegida) || a, real = c === 'si' || c === 'mio';
    $('e1').dataset.como = c;
    $('e1').textContent = { si: 'Nobody else is using it. One visitor at a time.', mio: 'You have left one half done, and it is still yours.', lleno: sitio && sitio.reason === 'full' ? `Somebody is using our money. Your turn comes in ${minutos(sitio.wait || 1)} at the most, and this page will say.` : `Many people have come in the last hour. There is room again in ${minutos((sitio && sitio.wait) || 1)}.`, ya: 'You have had your turn with our money: it is one each. This one goes on a copy, with the same contracts.', cerrado: 'Our money is not to be had right now. This one goes on a copy of BNB Chain, with the same contracts.' }[c];
    $('l1').textContent = real ? `${otra ? Math.round(Number(otra.amount)) : 25} real dollars, yours for half an hour. Pick the stock that will back your loan.` : "A loan against NVIDIA, on a copy of BNB Chain that lives in this page. Lista's contract is the real one. The money isn't.";
    $('t1').textContent = real || !sitio || c === 'lleno' ? 'Borrow with our money' : 'Borrow on a copy';
    $('b1').disabled = false;
    $('b1').textContent = c === 'si' && otra ? `Borrow $${M.cuanto(otra)} against ${M.nombre(otra)}` : c === 'mio' ? 'Go on with it' : 'Do it on a copy';
    $('b1-copia').hidden = c !== 'si';
    $('bstock').textContent = c === 'si' && otra ? `${otra.symbol} is a bStock, a token backed by real shares. Our contract buys it and keeps it: you never hold one. Its issuer doesn't offer it in some countries, among them the United States and the European Union.` : '';
  }
  async function mirar() {
    try { sitio = await M.mirar(); } catch (e) { sitio = null; }
    if (haciendo || V.p) return;
    const llego = esperaba && como() === 'si';
    esperaba = como() === 'lleno';
    document.title = llego ? 'Your turn · Shield' : TITULO;
    pintarPaso1();
    if (llego) $('e1').textContent = 'It is your turn: the money is back.';
    if (como() !== 'si') return;
    const x = await M.mirarPrecios();
    if (x && sitio && !haciendo && !V.p) { Object.assign(sitio, { shares: x.shares, reason: x.reason }); pintarPaso1(); }
  }
  $('acciones').addEventListener('change', (e) => { elegida = e.target.value; pintarPaso1(); });
  /** All of the first step with one press: each thing that is done, as it is done. */
  async function empezar(copia) {
    if (haciendo) return;
    haciendo = true;
    $('fallo').hidden = true;
    $('b1').disabled = true;
    $('b1').textContent = 'On its way…';
    $('b1-copia').hidden = true;
    $('e1').textContent = '';
    for (const x of $('acciones').querySelectorAll('input')) x.disabled = true;
    const a = acciones().find((x) => x.symbol === elegida), n = copia ? 'NVIDIA' : M.nombre(a || { symbol: elegida });
    const lista = [copia ? '$25 in a practice wallet' : 'Our money, lent to you', `Buy ${n}`, 'Borrow against it on Lista', 'Hide a Shield behind it'], li = lista.map((t) => el('li', {}, el('strong', {}, t), el('span')));
    $('abriendo').replaceChildren(...li);
    const t0 = Date.now();
    let i = 0;
    const dice = (t) => li[i].lastChild.replaceChildren(t || ''), sigue = (t) => { dice(t); li[i].className = 'si'; if (li[++i]) li[i].className = 'ahora'; };
    li[0].className = 'ahora';
    const reloj = setInterval(() => { const s = (Date.now() - t0) / 1000; if (i === 0 && s > 3) dice(mmss(s)); }, 500);
    try {
      const p = copia ? await M.copia() : await M.prestado(elegida);
      V.copia = copia;
      clearInterval(reloj);
      let d = await p.leer();
      sigue(`${dos(d.usdc + (d.acciones + d.colateral) * d.precio - d.deuda)} USDC`);
      if (!d.acciones && !d.colateral) { await p.comprar(); d = await hasta(p, (x) => x.acciones > 0); }
      sigue(`${(d.acciones + d.colateral).toFixed(4)} shares`);
      if (!d.deuda) { await p.pedir(); d = await hasta(p, (x) => x.deuda > 0); }
      sigue(`${dos(d.deuda)} USDC`);
      if (!p.prueba().defended) await p.defender();
      sigue('Nobody can see it');
      V.p = p;
      haciendo = false;
      $('b1').disabled = false;
      $('b1').textContent = 'Now put it in danger';
      if (APP) APP.hecho('borrow');
    } catch (e) {
      clearInterval(reloj);
      haciendo = false;
      $('abriendo').replaceChildren();
      if (e.no) { await mirar(); if (e.no !== 'full' && e.no !== 'wait') error('That one is not to be had right now. Choose another.'); else error('Somebody came in just before you.'); } else { await mirar(); error(porque(e)); }
    }
  }
  const error = (t, id = 'fallo') => { $(id).textContent = t; $(id).hidden = !t; };
  /** The node that answers may be a block behind what has just been done. */
  async function hasta(p, si, veces = 14) { let d = await p.leer(); while (!si(d) && --veces) { await pausa(1000); d = await p.leer(); } return d; }
  $('b1').addEventListener('click', () => { if (V.p) ir(2); else empezar(!['si', 'mio'].includes(como())); });
  $('b1-copia').addEventListener('click', () => empezar(true));

  // ----- 2. too far, and saved
  const ciudad = window.shieldCiudad({ lienzo: $('ciudad'), raya: $('r-limite'), dice: (l) => `Your loan breaks at ${usd(l)}` });
  let series = null, fase = '', desde = 0, quedan = null;
  const semana = async () => (series = series || fetch('datos/shield.json', { cache: 'no-store' }).then((r) => r.json()).then((d) => new Map((d.stocks || []).map((x) => [x.symbol, (x.series || []).filter((y) => y[1] != null)]))).catch(() => new Map()));
  let linea = 0, viaje = 0;
  /** The line goes to its new place in sight of everybody. */
  function mover(precio, limite) {
    cancelAnimationFrame(viaje);
    const de = linea || limite, t0 = performance.now();
    linea = limite;
    if (quieto || Math.abs(de - limite) < 0.01) return ciudad({ ahora: precio, limite });
    const paso = (t) => { const x = Math.min(1, (t - t0) / 900), y = 1 - (1 - x) ** 3; ciudad({ ahora: precio, limite: de + (limite - de) * y }); if (x < 1) viaje = requestAnimationFrame(paso); };
    viaje = requestAnimationFrame(paso);
  }
  function numeros(d, que, vale) { $('c-debe').textContent = dos(d.deuda); $('c-que').textContent = que; $('c-vale').textContent = vale; }
  function decir(t, l, b, { apagado = false, secundario = false, nota = '' } = {}) {
    $('t2').textContent = t;
    $('l2').replaceChildren(...[l].flat());
    $('b2').textContent = b;
    $('b2').disabled = apagado;
    $('b2').classList.toggle('secundario', secundario);
    $('n2').textContent = nota;
  }
  async function entrar2() {
    const p = V.p;
    $('visita').dataset.copia = V.copia ? 'si' : '';
    if (!p) { // whoever has skipped the first one
      fase = 'sin';
      $('rescate').replaceChildren();
      numeros({ deuda: 0 }, 'Price now', '');
      $('c-debe').textContent = '0.00';
      decir('There is no loan yet', 'Take one out first, with our money or on a copy. It takes a minute.', 'Borrow first');
      semana().then((s) => { const x = s.get('NVDAB'); if (x && !V.p) ciudad({ precios: x, limite: null }); });
      return;
    }
    if (['espera', 'salvada'].includes(fase) && p.fase2) return;
    p.fase2 = true;
    semana().then((s) => { const x = s.get(p.m.symbol); ciudad({ precios: x && x.length ? x : [[Date.now() - 6e8, V.d ? V.d.precio : 100], [Date.now(), V.d ? V.d.precio : 100]] }); });
    try { await pintar2(); } catch (e) { error(porque(e), 'fallo2'); }
  }
  async function pintar2() {
    const p = V.p, d = V.d = await p.leer(), r = p.prueba().rescue;
    mover(d.precio, d.limite);
    if (r && r.state === 'done') return salvada();
    if (r || p.cerca(d)) return esperar();
    fase = 'lista';
    $('rescate').replaceChildren();
    numeros(d, `${p.nombre} now`, usd(d.precio));
    decir('Now take it too far', `Nobody sane leaves a loan like this. Borrow ${dos(p.falta(d))} more, and the line goes up to the price.`, `Borrow ${dos(p.falta(d))} more`, { nota: p.real ? 'The money is ours: you have nothing to lose.' : 'On a copy of BNB Chain. Nothing here is real but the contracts.' });
  }
  async function pasarse() {
    const p = V.p;
    error('', 'fallo2');
    $('b2').disabled = true;
    $('b2').textContent = 'Borrowing…';
    try {
      const antes = V.d.deuda;
      await p.demasiado();
      V.d = await hasta(p, (x) => x.deuda > antes + 0.05);
      desde = Date.now();
      mover(V.d.precio, V.d.limite);
      esperar();
    } catch (e) { error(porque(e), 'fallo2'); $('b2').disabled = false; $('b2').textContent = 'Try again'; fase = 'lista'; }
  }
  /** From here it is Shield's turn: what the enclave says of each thing it does. */
  async function esperar() {
    const p = V.p;
    if (fase === 'espera') return;
    fase = 'espera';
    desde = desde || Date.now();
    const pinta = (r) => {
      const n = ['seen', 'paying', 'paid', 'done'].indexOf(r ? r.state : ''), t = ['Shield sees it', 'NEAR Intents pays a sealed vault', 'The vault appears, and pays your debt'];
      $('rescate').replaceChildren(...t.map((x, i) => el('li', { class: n > i ? 'si' : i === Math.max(0, n) ? 'ahora' : null }, el('strong', {}, x), el('span', {}, n > i ? 'Done' : ''))));
    };
    const caida = V.d.caida;
    decir('Hands off', `If ${p.enFrase} falls ${Math.max(0, caida).toFixed(1)}%, you lose the shares. There is nothing for you to press.`, 'Waiting for Shield', { apagado: true, secundario: true, nota: p.real ? 'It usually takes less. Leave this page open.' : '' });
    pinta(null);
    quedan = window.shieldCuentaAtras(p.real ? { tope: 120, pagado: 30 } : { tope: 10, pagado: 3 }, desde);
    numeros(V.d, 'Time left, at most', mmss(quedan.lee()));
    $('c-debe').className = 'mal';
    let vez = 0;
    while (V.p === p && fase === 'espera') {
      const r = (await p.preguntar()).rescue;
      if (fase !== 'espera' || V.p !== p) return;
      pinta(r);
      if (r && r.state === 'paid') quedan.pagado();
      if (r && r.state === 'done') { V.tardo = (Date.now() - desde) / 1000; return salvada(); }
      if (r && r.state === 'failed') return mal("Shield couldn't do it this time", 'Our own loan goes first, and it may have needed the reserve. The money was ours, so it costs you nothing.');
      if (++vez % 6 === 0) {
        const d = await p.leer().catch(() => null);
        if (d && fase === 'espera') { if (p.vendida(d)) return mal('Lista sold the shares first', `${p.enFrase[0].toUpperCase()}${p.enFrase.slice(1)} fell to the limit before Shield had paid. Our own loan is paid down points before that, and not at the edge, where you had taken this one on purpose.`); V.d = d; mover(d.precio, d.limite); }
      }
      if (Date.now() - desde > 240_000) { $('b2').disabled = false; $('b2').textContent = 'Go on meanwhile'; }
      await pausa(p.real ? 1500 : 400);
    }
  }
  setInterval(() => { if (fase !== 'espera' || !quedan) return; const s = quedan.lee(); $('c-vale').textContent = mmss(s); $('c-que').textContent = s > 0 ? 'Time left, at most' : 'Any moment now'; }, 250);
  function mal(t, l) { fase = 'mal'; $('rescate').replaceChildren(); $('c-debe').className = ''; decir(t, l, 'Now rob us'); devolver(); }
  async function salvada() {
    const p = V.p, r = p.prueba().rescue;
    fase = 'salvada';
    p.rescatado = true;
    V.vault = p.real ? r.vault : null;
    const d = await hasta(p, (x) => x.deuda < Number(r.debtBefore) - 0.005, 8).catch(() => V.d);
    V.d = d;
    $('c-debe').className = 'bien';
    numeros({ deuda: Number(r.debtAfter) || d.deuda }, V.tardo ? 'It took' : `${p.nombre} now`, V.tardo ? mmss(V.tardo) : usd(d.precio));
    mover(d.precio, d.limite);
    decir('Shield paid. You did nothing.', `${dos(r.repaid)} ${r.asset} came out of a hidden balance, and the line went away from the price. No share was sold.`, 'Now rob us', { nota: p.real ? 'Your loan goes back to us by itself. You have nothing left to do with it.' : 'This one was on a copy. What comes next is real.' });
    if (r.rescueTx) $('rescate').replaceChildren(...[[r.paymentTx, 'The payment'], [r.rescueTx, 'The rescue']].filter(([h]) => h).map(([h, t]) => el('li', { class: 'si' }, el('strong', {}, t), el('span', {}, el('a', { href: `https://bscscan.com/tx/${h}`, target: '_blank', rel: 'noopener' }, 'See it')))));
    if (APP) APP.hecho('save');
  }
  /** The money goes back to the contract as soon as nobody needs it: somebody else may be waiting. */
  function devolver() { const p = V.p; if (p && !p.devuelto) { p.devuelto = true; p.acabar().catch(() => { p.soltar(); }); } }
  $('b2').addEventListener('click', () => { if (fase === 'sin') ir(1); else if (fase === 'lista') pasarse(); else { if (fase !== 'espera') devolver(); ir(3); } });

  // ----- 3. the robbery (robo.js)
  window.shieldVisita = { robado: () => { $('b3').hidden = false; } };
  let traidos = null;
  const traer = () => (traidos = traidos || ['comprobar.js', 'tee.js', 'dcap.js', 'robo.js'].reduce((a, f) => a.then(() => B.guion(f)), Promise.resolve()).catch((e) => { traidos = null; throw e; }));
  $('b3').addEventListener('click', () => ir(4));

  // ----- 4. the checks (verificar.js)
  const DE = { sello: [/seal commits/i, /address comes from that seal/i], pago: [/log holds the payment/i, /confidential balance/i], rescate: [/created in the rescue/i, /repaid the loan/i] };
  let mirada = null, buscando = 0;
  async function comprobarUno(x, vault, cual, falta) {
    mirada = cual;
    const caja = $('resultado');
    for (const l of $('tres').children) l.className = '';
    const ve = () => {
      const f = [...caja.querySelectorAll('.comprobaciones li')].filter((l) => l.querySelector('strong')), bien = f.filter((l) => l.classList.contains('si')).length;
      $('n-bien').textContent = bien;
      for (const l of $('tres').children) { const s = f.filter((y) => DE[l.dataset.de].some((r) => r.test(y.querySelector('strong').textContent))); l.className = s.some((y) => y.classList.contains('no')) ? 'no' : s.length >= 2 && s.every((y) => y.classList.contains('si')) ? 'si' : s.length ? 'ahora' : ''; }
      return { f, bien };
    };
    const o = new MutationObserver(ve);
    o.observe(caja, { childList: true, subtree: true });
    try {
      const r = await window.shieldVerificar.comprobar(x, vault, caja);
      ve();
      $('n-de').replaceChildren(falta && !r.mal ? 'checks' : `of ${r.bien + r.mal + r.sin} checks`, el('br'), r.mal ? 'passed' : falta ? 'passed so far' : r.sin ? 'made so far' : 'passed');
    } catch (e) { $('l4').textContent = 'The proof of that one is not complete yet. The page of every rescue has them all.'; } finally { o.disconnect(); }
  }
  async function entrar4() {
    clearTimeout(buscando);
    try { for (const f of ['comprobar.js', 'near.js', 'verificar.js']) await B.guion(f); } catch (e) { $('l4').textContent = 'A part of this page did not load. Reload it to try again.'; return; }
    const de = (n) => fetch(`datos/${n}?t=${Date.now()}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const vault = await fetch('shieldvault.json').then((r) => r.json());
    const busca = async () => {
      const [d, t] = await Promise.all([de('defensa.json'), de('trials.json')]), nuestros = ((d && d.loans) || []).filter((x) => x.lastRescue).reverse(), suyo = V.vault && ((t && t.loans) || []).find((x) => x.vault.toLowerCase() === V.vault.toLowerCase());
      const x = suyo || nuestros.find((y) => y.lastRescue.proof) || nuestros[0];
      if (V.paso !== 4) return;
      if (!x) { $('l4').textContent = 'The list of rescues did not load. Try again in a minute.'; return; }
      $('tres-3').textContent = suyo ? 'It paid your loan, and nothing else' : 'It paid the loan, and nothing else';
      $('l4').textContent = suyo ? 'Your browser is going through your own rescue, with no help from our server.' : `${V.vault ? 'The proof of yours takes a minute or two to be published, and it will come here by itself. Meanwhile, this is' : 'Your browser is going through'} the last rescue of our own loan: ${dos(x.lastRescue.repaid)} ${x.lastRescue.asset}, with no help from our server.`;
      // a payment gets into NEAR's log later than the rescue. The rest doesn't wait for it, and it is checked as soon as it is there
      const falta = Boolean(suyo) && !suyo.lastRescue.proof, cual = `${x.vault} ${x.lastRescue.proof || ''}`;
      if (mirada !== cual) await comprobarUno(x, vault, cual, falta);
      if (suyo) $('l4').textContent = falta ? 'Your browser has just gone through your own rescue. NEAR’s public log takes up to ten minutes, and that check will come here by itself.' : 'Your browser has just gone through your own rescue, with no help from our server.';
      if (V.vault && (!suyo || falta) && V.paso === 4) buscando = setTimeout(busca, 7000);
    };
    busca().catch(() => {});
  }
  $('b4').addEventListener('click', () => ir(5));

  // ----- 5. the end
  const ENTRA = {
    1: () => pintarPaso1(), 2: () => { entrar2(); setTimeout(() => traer().catch(() => {}), 4000); },
    3: () => { devolverSiAcabo(); traer().catch(() => { $('entrada').textContent = 'A part of this page did not load. Reload it to try again.'; }); },
    4: () => { devolverSiAcabo(); entrar4(); }, 5: () => devolverSiAcabo(),
  };
  const devolverSiAcabo = () => { if (V.p && V.p.rescatado) devolver(); };

  // ----- the page. The long texts that were here have a page of their own now
  const a = location.hash.slice(1);
  if (['why', 'tracks', 'near', 'zec', 'nym', 'more', 'real', 'limits', 'use'].includes(a)) { location.replace(`evidence.html${a === 'use' ? '' : `#${a}`}`); return; }
  pintarPaso1();
  $('b1').disabled = true;
  $('e1').textContent = 'Asking the enclave whether anybody is using it.';
  ir(CUAL[a] || 1, false);
  if (V.paso === 1) { $('b1').disabled = true; $('e1').textContent = 'Asking the enclave whether anybody is using it.'; }
  mirar();
  let tic = 0;
  setInterval(() => { if (!haciendo && !V.p && V.paso === 1 && (como() === 'lleno' || (!document.hidden && ++tic % 2 === 0)) && !$('paso-1').querySelector('input:focus-visible')) mirar(); }, 15_000);
})();
