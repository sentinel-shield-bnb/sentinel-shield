// The front page and the page of the challenges: our own loan on Lista, read from BNB Chain by this browser, over the week NVIDIA's
// tokenized share has had (ciudad.js).
(function () {
  'use strict';
  const P = window.shieldPrestamos;
  const $ = (id) => document.getElementById(id);
  const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
  const QUIEN = '0xFcC4343f766Af57a157BCe775631eaC1736a3b38';
  const MERCADO = {
    id: '0x0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a', symbol: 'NVDAB', loanSymbol: 'USDC',
    loan: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', collateral: '0x02Fca66C1D1aFB4E2A7884261eB00F63598a7436',
    oracle: '0x526d09C604a17d98cB1F260A7774a239990DBDFb', irm: '0xFe7dAe87Ebb11a7BEB9F534BB23267992d9cDe7c', lltv: '750000000000000000', decLoan: 18, decCollateral: 18,
  };
  const dos = (x) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ciudad = window.shieldCiudad({ lienzo: $('ciudad'), raya: $('r-limite') });
  let ahora = null;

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

  async function leer() {
    const [x] = await P.leer({ quien: QUIEN, mercados: [MERCADO], pedir });
    if (!x || !x.estado.usdColateral) return;
    const deuda = Number(x.deuda) / 1e18, acciones = Number(x.colateral) / 1e18, usd = x.estado.usdPrestado || 1;
    ahora = x.estado.usdColateral;
    const limite = (deuda * usd) / (acciones * 0.75); // the price at which the loan can be liquidated
    $('v-loan').textContent = `${dos(deuda)} USDC on ${acciones.toFixed(2)} NVDAB`;
    $('v-limite').textContent = `Below $${dos(limite)}, now $${dos(ahora)}`;
    $('t-precio').textContent = `NVDAB ${ahora.toFixed(2)}`;
    $('t-abierta').textContent = `BREAKS AT ${limite.toFixed(2)}`;
    ciudad({ ahora, limite });
  }

  async function semana() {
    const d = await (await fetch('datos/shield.json', { cache: 'no-store' })).json();
    const s = (d.stocks || []).find((x) => x.symbol === 'NVDAB');
    if (!s) return;
    if (ahora === null) $('t-precio').textContent = `NVDAB ${s.price.toFixed(2)}`;
    ciudad({ precios: s.series.filter((p) => p[1] != null) });
  }

  const reloj = () => {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const de = (t) => f.find((x) => x.type === t).value;
    $('t-hora').textContent = `${de('weekday').toUpperCase()} ${de('hour')}:${de('minute')} NY`;
  };

  /** How the market is doing, in one line, and how many rescues there have been. */
  async function cifras() {
    const de = (f) => fetch(`datos/${f}.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [r, d, t] = await Promise.all([de('radar'), de('defensa'), de('trials')]);
    const n = [d, t].reduce((x, y) => x + (y && y.loans ? y.loans.length : 0), 0); // our own loan's, and those of the visitors'
    if (n) $('cuantos').textContent = `${n < 10 ? ['', 'One rescue', 'Two rescues', 'Three rescues', 'Four rescues', 'Five rescues', 'Six rescues', 'Seven rescues', 'Eight rescues', 'Nine rescues'][n] : `${n} rescues`} so far.`;
    if ($('mercado') && r && r.loans && r.loans.count) {
      const mill = (x) => (x >= 1e6 ? `$${(x / 1e6).toFixed(1)} million` : `$${Math.round(x).toLocaleString('en-US')}`);
      const acciones = (r.stocks || []).filter((s) => s.loans);
      $('mercado').textContent = `${r.loans.count} loans on Lista today owe ${mill(r.loans.debtUsd)}${acciones.length ? ` against ${acciones.length} stocks and funds` : ''}. Anyone can see every one of them, and the price where it breaks.`;
      const caben = innerWidth < 520 ? 7 : 15, resto = acciones.length - caben;
      $('tira').replaceChildren(...acciones.slice(0, caben).map((s) => window.shieldAccion(s.symbol)), ...(resto > 0 ? [`+${resto}`] : []));
    }
  }

  reloj(); setInterval(reloj, 10_000);
  semana().catch(() => {}); setInterval(() => semana().catch(() => {}), 300_000);
  leer().catch(() => {}); setInterval(() => leer().catch(() => {}), 20_000);
  cifras();
})();
