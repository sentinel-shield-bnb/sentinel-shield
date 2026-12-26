// The front page: our own loan on Lista, read from BNB Chain by this browser, and the week NVIDIA's
// tokenized share has had. Each building is three hours (six on a phone) and its roof is the price; its
// windows are lit if New York was trading then.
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
  const SEMANA = 7 * 86_400_000;
  const dos = (x) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let precios = []; // the week, look by look: [t, price]
  let serie = [];   // one per building: [price, whether New York was trading]
  let limite = null; // the price at which the loan can be liquidated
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
    limite = (deuda * usd) / (acciones * 0.75);
    const caida = Math.max(0, 1 - limite / ahora) * 100;
    $('v-loan').textContent = `${dos(deuda)} USDC on ${acciones.toFixed(2)} NVDAB`;
    $('v-limite').textContent = `Below $${dos(limite)}, now $${dos(ahora)}`;
    if ($('cuanto')) $('cuanto').textContent = `${Math.round(caida)}%`;
    $('t-precio').textContent = `NVDAB ${ahora.toFixed(2)}`;
    pintar();
  }

  async function semana() {
    const d = await (await fetch('datos/shield.json', { cache: 'no-store' })).json();
    const s = (d.stocks || []).find((x) => x.symbol === 'NVDAB');
    if (!s) return;
    precios = s.series.filter((p) => p[1] != null).map((p) => [p[0], p[1]]);
    levantar();
    if (ahora === null) $('t-precio').textContent = `NVDAB ${s.price.toFixed(2)}`;
    pintar();
  }

  /** One building per stretch of the week. Before the watcher's first look, the first price stands in. */
  function levantar() {
    const n = ancho && ancho < 520 ? 28 : 56, tramo = SEMANA / n;
    if (!precios.length) { serie = []; return; }
    const fin = precios[precios.length - 1][0];
    let va = precios[0][1];
    serie = Array.from({ length: n }, (_, i) => {
      const hasta = fin - (n - 1 - i) * tramo;
      const p = precios.filter((q) => q[0] <= hasta && q[0] > hasta - tramo).pop();
      if (p) va = p[1];
      const trabaja = [0, 1, 2, 3, 4, 5].filter((k) => window.shieldCielo.abierta(hasta - ((k + 0.5) * tramo) / 6)).length;
      return [va, trabaja >= 2];
    });
  }

  // ----- the city, as in the weekend's (finde.js)
  const lienzo = $('ciudad'), g = lienzo.getContext('2d');
  const suerte = (i, j) => { const x = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return x - Math.floor(x); };
  let ancho = 0, alto = 0;
  function medir() {
    const r = lienzo.parentElement.getBoundingClientRect(), k = Math.min(3, devicePixelRatio || 1);
    ancho = r.width; alto = r.height;
    lienzo.width = Math.round(ancho * k); lienzo.height = Math.round(alto * k);
    g.setTransform(k, 0, 0, k, 0, 0);
    levantar();
    pintar();
  }
  function pintar() {
    if (!ancho) return;
    const noche = document.documentElement.dataset.hora === 'noche';
    const cielo = g.createLinearGradient(0, 0, 0, alto);
    cielo.addColorStop(0, '#060807');
    cielo.addColorStop(1, noche ? '#12241b' : '#1f4632');
    g.fillStyle = cielo; g.fillRect(0, 0, ancho, alto);
    if (!serie.length) return;
    const p = serie.map((x) => x[0]);
    if (ahora) p[p.length - 1] = ahora;
    const tope = Math.max(...p) * 1.05, suelo = Math.min(limite || Infinity, Math.min(...p) * 0.8) * 0.93;
    const y = (v) => ((tope - v) / (tope - suelo)) * alto;
    const b = ancho / p.length, hueco = b > 9 ? 1.5 : 1;
    p.forEach((v, i) => {
      const abierta = serie[i][1], techo = y(v), x = i * b;
      const muro = g.createLinearGradient(0, techo, 0, alto);
      muro.addColorStop(0, abierta ? '#264635' : '#192a21');
      muro.addColorStop(1, abierta ? '#101c16' : '#0b130f');
      g.fillStyle = muro;
      g.fillRect(x, techo, b - hueco, alto - techo);
      if (suerte(i, 5) > 0.55) { const h = y(v * (1 + 0.004 + 0.012 * suerte(i, 6))); g.fillRect(x + (b - hueco) / 2 - 0.5, h, b > 9 ? 1.5 : 1, techo - h); }
      // the roofs, one after another, are the week's chart
      g.fillStyle = abierta ? '#66df9c' : '#3e9e70';
      g.fillRect(x, techo, b - hueco, 2);
      const cols = b > 9 ? 2 : 1, lado = b > 9 ? 2.6 : 2, paso = b > 9 ? 9 : 8;
      for (let k = 0; k < cols; k++) for (let j = 0; techo + 9 + j * paso < alto - 3; j++) {
        const s = suerte(i + 1, j * 3 + k);
        if (s < 0.35) continue;
        g.fillStyle = abierta && s < 0.86 ? `rgba(169,220,192,${0.55 + 0.45 * suerte(j, i + k)})` : 'rgba(2,3,3,0.45)';
        g.fillRect(x + (b - hueco) * ((k + 1) / (cols + 1)) - lado / 2, techo + 9 + j * paso, lado, lado + 1);
      }
    });
    const raya = $('r-limite');
    raya.hidden = !limite;
    if (limite) {
      const h = Math.min(alto - 3, y(limite));
      const trazo = (color, grosor, guion) => { g.beginPath(); g.moveTo(0, h); g.lineTo(ancho, h); g.setLineDash(guion); g.lineWidth = grosor; g.strokeStyle = color; g.stroke(); g.setLineDash([]); };
      trazo('rgba(6,8,7,0.85)', 6, []);
      trazo('#f2937f', 2.5, [7, 5]);
      raya.textContent = `Liquidated below $${dos(limite)}`;
      raya.style.top = `${h - 16}px`;
    }
  }

  const reloj = () => {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const de = (t) => f.find((x) => x.type === t).value;
    $('t-hora').textContent = `${de('weekday').toUpperCase()} ${de('hour')}:${de('minute')}`;
    $('t-abierta').textContent = window.shieldCielo.abierta(Date.now()) ? 'NY AWAKE' : 'NY ASLEEP';
  };

  /** How the market is doing, in one line, and how many rescues there have been. */
  async function cifras() {
    const de = (f) => fetch(`datos/${f}.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [r, d] = await Promise.all([de('radar'), de('defensa')]);
    const n = d && d.loans ? d.loans.length : 0;
    if (n) $('cuantos').textContent = `${n < 10 ? ['', 'One rescue', 'Two rescues', 'Three rescues', 'Four rescues', 'Five rescues', 'Six rescues', 'Seven rescues', 'Eight rescues', 'Nine rescues'][n] : `${n} rescues`} so far.`;
    if (r && r.loans && r.loans.count) {
      const mill = (x) => (x >= 1e6 ? `$${(x / 1e6).toFixed(1)} million` : `$${Math.round(x).toLocaleString('en-US')}`);
      const acciones = (r.stocks || []).filter((s) => s.loans);
      $('mercado').textContent = `${r.loans.count} loans on Lista today owe ${mill(r.loans.debtUsd)}${acciones.length ? ` against ${acciones.length} stocks and funds` : ''}, and each can be liquidated at any hour of the week.`;
      const caben = innerWidth < 520 ? 7 : 15, resto = acciones.length - caben;
      $('tira').replaceChildren(...acciones.slice(0, caben).map((s) => window.shieldAccion(s.symbol)), ...(resto > 0 ? [`+${resto}`] : []));
    }
  }

  $('mio').addEventListener('submit', (e) => {
    e.preventDefault();
    const a = $('direccion').value.trim();
    if (!P.esDireccion(a)) { $('mio-error').hidden = false; return; }
    location.href = `radar.html#a=${a}`;
  });
  new ResizeObserver(medir).observe(lienzo.parentElement);
  new MutationObserver(pintar).observe(document.documentElement, { attributes: true, attributeFilter: ['data-hora'] });
  reloj(); setInterval(reloj, 10_000);
  semana().catch(() => {}); setInterval(() => semana().catch(() => {}), 300_000);
  leer().catch(() => {}); setInterval(() => leer().catch(() => {}), 20_000);
  cifras();
})();
