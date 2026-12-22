// The Lista radar (datos/radar.json, written by Shield's watcher) and «Check a loan»: any address's
// bStock loans read here from a public BNB Chain node, with what Shield would do and an invisible
// vault sealed in this browser. Shield's server never sees the address.
(function () {
  'use strict';
  const A = window.shieldAbi;
  const C = window.shieldComprobar;
  const $ = (id) => document.getElementById(id);
  const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
  const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';
  const FABRICA = '0x93C4565eBB6996BC030525E4a87787A46AdDefED';
  // the contracts, in case shield.json does not load (the same ones the watcher checks)
  const LISTA = { moolah: '0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C', marketSwitch: '0xb4678C3E8B49d2b95Da48458f98805da193A8498', priceOracle: '0xf3afD82A4071f272F403dC176916141f44E6c750' };
  const DEMO = '0xFcC4343f766Af57a157BCe775631eaC1736a3b38';
  // Shield's default rules: a 10 % drop forecast off-hours, trigger 5 points and target 10 points below the LLTV
  const REGLAS = { caida: 10, disparo: 5, objetivo: 10 };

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
  const enlaceDir = (a, t) => el('a', { href: 'https://bscscan.com/address/' + a, target: '_blank', rel: 'noopener' }, t || corta(a));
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
  const unidades = (v, d) => Number(C.resumida(C.unidades(v, d), 6));

  let radar = null;
  let shield = null;
  let vault = null;

  // ----- reading BNB Chain from this browser
  async function rpc(metodo, params) {
    let ultimo = null;
    for (const url of RPCS) {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: metodo, params }) });
        const j = await r.json();
        if (j.error) throw new Error(j.error.message);
        return { resultado: j.result, url };
      } catch (e) {
        ultimo = e;
      }
    }
    throw ultimo || new Error('no public RPC answered');
  }

  /** Calls through Multicall3, 100 at a time: [{to, data}] -> [{ok, data}]. */
  async function agregado(llamadas) {
    const out = [];
    let nodo = null;
    for (let i = 0; i < llamadas.length; i += 100) {
      const { resultado, url } = await rpc('eth_call', [{ to: MULTICALL, data: A.codificarAgregado(llamadas.slice(i, i + 100)) }, 'latest']);
      out.push(...A.decodificarAgregado(resultado));
      nodo = url;
    }
    return { r: out, nodo };
  }

  const contratos = () => ({ ...LISTA, ...((shield && shield.contracts) || {}) });
  const paramsDe = (m) => [m.loan, m.collateral, m.oracle, m.irm, BigInt(m.lltv)];

  // ----- the radar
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
      cifra('Liquidations', Number(q.count || 0).toLocaleString('en-US'), q.dated ? `${q.offHours} with New York closed, ${q.weekend || 0} of those on a weekend or holiday` : 'none in the blocks read so far'),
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
        el('td', { class: 'simbolo' }, s.symbol, el('span', { class: 'bajo' }, uno(s.loans, 'loan'))),
        el('td', { class: 'num' }, usd(s.debtUsd)),
        el('td', { class: 'num' }, s.nearestDropPct == null ? '' : s.nearestDropPct === 0 ? 'over the limit' : `a ${pct(s.nearestDropPct)} fall`, s.medianDropPct == null ? '' : el('span', { class: 'bajo' }, `half of them, ${pct(s.medianDropPct)}`)),
        el('td', { class: 'num extra' }, g && g.vsListaPct != null ? [`${g.vsListaPct > 0 ? '+' : '−'}${Math.abs(g.vsListaPct).toFixed(2)}%`, el('span', { class: 'bajo' }, g.market)] : ''));
    });
    $('acciones').replaceChildren(filas.length
      ? el('table', { class: 'estrecha' }, el('thead', {}, el('tr', {}, el('th', {}, 'Stock'), el('th', { class: 'num' }, 'Borrowed'), el('th', { class: 'num' }, 'Closest loan is liquidated by'), el('th', { class: 'num extra' }, 'Hyperliquid against Lista'))), el('tbody', {}, filas))
      : el('p', { class: 'vacio' }, 'No loans with debt found yet in the blocks read so far.'));

    const ult = (q.latest || []).slice(0, 8);
    $('liquidaciones').replaceChildren(ult.length
      ? el('div', { class: 'tabla' }, el('table', { class: 'estrecha' }, el('thead', {}, el('tr', {}, el('th', {}, 'When'), el('th', {}, 'Stock'), el('th', { class: 'num' }, 'Debt repaid by the liquidator'))),
        el('tbody', {}, ult.map((x) => el('tr', {},
          el('td', {}, x.t_ms ? fecha(x.t_ms) : '', x.offHours == null ? '' : el('span', { class: 'bajo' }, x.offHours ? 'New York closed' : 'New York open')),
          el('td', { class: 'simbolo' }, x.symbol),
          el('td', { class: 'num' }, usd(x.repaidUsd), el('span', { class: 'bajo' }, enlaceTx(x.tx, 'transaction'))))))))
      : el('p', { class: 'nota' }, 'No liquidation of a stock-backed loan in the blocks read so far.'));
  }

  /** The deepest off-hours drop the watcher has recorded, of any stock. */
  function peorFueraDeHorario(simbolo) {
    const v = ((shield && shield.offHours) || []).filter((x) => (!simbolo || x.symbol === simbolo) && Number.isFinite(x.lowPct));
    return v.reduce((a, b) => (a && a.lowPct <= b.lowPct ? a : b), null);
  }

  // ----- check a loan
  function barra(p) {
    const lltv = Number(p.lltv);
    const max = Math.max(lltv, Number(p.previsto || 0)) * 1.08;
    const x = (v) => Math.min(100, (Number(v) / max) * 100).toFixed(2) + '%';
    const marca = (v, clase, txt) => el('i', { class: 'marca-ltv ' + clase, style: { left: x(v) } }, el('b', {}, txt));
    return el('div', { class: 'ltv', role: 'img', 'aria-label': `LTV ${pct(p.ahora)}, off-hours forecast ${pct(p.previsto)}, Shield's trigger ${pct(p.disparo)}, target ${pct(p.objetivo)}, liquidation at ${pct(lltv)}` },
      el('div', { class: 'pista' },
        p.previsto > p.ahora ? el('span', { class: 'previsto', style: { left: x(p.ahora), width: `calc(${x(p.previsto)} - ${x(p.ahora)})` } }) : null,
        el('span', { class: 'actual' + (p.ahora >= p.disparo ? ' alta' : ''), style: { width: x(p.ahora) } })),
      el('div', { class: 'marcas' }, marca(p.objetivo, 'objetivo', 'target'), marca(p.disparo, 'disparo', 'trigger'), marca(lltv, 'lltv', 'liquidation')));
  }

  function sellarVault(m, quien, destino, boton) {
    if (!vault) {
      destino.replaceChildren(el('p', { class: 'error' }, 'The vault bytecode did not load; reload the page.'));
      return;
    }
    const nonce = A.nonceAleatorio();
    const reglas = JSON.stringify({ v: 1, caida: REGLAS.caida, disparo: REGLAS.disparo, objetivo: REGLAS.objetivo });
    const sello = C.sello(nonce, reglas);
    const dir = C.direccionVault({ fabrica: FABRICA, moolah: vault.moolah, mercado: m.id, prestatario: quien, dueno: quien, sello, bytecode: vault.bytecode });
    boton.textContent = 'Seal another one';
    destino.replaceChildren(el('div', { class: 'sellado' },
      el('p', {}, el('strong', {}, 'Your invisible vault: '), enlaceDir(dir, dir)),
      el('ul', {},
        el('li', {}, 'Computed in this browser, like the factory will: CREATE2 of the market, the borrower, the owner and a seal of a random nonce with the rules ', el('code', {}, reglas), ` (drop, trigger and target).`),
        el('li', {}, 'Open it on BscScan: no code, no transactions, nothing that points at your loan. Nobody can tell that it is yours, or that the loan is defended.'),
        el('li', {}, 'With Shield running, the owner signs this address as the agent\'s only destination with Face ID; it appears on BNB Chain only in the transaction that rescues the loan.'),
        el('li', {}, 'Nothing was sent anywhere. Seal it again and you get a different, equally unlinkable address.'))));
  }

  function tarjeta(m, x, quien) {
    const e = x.estado;
    const lltv = A.aPct(BigInt(m.lltv));
    const fueraAhora = !(shield && shield.wallStreet && shield.wallStreet.open) || e.abierta === false;
    const senal = ((shield && shield.stocks) || []).find((s) => s.symbol === m.symbol);
    const g = senal && senal.signal;
    const factor = g && g.forecastFactor != null ? Number(g.forecastFactor) : null;
    const base = { colateral: x.colateral, deuda: x.deuda, precio: e.precio, lltv: BigInt(m.lltv), disparoPuntos: REGLAS.disparo, objetivoPuntos: REGLAS.objetivo, minimo: e.minimo };
    const ahora = A.plan({ ...base, caidaPct: fueraAhora ? REGLAS.caida : 0, factor: fueraAhora ? factor : null });
    const fin = A.plan({ ...base, caidaPct: REGLAS.caida, factor });
    if (ahora.decision === 'sin_precio') return el('div', { class: 'tarjeta' }, el('div', { class: 'cab' }, el('h2', {}, `${m.symbol}/${m.loanSymbol}`)), el('p', { class: 'det' }, 'No price for this stock right now, so its LTV cannot be computed.'));
    const ltv = A.aPct(ahora.ltv);
    const deudaUsd = unidades(x.deuda, m.decLoan) * (e.usdPrestado || 1);
    const colateral = unidades(x.colateral, m.decCollateral);
    const colateralUsd = colateral * (e.usdColateral || 0);
    const disparo = A.aPct(fin.disparo);
    const objetivo = A.aPct(fin.objetivo);
    const p = { ahora: ltv, previsto: A.aPct(fin.ltvPrevisto), disparo, objetivo, lltv };
    const peor = peorFueraDeHorario(m.symbol);
    const sello = el('div');
    const boton = el('button', { class: 'boton secundario', type: 'button' }, 'Seal an invisible vault for it, here');
    boton.addEventListener('click', () => sellarVault(m, quien, sello, boton));
    // the price (USD) at which Shield's off-hours forecast would reach the trigger
    const precioDisparo = colateral > 0 ? deudaUsd / (colateral * (1 - REGLAS.caida / 100) * (factor ?? 1) * (disparo / 100)) : null;
    const repago = unidades(ahora.repago, m.decLoan);
    const decision = ahora.decision === 'defender'
      ? el('p', { class: 'shield-dice alta' }, el('strong', {}, `Shield would act now: `), `repay ${repago.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${m.loanSymbol} from its hidden reserve${ahora.total ? ' (the whole debt: the rest would fall below Lista\'s minimum loan)' : `, back to a ${pct(objetivo)} LTV`}. No collateral sold, no ${pct((1 / (1 - 0.3 * (1 - lltv / 100)) - 1) * 100, 2)} liquidation incentive.`)
      : el('p', { class: 'shield-dice' }, el('strong', {}, 'Shield would watch: '), `${fueraAhora ? 'off-hours' : 'once New York closes'}, its forecast (a ${REGLAS.caida}% drop${factor != null ? ', from the lower 24/7 price' : ''}) puts this loan at ${pct(p.previsto)}, under its ${pct(disparo)} trigger. It would repay just enough if ${m.symbol} fell to about ${usd(precioDisparo)} off-hours${e.usdColateral ? ` (${pct((precioDisparo / e.usdColateral - 1) * 100)} from ${usd(e.usdColateral)})` : ''}.`);
    return el('div', { class: 'tarjeta' },
      el('div', { class: 'cab' },
        el('h2', {}, `${m.symbol}/${m.loanSymbol}`),
        e.abierta === false ? el('span', { class: 'pill aviso' }, 'switched off on Lista') : null,
        el('span', { class: 'pill ' + (ahora.decision === 'defender' ? 'aviso' : 'ok') }, ahora.decision === 'defender' ? 'Shield would defend now' : 'Shield would watch')),
      barra(p),
      el('ul', { class: 'cifras-p' },
        el('li', {}, el('span', {}, 'LTV now'), el('b', { class: ltv >= disparo ? 'alta' : '' }, pct(ltv))),
        el('li', {}, el('span', {}, 'Liquidated at'), el('b', {}, pct(lltv))),
        el('li', {}, el('span', {}, 'A drop that liquidates it'), el('b', { class: ahora.caidaLiquidacion < 15 ? 'alta' : '' }, ahora.caidaLiquidacion === 0 ? 'over the limit already' : `−${pct(ahora.caidaLiquidacion)}`)),
        el('li', {}, el('span', {}, 'Debt, and shares behind it'), el('b', {}, `${usd(deudaUsd)} / ${usd(colateralUsd)}`))),
      decision,
      el('p', { class: 'det' },
        peor ? `Shield's watcher has seen ${m.symbol} fall ${pct(Math.abs(peor.lowPct), 2)} off-hours (${fecha(peor.closedAt)}); ${Math.abs(peor.lowPct) >= ahora.caidaLiquidacion ? 'that move would liquidate this loan.' : 'this loan would have survived it.'} ` : '',
        g ? `Hyperliquid's 24/7 ${g.market} trades at ${usd(g.price)}, ${g.vsListaPct > 0 ? '+' : ''}${Number(g.vsListaPct).toFixed(2)}% against Lista's price${factor != null ? ': off-hours Shield forecasts from it' : ''}.` : ''),
      el('p', { class: 'det' }, `Collateral: ${colateral.toLocaleString('en-US', { maximumFractionDigits: 6 })} ${m.symbol}, in market `, el('code', {}, corta(m.id)), `. Rules assumed: Shield's defaults, a ${REGLAS.caida}% drop off-hours, trigger ${REGLAS.disparo} and target ${REGLAS.objetivo} points below the limit.`),
      boton, sello);
  }

  async function comprobar(quien) {
    const res = $('resultado');
    if (!/^0x[0-9a-fA-F]{40}$/.test(quien)) {
      res.replaceChildren(el('p', { class: 'error' }, 'That is not a BNB Chain address (0x and 40 hex characters).'));
      return;
    }
    const mercados = (radar && radar.markets) || [];
    if (!mercados.length) {
      res.replaceChildren(el('p', { class: 'error' }, "The radar has not published Lista's bStock markets yet; try again in a few minutes."));
      return;
    }
    res.replaceChildren(el('p', { class: 'nota' }, `Reading ${mercados.length} bStock markets on Lista for ${corta(quien)} from a public BNB Chain node…`));
    const k = contratos();
    try {
      const { r, nodo } = await agregado(mercados.map((m) => ({ to: k.moolah, data: A.llamada('position(bytes32,address)', m.id, quien) })));
      const usados = [];
      r.forEach((x, i) => {
        if (!x.ok) return;
        const [, prestado, colateral] = A.palabras(x.data);
        if (prestado > 0n || colateral > 0n) usados.push({ m: mercados[i], participaciones: prestado, colateral });
      });
      if (!usados.length) {
        res.replaceChildren(el('p', { class: 'nota' }, `${corta(quien)} has no bStock loan on Lista (read from ${new URL(nodo).host}).`));
        return;
      }
      const llamadas = [];
      for (const { m } of usados) {
        const params = paramsDe(m);
        llamadas.push(
          { to: k.moolah, data: A.llamada('market(bytes32)', m.id) },
          { to: k.moolah, data: A.llamada('getPrice((address,address,address,address,uint256))', params) },
          { to: k.priceOracle, data: A.llamada('peek(address)', m.collateral) },
          { to: k.priceOracle, data: A.llamada('peek(address)', m.loan) },
          { to: k.marketSwitch, data: A.llamada('isEnabled(address)', m.collateral) },
          { to: k.moolah, data: A.llamada('minLoan((address,address,address,address,uint256))', params) });
      }
      const { r: s } = await agregado(llamadas);
      const tarjetas = usados.map(({ m, participaciones, colateral }, i) => {
        const [mk, gp, pc, pl, on, ml] = s.slice(6 * i, 6 * i + 6);
        const w = (x) => (x.ok ? A.palabras(x.data) : null);
        const tot = w(mk);
        const peekC = w(pc) ? w(pc)[0] : null;
        const peekL = w(pl) ? w(pl)[0] : null;
        const precio = w(gp) ? w(gp)[0] : peekC && peekL ? A.precioMercado(peekC, peekL, m.decCollateral, m.decLoan) : null;
        const estado = {
          precio: precio || 0n,
          usdColateral: peekC ? Number(peekC) / 1e8 : null,
          usdPrestado: peekL ? Number(peekL) / 1e8 : null,
          abierta: w(on) ? w(on)[0] !== 0n : null,
          minimo: w(ml) ? w(ml)[0] : 0n,
        };
        const deuda = tot ? A.deudaDe(participaciones, tot[2], tot[3]) : 0n;
        return tarjeta(m, { colateral, deuda, estado }, quien);
      });
      res.replaceChildren(el('p', { class: 'nota' }, `${usados.length} bStock loan${usados.length === 1 ? '' : 's'} for ${corta(quien)}, read from ${new URL(nodo).host} at the latest block. Shield's server was not asked.`), ...tarjetas);
    } catch (e) {
      res.replaceChildren(el('p', { class: 'error' }, `No public BNB Chain node answered (${e.message}). Try again in a moment.`));
    }
  }

  async function cargar() {
    const json = (u) => fetch(u + '?t=' + Date.now(), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    [radar, shield, vault] = await Promise.all([json('datos/radar.json'), json('datos/shield.json'), fetch('shieldvault.json').then((r) => r.json()).catch(() => null)]);
    pintarRadar();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    // two of the menu's links stay on this page: close it when one is followed
    const menu = document.querySelector('.menu');
    menu.addEventListener('click', (ev) => { if (ev.target.closest('a')) menu.open = false; });
    $('formulario').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const a = $('direccion').value.trim();
      // the address goes after the #, which the browser never sends to a server
      history.replaceState(null, '', '#a=' + a);
      comprobar(a);
    });
    $('demo').addEventListener('click', () => {
      $('direccion').value = DEMO;
      history.replaceState(null, '', '#a=' + DEMO);
      comprobar(DEMO);
    });
    await cargar();
    const m = location.hash.match(/[#&]a=(0x[0-9a-fA-F]{40})/);
    if (m) {
      $('direccion').value = m[1];
      comprobar(m[1]);
    }
    setInterval(async () => {
      const r = await fetch('datos/radar.json?t=' + Date.now(), { cache: 'no-store' }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (r) {
        radar = r;
        pintarRadar();
      }
    }, 120_000);
  });
})();
