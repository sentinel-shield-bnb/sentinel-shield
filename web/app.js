'use strict';
// Shield: renders datos/shield.json, written every minute from what the watcher recorded.
// All values come from that file; nothing is sent anywhere.
(() => {
  const DATOS = 'datos/shield.json';
  const REFRESCO_MS = 60_000;
  const RETRASO_MS = 5 * 60_000;
  let ultimo = null;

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
  const fmtUTC = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const horaNY = (ms) => fmtNY.format(new Date(ms)) + ' ET';
  const horaUTC = (ms) => fmtUTC.format(new Date(ms)) + ' UTC';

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
    if (p == null) return '—';
    const d = p >= 1 ? 2 : 4;
    return '$' + p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function pct(x) {
    if (x == null || !Number.isFinite(x)) return '—';
    return (x > 0 ? '+' : '') + x.toFixed(2) + '%';
  }

  const signo = (x) => (x > 0 ? 'sube' : x < 0 ? 'baja' : '');
  const corta = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const enlace = (a, texto) => el('a', { href: 'https://bscscan.com/address/' + a, target: '_blank', rel: 'noopener' }, texto);

  // Price over the window; closed periods shaded. Each point [t, price, open] closes its 10-minute slot.
  function chispa(serie, simbolo) {
    const W = 220, H = 46, P = 3;
    const svg = sv('svg', { class: 'chispa', viewBox: `0 0 ${W} ${H}`, role: 'img' });
    const conPrecio = serie.filter((p) => p[1] != null);
    if (serie.length < 2 || conPrecio.length < 2) {
      const t = sv('text', { x: 0, y: H / 2 + 4, class: 'txt' });
      t.textContent = 'collecting data…';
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
    titulo.textContent = `${simbolo}: low ${precio(lo)}, high ${precio(hi)}; shaded = market closed`;
    svg.append(titulo);
    return svg;
  }

  function pintarVivo(d) {
    const p = $('vivo');
    const t = d.watcher.lastSample;
    if (!t) {
      p.className = 'pill aviso';
      p.textContent = 'Watcher starting…';
    } else if (Date.now() - t > RETRASO_MS) {
      p.className = 'pill aviso';
      p.textContent = `Watcher delayed · last sample ${hace(t)}`;
    } else {
      p.className = 'pill ok';
      p.textContent = `Live on BNB Smart Chain · updated ${hace(t)}`;
    }
  }

  function pintarGlobal(d) {
    const g = $('global');
    const abierto = d.global.open;
    const conEstado = d.stocks.filter((s) => s.open != null);
    const abiertas = conEstado.filter((s) => s.open).length;
    g.replaceChildren(
      el('span', { class: 'estado ' + (abierto === false ? 'cerrada' : 'abierta') }, abierto == null ? 'UNKNOWN' : abierto ? 'OPEN' : 'CLOSED'),
      el('span', { class: 'titulo' }, abierto === false ? "Lista's switch closed: liquidations frozen, repayments still work" : "Lista's switch open: liquidations possible"),
      el('span', { class: 'det' }, `${abiertas} of ${conEstado.length} stocks open`),
    );
  }

  // New York's session, from NYSE's calendar (computed by the watcher)
  function pintarBolsa(d) {
    const b = $('bolsa');
    const w = d.wallStreet;
    if (!w) { b.hidden = true; return; }
    b.hidden = false;
    b.replaceChildren(
      el('span', { class: 'estado ' + (w.open ? 'abierta' : 'cerrada') }, w.open ? 'NYSE OPEN' : 'NYSE CLOSED'),
      el('span', { class: 'titulo' }, w.open ? 'New York is trading: prices follow the session' : "New York is closed: off-hours prices, Shield's stricter rules apply"),
      el('span', { class: 'det' }, (w.open ? 'Closes ' : 'Opens ') + horaNY(w.nextChange)),
    );
  }

  function pintarFuera(d) {
    const tb = $('fuera').tBodies[0];
    const v = d.offHours || [];
    if (!v.length) {
      tb.replaceChildren(el('tr', {}, el('td', { class: 'vacio', colspan: 7 }, 'Nothing measured yet. A stretch appears here once the watcher has seen New York close.')));
      return;
    }
    tb.replaceChildren(...v.slice(0, 60).map((x) => el('tr', {},
      el('td', { class: 'simbolo' }, x.symbol),
      el('td', {}, horaNY(x.closedAt)),
      el('td', {}, horaNY(x.opensAt)),
      el('td', { class: 'num' }, precio(x.closePrice)),
      el('td', { class: 'num ' + signo(x.lowPct) }, pct(x.lowPct)),
      el('td', { class: 'num ' + signo(x.highPct) }, pct(x.highPct)),
      x.finished
        ? el('td', { class: 'num ' + signo(x.openPct), title: `Jump at the open, from the last off-hours price: ${pct(x.jumpAtOpenPct)}` }, pct(x.openPct))
        : el('td', { class: 'num tenue' }, `now ${pct(x.lastPct)}`),
    )));
  }

  function pintarAcciones(d) {
    const tb = $('acciones').tBodies[0];
    if (!d.stocks.length) {
      tb.replaceChildren(el('tr', {}, el('td', { class: 'vacio', colspan: 5 }, 'No data yet.')));
      return;
    }
    tb.replaceChildren(...d.stocks.map((s) => {
      const cambio = s.price != null && s.price24h ? (s.price / s.price24h - 1) * 100 : null;
      return el('tr', {},
        el('td', { class: 'simbolo' }, s.symbol, enlace(s.token, corta(s.token))),
        el('td', {}, el('span', { class: 'estado ' + (s.open ? 'abierta' : 'cerrada') }, s.open == null ? '—' : s.open ? 'Open' : 'Closed')),
        el('td', { class: 'num' }, precio(s.price)),
        el('td', { class: 'num ' + signo(cambio) }, pct(cambio)),
        el('td', {}, chispa(s.series, s.symbol)),
      );
    }));
  }

  function pintarFuente(d) {
    const c = d.contracts, w = d.watcher;
    $('fuente').replaceChildren(
      `Read every ${w.intervalSec} s from BNB Smart Chain mainnet`,
      w.lastBlock ? ` · block ${w.lastBlock.toLocaleString('en-US')}` : '',
      w.since ? ` · ${w.samples.toLocaleString('en-US')} data points since ${horaUTC(w.since)}` : '',
      ' · contracts: ', enlace(c.moolah, 'Moolah'), ', ', enlace(c.stockOracle, 'StockOracle'), ', ',
      enlace(c.marketSwitch, 'market switch'), ', ', enlace(c.priceOracle, 'price oracle'), ' · ',
      el('span', { class: 'leyenda' }, el('i'), 'market closed'),
    );
  }

  function pintarCambios(d) {
    const reales = d.changes.filter((c) => !c.first);
    const inicio = d.changes.filter((c) => c.first);
    // one row per minute and state: the market switch moves every stock with it
    const grupos = [];
    for (const c of reales) {
      const g = grupos.find((x) => x.open === c.open && Math.abs(x.t - c.t) < 60_000);
      if (g) g.scopes.push(c.scope);
      else grupos.push({ t: c.t, open: c.open, scopes: [c.scope] });
    }
    const quien = (g) => (g.scopes.includes('global') ? 'Market switch · all stocks' : g.scopes.join(', '));
    const filas = grupos.slice(0, 60).map((g) => el('li', {},
      el('span', { class: 't' }, horaNY(g.t)),
      el('span', { class: 'estado ' + (g.open ? 'abierta' : 'cerrada') }, g.open ? 'Opened' : 'Closed'),
      el('span', { class: 'q' }, quien(g)),
    ));
    if (!reales.length) filas.push(el('li', { class: 'vacio' }, 'No open or close seen yet since the watcher started.'));
    if (inicio.length) {
      const t = Math.min(...inicio.map((c) => c.t));
      const abiertas = inicio.filter((c) => c.open).length;
      filas.push(el('li', {},
        el('span', { class: 't' }, horaNY(t)),
        el('span', { class: 'q' }, 'Watch started'),
        el('span', { class: 'det' }, abiertas === inicio.length ? 'market switch and every stock open' : `${abiertas} of ${inicio.length} open`),
      ));
    }
    $('cambios').replaceChildren(...filas);
  }

  function pintarHuecos(d) {
    const tb = $('huecos').tBodies[0];
    if (!d.gaps.length) {
      tb.replaceChildren(el('tr', {}, el('td', { class: 'vacio', colspan: 7 }, 'No full closure measured yet. Gaps appear here after the first close and reopen.')));
      return;
    }
    tb.replaceChildren(...d.gaps.slice(0, 50).map((g) => el('tr', {},
      el('td', { class: 'simbolo' }, g.symbol),
      el('td', {}, horaNY(g.closedAt)),
      el('td', {}, horaNY(g.reopenedAt)),
      el('td', { class: 'num' }, precio(g.closePrice)),
      el('td', { class: 'num' }, precio(g.lastClosedPrice)),
      el('td', { class: 'num' }, precio(g.reopenPrice)),
      el('td', { class: 'num ' + signo(g.jumpPct) }, pct(g.jumpPct)),
    )));
  }

  // Defense: datos/defensa.json, written by the defense service. No reserve balances.
  const enlaceTx = (h, texto) => el('a', { href: 'https://bscscan.com/tx/' + h, target: '_blank', rel: 'noopener' }, texto);
  // the sealed rules, briefly: points below the LLTV and the drop assumed while the stock is closed
  function reglas(texto) {
    try {
      const r = JSON.parse(texto);
      return `trigger LLTV−${r.disparo} · target LLTV−${r.objetivo} · drop ${r.caida} %`;
    } catch (e) {
      return 'rules';
    }
  }

  function pintarDefensa(d) {
    const tb = $('prestamos').tBodies[0];
    const m = $('modo-defensa');
    m.hidden = false;
    m.textContent = d.mode === 'live' ? 'Automatic defense: live' : 'Automatic defense: simulation (computes and logs, does not pay yet)';
    const n = d.sealedLoans || 0;
    $('sellados').textContent = n === 0 ? 'No loans protected by sealed vaults right now.'
      : `${n} loan${n === 1 ? '' : 's'} protected by sealed vaults. Which ones is never published: after a rescue, a loan moves to a new sealed vault.`;
    if (!d.loans || !d.loans.length) {
      tb.replaceChildren(el('tr', {}, el('td', { class: 'vacio', colspan: 6 }, 'No rescues yet.')));
      return;
    }
    tb.replaceChildren(...d.loans.map((x) => {
      const r = x.lastRescue;
      return el('tr', {},
        el('td', {}, el('span', { class: 'simbolo' }, x.pair), ' ', enlace(x.vault, 'vault ' + corta(x.vault)), x.spent ? el('span', { class: 'gastado' }, 'spent: the loan moved on') : ''),
        el('td', {}, r ? hace(Date.parse(r.at)) : hace(Date.parse(x.revealedAt))),
        el('td', { class: 'num' }, r ? cuatro(r.repaid) + ' ' + (r.asset || '') : '-'),
        el('td', { class: 'num', title: r ? r.debtBefore + ' → ' + r.debtAfter : '' }, r ? cuatro(r.debtBefore) + ' → ' + cuatro(r.debtAfter) : '-'),
        el('td', {}, el('code', { title: 'nonce ' + x.nonce }, 'seal ' + corta(x.seal)), el('br', {}), el('span', { class: 'reglas', title: x.strategy }, reglas(x.strategy))),
        el('td', {}, el('a', { href: 'verificar.html#vault=' + x.vault }, 'verify'), ' · ', r && r.rescueTx ? enlaceTx(r.rescueTx, r.submission === 'private' ? 'rescue (sent privately)' : 'rescue') : enlaceTx(x.revealTx, 'rescue'), r && r.paymentTx ? [' · ', enlaceTx(r.paymentTx, 'payment')] : '', r && r.prefunded && r.prefunded.paymentTx ? [' · ', enlaceTx(r.prefunded.paymentTx, 'set aside ahead')] : ''),
      );
    }));
  }

  async function cargarDefensa() {
    try {
      const r = await fetch('datos/defensa.json?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) pintarDefensa(await r.json());
    } catch (e) { /* sin servicio de defensa: la seccion se queda como esta */ }
  }

  function pintar(d) {
    pintarVivo(d);
    pintarBolsa(d);
    pintarGlobal(d);
    pintarAcciones(d);
    pintarFuera(d);
    pintarFuente(d);
    pintarCambios(d);
    pintarHuecos(d);
    $('version').textContent = 'v' + d.version;
  }

  async function cargar() {
    try {
      const r = await fetch(DATOS + '?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      ultimo = await r.json();
      pintar(ultimo);
    } catch (e) {
      const p = $('vivo');
      p.className = 'pill mal';
      p.textContent = ultimo ? `Live data unavailable · showing ${hace(ultimo.generatedAt)}` : 'Live data unavailable right now';
    }
  }

  cargar();
  cargarDefensa();
  setInterval(cargar, REFRESCO_MS);
  setInterval(cargarDefensa, REFRESCO_MS);
  setInterval(() => { if (ultimo) pintarVivo(ultimo); }, 10_000);
})();
