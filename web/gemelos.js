// Two loans at the edge of Lista's limit, one with Shield behind it and one with nothing. What became of each comes from
// what the server writes down from BNB Chain (agente/src/gemelos.mjs); where they are now, this browser reads by itself.
// There is nothing to see until one of them gets to the edge, and then it stays.
(function () {
  'use strict';
  const s = document.getElementById('twins');
  if (!s) return;
  const P = window.shieldPrestamos, $ = (id) => document.getElementById(id), SVG = 'http://www.w3.org/2000/svg';
  const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
  const MERCADO = {
    id: '0x0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a', symbol: 'NVDAB', loanSymbol: 'USDC',
    loan: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', collateral: '0x02Fca66C1D1aFB4E2A7884261eB00F63598a7436',
    oracle: '0x526d09C604a17d98cB1F260A7774a239990DBDFb', irm: '0xFe7dAe87Ebb11a7BEB9F534BB23267992d9cDe7c', lltv: '750000000000000000', decLoan: 18, decCollateral: 18,
  };
  const MIN = 60_000, ANTES = 12 * MIN;
  const num = (x, d = 2) => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }), usd = (x) => `$${num(x)}`, pct = (x) => `${num(x, 1)}%`;
  const hora = (t, seg = false) => new Date(t).toISOString().slice(11, seg ? 19 : 16);
  const dia = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
  /** Ninety-six seconds, four minutes or three hours. */
  const tardo = (ms) => (ms < 150_000 ? `${Math.round(ms / 1000)} seconds` : ms < 100 * MIN ? `${Math.round(ms / MIN)} minutes` : `${Math.round(ms / 3_600_000)} hours`);
  const el = (n, a = {}, ...h) => { const e = document.createElement(n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); e.append(...h.filter((x) => x !== null && x !== undefined)); return e; };
  const enlace = (tx, t) => el('a', { href: `https://bscscan.com/tx/${tx}`, target: '_blank', rel: 'noopener' }, t);

  let j = null, ahora = null, vista = null;

  // ----- what happened
  /** The story, out of what was written down: from when it is told, who paid, and how the second one ended. */
  function contada() {
    const i = Object.fromEntries(j.columns.map((c, k) => [c, k])), L = j.market.lltv, de = (q) => j.events.filter((e) => e.who === q);
    const filos = [j.edge && j.edge.with, j.edge && j.edge.without].filter(Boolean);
    if (!filos.length || !j.points.length) return null;
    const empieza = Math.min(...filos) - ANTES;
    const todos = j.points.map((p) => ({ t: p[i.t], precio: p[i.price], con: p[i.withLtv], sin: p[i.withoutLtv], debeCon: p[i.withDebt], debeSin: p[i.withoutDebt], tieneCon: p[i.withShares], tieneSin: p[i.withoutShares] }));
    const cerca = (t) => todos.reduce((a, p) => (Math.abs(p.t - t) < Math.abs(a.t - t) ? p : a));
    const pagos = de('with').filter((e) => e.what === 'repaid' && e.by !== j.with && e.t >= empieza), primero = pagos[0];
    const antes = primero && de('with').filter((e) => e.what === 'borrowed' && e.t < primero.t).at(-1);
    const fin = de('without').filter((e) => e.what === 'liquidated').at(-1) || null, ultimo = todos.at(-1);
    return {
      L, todos, cerca, pagos, fin, ultimo, empieza, filo: j.edge,
      tras: antes && primero.t - antes.t < 10 * MIN ? primero.t - antes.t : null,
      pasado: !fin && ultimo.sin >= L ? (todos.slice(todos.findLastIndex((p) => p.sin < L) + 1)[0] || ultimo).t : null,
      devuelto: !fin && j.edge.without && !ultimo.debeSin,
      pasos: j.events.filter((e) => e.t >= empieza).sort((a, b) => a.t - b.t),
    };
  }

  /** One of the two cards: a word, what it means, and where it can be checked. */
  function tarjeta(id, { dice, marca = null, q, tx = null, ver = '' }) {
    const c = $(id);
    c.querySelector('.dice').textContent = dice;
    c.dataset.marca = marca || '';
    c.querySelector('.q').replaceChildren(...[q].flat());
    const m = c.querySelector('.masde');
    m.hidden = !tx;
    if (tx) m.replaceChildren(enlace(tx, ver));
  }
  function tarjetas(h) {
    const n = ahora || { con: h.ultimo.con, sin: h.ultimo.sin, precio: h.ultimo.precio, debeCon: h.ultimo.debeCon, debeSin: h.ultimo.debeSin, tieneCon: h.ultimo.tieneCon };
    const suma = h.pagos.reduce((a, e) => a + e.usdc, 0);
    if (h.pagos.length) tarjeta('g-con', { dice: h.pagos.length > 1 ? `Saved, ${h.pagos.length} times` : 'Saved', marca: 'si', q: `Shield paid ${num(suma)} USDC${h.tras && h.pagos.length === 1 ? `, ${tardo(h.tras)} later` : ''}. The loan is open, and no share was lost.`, tx: h.pagos.at(-1).tx, ver: 'See the payment' });
    else if (h.filo.with) tarjeta('g-con', { dice: 'At the edge', q: 'Shield has seen it, or is about to. It pays in a minute or two.' });
    else tarjeta('g-con', { dice: 'Not there yet', q: `It owes ${pct(n.con)} of what its shares are worth.` });
    if (h.fin) {
      const vale = h.fin.shares * h.cerca(h.fin.t).precio;
      tarjeta('g-sin', { dice: 'Liquidated', marca: 'no', q: `Somebody paid its ${num(h.fin.usdc)} USDC, and Lista gave them ${usd(vale)} of its shares.`, tx: h.fin.tx, ver: 'See it happen' });
    } else if (h.devuelto) tarjeta('g-sin', { dice: 'Paid back', q: 'The price never got there, and we paid it back ourselves.' });
    else if (h.pasado || n.sin >= h.L) tarjeta('g-sin', { dice: 'Over the limit', marca: 'no', q: `Since ${hora(h.pasado || h.ultimo.t)} UTC, Lista lets its shares be taken. Nobody has come yet.` });
    else if (h.filo.without) tarjeta('g-sin', { dice: 'At the edge', q: `If NVIDIA falls ${num((1 - n.sin / h.L) * 100)}%, to ${usd((n.precio * n.sin) / h.L)}, its shares can be taken.` });
    else tarjeta('g-sin', { dice: 'Not there yet', q: n.debeSin ? `It owes ${pct(n.sin)} of what its shares are worth.` : 'It has borrowed nothing yet.' });
  }

  /** One step of the story, as a sentence under the name of the loan that it was done to. */
  function frase(e, h) {
    const mio = e.who === 'with', a = h.cerca(e.t + 15_000), queda = `It owes ${pct(mio ? a.con : a.sin)} of what its shares are worth.`;
    if (e.what === 'borrowed') return `We borrowed ${num(e.usdc)} USDC. ${queda}`;
    if (e.what === 'repaid') return mio && e.by !== j.with ? `Its agent paid ${num(e.usdc)} USDC, from a balance that nobody can see. ${queda}` : `We paid back ${num(e.usdc)} USDC.`;
    if (e.what === 'liquidated') return `A liquidator paid its ${num(e.usdc)} USDC and took ${num(e.shares, 4)} of its shares.`;
    return e.what === 'added' ? `We locked ${num(e.shares, 4)} shares in it.` : `We took ${num(e.shares, 4)} shares out of it.`;
  }

  // ----- the line of each
  const nodo = (n, a, t) => { const e = document.createElementNS(SVG, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (t !== undefined) e.textContent = t; return e; };
  const PASOS_T = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440].map((x) => x * MIN);
  function dibujar(h) {
    const g = $('g-svg'), W = Math.round(g.parentNode.clientWidth), H = W < 560 ? 262 : 320, m = { t: 22, r: 12, b: 30, l: 42 };
    if (!W) return;
    const hasta = j.over ? Math.min(h.ultimo.t, j.over + Math.max(8 * MIN, (j.over - h.empieza) * 0.08)) : Math.max(h.ultimo.t, h.empieza + ANTES + 8 * MIN);
    const ps = h.todos.filter((p, i) => p.t <= hasta && (p.t >= h.empieza || (h.todos[i + 1] && h.todos[i + 1].t > h.empieza))).map((p) => ({ ...p, t: Math.max(p.t, h.empieza) }));
    // the second loan is drawn from when it owes something until it is over
    const con = ps.filter((p) => p.debeCon), sin = ps.filter((p) => p.debeSin && (!h.fin || p.t <= h.fin.t));
    if (h.fin && sin.length) sin.push({ ...sin.at(-1), t: h.fin.t });
    const ys = [...con.map((p) => p.con), ...sin.map((p) => p.sin)], lo = Math.max(0, Math.floor((Math.min(...ys, h.L - 15) - 3) / 5) * 5), hi = Math.max(h.L + 3, Math.max(...ys) + 1.5);
    const x = (t) => m.l + ((t - h.empieza) / (hasta - h.empieza)) * (W - m.l - m.r), y = (v) => m.t + ((hi - v) / (hi - lo)) * (H - m.t - m.b), f = (v) => v.toFixed(1);
    g.setAttribute('viewBox', `0 0 ${W} ${H}`); g.setAttribute('height', H);
    const c = [];
    for (let v = Math.ceil(lo / 10) * 10; v < h.L - 2; v += 10) c.push(nodo('line', { class: 'g-red', x1: m.l, x2: W - m.r, y1: f(y(v)), y2: f(y(v)) }), nodo('text', { class: 'g-eje', x: m.l - 8, y: f(y(v) + 4), 'text-anchor': 'end' }, `${v}%`));
    const paso = PASOS_T.find((p) => (hasta - h.empieza) / p <= (W < 560 ? 3.6 : 7)) || 1440 * MIN;
    for (let t = Math.ceil(h.empieza / paso) * paso, n = 0; t <= hasta; t += paso) { const px = x(t); if (px > W - 26) break; c.push(nodo('line', { class: 'g-red', x1: f(px), x2: f(px), y1: H - m.b, y2: H - m.b + 5 }), nodo('text', { class: 'g-eje', x: f(px), y: H - 8, 'text-anchor': px < 60 ? 'start' : 'middle' }, `${hora(t)}${n++ ? '' : ' UTC'}`)); }
    c.push(nodo('line', { class: 'g-limite', x1: m.l, x2: W - m.r, y1: f(y(h.L)), y2: f(y(h.L)) }), nodo('text', { class: 'g-rotulo', x: m.l + 4, y: f(y(h.L) - 8) }, `Lista's limit, ${h.L}%`));
    const linea = (l, k, clase) => l.length && c.push(nodo('path', { class: clase, d: l.map((p, i) => `${i ? 'L' : 'M'}${f(x(p.t))} ${f(y(p[k]))}`).join('') }));
    linea(sin, 'sin', 'g-sin'); linea(con, 'con', 'g-con');
    // each line says whose it is where there is room for it, and what happened to it
    const pie = (p, k, t, { dx = 0, dy = 0, a = 'start', clase = 'g-nombre' } = {}) => c.push(nodo('text', { class: clase, x: f(Math.min(W - m.r, Math.max(m.l + 2, x(p.t) + dx))), y: f(y(p[k]) + dy), 'text-anchor': a }, t));
    const pago = h.pagos[0];
    if (pago) { const tras = con.find((p) => p.t >= pago.t) || con.at(-1); c.push(nodo('circle', { class: 'g-punto con', cx: f(x(tras.t)), cy: f(y(tras.con)), r: 5 })); }
    const juntos = con.length && sin.length && !h.fin && Math.abs(y(con.at(-1).con) - y(sin.at(-1).sin)) < 26;
    if (juntos) pie(con[0], 'con', 'With Shield', { dx: 6, dy: -12 });
    else if (con.length) pie(con.at(-1), 'con', 'With Shield', { dy: y(con.at(-1).con) < H - m.b - 34 ? 22 : -12, a: 'end' });
    if (h.fin && sin.length) {
      const p = sin.at(-1), px = x(p.t), py = y(p.sin), r = 6;
      c.push(nodo('path', { class: 'g-aspa', d: `M${f(px - r)} ${f(py - r)}L${f(px + r)} ${f(py + r)}M${f(px + r)} ${f(py - r)}L${f(px - r)} ${f(py + r)}` }));
      pie(p, 'sin', 'With nothing: liquidated', { dx: 8, dy: 26, a: px > W * 0.55 ? 'end' : 'start' });
    } else if (sin.length) pie(sin.at(-1), 'sin', 'With nothing', { dy: 22, a: 'end' });
    const guia = nodo('line', { class: 'g-guia', y1: m.t, y2: H - m.b, visibility: 'hidden' });
    g.replaceChildren(...c, guia);
    vista = { ps, x, guia, W, h, x0: m.l, x1: W - m.r, desde: h.empieza, hasta };
    g.setAttribute('aria-label', resumen(h));
  }
  function resumen(h) {
    const alto = (k) => pct(Math.max(...h.todos.filter((p) => p.t >= h.empieza).map((p) => p[k])));
    return [`What each loan owes, as a part of what its shares are worth, on ${dia(h.empieza + ANTES)}. Lista's limit is ${h.L}%.`, `The one with Shield got to ${alto('con')}${h.pagos.length ? ` and came down to ${pct(h.ultimo.con)} when Shield paid` : ''}.`, h.filo.without ? `The one with nothing got to ${alto('sin')}${h.fin ? ` and was liquidated at ${hora(h.fin.t)} UTC` : ''}.` : ''].join(' ').trim();
  }
  /** What the finger or the mouse is over. */
  function senala(e) {
    const g = $('g-svg'), q = $('g-aqui'), v = vista;
    if (!v) return;
    if (e.type === 'pointerleave' && e.pointerType === 'touch') return;
    const r = g.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * v.W;
    if (e.type === 'pointerleave' || px < v.x0 - 6 || px > v.x1 + 6) { v.guia.setAttribute('visibility', 'hidden'); q.hidden = true; return; }
    const p = v.ps.reduce((a, b) => (Math.abs(v.x(b.t) - px) < Math.abs(v.x(a.t) - px) ? b : a)), en = v.x(p.t), vivo = p.debeSin && (!v.h.fin || p.t < v.h.fin.t);
    v.guia.setAttribute('x1', en); v.guia.setAttribute('x2', en); v.guia.setAttribute('visibility', 'visible');
    q.replaceChildren(el('b', {}, `${hora(p.t)} UTC`), el('span', {}, `NVIDIA at ${usd(p.precio)}`), el('span', { class: 'con' }, `With Shield ${pct(p.con)}`), el('span', { class: 'sin' }, vivo ? `With nothing ${pct(p.sin)}` : v.h.fin && p.t >= v.h.fin.t ? 'With nothing: liquidated' : 'With nothing: no debt yet'));
    q.hidden = false;
    const ancho = q.offsetWidth, cabe = r.width - ancho;
    q.style.left = `${Math.max(0, Math.min(cabe, (en / v.W) * r.width + (en > v.W / 2 ? -ancho - 12 : 12)))}px`;
  }

  // ----- all of it
  function pintar() {
    const h = j && contada();
    s.hidden = !h;
    if (!h) return;
    const acabo = !!h.fin;
    $('g-t').textContent = acabo ? 'Two loans went to the edge. One had a Shield.' : 'Two loans at the edge. One has a Shield.';
    $('g-intro').textContent = `Both are ours, against the same share and under the same limit. ${acabo ? `On ${dia(h.empieza + ANTES)} we` : 'We'} took them as far as Lista allows, on purpose. ${acabo ? 'What came next was not up to us.' : 'From there, any dip lets the shares be taken.'}`;
    tarjetas(h); dibujar(h);
    $('g-pasos').replaceChildren(...h.pasos.map((e) => el('li', {}, el('time', { datetime: new Date(e.t).toISOString() }, `${hora(e.t, true)} UTC`), el('p', {}, el('b', {}, e.who === 'with' ? 'With Shield. ' : 'With nothing. '), frase(e, h), ' ', enlace(e.tx, 'See it')))));
    const ver = (q, t) => el('a', { href: `https://bscscan.com/address/${q}#tokentxns`, target: '_blank', rel: 'noopener' }, t);
    $('g-quien').replaceChildren('Anyone can follow both on BNB Chain: ', ver(j.with, 'the one with Shield'), ' and ', ver(j.without, 'the one with nothing'), '.');
  }

  async function pedir(params) {
    let ultimo;
    for (const url of RPCS) {
      try {
        const r = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params }) })).json();
        if (r.result) return r.result;
        ultimo = new Error((r.error && r.error.message) || 'no answer');
      } catch (e) { ultimo = e; }
    }
    throw ultimo;
  }
  /** Where both are at this moment, asked by this browser. */
  async function leer() {
    const uno = async (quien) => { const [x] = await P.leer({ quien, mercados: [MERCADO], pedir }); return x ? { debe: (Number(x.deuda) / 1e18) * (x.estado.usdPrestado || 1), tiene: Number(x.colateral) / 1e18, precio: x.estado.usdColateral } : { debe: 0, tiene: 0, precio: 0 }; };
    const [a, b] = await Promise.all([uno(j.with), uno(j.without)]), precio = a.precio || b.precio, ltv = (x) => (x.tiene && precio ? (x.debe / (x.tiene * precio)) * 100 : 0);
    ahora = precio ? { con: ltv(a), sin: ltv(b), precio, debeCon: a.debe, debeSin: b.debe, tieneCon: a.tiene } : null;
  }

  async function mirar() {
    try {
      const r = await fetch('datos/gemelos.json', { cache: 'no-store' });
      if (!r.ok) return false;
      const d = await r.json();
      if (d.format !== 1 || !Array.isArray(d.points) || !Array.isArray(d.events)) return false;
      j = d;
    } catch (e) { return !!j; }
    pintar();
    if (!s.hidden && !j.over) { await leer().catch(() => {}); pintar(); }
    return !j.over;
  }
  const g = $('g-svg');
  for (const e of ['pointermove', 'pointerdown', 'pointerleave']) g.addEventListener(e, senala);
  document.addEventListener('pointerdown', (e) => { if (!g.contains(e.target) && vista) { vista.guia.setAttribute('visibility', 'hidden'); $('g-aqui').hidden = true; } });
  let ancho = 0;
  new ResizeObserver(() => { const w = g.parentNode.clientWidth; if (j && !s.hidden && w !== ancho) { ancho = w; $('g-aqui').hidden = true; dibujar(contada()); } }).observe(g.parentNode);
  // a link can lead to it before there is anything to see
  const llegar = () => { if (!s.hidden && location.hash === '#twins') s.scrollIntoView(); };
  (async function seguir(primera) { const sigue = await mirar(); if (primera === true) llegar(); if (sigue) setTimeout(seguir, document.hidden ? 60_000 : 20_000); })(true);
})();
