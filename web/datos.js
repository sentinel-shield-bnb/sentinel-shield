'use strict';
// Live data: datos/shield.json (every price and switch the watcher has recorded) and
// datos/defensa.json (every rescue). All values come from those files; nothing is sent anywhere.
(() => {
  const REFRESCO_MS = 60_000;
  const RETRASO_MS = 5 * 60_000;
  const PRIMERAS = 12;
  let ultimo = null;
  const abiertas = new Set(); // tables the visitor asked to see whole

  const $ = (id) => document.getElementById(id);

  // decimal text cut to 4 decimals for display (the exact value stays in the title)
  function cuatro(texto) {
    const [entero, frac = ''] = String(texto).split('.');
    const f = frac.slice(0, 4).replace(/0+$/, '');
    return entero + (f ? '.' + f : '');
  }

  function el(tag, attrs, ...hijos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else e.setAttribute(k, v);
    }
    for (const h of hijos.flat()) {
      if (h == null || h === false) continue;
      e.append(h instanceof Node ? h : String(h));
    }
    return e;
  }

  const SVG = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs) {
    const e = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    return e;
  }

  const fmtNY = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const fmtDia = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' });
  const horaNY = (ms) => fmtNY.format(new Date(ms)) + ' in New York';
  const diaNY = (ms) => fmtDia.format(new Date(ms));

  function hace(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return `${s} s ago`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 48) return `${h} h ago`;
    return `${Math.round(h / 24)} days ago`;
  }

  function precio(p) {
    if (p == null) return 'no price';
    const d = p >= 1 ? 2 : 4;
    return '$' + p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function pct(x) {
    if (x == null || !Number.isFinite(x)) return '';
    return (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(2) + '%';
  }

  const signo = (x) => (x > 0 ? 'sube' : x < 0 ? 'baja' : '');
  const corta = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const enlace = (a, texto) => el('a', { href: 'https://bscscan.com/address/' + a, target: '_blank', rel: 'noopener' }, texto);
  const enlaceTx = (h, texto) => el('a', { href: 'https://bscscan.com/tx/' + h, target: '_blank', rel: 'noopener' }, texto);

  /** The first rows of a table and, if there are more, a button that shows them all. */
  function filas(idTabla, todas, vacio) {
    const tabla = $(idTabla), pie = $(idTabla + '-mas');
    const cols = tabla.tHead.rows[0].cells.length;
    if (!todas.length) {
      tabla.tBodies[0].replaceChildren(el('tr', {}, el('td', { class: 'vacio', colspan: cols }, vacio)));
      pie.replaceChildren();
      return;
    }
    const entera = abiertas.has(idTabla) || todas.length <= PRIMERAS + 2;
    tabla.tBodies[0].replaceChildren(...(entera ? todas : todas.slice(0, PRIMERAS)));
    if (entera) return pie.replaceChildren();
    const b = el('button', { class: 'boton secundario', type: 'button' }, `Show all ${todas.length}`);
    b.addEventListener('click', () => { abiertas.add(idTabla); filas(idTabla, todas, vacio); });
    pie.replaceChildren(b);
  }

  // Price over the window; closed periods shaded. Each point [t, price, open] closes its slot.
  function chispa(serie, simbolo) {
    const W = 220, H = 46, P = 3;
    const svg = sv('svg', { class: 'chispa', viewBox: `0 0 ${W} ${H}`, role: 'img' });
    const conPrecio = serie.filter((p) => p[1] != null);
    if (serie.length < 2 || conPrecio.length < 2) {
      const t = sv('text', { x: 0, y: H / 2 + 4, class: 'txt' });
      t.textContent = 'collecting data';
      svg.append(t);
      return svg;
    }
    const t0 = serie[0][0], t1 = serie[serie.length - 1][0];
    const lo = Math.min(...conPrecio.map((p) => p[1]));
    const hi = Math.max(...conPrecio.map((p) => p[1]));
    const X = (t) => P + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * P);
    const Y = (v) => (hi === lo ? H / 2 : P + ((hi - v) / (hi - lo)) * (H - 2 * P));

    let i = 0;
    while (i < serie.length) {
      if (serie[i][2] === 0) {
        let j = i;
        while (j + 1 < serie.length && serie[j + 1][2] === 0) j++;
        const a = X(i > 0 ? serie[i - 1][0] : serie[i][0]);
        const b = X(serie[j][0]);
        svg.append(sv('rect', { x: a, y: 0, width: Math.max(2, b - a), height: H, class: 'cierre' }));
        i = j + 1;
      } else i++;
    }

    let d = '', pluma = false;
    for (const [t, v] of serie) {
      if (v == null) { pluma = false; continue; }
      d += `${pluma ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(v).toFixed(1)}`;
      pluma = true;
    }
    svg.append(sv('path', { d, class: 'linea' }));
    const titulo = sv('title', {});
    titulo.textContent = `${simbolo}: low ${precio(lo)}, high ${precio(hi)}; shaded where Lista had switched the stock off`;
    svg.append(titulo);
    return svg;
  }

  function pintarVivo(d) {
    const p = $('vivo');
    const t = d.watcher.lastSample;
    if (!t) {
      p.className = 'pill aviso';
      p.textContent = 'The watcher is starting';
    } else if (Date.now() - t > RETRASO_MS) {
      p.className = 'pill aviso';
      p.textContent = `The watcher is late: last read ${hace(t)}`;
    } else {
      p.className = 'pill ok';
      p.textContent = `Read from BNB Chain ${hace(t)}`;
    }
  }

  // New York's session, from NYSE's calendar (computed by the watcher), and Lista's switch
  function pintarEstado(d) {
    const w = d.wallStreet;
    const conEstado = d.stocks.filter((s) => s.open != null);
    const n = conEstado.filter((s) => s.open).length;
    const cerrado = d.global.open === false;
    $('bolsa').replaceChildren(...(w ? [
      el('span', { class: 'estado ' + (w.open ? 'abierta' : 'cerrada') }, w.open ? 'Open' : 'Closed'),
      el('span', { class: 'titulo' }, 'New York'),
      el('span', { class: 'det' }, `${w.open ? 'closes' : 'opens'} ${horaNY(w.nextChange)}${w.open ? '' : ". Shield's stricter off-hours rules apply"}`),
    ] : []));
    $('bolsa').hidden = !w;
    $('global').replaceChildren(
      el('span', { class: 'estado ' + (cerrado ? 'cerrada' : 'abierta') }, d.global.open == null ? 'Unknown' : cerrado ? 'Closed' : 'Open'),
      el('span', { class: 'titulo' }, "Lista's market switch"),
      el('span', { class: 'det' }, cerrado ? 'no liquidations, repayments still work' : `${n} of ${conEstado.length} stocks can be borrowed against and liquidated right now`),
    );
    $('global').hidden = false;
  }

  function pintarAcciones(d) {
    filas('acciones', d.stocks.map((s) => {
      const cambio = s.price != null && s.price24h ? (s.price / s.price24h - 1) * 100 : null;
      return el('tr', {},
        el('td', { class: 'simbolo' }, s.symbol, s.open === false ? el('span', { class: 'bajo' }, 'switched off') : '', el('span', { class: 'extra' }, enlace(s.token, corta(s.token)))),
        el('td', {}, chispa(s.series, s.symbol)),
        el('td', { class: 'num' }, precio(s.price), el('span', { class: 'bajo ' + signo(cambio) }, cambio == null ? '' : `${pct(cambio)} in 24 h`)),
      );
    }), 'No prices yet.');
  }

  // each stock's worst stretch with New York closed, and its latest one
  function pintarFuera(d) {
    const por = new Map();
    for (const x of d.offHours || []) {
      const a = por.get(x.symbol) || { peor: x, ultimo: x };
      if (x.lowPct < a.peor.lowPct) a.peor = x;
      if (x.closedAt > a.ultimo.closedAt) a.ultimo = x;
      por.set(x.symbol, a);
    }
    const orden = [...por.entries()].sort((a, b) => a[1].peor.lowPct - b[1].peor.lowPct);
    filas('fuera', orden.map(([simbolo, { peor, ultimo: u }]) => el('tr', {},
      el('td', { class: 'simbolo' }, simbolo),
      el('td', { class: 'num ' + signo(peor.lowPct), title: `from ${precio(peor.closePrice)} at the close` }, pct(peor.lowPct), el('span', { class: 'bajo' }, `after ${diaNY(peor.closedAt)}`)),
      peor.finished
        ? el('td', { class: 'num ' + signo(peor.openPct) }, pct(peor.openPct), el('span', { class: 'bajo' }, diaNY(peor.opensAt)))
        : el('td', { class: 'num tenue' }, 'not yet'),
      el('td', { class: 'num ' + signo(u.lowPct) }, pct(u.lowPct), el('span', { class: 'bajo' }, u.finished ? `after ${diaNY(u.closedAt)}` : 'going on now')),
    )), 'Nothing measured yet. A stretch appears here once the watcher has seen New York's regular session end.');
  }

  function pintarFuente(d) {
    const c = d.contracts, w = d.watcher;
    $('fuente').replaceChildren(
      `Read every ${w.intervalSec} s from BNB Smart Chain`,
      w.lastBlock ? `, block ${w.lastBlock.toLocaleString('en-US')}` : '',
      w.since ? `. ${w.samples.toLocaleString('en-US')} readings since ${diaNY(w.since)}` : '',
      '. Contracts: ', enlace(c.moolah, 'Moolah'), ', ', enlace(c.stockOracle, 'StockOracle'), ', ',
      enlace(c.marketSwitch, 'market switch'), ', ', enlace(c.priceOracle, 'price oracle'), '.',
    );
  }

  function pintarCambios(d) {
    const reales = d.changes.filter((c) => !c.first);
    // one row per minute and state: the market switch moves every stock with it
    const grupos = [];
    for (const c of reales) {
      const g = grupos.find((x) => x.open === c.open && Math.abs(x.t - c.t) < 60_000);
      if (g) g.scopes.push(c.scope);
      else grupos.push({ t: c.t, open: c.open, scopes: [c.scope] });
    }
    const quien = (g) => (g.scopes.includes('global') ? 'Every stock' : g.scopes.join(', '));
    $('sin-cambios').hidden = reales.length > 0;
    $('sin-cambios').textContent = `Lista has not switched a stock off since the watcher started${d.watcher.since ? ` on ${diaNY(d.watcher.since)}` : ''}.`;
    $('cambios').hidden = !reales.length;
    $('cambios').replaceChildren(...grupos.slice(0, 60).map((g) => el('li', {},
      el('span', { class: 't' }, horaNY(g.t)),
      el('span', { class: 'estado ' + (g.open ? 'abierta' : 'cerrada') }, g.open ? 'Opened' : 'Closed'),
      el('span', { class: 'q' }, quien(g)),
    )));
    $('cierres').hidden = !d.gaps.length;
    if (!d.gaps.length) return;
    filas('huecos', d.gaps.slice(0, 50).map((g) => el('tr', {},
      el('td', { class: 'simbolo' }, g.symbol),
      el('td', {}, diaNY(g.closedAt), el('span', { class: 'bajo' }, `reopened ${diaNY(g.reopenedAt)}`)),
      el('td', { class: 'num extra' }, precio(g.closePrice)),
      el('td', { class: 'num extra' }, precio(g.reopenPrice)),
      el('td', { class: 'num ' + signo(g.jumpPct) }, pct(g.jumpPct)),
    )), 'No closure measured yet.');
  }

  // ----- rescues: datos/defensa.json, written by the defense service. No reserve balances, no
  // unspent vaults, and no count of the loans it protects.
  function reglas(texto) {
    try {
      const r = JSON.parse(texto);
      return `drop ${r.caida}%, trigger ${r.disparo} and target ${r.objetivo} points under the limit`;
    } catch (e) {
      return '';
    }
  }

  function pintarDefensa(d) {
    $('modo-defensa').hidden = false;
    $('modo-defensa').replaceChildren(
      d.mode === 'live'
        ? 'The automatic defense is live: it pays on its own when a loan needs it.'
        : 'The automatic defense is in simulation right now: it computes and logs every minute, and does not pay.',
      ...(d.enclave ? [' It runs inside an attested enclave. ', el('a', { href: 'enclave.html' }, 'Check it')] : []),
    );
    filas('prestamos', [...(d.loans || [])].reverse().map((x) => {
      const r = x.lastRescue;
      return el('tr', {},
        el('td', { 'data-l': 'Loan', class: 'simbolo' }, el('span', {}, x.pair, el('span', { class: 'bajo' }, r ? diaNY(Date.parse(r.at)) : diaNY(Date.parse(x.revealedAt)), r && r.orderedBy ? (r.orderedBy === 'guest' ? ', launched by a guest' : ', by hand') : ''))),
        el('td', { 'data-l': 'Repaid' }, r ? `${cuatro(r.repaid)} ${r.asset || ''}` : ''),
        el('td', { 'data-l': 'Debt', title: r ? `${r.debtBefore} to ${r.debtAfter}` : '' }, r ? `${cuatro(r.debtBefore)} to ${cuatro(r.debtAfter)}` : ''),
        el('td', { 'data-l': 'Rules revealed' }, el('span', { class: 'reglas-r', title: x.strategy }, reglas(x.strategy))),
        el('td', { 'data-l': 'Proof' }, el('span', {}, el('a', { href: 'verificar.html#vault=' + x.vault }, 'Verify it'), ', ',
          enlaceTx((r && r.rescueTx) || x.revealTx, r && r.submission === 'private' ? 'rescue, sent privately' : 'rescue'),
          r && r.paymentTx ? [', ', enlaceTx(r.paymentTx, 'payment')] : '',
          r && r.prefunded && r.prefunded.paymentTx ? [', ', enlaceTx(r.prefunded.paymentTx, 'set aside ahead')] : '')),
      );
    }), 'No rescues published yet.');
  }

  async function cargarDefensa() {
    try {
      const r = await fetch('datos/defensa.json?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) pintarDefensa(await r.json());
    } catch (e) { /* no defense service: the section keeps its text */ }
  }

  function pintar(d) {
    pintarVivo(d);
    pintarEstado(d);
    pintarAcciones(d);
    pintarFuera(d);
    pintarFuente(d);
    pintarCambios(d);
  }

  async function cargar() {
    try {
      const r = await fetch('datos/shield.json?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      ultimo = await r.json();
      pintar(ultimo);
    } catch (e) {
      const p = $('vivo');
      p.className = 'pill mal';
      p.textContent = ultimo ? `No new data: showing what was read ${hace(ultimo.generatedAt)}` : 'The live data did not load. Reload the page in a minute';
    }
  }

  cargar();
  cargarDefensa();
  setInterval(cargar, REFRESCO_MS);
  setInterval(cargarDefensa, REFRESCO_MS);
  setInterval(() => { if (ultimo) pintarVivo(ultimo); }, 10_000);
})();
