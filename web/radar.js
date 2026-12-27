// The Lista radar, on «Prices»: every loan against a stock, in totals, as Shield's watcher reads them from the
// chain (datos/radar.json). Never an address.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  function el(tag, attrs, ...hijos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      // through CSSOM: the site's Content-Security-Policy blocks style attributes, not this
      else if (k === 'style') for (const [p, x] of Object.entries(v)) e.style.setProperty(p, x);
      else e.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) {
      if (h == null || h === false) continue;
      e.append(h instanceof Node ? h : String(h));
    }
    return e;
  }
  const corta = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '-');
  const enlaceTx = (h, t) => el('a', { href: 'https://bscscan.com/tx/' + h, target: '_blank', rel: 'noopener' }, t || corta(h));
  const pct = (x, d = 1) => (x == null || !Number.isFinite(Number(x)) ? '-' : Number(x).toFixed(d) + '%');
  const uno = (n, palabra) => `${Number(n || 0).toLocaleString('en-US')} ${palabra}${Number(n) === 1 ? '' : 's'}`;
  const usd = (x) => {
    const n = Number(x || 0);
    if (n >= 1e6) return '$' + (n / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'M';
    if (n >= 1e4) return '$' + Math.round(n).toLocaleString('en-US');
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  const fecha = (ms) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '-');
  const dia = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(ms));
  function hace(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 90) return s + ' s ago';
    if (s < 5400) return Math.round(s / 60) + ' min ago';
    return Math.round(s / 3600) + ' h ago';
  }

  let radar = null;
  let shield = null;

  // ----- the radar
  const marca = (s) => el('span', { class: 'con-icono' }, window.shieldAccion(s), s);
  const cifra = (nombre, valor, detalle, clase) => el('li', {}, el('span', {}, nombre), el('b', { class: clase }, valor), el('span', { class: 'bajo' }, detalle));

  function pintarRadar() {
    const cob = $('cobertura');
    if (!radar) {
      cob.replaceChildren(el('span', { class: 'pill tenue' }, 'The radar has not published its first pass yet. It starts with the newest blocks and walks back to 18 June 2026.'));
      return;
    }
    const c = radar.coverage || {};
    cob.replaceChildren(
      el('span', { class: 'pill ' + (c.complete ? 'ok' : 'tenue') }, c.complete ? 'Every block since Lista added stocks, on 18 June 2026' : `${c.pct ?? 0}% of the blocks since 18 June 2026 read so far`),
      el('span', { class: 'pill tenue' }, `Updated ${hace(radar.generated_ms)}, block ${Number(c.toBlock).toLocaleString('en-US')}`),
    );
    const L = radar.loans || {};
    const S = radar.shorts || {};
    const q = radar.liquidations || {};
    const diez = (radar.exposure || []).find((x) => x.dropPct === 10) || {};
    const fuera = peorFueraDeHorario();
    $('cifras').replaceChildren(...[
      cifra('Borrowed against stocks', usd(L.debtUsd), `${uno(L.count, 'loan')}, half of them over ${pct(L.medianLtvPct)} LTV`),
      cifra('Shares behind them', usd(L.collateralUsd), radar.stocksListed ? `Lista prices ${uno(radar.stocksListed, 'stock')}` : ''),
      cifra('Within reach of a 10% fall', uno(diez.loans, 'loan'), `${usd(diez.debtUsd)} of debt${L.liquidatableNow ? `; ${L.liquidatableNow} over the limit already` : ''}`, diez.loans ? 'alta' : ''),
      cifra('Liquidations', Number(q.count || 0).toLocaleString('en-US'), q.dated ? `${q.offHours} outside New York's regular hours, ${q.weekend || 0} of those on a weekend or holiday` : 'none in the blocks read so far'),
      q.count ? cifra('Lost in penalties', usd(q.penaltyUsd), `by ${uno(q.borrowers, 'borrower')}, on ${usd(q.repaidUsd)} liquidated`) : null,
      fuera ? cifra('Deepest off-hours fall', `−${pct(Math.abs(fuera.lowPct), 2)}`, `${fuera.symbol}, after ${dia(fuera.closedAt)}'s close`) : null,
    ].filter(Boolean));
    $('cortos').textContent = S.loans ? `Not counted above: ${uno(S.loans, 'loan')} the other way round (${usd(S.debtUsd)}), where the stock is what was borrowed. A fall helps those.` : '';
    const total = Math.max(1, Number(L.count || 0));
    $('exposicion').replaceChildren(el('ul', { class: 'barras' }, (radar.exposure || []).map((x) =>
      el('li', {},
        el('span', { class: 'et' }, `−${x.dropPct}%`),
        el('span', { class: 'pista' }, el('span', { class: 'lleno', style: { width: Math.min(100, (x.loans / total) * 100).toFixed(1) + '%' } })),
        el('span', { class: 'val' }, `${uno(x.loans, 'loan')}, ${usd(x.debtUsd)}`)))));

    const senales = new Map(((shield && shield.stocks) || []).map((s) => [s.symbol, s.signal]));
    const filas = (radar.stocks || []).slice(0, 60).map((s) => {
      const g = senales.get(s.symbol);
      return el('tr', {},
        el('td', { class: 'simbolo' }, marca(s.symbol), el('span', { class: 'bajo' }, uno(s.loans, 'loan'))),
        el('td', { class: 'num' }, usd(s.debtUsd)),
        el('td', { class: 'num' }, s.nearestDropPct == null ? '' : s.nearestDropPct === 0 ? 'over the limit' : `a ${pct(s.nearestDropPct)} fall`, s.medianDropPct == null ? '' : el('span', { class: 'bajo' }, `half of them, ${pct(s.medianDropPct)}`)),
        el('td', { class: 'num extra' }, g && g.vsListaPct != null ? [`${g.vsListaPct > 0 ? '+' : '−'}${Math.abs(g.vsListaPct).toFixed(2)}%`, el('span', { class: 'bajo' }, g.market)] : ''));
    });
    $('por-accion').replaceChildren(filas.length
      ? el('table', { class: 'estrecha' }, el('thead', {}, el('tr', {}, el('th', {}, 'Stock'), el('th', { class: 'num' }, 'Borrowed'), el('th', { class: 'num' }, 'Closest loan is liquidated by'), el('th', { class: 'num extra' }, 'Hyperliquid against Lista'))), el('tbody', {}, filas))
      : el('p', { class: 'vacio' }, 'No loans with debt found yet in the blocks read so far.'));

    const ult = (q.latest || []).slice(0, 8);
    $('liquidaciones').replaceChildren(ult.length
      ? el('div', { class: 'tabla' }, el('table', { class: 'estrecha' }, el('thead', {}, el('tr', {}, el('th', {}, 'When'), el('th', {}, 'Stock'), el('th', { class: 'num' }, 'Debt repaid by the liquidator'))),
        el('tbody', {}, ult.map((x) => el('tr', {},
          el('td', {}, x.t_ms ? fecha(x.t_ms) : '', x.offHours == null ? '' : el('span', { class: 'bajo' }, x.offHours ? 'off-hours' : 'regular hours')),
          el('td', { class: 'simbolo' }, marca(x.symbol)),
          el('td', { class: 'num' }, usd(x.repaidUsd), el('span', { class: 'bajo' }, enlaceTx(x.tx, 'transaction'))))))))
      : el('p', { class: 'nota' }, 'No liquidation of a stock-backed loan in the blocks read so far.'));
  }

  /** The deepest off-hours drop the watcher has recorded, of any stock. */
  function peorFueraDeHorario(simbolo) {
    const v = ((shield && shield.offHours) || []).filter((x) => (!simbolo || x.symbol === simbolo) && Number.isFinite(x.lowPct));
    return v.reduce((a, b) => (a && a.lowPct <= b.lowPct ? a : b), null);
  }

  async function cargar() {
    const json = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [r, v] = await Promise.all([json('datos/radar.json'), json('datos/shield.json')]);
    if (v) shield = v;
    if (r || !radar) { radar = r; pintarRadar(); }
  }
  cargar();
  setInterval(cargar, 120_000);
})();
