// Shield's app for iPhone and Android, from the page's side: its four rooms (Wallet, Lend, Swap and Shield), with the look of
// H10X Wallet. What they do is what the dapp does: a share's purchase, its loan and its Shield are the same forms, moved here
// (usar.js, privado.js). New here are the whole wallet at a glance, receiving, sending, and swapping any token for
// any other. The phone keeps the key and signs (puente.js).
(function () {
  'use strict';
  const M = window.shieldMovil, U = window.shieldUsar, L = window.shieldLista, A = window.shieldAbi, P = window.shieldPrestamos;
  if (!M || !U) return;
  const { E, el, $, num, dos, usd, cto, corta, enlace } = U;
  const V = () => window.shieldPrivado;
  const raiz = document.documentElement, app = $('app');

  // ----- drawings
  const DIBUJO = {
    wallet: '<path d="M4 7.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1V9.5a1 1 0 0 0-1-1H5.5A1.5 1.5 0 0 1 4 7a2 2 0 0 1 2-2h11"/><path d="M16.5 14.2h.01"/>',
    lend: '<path d="M4 4v16h16"/><path d="m7 15 4-4.4 3 2.6 5.4-6"/><path d="M15.6 7h4v4"/>',
    swap: '<path d="M7 4 3.5 7.5 7 11"/><path d="M4 7.5h15.5"/><path d="m17 13 3.5 3.5L17 20"/><path d="M20 16.5H4.5"/>',
    shield: '<path d="M12 3 20 6v6c0 5-3.4 8.2-8 9.5C7.4 20.2 4 17 4 12V6z"/><path d="m8.4 12 2.6 2.6 4.6-5"/>',
    candado: '<rect x="5.5" y="10.5" width="13" height="10" rx="2.4" fill="currentColor"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/>',
    recibir: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z"/><path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM18 14h2M14 18.5V20"/>',
    enviar: '<path d="M21 3 3 10.6l7 2.4 2.4 7z" fill="currentColor"/><path d="M21 3 10 13" stroke="var(--sobre, #0a120e)" stroke-width="1.6"/>',
    comprar: '<path d="M12 4v16M4 12h16"/>',
    ajustes: '<path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z"/><path d="m19.3 13.7 1.5 1.2-1.9 3.3-1.8-.7a7.6 7.6 0 0 1-2.2 1.3l-.3 1.9h-3.8l-.3-1.9a7.6 7.6 0 0 1-2.2-1.3l-1.8.7-1.9-3.3 1.5-1.2a7.7 7.7 0 0 1 0-2.6L4.6 9.9l1.9-3.3 1.8.7a7.6 7.6 0 0 1 2.2-1.3l.3-1.9h3.8l.3 1.9a7.6 7.6 0 0 1 2.2 1.3l1.8-.7 1.9 3.3-1.5 1.2a7.7 7.7 0 0 1 0 2.6z" stroke-width="1.7"/>',
    atras: '<path d="m14.5 5-7 7 7 7"/>', sigue: '<path d="m9.5 5 7 7-7 7"/>', cerrar: '<path d="m6 6 12 12M18 6 6 18"/>', abajo: '<path d="m6 9.5 6 6 6-6"/>',
    girar: '<path d="M7.5 4v16"/><path d="m4 16.5 3.5 3.5 3.5-3.5"/><path d="M16.5 20V4"/><path d="m13 7.5 3.5-3.5L20 7.5"/>',
    monedas: '<path d="M6 4h9l3 3v13H6z" fill="currentColor" stroke="none"/><path d="M9 9.5h6M9 13h4" stroke="var(--sobre, #1d2b24)"/>',
    escudo: '<path d="M12 3 20 6v6c0 5-3.4 8.2-8 9.5C7.4 20.2 4 17 4 12V6z" fill="currentColor" opacity=".45" stroke="none"/><rect x="9" y="11" width="6" height="5" rx="1.2" fill="currentColor" stroke="none"/><path d="M10 11V9.8a2 2 0 0 1 4 0V11" stroke-width="1.6"/>',
    copiar: '<path d="M9 9h10v11H9z"/><path d="M15 9V4H5v11h4"/>', compartir: '<path d="M12 15V4"/><path d="m8 7.5 4-3.7 4 3.7"/><path d="M7 11H5v9h14v-9h-2"/>',
    aviso: '<path d="M12 3.5 21.5 20h-19z"/><path d="M12 10v4.5M12 17.4h.01"/>', buscar: '<path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z"/><path d="m15.5 15.5 5 5"/>',
    camara: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M4 12h16"/>',
  };
  const svg = (d, clase = '') => { const t = document.createElement('template'); t.innerHTML = `<svg class="${clase}" viewBox="0 0 24 24" aria-hidden="true">${DIBUJO[d]}</svg>`; return t.content.firstChild; };
  const boton = (attrs, alTocar, ...x) => { const b = el('button', { type: 'button', ...attrs }, ...x); b.addEventListener('click', () => { M.pedir('vibrar', { como: 'toque' }).catch(() => {}); alTocar(b); }); return b; };

  /** The coins aren't shares, and each has its own: a disc of its colour. */
  const MONEDA = { USDC: ['$', '#2775ca', 'USD Coin'], USDT: ['₮', '#26a17b', 'Tether'], BNB: ['B', '#f0b90b', 'BNB'] };
  const nombre = (s) => (MONEDA[s] ? MONEDA[s][2] : window.shieldNombre(s));
  /** The ticker, without the B that these tokens end in. */
  const letras = (s) => (MONEDA[s] ? s : s.replace(/B$/, ''));
  function icono(s, clase = '') {
    const c = el('span', { class: `m-ico ${clase}`, 'aria-hidden': 'true' });
    if (MONEDA[s]) { c.textContent = MONEDA[s][0]; c.style.background = MONEDA[s][1]; c.classList.add('moneda'); if (s === 'BNB') c.style.color = '#0a120e'; return c; }
    const i = window.shieldAccion(s);
    if (i.tagName === 'IMG') { i.className = ''; c.append(i); } else { c.textContent = letras(s).slice(0, 4); c.classList.add('letras'); if (letras(s).length > 3) c.classList.add('cuatro'); }
    return c;
  }
  const montones = (l, max = 6) => el('span', { class: 'm-iconos', 'aria-hidden': 'true' }, l.slice(0, max).map((s) => icono(s)));

  // ----- the figures
  /** A price's week, as a line. `limite`: where the loan is liquidated, to see how far it is. */
  const NS = 'http://www.w3.org/2000/svg';
  function linea(serie, { w = 165, h = 34, limite = 0, clase = '' } = {}) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', `0 0 ${w} ${h}`); s.setAttribute('class', `m-linea ${clase}`); s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('aria-hidden', 'true');
    if (!serie || serie.length < 2) return s;
    const paso = Math.max(1, Math.floor(serie.length / (w > 200 ? 120 : 48))), y = serie.filter((_, i) => i % paso === 0).map((x) => x[1]);
    if (y.at(-1) !== serie.at(-1)[1]) y.push(serie.at(-1)[1]);
    let lo = Math.min(...y), hi = Math.max(...y);
    // a loan's limit only comes into the picture when it is near enough to be looked at
    const cerca = limite && limite > lo - (hi - lo) * 5;
    if (cerca) lo = Math.min(lo, limite - (hi - lo) * 0.12);
    const en = (v) => 2 + (h - 4) * (1 - (v - lo) / (hi - lo || 1)), p = document.createElementNS(NS, 'path'), d = y.map((v, i) => `${i ? 'L' : 'M'}${((i / (y.length - 1)) * w).toFixed(1)} ${en(v).toFixed(1)}`).join('');
    if (/area/.test(clase)) { const a = document.createElementNS(NS, 'path'); a.setAttribute('d', `${d}L${w} ${h}L0 ${h}z`); a.setAttribute('class', 'area'); s.append(a); }
    p.setAttribute('d', d); s.append(p);
    if (cerca) { s.dataset.limite = ''; const r = document.createElementNS(NS, 'path'); r.setAttribute('d', `M0 ${en(limite).toFixed(1)}H${w}`); r.setAttribute('class', 'limite'); s.append(r); }
    s.classList.toggle('baja', y.at(-1) < y[0]);
    return s;
  }
  const cambio = (serie) => (serie && serie.length > 1 ? (serie.at(-1)[1] / serie[0][1] - 1) * 100 : null);
  const porciento = (x) => el('span', { class: `m-cambio ${x < 0 ? 'baja' : ''}` }, `${x < 0 ? '−' : '+'}${Math.abs(x).toFixed(1)}%`);
  /** An amount of a token, short enough for a card. */
  const cuanto = (x, s) => (s === 'USDC' || s === 'USDT' ? dos(x) : cto(x));

  // ----- what this wallet has, all of it
  /** {bnb, monedas: {BNB, USDC, USDT}, acciones: Map(symbol -> amount), precios: Map(symbol -> $), prestamos}. Null until it is read. */
  let T = null, leyendo = null, K = null;
  const mia = () => M.cartera.direccion;
  const mercados = () => (E.radar ? L.mercados(E.radar) : []);
  const token = (s) => (L.DINERO[s] ? L.DINERO[s].token : (mercados().find((m) => m.symbol === s) || {}).collateral);
  const uno = (x) => (x && x.ok && x.data.length > 2 ? A.palabras(x.data)[0] : 0n);
  /** The loans, in one light question; and if that node doesn't take it, one by one, as the dapp does. */
  const losPrestamos = () => { const x = { quien: mia(), mercados: E.radar.markets, pedir: (y) => U.rpc('eth_call', y) }; return P.leer({ ...x, ligero: true }).catch(() => P.leer(x)); };
  async function leerTodo() {
    if (leyendo) return leyendo;
    leyendo = (async () => {
      await U.cargado;
      if (!K) K = U.suya({ direccion: mia(), movil: true });
      const l = mercados(), dan = l.filter(L.defiende), monedas = ['BNB', 'USDC', 'USDT'], peek = (t) => ({ to: P.LISTA.priceOracle, data: A.llamada('peek(address)', t) });
      const [r, prestamos] = await Promise.all([
        K.varias([{ to: P.MULTICALL, data: A.llamada('getEthBalance(address)', mia()) }, L.saldo(L.DINERO.USDC.token, mia()), L.saldo(L.DINERO.USDT.token, mia()), ...monedas.map((s) => peek(token(s))),
          ...l.map((m) => L.saldo(m.collateral, mia())), ...l.map((m) => peek(m.collateral)), ...L.loQueQueda(P.LISTA.moolah, dan)]),
        E.radar ? losPrestamos().catch(() => (T ? T.prestamos : null)) : [],
      ]);
      const precios = new Map(monedas.map((s, i) => [s, L.numero(uno(r[3 + i]), 8) || (s === 'BNB' ? 0 : 1)]));
      l.forEach((m, i) => { const p = L.numero(uno(r[6 + l.length + i]), 8); if (p) precios.set(m.symbol, p); });
      dan.forEach((m, i) => { const x = L.queda(r[6 + 2 * l.length + i]); if (x !== null) E.quedan.set(m.id, x); });
      T = { monedas: { BNB: uno(r[0]), USDC: uno(r[1]), USDT: uno(r[2]) }, acciones: new Map(l.map((m, i) => [m.symbol, uno(r[6 + i])]).filter(([, x]) => x > 0n)), precios, prestamos: prestamos || [], sin: !prestamos };
      return T;
    })().finally(() => { leyendo = null; });
    return leyendo;
  }
  const saldo = (s) => (!T ? 0n : L.DINERO[s] ? T.monedas[s] : T.acciones.get(s) || 0n);
  const precio = (s) => (T && T.precios.get(s)) || 0;
  const vale = (s) => num(saldo(s)) * precio(s);
  /** What it has something of, the largest first. */
  const tiene = () => (T ? [...['USDC', 'USDT', 'BNB'], ...T.acciones.keys()].filter((s) => saldo(s) > 0n).sort((a, b) => vale(b) - vale(a)) : []);
  const enWallet = () => tiene().reduce((s, x) => s + vale(x), 0);
  const oculto = () => (V() && V().hay() && V().oculto()) || 0;
  /** A loan in figures: what the shares are worth, what is owed, the price that liquidates it and how far that is. */
  function deCuentas(x) {
    const colateral = num(x.colateral), deuda = num(x.deuda) * (x.estado.usdPrestado || 1), p = (Number(x.estado.precio) / 1e36) * (x.estado.usdPrestado || 1);
    return { colateral, deuda, precio: p, ...L.cuentas({ colateral, deuda, precio: p, lltv: x.m.lltv }) };
  }
  const enLista = () => (T ? T.prestamos.reduce((s, x) => { const c = deCuentas(x); return s + c.valor - c.deuda; }, 0) : 0);

  // ----- the pieces
  const seccion = (id, ...x) => el('section', { class: 'm-vista', id: `m-${id}`, hidden: '' }, ...x);
  const titulo = (t, a) => el('div', { class: 'm-titulo' }, el('h2', {}, t), a || null);
  const cabecera = (t, ...x) => el('header', { class: 'm-atras' }, boton({ class: 'm-redondo', 'aria-label': 'Back' }, atras, svg('atras')), el('h1', {}, t), ...(x.length ? x : [el('span', { class: 'm-redondo vacio' })]));
  const fila = (clase, dibujo, t, sub, id) => el('span', { class: 'm-carta-in' }, el('span', { class: `m-sello ${clase}` }, svg(dibujo)), el('span', { class: 'm-medio' }, el('b', {}, t), el('small', { id: `${id}-t` }, sub), el('span', { id: `${id}-i` })), el('b', { class: 'm-vale', id: `${id}-v` }, '…'), svg('sigue', 'm-sigue'));

  const marca = () => { const t = document.createElement('template'); t.innerHTML = '<span class="m-marca"><svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 6 54 14v16c0 14-9.4 24.4-22 28-12.6-3.6-22-14-22-28V14z" fill="#66df9c"/><path d="m21.5 31.5 7.5 7.5L43 25" fill="none" stroke="#060807" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>Shield</span>'; return t.content.firstChild; };
  const alMenu = () => M.pedir('ajustes').catch(() => {});
  const cabeza = () => el('header', { class: 'm-cabeza' }, marca(), boton({ class: 'm-ficha' }, alMenu, el('i', {}), el('span', { class: 'm-suyo' }, M.cartera ? M.cartera.nombre : '')), boton({ class: 'm-redondo', 'aria-label': 'Settings' }, alMenu, svg('ajustes')));
  const gesto = (d, t, f, clase = '') => boton({ class: `m-gesto ${clase}` }, f, el('i', {}, svg(d)), el('span', {}, t));

  // Wallet
  const vWallet = seccion('wallet', cabeza(),
    el('div', { class: 'm-carta m-total' }, el('p', {}, 'Total balance'), el('output', { id: 'm-total', 'aria-live': 'polite' }, '…'), el('div', { class: 'm-reparto' }, el('i', { id: 'm-parte' })),
      el('p', { class: 'm-leyenda' }, el('span', {}, el('i', { class: 'si' }), el('span', { id: 'm-oculto' }, '0% hidden')), el('span', {}, el('i', {}), el('span', { id: 'm-vista-t' }, '100% in sight')))),
    el('div', { class: 'm-gestos' }, gesto('candado', 'Hide', () => esconder(), 'si'), gesto('comprar', 'Buy', () => ir('lend')), gesto('recibir', 'Receive', () => ir('recibir')), gesto('enviar', 'Send', () => ir('enviar'))),
    el('div', { id: 'm-avisos' }),
    boton({ class: 'm-carta m-fila' }, () => esconder(), fila('menta', 'escudo', 'Hidden', 'Nobody sees it, and it saves your loan', 'm-c-oculto')),
    boton({ class: 'm-carta m-fila' }, () => ir('monedas'), fila('', 'monedas', 'Wallet', 'In sight of everybody', 'm-c-wallet')),
    boton({ class: 'm-carta m-fila' }, () => ir('lend'), fila('ambar', 'lend', 'Lend', 'Collateral minus debt', 'm-c-lend')),
    el('div', { id: 'm-hecho' }),
    el('p', { class: 'm-pie' }, 'Real money, on BNB Chain. A new app: keep small amounts in it.'),
    el('p', { class: 'm-pie m-enlaces' }, el('a', { href: 'verificar.html' }, 'Proof'), el('a', { href: 'judges.html' }, 'How it works'), el('a', { href: 'crash.html' }, 'Crash a copy')));

  // Lend
  const vLend = seccion('lend', cabeza(), el('div', { class: 'm-carta m-puede', id: 'm-puede' }), el('div', { id: 'm-prestamos' }),
    titulo('Borrow against', el('span', {}, 'Last 7 days')), el('div', { class: 'm-rejilla', id: 'm-acciones' }), el('div', { class: 'm-mas' }));

  // Swap
  const vSwap = seccion('swap', cabeza(),
    el('form', { class: 'm-carta m-cambio-f', id: 'm-f-cambio', novalidate: '' },
      el('div', { class: 'm-lado' }, el('label', { for: 'm-da' }, 'You pay'), el('div', {}, el('input', { id: 'm-da', class: 'n', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', maxlength: 18 }), el('span', { id: 'm-da-que' })), el('p', {}, el('span', { id: 'm-da-v' }), el('span', { id: 'm-da-s' }))),
      boton({ class: 'm-redondo m-girar', 'aria-label': 'The other way round' }, () => girar(), svg('girar')),
      el('div', { class: 'm-lado' }, el('span', { class: 'como-label' }, 'You get'), el('div', {}, el('output', { id: 'm-toma', class: 'n', 'aria-live': 'polite' }, '0'), el('span', { id: 'm-toma-que' })), el('p', {}, el('span', { id: 'm-toma-v' }), el('span', { id: 'm-toma-s' }))),
      el('dl', { id: 'm-cambio-d', hidden: '' }), el('p', { class: 'pista', id: 'm-cambio-t', 'aria-live': 'polite' }), el('button', { class: 'boton', type: 'submit', id: 'm-cambiar', disabled: '' }, 'Swap'), el('p', { class: 'letra', id: 'm-cambio-l', hidden: '' })),
    titulo('Pick a stock', el('span', {}, 'Last 7 days')), el('div', { class: 'm-rejilla', id: 'm-acciones2' }), el('div', { class: 'm-mas' }));

  // Shield: what is new here goes over the dapp's own room
  const vShield = seccion('shield', cabeza(), el('div', { id: 'm-shield-c' }));

  // the screens behind
  const vMonedas = seccion('monedas', cabecera('Wallet'), el('div', { class: 'm-suma' }, el('output', { id: 'm-monedas-v' }), el('p', {}, 'In sight of everybody, on BNB Chain')),
    el('div', { class: 'm-gestos tres' }, gesto('recibir', 'Receive', () => ir('recibir'), 'si'), gesto('enviar', 'Send', () => ir('enviar')), gesto('swap', 'Swap', () => ir('swap'))), el('div', { class: 'm-carta m-lista', id: 'm-monedas-l' }), el('div', { id: 'm-monedas-h' }));
  const vRecibir = seccion('recibir', cabecera('Receive'), el('div', { class: 'm-carta m-recibir' }, el('div', { id: 'm-qr' }), el('p', { class: 'direccion-z', id: 'm-dir' }),
    el('div', { class: 'm-dos' }, boton({ class: 'boton' }, (b) => U.copiar(b, mia()), 'Copy the address'), boton({ class: 'boton secundario' }, () => M.pedir('compartir', { texto: mia() }).catch(() => {}), 'Share'))),
    el('p', { class: 'm-nota' }, 'Only on ', el('b', {}, 'BNB Smart Chain (BEP-20)'), ': USDT or USDC to buy with, BNB for the fees (fifty cents is plenty), or tokenized shares. What is sent here on another network is lost.'),
    boton({ class: 'm-carta m-fila' }, () => esconder(), el('span', { class: 'm-carta-in' }, el('span', { class: 'm-sello menta' }, svg('escudo')), el('span', { class: 'm-medio' }, el('b', {}, 'Without saying whose it is'), el('small', {}, 'What comes to this address leaves a trail. Your agent takes money in without one')), svg('sigue', 'm-sigue'))));
  const vEnviar = seccion('enviar', cabecera('Send'), el('form', { class: 'm-carta m-cambio-f', id: 'm-f-enviar', novalidate: '' },
    el('div', { class: 'm-lado' }, el('label', { for: 'm-envio' }, 'How much'), el('div', {}, el('input', { id: 'm-envio', class: 'n', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', maxlength: 18 }), el('span', { id: 'm-envio-que' })), el('p', {}, el('span', { id: 'm-envio-v' }), el('span', { id: 'm-envio-s' }))),
    el('div', { class: 'm-lado m-aquien' }, el('label', { for: 'm-a' }, 'To'), el('div', {}, el('input', { id: 'm-a', class: 'direccion', placeholder: '0x… on BNB Chain', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }), boton({ class: 'm-redondo', 'aria-label': 'Scan a QR code' }, () => M.pedir('escanear').then((x) => { if (x) { $('m-a').value = x; pintarEnvio(); } }).catch(() => {}), svg('camara')))),
    el('p', { class: 'pista', id: 'm-envio-t', 'aria-live': 'polite' }), el('button', { class: 'boton', type: 'submit', id: 'm-b-enviar', disabled: '' }, 'Send')));
  const vAccion = seccion('accion', cabecera('', el('span', { class: 'm-redondo vacio' })), el('div', { class: 'm-valor', id: 'm-valor' }));
  const vPrivado = seccion('privado', cabecera('Hidden'), el('p', { class: 'm-nota arriba', id: 'm-privado-t' }));

  const PESTANAS = { wallet: 'Wallet', lend: 'Lend', swap: 'Swap', shield: 'Shield' };
  const barra = el('nav', { class: 'm-barra', 'aria-label': 'Main' }, Object.entries(PESTANAS).map(([p, t]) => boton({ 'data-ir': p }, () => ir(p), svg(p), el('span', {}, t))));
  const VISTAS = { wallet: vWallet, lend: vLend, swap: vSwap, shield: vShield, monedas: vMonedas, recibir: vRecibir, enviar: vEnviar, accion: vAccion, privado: vPrivado };
  /** Which button of the bar each screen belongs to. */
  const DE = { monedas: 'wallet', recibir: 'wallet', enviar: 'wallet', privado: 'wallet', accion: 'lend' };
  const caja = el('div', { class: 'm-app' }, Object.values(VISTAS));
  // how what is being signed goes, over whatever screen it was asked from
  const marcha = el('div', { class: 'm-marcha', role: 'status', hidden: '' }, el('div', {}, el('div', { id: 'm-pasos' })), boton({ class: 'm-redondo', 'aria-label': 'Close' }, () => callar(), svg('cerrar')));
  app.before(caja);
  document.body.append(marcha, barra);
  $('m-pasos').append($('firmas'), $('fallo'));

  // ----- going from one to another
  let vista = '', camino = [];
  const ES_RAIZ = (v) => v in PESTANAS;
  /** Shows a screen. The four of the bar are the beginning of the way back. */
  function ir(v, { atrasNo = false, sinCaminar = false } = {}) {
    if (!sinCaminar) camino = ES_RAIZ(v) ? (v === 'wallet' ? [] : ['wallet']) : atrasNo ? camino : [...camino.filter((x) => x !== v), ...(vista && vista !== v ? [vista] : [])];
    vista = v;
    for (const [k, x] of Object.entries(VISTAS)) x.hidden = k !== v;
    for (const b of barra.children) b.toggleAttribute('data-aqui', b.dataset.ir === (DE[v] || v));
    raiz.dataset.vista = v;
    callar(true);
    window.scrollTo(0, 0);
    if (AL_ENTRAR[v]) AL_ENTRAR[v]();
    pintar();
  }
  function atras() {
    if (!marcha.hidden && !E.ocupado) return callar();
    if (document.querySelector('.m-elegir')) return document.querySelector('.m-elegir').remove();
    const v = camino.pop();
    if (v) return ir(v, { sinCaminar: true });
    M.pedir('fuera').catch(() => {});
  }
  M.cuando('atras', atras);

  // ----- what is being signed, or what went wrong
  let ocultar = 0;
  function callar(solo = false) {
    if (solo && E.ocupado) return;
    clearTimeout(ocultar);
    if (!E.ocupado) { $('firmas').replaceChildren(); U.fallo(''); }
    marcha.hidden = true;
  }
  new MutationObserver(() => {
    const hay = $('firmas').hasChildNodes() || !$('fallo').hidden;
    marcha.hidden = !hay;
    marcha.classList.toggle('mal', !$('fallo').hidden);
    clearTimeout(ocultar);
    // what has gone well is seen for a while, and goes
    if (hay && $('fallo').hidden && $('firmas').lastElementChild && $('firmas').lastElementChild.className === 'si') ocultar = setTimeout(() => callar(true), 4000);
  }).observe($('m-pasos'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });

  // what has been done from this phone, the last first
  const LUGAR = () => `shield.hecho.${mia().toLowerCase()}`;
  const hechas = () => { try { return JSON.parse(localStorage.getItem(LUGAR())) || []; } catch (e) { return []; } };
  E.alFirmar = ({ t, hash }) => {
    if (/^Let /.test(t)) return; // letting an exchange take something isn't something that has been done with it
    try { localStorage.setItem(LUGAR(), JSON.stringify([{ t, hash, c: Date.now() }, ...hechas()].slice(0, 40))); } catch (e) { /* the phone has no room */ }
    M.pedir('vibrar', { como: 'bien' }).catch(() => {});
  };
  const hace = (c) => { const m = Math.round((Date.now() - c) / 60_000); return m < 1 ? 'Now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(c)); };
  function actividad(en, cuantas) {
    const l = hechas().slice(0, cuantas);
    $(en).replaceChildren(...(l.length ? [titulo('Done from this phone'), el('div', { class: 'm-carta m-lista' }, l.map((x) => el('a', { class: 'm-hecha', href: `https://bscscan.com/tx/${x.hash}` }, el('b', {}, x.t), el('small', {}, hace(x.c)))))] : []));
  }

  // ----- the dapp's own rooms, where they go here
  /** The wallet of this phone in the dapp's hands: after a trial with our money, it is somebody else's. */
  const esMia = () => !!(E.cadena && E.cadena.propia && E.cadena.quien.toLowerCase() === mia().toLowerCase());
  let entrando = null;
  async function abrirMia() {
    if (esMia()) return;
    entrando = entrando || U.nueva().finally(() => { entrando = null; });
    await entrando;
  }
  // some of the dapp's buttons go to another of its rooms: here, that is another screen
  E.alAbrir = (cuarto) => {
    if (entrando || !vista || !esMia()) return;
    const a = cuarto === 'dinero' ? 'privado' : cuarto === 'prestamo' ? 'accion' : 'shield';
    if (vista !== a) ir(a);
  };
  /**
   * Its agent, if it has one: the enclave says. It takes some seconds, so it is asked once the wallet is on the screen and
   * nobody waits for it. The phone signs that by itself (puente.js).
   */
  let buscando = null;
  function abrirAgente() {
    const g = window.shieldCartera.guardada();
    if (buscando || !V() || V().hay() || !esMia() || (g && g.agente === false)) return buscando;
    buscando = V().abrir().then(() => {
      if (!V().hay() || !esMia()) return;
      // of a share with several markets, the one that the agent can stand behind
      E.mercados = V().mercados(E.mercados, E.radar);
      U.pintar();
    }).catch(() => {}).finally(() => { buscando = null; pintar(); });
    return buscando;
  }
  /** A share's screen: `paso` is what to do with it. */
  let viendo = null;
  async function verAccion(s, paso) {
    viendo = s;
    if (!E.m || E.m.symbol !== s) $('app').classList.add('leyendo');
    ir('accion');
    try {
      await abrirMia();
      if (!E.m || E.m.symbol !== s || !E.de) await U.elegir(s);
      if (vista === 'accion') U.abrir(paso || (E.de.deuda ? 'pedir' : E.de.acciones ? 'pedir' : E.de.colateral ? 'cerrar' : 'comprar'));
    } catch (e) { U.fallo(L.porque(e)); }
    pintar();
  }
  async function esconder() {
    ir('privado');
    try { await abrirMia(); U.abrir('dinero'); if (V() && V().hay()) V().ir('entra'); } catch (e) { U.fallo(L.porque(e)); }
    pintar();
  }
  const AL_ENTRAR = {
    wallet: () => refrescar(), lend: () => refrescar(), monedas: () => refrescar(),
    swap: () => { refrescar(); abrirMia().catch(() => {}); alEscribirCambio(); },
    enviar: () => { refrescar(); abrirMia().catch(() => {}); },
    shield: async () => {
      refrescar();
      try {
        await abrirMia();
        // the loan that is closest to its limit, if the one that is open isn't one
        const l = T ? [...T.prestamos].filter((x) => x.deuda > 0n).sort((a, b) => deCuentas(a).caida - deCuentas(b).caida) : [];
        if (l.length && !(E.de && E.de.deuda) && vista === 'shield') await U.elegir(l[0].m.symbol);
        if (vista === 'shield') U.abrir('defender');
      } catch (e) { U.fallo(L.porque(e)); }
      pintar();
    },
    recibir: () => { if (!$('m-qr').hasChildNodes()) U.guion('qr.js').then(() => { $('m-qr').replaceChildren(U.qr(mia())); }).catch(() => {}); $('m-dir').textContent = mia(); },
  };

  // ----- painting
  function pintar() {
    if (!vista) return;
    for (const x of document.querySelectorAll('.m-suyo')) x.textContent = M.cartera.nombre;
    if (vista === 'wallet') pintarWallet();
    if (vista === 'lend') {
      pintarPuede(); pintarPrestamos(); pintarRejilla('m-acciones', (s) => verAccion(s), lasQuePrestan());
      $('m-acciones').nextElementSibling.replaceChildren(el('p', { class: 'm-nota' }, 'These are the shares that somebody lends against on Lista today. Many more can be bought in Swap.'));
    }
    if (vista === 'swap') { pintarCambio(); pintarRejilla('m-acciones2', (s) => { poner('a', s); window.scrollTo({ top: 0, behavior: 'smooth' }); }); }
    if (vista === 'monedas') pintarMonedas();
    if (vista === 'enviar') pintarEnvio();
    if (vista === 'accion') pintarAccion();
    if (vista === 'shield') pintarShield();
    if (vista === 'privado') $('m-privado-t').textContent = V() && V().hay() ? '' : 'Money that isn’t tied to you. It waits where nobody sees it, and pays your loan if its share falls too far.';
  }
  function pintarWallet() {
    const w = enWallet(), o = oculto(), l = enLista(), total = w + o + l;
    $('m-total').textContent = T ? usd(total) : '…';
    const parte = total > 0 ? Math.round((o / total) * 100) : 0;
    $('m-parte').style.width = `${parte}%`;
    $('m-oculto').textContent = `${parte}% hidden`;
    $('m-vista-t').textContent = `${100 - parte}% in sight`;
    $('m-c-wallet-v').textContent = T ? usd(w) : '…';
    $('m-c-lend-v').textContent = T ? usd(l) : '…';
    const hay = V() && V().hay();
    $('m-c-oculto-v').textContent = hay ? usd(o) : '';
    $('m-c-oculto-t').textContent = hay ? 'Nobody sees it, and it saves your loan' : 'Make your agent, and hide some money';
    $('m-c-oculto-i').replaceChildren(...(hay ? [montones(['USDC'])] : []));
    $('m-c-wallet-i').replaceChildren(...(tiene().length ? [montones(tiene())] : []));
    const p = T ? T.prestamos : [];
    $('m-c-lend-i').replaceChildren(...(p.length ? [montones(p.map((x) => x.m.symbol))] : []));
    const avisos = [];
    if (M.cartera.conPalabras && !M.cartera.apuntada) avisos.push(boton({ class: 'm-aviso' }, () => M.pedir('respaldo').catch(() => {}), svg('aviso'), el('span', {}, el('b', {}, 'Write your 12 words down'), el('small', {}, 'Without them, losing this phone is losing the wallet')), svg('sigue', 'm-sigue')));
    if (T && total < 1) avisos.push(boton({ class: 'm-aviso menta' }, () => ir('recibir'), svg('recibir'), el('span', {}, el('b', {}, 'Put some money in it'), el('small', {}, 'USDC or USDT on BNB Chain, and fifty cents of BNB for the fees')), svg('sigue', 'm-sigue')));
    $('m-avisos').replaceChildren(...avisos);
    actividad('m-hecho', 3);
  }
  function pintarMonedas() {
    $('m-monedas-v').textContent = T ? usd(enWallet()) : '…';
    const l = tiene();
    $('m-monedas-l').replaceChildren(...(l.length ? l.map((s) => boton({ class: 'm-moneda' }, () => (MONEDA[s] ? (poner('de', s), ir('swap')) : verAccion(s)), icono(s, 'g'), el('span', { class: 'm-medio' }, el('b', {}, nombre(s)), el('small', {}, `${cuanto(num(saldo(s)), s)} ${s}`)), el('span', { class: 'm-dcha' }, el('b', {}, usd(vale(s))), el('small', {}, precio(s) ? usd(precio(s)) : ''))))
      : [el('p', { class: 'm-vacia' }, T ? 'Nothing yet. Receive some USDC or USDT, and a little BNB for the fees.' : '…')]));
    actividad('m-monedas-h', 12);
  }
  /** What could be borrowed with the shares that are in the wallet: with room to spare, not up to Lista's limit. */
  function pintarPuede() {
    const caja2 = $('m-puede'), dan = lasQuePrestan(), l = T ? [...T.acciones.keys()].filter((s) => vale(s) >= 0.5 && dan.includes(s)) : [], lltv = (s) => Number((mercados().find((m) => m.symbol === s) || {}).lltv || 0) / 1e18;
    const puede = l.reduce((s, x) => s + vale(x) * lltv(x) * 0.8, 0);
    caja2.replaceChildren(...(puede >= 15 ? [el('p', {}, 'With your shares you can borrow'), el('output', {}, `${dos(puede)} USDC`), el('div', {}, montones(l), el('p', {}, 'without selling them, with room to spare'))]
      : [el('p', {}, 'Tokenized shares'), el('output', { class: 'm-frase' }, 'Borrow against them without selling them'), el('div', {}, montones(lasQuePrestan()), el('p', {}, 'Lista lends from 15 dollars, so start with some 25'))]));
  }
  /** How far a share can fall before the loan is liquidated, from red to mint. */
  function barraDe(c) {
    const donde = Math.max(3, Math.min(97, (c.caida / 45) * 100));
    return [el('div', { class: 'm-escala' }, (() => { const i = el('i', {}); i.style.left = `${donde}%`; return i; })()), el('p', { class: 'm-escala-t' }, el('span', {}, `Withstands a drop of ${c.caida.toFixed(1)}%`), el('b', { class: c.caida < 8 ? 'mal' : c.caida < 18 ? 'ojo' : '' }, c.caida < 8 ? 'Too close' : c.caida < 18 ? 'Keep an eye on it' : 'Looking good'))];
  }
  const vigilada = (x) => !!(V() && V().hay() && V().vigila && V().vigila(x.m.id));
  /** An agent with nothing hidden watches a loan and can't do anything for it. */
  function suEscudo(x) {
    const si = vigilada(x), vacio = si && oculto() < 1;
    return el('span', { class: `m-pastilla ${si && !vacio ? 'si' : ''}` }, svg('shield'), vacio ? 'Shield empty' : si ? 'Shield on' : 'No Shield');
  }
  function pintarPrestamos() {
    const l = T ? T.prestamos : [];
    $('m-prestamos').replaceChildren(...(l.length ? [titulo('Your loans'), ...l.map((x) => {
      const c = deCuentas(x), s = x.m.symbol;
      return boton({ class: 'm-carta m-fila m-prestamo' }, () => verAccion(s, c.deuda ? 'pedir' : 'cerrar'),
        el('span', { class: 'm-carta-in' }, icono(s, 'g'), el('span', { class: 'm-medio' }, el('b', {}, c.deuda ? `You owe ${dos(num(x.deuda))} ${x.m.loanSymbol}` : `${cto(c.colateral)} ${letras(s)}`),
          el('small', {}, c.deuda ? `${cto(c.colateral)} ${letras(s)} as collateral` : 'as collateral, no debt', c.deuda ? suEscudo(x) : null)), svg('sigue', 'm-sigue')),
        ...(c.deuda ? barraDe(c) : []));
    })] : []));
  }

  // the shares, each with its week
  const PRIMERAS = ['NVDAB', 'AAPLB', 'MSFTB', 'GOOGLB', 'AMZNB', 'METAB', 'TSLAB', 'SPCXB', 'CRCLB', 'SPYB', 'QQQB', 'GLDB'];
  let todas = false;
  const lugar = (s) => { const i = PRIMERAS.indexOf(s); return i < 0 ? (E.series.has(s) ? 50 : 99) : i; };
  /** Those that somebody lends against today: in Lend there are no others. */
  const lasQuePrestan = () => mercados().filter(U.presta).map((m) => m.symbol).sort((a, b) => lugar(a) - lugar(b));
  const lasAcciones = () => mercados().map((m) => m.symbol).sort((a, b) => lugar(a) - lugar(b) || nombre(a).localeCompare(nombre(b)));
  const valeAccion = (s) => precio(s) || (E.series.get(s) ? E.series.get(s).at(-1)[1] : 0);
  function pintarRejilla(en, alTocar, l = lasAcciones()) {
    const ve = todas ? l : l.filter((s) => lugar(s) < 99), caja2 = $(en), firma = JSON.stringify([ve, T ? 1 : 0, ve.map((s) => Math.round(valeAccion(s) * 100))]);
    if (caja2.dataset.firma === firma) return;
    caja2.dataset.firma = firma;
    caja2.replaceChildren(...(ve.length ? ve.map((s) => {
      const serie = E.series.get(s), x = cambio(serie);
      return boton({ class: 'm-carta m-accion', 'aria-label': `${nombre(s)}, ${usd(valeAccion(s))}` }, () => alTocar(s), el('span', { class: 'm-quien' }, icono(s), el('span', {}, el('b', {}, nombre(s)), el('small', {}, letras(s)))), linea(serie), el('span', { class: 'm-precio' }, el('b', {}, valeAccion(s) ? usd(valeAccion(s)) : '…'), x === null ? null : porciento(x)));
    }) : [el('p', { class: 'm-vacia' }, E.radar ? '…' : 'The list of shares did not load. Try again in a minute.')]));
    const mas = caja2.nextElementSibling, quedan = l.length - ve.length;
    mas.replaceChildren(...(quedan > 0 || todas ? [boton({ class: 'boton secundario' }, () => { todas = !todas; delete $('m-acciones2').dataset.firma; pintar(); }, todas ? 'Show fewer' : `Show ${quedan} more`)] : []));
  }

  // one share: its price and its week, over the dapp's forms
  function pintarAccion() {
    const c = vAccion.querySelector('h1'), s = viendo || (E.m && E.m.symbol), d = E.m && E.m.symbol === s ? E.de : null;
    if (!s) return;
    const serie = E.series.get(s), x = cambio(serie), p = (d && d.precio) || valeAccion(s), lim = d && d.deuda ? U.cuentas().limite : 0;
    c.replaceChildren(icono(s), nombre(s));
    const l = linea(serie, { w: 360, h: 110, limite: lim, clase: 'area grande' });
    $('m-valor').replaceChildren(el('output', {}, p ? usd(p) : '…'), el('p', {}, x === null ? null : porciento(x), el('span', {}, x === null ? s : `in 7 days · ${s}`)), l,
      ...('limite' in l.dataset ? [el('p', { class: 'm-limite' }, el('i', {}), `Your loan is liquidated at ${usd(lim)}. Everybody can see it`)] : []));
  }

  // Shield: how each loan is, and what there is to try
  function pintarShield() {
    const caja2 = $('m-shield-c'), l = T ? T.prestamos.filter((x) => x.deuda > 0n) : [], hay = l.length > 0;
    raiz.toggleAttribute('data-sinprestamo', !hay);
    const cual = E.m && E.m.symbol;
    caja2.replaceChildren(
      ...(hay ? [
        ...(l.length > 1 ? [el('div', { class: 'm-cuales' }, l.map((x) => { const b = boton({ class: 'm-cual' }, () => U.elegir(x.m.symbol).then(() => { U.abrir('defender'); pintar(); }).catch((e) => U.fallo(L.porque(e))), icono(x.m.symbol), nombre(x.m.symbol)); b.toggleAttribute('data-aqui', x.m.symbol === cual); return b; }))] : []),
        ...l.filter((x) => x.m.symbol === cual).slice(0, 1).map((x) => { const c = deCuentas(x); return el('div', { class: 'm-carta m-prestamo' }, el('span', { class: 'm-carta-in' }, icono(x.m.symbol, 'g'), el('span', { class: 'm-medio' }, el('b', {}, `You owe ${dos(num(x.deuda))} ${x.m.loanSymbol}`), el('small', {}, `on ${cto(c.colateral)} ${letras(x.m.symbol)}`, suEscudo(x)))), ...barraDe(c)); }),
      ] : [
        el('div', { class: 'm-carta m-puede m-escudo' }, svg('shield'), el('output', { class: 'm-frase' }, 'Everybody can see where a loan breaks. Nobody can see what defends it.'), el('p', {}, 'Your agent watches the loan day and night, from inside a sealed machine. If its share falls too far, it pays part of the debt with hidden money, and nothing is sold.')),
        boton({ class: 'm-carta m-fila' }, () => ir('lend'), fila('ambar', 'lend', 'Start your own', 'Buy a share, borrow against it, and put Shield behind', 'm-c-empieza')),
      ]));
    if ($('m-c-empieza-v')) $('m-c-empieza-v').textContent = '';
  }

  // ----- swapping any of them for any other
  const S = { de: 'USDC', a: 'NVDAB', cot: null, turno: 0, cuando: 0 };
  const elegible = (s) => !!token(s) && !(E.comprar === false && !MONEDA[s]);
  /** A token on one side of the swap. If it was on the other one, they change places. */
  function poner(lado, s) {
    const otro = lado === 'de' ? 'a' : 'de';
    if (S[otro] === s) S[otro] = S[lado];
    S[lado] = s;
    if (lado === 'de') $('m-da').value = '';
    S.cot = null;
    pintarCambio();
    alEscribirCambio();
  }
  function girar() { [S.de, S.a] = [S.a, S.de]; $('m-da').value = ''; S.cot = null; pintarCambio(); alEscribirCambio(); }
  /** What can be spent of it: of BNB, a little stays for the fees. */
  const gastable = (s) => { const x = saldo(s); return s === 'BNB' ? (x > U.GAS ? x - U.GAS : 0n) : x; };
  const abajo = (x, d) => { const [e, f = ''] = [x / 10n ** 18n, (x % 10n ** 18n).toString().padStart(18, '0').slice(0, d).replace(/0+$/, '')]; return f ? `${e}.${f}` : `${e}`; };
  const enCampo = (id) => { const x = L.atomico($(id).value.replace(/,(?=\d{3}\b)/g, '')); return x && x > 0n ? x : null; };
  const pastilla = (s, alTocar) => boton({ class: 'm-token', 'aria-label': `${nombre(s)}. Choose another one` }, alTocar, icono(s), el('b', {}, letras(s)), svg('abajo'));
  function pintarCambio() {
    const n = enCampo('m-da'), c = S.cot, hay = saldo(S.de);
    $('m-da-que').replaceChildren(pastilla(S.de, () => elegir('de')));
    $('m-toma-que').replaceChildren(pastilla(S.a, () => elegir('a')));
    $('m-da-v').textContent = n && precio(S.de) ? usd(num(n) * precio(S.de)) : '';
    $('m-da-s').replaceChildren(`Balance ${cuanto(num(hay), S.de)} `, ...(gastable(S.de) > 0n ? [boton({ class: 'enlace' }, () => { $('m-da').value = abajo(gastable(S.de), S.de === 'USDC' || S.de === 'USDT' ? 2 : 6); S.cot = null; pintarCambio(); alEscribirCambio(); }, 'Max')] : []));
    $('m-toma').textContent = c ? cuanto(num(c.sale), S.a) : '0';
    $('m-toma-v').textContent = c && precio(S.a) ? usd(num(c.sale) * precio(S.a)) : '';
    $('m-toma-s').textContent = `Balance ${cuanto(num(saldo(S.a)), S.a)}`;
    // over or under what Lista says that both are worth
    const peor = c && precio(S.de) && precio(S.a) ? (1 - (num(c.sale) * precio(S.a)) / (num(c.n) * precio(S.de))) * 100 : null;
    $('m-cambio-d').hidden = !c;
    if (c) $('m-cambio-d').replaceChildren(...[['Price', `1 ${letras(S.a)} = ${cuanto(num(c.n) / num(c.sale), S.de)} ${letras(S.de)}`], ['You get, at least', `${cuanto(num((c.sale * 995n) / 1000n), S.a)} ${letras(S.a)}`], ['Through', c.casa.nombre], ...(peor === null ? [] : [['Against Lista’s price', peor < 0.05 ? 'As good or better' : `${peor.toFixed(1)}% less`]])].map(([t, v], i) => el('div', { class: i === 3 && peor > 2 ? 'alta' : null }, el('dt', {}, t), el('dd', {}, v))));
    const t = $('m-cambio-t'), b = $('m-cambiar'), mal = !elegible(S.a) ? `Buying from here is closed right now.` : !n ? (hay > 0n ? '' : `You have no ${letras(S.de)}.`) : n > hay ? `You have ${cuanto(num(hay), S.de)} ${letras(S.de)}.` : S.sin ? `Nobody swaps that much for ${letras(S.a)} on Uniswap or PancakeSwap right now.` : saldo('BNB') - (S.de === 'BNB' ? n : 0n) < U.GAS / 5n ? 'The network’s fee is paid in BNB, and there is almost none. Fifty cents of it are plenty.' : '';
    t.textContent = mal || (n && !c ? 'Asking both exchanges…' : '');
    t.classList.toggle('alta', !!mal && !!n);
    b.textContent = n && !mal ? `Swap ${letras(S.de)} for ${letras(S.a)}` : 'Swap';
    b.disabled = !c || !!mal || E.ocupado;
    const venta = !MONEDA[S.a];
    $('m-cambio-l').hidden = !venta;
    if (venta) $('m-cambio-l').replaceChildren(`${S.a} is a bStock, a token backed by real ${nombre(S.a)} shares. You buy it from Uniswap or PancakeSwap, not from us. Its issuer doesn't offer it in some countries, among them the United States, the European Union, the United Kingdom, Australia and Japan, and it can freeze the tokens.`);
  }
  /** What the best exchange gives for that much. */
  async function cotizar(n, casa = null) {
    const l = L.caminosEntre({ de: token(S.de), a: token(S.a), n }).filter((x) => !casa || x.casa === casa), c = L.mejor(l, await K.varias(l));
    return c && { ...c, n };
  }
  let escribe = 0;
  function alEscribirCambio(ya = false) {
    clearTimeout(escribe);
    const turno = ++S.turno, n = enCampo('m-da');
    S.sin = false;
    if (!n || !K || !token(S.de) || !token(S.a)) return;
    escribe = setTimeout(async () => {
      try {
        const c = await cotizar(n);
        if (turno !== S.turno) return;
        S.cot = c; S.sin = !c; S.cuando = Date.now();
      } catch (e) { if (turno === S.turno) U.fallo(L.porque(e)); }
      if (vista === 'swap') pintarCambio();
    }, ya ? 0 : 350);
  }
  $('m-da').addEventListener('input', () => { S.cot = null; pintarCambio(); alEscribirCambio(); });
  $('m-f-cambio').addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = S.cot, n = c && c.n, { de, a } = S;
    if (!c || E.ocupado) return;
    document.activeElement.blur();
    try {
      await abrirMia();
      const nativoDe = de === 'BNB', nativo = a === 'BNB', que = `${cuanto(num(n), de)} ${letras(de)}`;
      const antes = nativoDe ? [] : await U.permitir(token(de), c.casa.router, n, `Let ${c.casa.nombre} take ${que}`);
      await U.firmar([...antes, { t: `Swap ${que} for ${letras(a)}`, tx: async () => {
        // the price is asked again just before, at the exchange that has leave to take it
        const x = await cotizar(n, c.casa);
        if (!x) throw new Error('Too little received');
        return L.cambiar({ casa: x.casa, r: x.r, n, minimo: (x.sale * 995n) / 1000n, quien: K.quien, hasta: Math.floor(Date.now() / 1000) + 600, valor: nativoDe ? n : 0n, nativo });
      } }], () => { $('m-da').value = ''; S.cot = null; });
    } catch (x) { U.fallo(L.porque(x)); }
    await refrescar(true);
  });
  /** Which token: the ones that there are first, then the currencies and the shares, all with their picture. */
  function elegir(lado) {
    const busca = el('input', { type: 'search', placeholder: 'Name or letters', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Look for a token' }), lista = el('div', { class: 'm-carta m-lista' });
    const hoja = el('div', { class: 'm-elegir', role: 'dialog', 'aria-label': 'Choose a token' }, el('header', { class: 'm-atras' }, el('span', { class: 'm-redondo vacio' }), el('h1', {}, lado === 'de' ? 'Pay with' : 'Get'), boton({ class: 'm-redondo', 'aria-label': 'Close' }, () => hoja.remove(), svg('cerrar'))), el('label', { class: 'm-busca' }, svg('buscar'), busca), lista);
    const ver = () => {
      const q = busca.value.trim().toLowerCase(), l = [...new Set([...tiene(), 'USDC', 'USDT', 'BNB', ...lasAcciones()])].filter((s) => (lado === 'de' ? true : elegible(s)) && (!q || nombre(s).toLowerCase().includes(q) || s.toLowerCase().includes(q)));
      lista.replaceChildren(...(l.length ? l.map((s) => { const b = boton({ class: 'm-moneda' }, () => { hoja.remove(); if (lado === 'envio') { queEnvio = s; $('m-envio').value = ''; pintarEnvio(); } else poner(lado, s); }, icono(s, 'g'), el('span', { class: 'm-medio' }, el('b', {}, nombre(s)), el('small', {}, letras(s))), el('span', { class: 'm-dcha' }, el('b', {}, saldo(s) > 0n ? cuanto(num(saldo(s)), s) : ''), el('small', {}, saldo(s) > 0n ? usd(vale(s)) : valeAccion(s) ? usd(MONEDA[s] ? precio(s) : valeAccion(s)) : ''))); return b; }) : [el('p', { class: 'm-vacia' }, 'Nothing with that name.')]));
      if (lado === 'envio') for (const [i, s] of l.entries()) if (saldo(s) === 0n && lista.children[i]) lista.children[i].hidden = true;
    };
    busca.addEventListener('input', ver);
    ver();
    document.body.append(hoja);
  }

  // ----- sending
  let queEnvio = '';
  function pintarEnvio() {
    const l = tiene();
    if (!queEnvio || !saldo(queEnvio)) queEnvio = l.find((s) => MONEDA[s]) || l[0] || 'USDC';
    const s = queEnvio, n = enCampo('m-envio'), a = $('m-a').value.trim(), hay = saldo(s);
    $('m-envio-que').replaceChildren(pastilla(s, () => elegir('envio')));
    $('m-envio-v').textContent = n && precio(s) ? usd(num(n) * precio(s)) : '';
    $('m-envio-s').replaceChildren(`Balance ${cuanto(num(hay), s)} `, ...(gastable(s) > 0n ? [boton({ class: 'enlace' }, () => { $('m-envio').value = abajo(gastable(s), 6); pintarEnvio(); }, 'Max')] : []));
    const bien = P.esDireccion(a) && !/^0x0{40}$/.test(a) && (/^0x([0-9a-f]{40}|[0-9A-F]{40})$/.test(a) || L.conMayusculas(a) === a), mal = !T ? '…' : !l.length ? 'There is nothing to send yet.' : n && n > hay ? `You have ${cuanto(num(hay), s)} ${letras(s)}.` : a && !bien ? 'That isn’t an address of BNB Chain, or it has a wrong letter.' : a && a.toLowerCase() === mia().toLowerCase() ? 'That is this same wallet.' : s !== 'BNB' && saldo('BNB') < U.GAS / 10n ? 'The network’s fee is paid in BNB, and there is almost none.' : '';
    $('m-envio-t').textContent = mal;
    $('m-envio-t').classList.toggle('alta', !!mal && !!T && !!l.length);
    $('m-b-enviar').textContent = n && bien && !mal ? `Send ${cuanto(num(n), s)} ${letras(s)}` : 'Send';
    $('m-b-enviar').disabled = !n || !bien || !!mal || E.ocupado;
  }
  for (const x of ['m-envio', 'm-a']) $(x).addEventListener('input', pintarEnvio);
  $('m-f-enviar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const s = queEnvio, n = enCampo('m-envio'), a = $('m-a').value.trim();
    if (!n || E.ocupado) return;
    document.activeElement.blur();
    try {
      await abrirMia();
      await U.firmar([{ t: `Send ${cuanto(num(n), s)} ${letras(s)} to ${corta(a)}`, tx: () => (s === 'BNB' ? { to: a, data: '0x', value: n } : { to: token(s), data: A.llamada('transfer(address,uint256)', a, n) }) }], () => { $('m-envio').value = $('m-a').value = ''; });
    } catch (x) { U.fallo(L.porque(x)); }
    await refrescar(true);
  });

  // ----- the keyboard: while it is there, the bar isn't. A touch out of what is being written, or hiding it, ends it
  const escribiendo = () => { const a = document.activeElement; return a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !/^(range|radio|checkbox)$/.test(a.type) ? a : null; };
  document.addEventListener('pointerdown', (e) => { const a = escribiendo(); if (a && !e.target.closest('input, textarea, label, button, a, select')) a.blur(); });
  M.cuando('teclado', (hay) => { const a = !hay && escribiendo(); if (a) a.blur(); });

  // ----- keeping it up to date
  let ultimo = 0;
  async function refrescar(ya = false) {
    if (!ya && Date.now() - ultimo < 4000) return;
    ultimo = Date.now();
    try { await leerTodo(); } catch (e) { if (!T) U.fallo('BNB Chain doesn’t answer. It is tried again by itself.'); }
    pintar();
  }
  setInterval(() => {
    if (document.hidden || E.ocupado || !vista) return;
    if (Date.now() - ultimo > 15_000) refrescar();
    // a price that has been on the screen for a while is asked again
    if (vista === 'swap' && S.cot && Date.now() - S.cuando > 15_000) alEscribirCambio(true);
  }, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refrescar(); });
  M.cuando('cartera', () => pintar());
  // the dapp paints its rooms each time that it reads something: what is over them goes along
  E.alPintar = () => { if (vista === 'accion' || vista === 'shield' || vista === 'wallet') pintar(); };

  M.lista.then(async () => {
    ir('wallet');
    await abrirMia().catch(() => {});
    refrescar(true).then(abrirAgente);
    const h = (/^#(wallet|lend|swap|shield|receive)$/.exec(location.hash) || [])[1];
    if (h) { history.replaceState(null, '', location.pathname); ir(h === 'receive' ? 'recibir' : h); }
  });
})();
