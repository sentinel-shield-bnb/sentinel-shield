'use strict';
// The home page's weekend: the visitor borrows, hides a reserve and rings the bell. The chain it happens
// on is in mundo.js; here it is only shown. Nothing is sent anywhere.
(() => {
  const $ = (id) => document.getElementById(id);
  const A = window.shieldAbi;
  const ACCIONES = 74, PRECIO = 135, LIMITE = 0.75;
  const PASOS = 44, VIERNES = 5, LUNES = 4, BARRAS = VIERNES + PASOS + LUNES;
  const HORAS = 65.5; // from Friday's close to Monday's open
  const TOPE = 144, SUELO = 66; // dollars at the top and at the bottom of the drawing
  const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let prisa = false; // «Skip to Monday»
  const pausa = (ms) => new Promise((ok) => { const t = setInterval(() => { if (prisa || quieto || (ms -= 30) <= 0) { clearInterval(t); ok(); } }, 30); });
  const entero = (n) => Math.round(n).toLocaleString('en-US');
  const usd = (n) => '$' + entero(n);
  const cto = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  const corta = (d) => d.slice(0, 6) + '…' + d.slice(-4);
  const el = (t, props = {}, ...hijos) => { const e = document.createElement(t); Object.assign(e, props); e.append(...hijos); return e; };

  // ----- the drawing: each building is an hour and a half, and its roof is the price
  const lienzo = $('lienzo'), g = lienzo.getContext('2d');
  const dibujo = { precios: [134.2, 135.9, 134.8, 135.4, 135], luces: 1, noche: 0, suya: null, mia: null, pagos: [], corte: null, ultima: 0 };
  const suerte = (i, j) => { const x = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return x - Math.floor(x); };
  const mezcla = (a, b, t) => a.map((x, i) => Math.round(x + (b[i] - x) * t));
  const tinte = (a, b) => `rgb(${mezcla(a, b, dibujo.noche).join(',')})`;
  let ancho = 0, alto = 0;
  const y = (p) => ((TOPE - p) / (TOPE - SUELO)) * alto;
  const x = (i) => (i / BARRAS) * ancho;
  function medir() {
    const r = $('grafico').getBoundingClientRect(), k = Math.min(3, devicePixelRatio || 1);
    ancho = r.width; alto = r.height;
    lienzo.width = Math.round(ancho * k); lienzo.height = Math.round(alto * k);
    g.setTransform(k, 0, 0, k, 0, 0);
    pintar();
  }
  function pintar() {
    if (!ancho) return;
    const d = dibujo;
    // the sky
    const cielo = g.createLinearGradient(0, 0, 0, alto);
    cielo.addColorStop(0, tinte([12, 24, 18], [6, 8, 7]));
    cielo.addColorStop(1, tinte([44, 98, 71], [15, 29, 22]));
    g.fillStyle = cielo; g.fillRect(0, 0, ancho, alto);
    // the buildings
    const b = ancho / BARRAS, hueco = b > 9 ? 1.5 : 1;
    d.precios.forEach((p, i) => {
      const techo = y(p), fuera = i >= VIERNES && i < VIERNES + PASOS;
      const tono = 0.9 + 0.2 * suerte(i, 11), de = (c) => c.map((v) => Math.min(255, v * tono));
      const muro = g.createLinearGradient(0, techo, 0, alto);
      muro.addColorStop(0, tinte(de([32, 60, 45]), de(fuera ? [30, 51, 40] : [24, 40, 32])));
      muro.addColorStop(1, tinte(de([16, 29, 22]), de([10, 17, 13])));
      g.fillStyle = muro;
      g.fillRect(x(i), techo, b - hueco, alto - techo);
      // an antenna is the high of that hour and a half, like the wick of a candle
      if (suerte(i, 5) > 0.55) { const h = y(p * (1 + 0.004 + 0.012 * suerte(i, 6))); g.fillRect(x(i) + (b - hueco) / 2 - (b > 9 ? 0.75 : 0.5), h, b > 9 ? 1.5 : 1, techo - h); }
      // the roofs, one after another, are the chart
      g.fillStyle = tinte([169, 220, 192], [62, 158, 112]);
      g.fillRect(x(i), techo, b - hueco, 2);
      // the windows: lit while New York works, dark while it sleeps
      const cols = b > 9 ? 2 : 1, lado = b > 9 ? 2.6 : 2, paso = b > 9 ? 9 : 8;
      for (let c = 0; c < cols; c++) for (let j = 0; techo + 9 + j * paso < alto - 3; j++) {
        const s = suerte(i + 1, j * 3 + c);
        if (s < 0.35) continue;
        const encendida = d.noche < 0.5 ? s < 0.86 : s < 0.35 + 0.5 * d.luces;
        g.fillStyle = encendida ? 'rgba(169,220,192,0.85)' : `rgba(2,3,3,${0.3 + 0.15 * d.noche})`;
        g.fillRect(x(i) + (b - hueco) * ((c + 1) / (cols + 1)) - lado / 2, techo + 9 + j * paso, lado, lado + 1);
      }
    });
    // the two limits: where each loan can be liquidated
    const linea = (puntos, color, guion) => {
      g.beginPath();
      puntos.forEach(([i, p], n) => { const h = Math.min(alto - 2, y(p)); if (n === 0) g.moveTo(x(i), h); else { g.lineTo(x(i), Math.min(alto - 2, y(puntos[n - 1][1]))); g.lineTo(x(i), h); } });
      g.setLineDash([]); g.lineWidth = 6; g.strokeStyle = '#060807'; g.globalAlpha = 0.85; g.stroke();
      g.setLineDash(guion); g.lineWidth = 2.5; g.strokeStyle = color; g.globalAlpha = 1; g.stroke(); g.setLineDash([]);
    };
    if (d.suya != null) linea([[0, d.suya], [d.corte ?? BARRAS, d.suya]], '#f2937f', [7, 5]);
    // it's only yours once Shield has moved it; until then it's everybody's limit
    if (d.mia && (d.mia.length > 1 || d.suya == null)) linea([...d.mia, [BARRAS, d.mia.at(-1)[1]]], d.mia.length > 1 ? '#66df9c' : '#f2937f', d.mia.length > 1 ? [] : [7, 5]);
    // a payment: the only light on in the city
    const lado = Math.max(9, b);
    for (const q of d.pagos) {
      g.fillStyle = '#060807'; g.fillRect(x(q.i) + b / 2 - lado / 2 - 2, y(q.p) - 3, lado + 4, lado + 4);
      g.fillStyle = '#66df9c'; g.shadowColor = '#66df9c'; g.shadowBlur = 22; g.fillRect(x(q.i) + b / 2 - lado / 2, y(q.p) - 1, lado, lado); g.shadowBlur = 0;
    }
    if (d.corte != null) { const cx = x(d.corte), cy = y(d.suya), r = 8; g.beginPath(); g.moveTo(cx - r, cy - r); g.lineTo(cx + r, cy + r); g.moveTo(cx + r, cy - r); g.lineTo(cx - r, cy + r); g.lineWidth = 8; g.strokeStyle = '#060807'; g.stroke(); g.lineWidth = 4; g.strokeStyle = '#f2937f'; g.stroke(); }
  }
  function rotular() {
    const d = dibujo, m = d.mia ? d.mia.at(-1)[1] : null;
    $('r-suya').hidden = d.suya == null || (d.mia && d.mia.length === 1 && Math.abs(m - d.suya) < 0.5);
    $('r-mia').hidden = m == null;
    if (d.suya != null) { $('r-suya').textContent = d.corte == null ? `Without Shield, liquidated below ${usd(d.suya)}` : 'Without Shield: liquidated'; $('r-suya').style.top = y(d.suya) - 15 + 'px'; }
    if (m != null) { $('r-mia').textContent = d.mia.length > 1 ? `You, below ${usd(m)}` : `Liquidated below ${usd(m)}`; $('r-mia').style.top = Math.min(alto - 12, y(m) + (d.mia.length > 1 ? 15 : -15)) + 'px'; $('r-mia').className = 'raya ' + (d.mia.length > 1 ? 'mia' : 'suya'); }
  }
  function anima(ms, cada) {
    return new Promise((ok) => {
      if (quieto || prisa) { cada(1); pintar(); return ok(); }
      const t0 = performance.now();
      const paso = (t) => { const u = Math.min(1, (t - t0) / ms); cada(u); pintar(); if (u < 1) requestAnimationFrame(paso); else ok(); };
      requestAnimationFrame(paso);
    });
  }

  // ----- the chain
  let base = null, mundo = null, seLiquida = false;
  const guion = (src) => new Promise((ok, mal) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => mal(new Error('the copy of the chain did not load')); document.head.append(s); });
  const traer = (async () => {
    if (!window.shieldEvm) await guion('evm.js');
    base = window.shieldBase || (await (await fetch('mundo.json')).json());
    await nueva();
  })();
  traer.catch(() => {});
  async function nueva() {
    mundo = await window.shieldMundo.crear(base, { acciones: ACCIONES, precio: PRECIO });
    $('d-tu').textContent = corta(mundo.quien.tu);
    $('s-dolares').textContent = $('s-deuda').textContent = '$0';
  }

  // ----- what each screen says
  async function pantallas() {
    const l = await mundo.prestamo('tu'), libres = await mundo.usdc('tu');
    $('s-acciones').textContent = l.debe || seLiquida ? cto(l.acciones) : String(ACCIONES);
    $('s-dolares').textContent = usd(libres);
    $('s-deuda').textContent = usd(l.debe);
    if (!$('f-reserva').hidden) $('s-reserva').textContent = usd(mundo.reserva);
    $('v-prestamo').textContent = l.acciones || l.debe ? `${corta(mundo.quien.tu)} owes ${usd(l.debe)} against ${cto(l.acciones)} NVIDIA shares` : 'None yet';
    return l;
  }
  /** Crossed out. What is under it is not in the page: only noise as long as it. */
  const tachado = (largo) => el('span', { className: 'tachado', role: 'img', ariaLabel: 'Crossed out', textContent: Array.from({ length: largo }, (_, i) => (i % 7 === 6 ? ' ' : String.fromCharCode(97 + Math.floor(Math.random() * 26)))).join('') });
  function lista() {
    const nombres = { approve: 'Allow Lista to take the shares', supply: 'Lock the shares at Lista', borrow: 'Borrow', payment: 'A payment arrives at an unknown address', rescue: 'Deploy that address and repay the debt', liquidation: 'Liquidate' };
    const de = { tu: 'You', vecino: 'The other loan', pagador: 'NEAR Intents', keeper: 'Shield', cazador: 'A liquidator' };
    const suyas = mundo.txs.filter((t) => nombres[t.que]);
    $('dentro-n').textContent = `${mundo.txs.length} transactions so far.`;
    $('lista-txs').replaceChildren(...suyas.slice().reverse().map((t) => el('li', {}, el('span', { textContent: t.hash.slice(0, 10) + '…' }), el('span', { textContent: `${de[t.quien]}: ${nombres[t.que]}` }), el('span', { textContent: entero(Number(t.gas)) + ' gas' }))));
  }
  const pagos = () => $('v-quien').querySelector('ul');
  /** Shows one step, and leaves the keyboard on it. */
  const paso = (id) => {
    for (const p of ['p-prestar', 'p-guardar', 'p-campana', 'p-noche', 'p-lunes']) $(p).hidden = p !== id;
    const f = $(id).querySelector('input:checked, input[type="range"], .suceso');
    if (f) f.focus({ preventScroll: true });
  };
  const lleno = (r) => r.style.setProperty('--lleno', ((r.value - r.min) / (r.max - r.min)) * 100 + '%');
  const fallo = (e) => { $('fallo').hidden = false; $('fallo').textContent = `This browser couldn't run the copy of the chain: ${e.message || e}`; };

  // ----- 1. borrow
  const limiteDe = (deuda) => deuda / (ACCIONES * LIMITE);
  function deuda() {
    const n = Number($('deuda').value);
    lleno($('deuda'));
    $('deuda-n').textContent = usd(n);
    $('b-prestar').textContent = `Borrow ${usd(n)}`;
    $('deuda-t').replaceChildren('NVIDIA is at $135. Below ', el('b', { textContent: usd(limiteDe(n)) }), ' a share, your loan can be liquidated.');
    dibujo.mia = [[0, limiteDe(n)]];
    pintar(); rotular();
  }
  $('deuda').addEventListener('input', deuda);
  $('p-prestar').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const n = Number($('deuda').value), b = $('b-prestar');
    b.disabled = true; b.textContent = 'Borrowing…';
    try {
      await traer;
      await mundo.pedir(n);
      const l = await pantallas();
      dibujo.mia = [[0, l.limite]]; pintar(); rotular(); lista();
      $('intento').hidden = false;
      paso('p-guardar'); reserva();
    } catch (e) { fallo(e); }
    b.disabled = false;
  });

  // ----- 2. hide a reserve
  function reserva() {
    const n = Number($('reserva').value);
    lleno($('reserva'));
    $('reserva-n').textContent = usd(n);
    $('b-guardar').textContent = n ? `Hide ${usd(n)}` : 'Go without it';
  }
  $('reserva').addEventListener('input', reserva);
  $('p-guardar').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const n = Number($('reserva').value);
    try {
      await mundo.guardar(n);
      $('f-reserva').hidden = !n;
      $('v-detras').replaceChildren(n ? tachado(16) : 'Nothing');
      $('f-cuando').hidden = $('f-quien').hidden = !n;
      const t = tachado(30); t.id = 'v-cuando'; $('v-cuando').replaceWith(t);
      $('v-quien').replaceChildren(tachado(24));
      await pantallas();
      $('v-intento').textContent = n ? `You have hidden ${usd(n)}, and nothing new has appeared here.` : '';
      paso('p-campana');
    } catch (e) { fallo(e); }
  });

  // ----- 3. the weekend
  function campanada() {
    try {
      const c = new (window.AudioContext || window.webkitAudioContext)(), t = c.currentTime;
      for (const golpe of [0, 0.42, 0.84]) for (const [f, v, d] of [[523, 0.1, 1.9], [1318, 0.06, 1.3], [2217, 0.035, 0.8], [3180, 0.02, 0.5]]) {
        const o = c.createOscillator(), a = c.createGain();
        o.frequency.value = f; a.gain.setValueAtTime(0, t + golpe); a.gain.linearRampToValueAtTime(v, t + golpe + 0.006); a.gain.exponentialRampToValueAtTime(0.0001, t + golpe + d);
        o.connect(a).connect(c.destination); o.start(t + golpe); o.stop(t + golpe + d);
      }
      setTimeout(() => c.close(), 4000);
    } catch (e) { /* no sound here: the bell is also seen */ }
  }
  /** The price along the weekend: calm at first, and most of the fall from Sunday on. */
  function camino(caida) {
    const v = [];
    for (let i = 1; i <= PASOS; i++) {
      const u = i / PASOS, s = Math.min(1, Math.max(0, (u - 0.16) / 0.74)), f = s * s * (3 - 2 * s);
      v.push(PRECIO * (1 - (caida / 100) * f) * (1 + (u < 1 ? (suerte(i, 7) - 0.5) * 0.012 * (1 - f * 0.4) : 0)));
    }
    return v;
  }
  const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function tablero(hora, precio) {
    const p = Object.fromEntries(NY.formatToParts(new Date(hora * 1000)).map((z) => [z.type, z.value]));
    $('t-hora').textContent = `${p.weekday.toUpperCase()} ${p.hour}:${p.minute}`;
    $('t-precio').textContent = `NVDA ${precio.toFixed(2)}`;
    const c = (precio / PRECIO - 1) * 100;
    $('t-caida').textContent = Math.abs(c) < 0.05 ? '' : `${c < 0 ? '−' : '+'}${Math.abs(c).toFixed(1)}%`;
    $('t-caida').className = c < 0 ? 'baja' : '';
  }
  const cuando = (hora) => { const p = Object.fromEntries(NY.formatToParts(new Date(hora * 1000)).map((z) => [z.type, z.value])); return `${p.weekday} ${p.hour}:${p.minute}`; };
  const hora = (luz) => { document.documentElement.dataset.hora = luz; };
  const dice = (a, b) => { $('suceso').textContent = a; $('suceso-t').textContent = b; };

  async function alPagar(r, i) {
    dibujo.pagos.push({ i, p: r.precio });
    dibujo.mia.push([i, r.despues.limite]);
    pintar(); rotular();
    if (!pagos()) $('v-quien').replaceChildren(el('ul', { className: 'pagos' }), tachado(24));
    pagos().append(el('li', {}, el('span', { textContent: cuando(r.hora) }), el('span', { textContent: usd(r.pagado) }), el('span', { textContent: corta(r.vault) })));
    dice(`Shield pays ${usd(r.pagado)} of your debt.`, i <= VIERNES ? 'At the close, before any fall: with New York shut, it plans for another 10% down.' : `From an address that nobody had seen, and that is empty again. You're safe down to ${usd(r.despues.limite)}.`);
    await pantallas(); lista();
    await pausa(1500);
  }
  async function alVender(v, i) {
    const tuyo = v.victima === 'tu';
    if (tuyo) seLiquida = true; else dibujo.corte = i + 1;
    pintar(); rotular(); lista();
    dice(tuyo ? 'Your loan is liquidated.' : 'Without Shield, the loan is liquidated.', `${cto(v.perdidas)} of the ${ACCIONES} shares are gone at ${usd(v.precio)}, ${usd(v.castigo)} of them as a penalty.`);
    if (tuyo) await pantallas();
    await pausa(1900);
  }

  $('p-campana').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const caida = Number(new FormData(ev.target).get('caida'));
    try {
      campanada();
      const conReserva = mundo.reserva > 0;
      $('v-intento').textContent = ''; dibujo.suya = dibujo.mia[0][1]; dibujo.pagos = []; dibujo.corte = null; seLiquida = false;
      if (!conReserva) dibujo.mia = null;
      paso('p-noche'); prisa = false; dice('New York is closed.', 'NVIDIA still trades on BNB Chain, and loans can be liquidated at any hour.');
      hora('noche'); mundo.cerrar(true); mundo.reloj(base.hora); tablero(base.hora, PRECIO); rotular();
      $('escena').scrollIntoView({ block: 'center', behavior: quieto ? 'auto' : 'smooth' });
      await anima(1500, (u) => { dibujo.noche = u; dibujo.luces = 1 - u; });
      await pausa(500);
      const primero = await mundo.vigilar();
      if (primero) await alPagar(primero, VIERNES);
      const precios = camino(caida), vivos = new Set(['vecino', 'tu']);
      for (let k = 0; k < PASOS; k++) {
        const t0 = performance.now(), p = precios[k], i = VIERNES + k;
        const h = base.hora + Math.round(((k + 1) / PASOS) * HORAS * 3600);
        mundo.reloj(h);
        await mundo.fijar(p);
        tablero(h, p);
        await anima(90, (u) => { dibujo.precios[i] = SUELO + (p - SUELO) * u; });
        const r = await mundo.vigilar();
        if (r) await alPagar(r, i);
        for (const q of vivos) {
          const l = await mundo.prestamo(q);
          if (l.ltv < LIMITE * 100 - 0.01) continue;
          const v = await mundo.liquidar(q);
          if (v.ok) { vivos.delete(q); await alVender(v, i); }
        }
        await pausa(Math.max(0, 140 - (performance.now() - t0)));
      }
      await lunes();
    } catch (e) { fallo(e); }
  });

  async function lunes() {
    mundo.cerrar(false);
    hora('dia');
    await anima(1500, (u) => { dibujo.noche = 1 - u; dibujo.luces = u; });
    const p = mundo.w.precio;
    for (let k = 0; k < LUNES; k++) { dibujo.precios.push(p * (1 + (suerte(k, 3) - 0.5) * 0.01)); pintar(); await pausa(70); }
    const tu = await mundo.prestamo('tu'), el2 = await mundo.prestamo('vecino'), n = mundo.rescates.length;
    const pagado = mundo.rescates.reduce((s, r) => s + r.pagado, 0), v = mundo.ventas.find((z) => z.victima === 'vecino'), mia = mundo.ventas.find((z) => z.victima === 'tu');
    $('final').textContent = seLiquida
      ? (n ? 'Monday. Your reserve ran out, and nobody can defend a loan with nothing.' : 'Monday. There was nothing behind your loan, and it is gone.')
      : v ? `Monday. You still have your ${ACCIONES} shares.` : `Monday. Everybody still has their shares, and your loan is ${n ? 'safer than on Friday' : 'as it was'}.`;
    const fila = (q, a, b, malo, color = true) => el('tr', {}, el('th', { scope: 'row', textContent: q }), el('td', { textContent: a, className: color ? (seLiquida ? 'suya' : 'mia') : '' }), el('td', { textContent: b, className: malo ? 'suya' : '' }));
    $('tabla-final').replaceChildren(
      fila('Shares left', cto(tu.acciones), cto(el2.acciones), !!v),
      fila('Penalty', mia ? usd(mia.castigo) : '$0', v ? usd(v.castigo) : '$0', !!v),
      fila('Paid from the reserve', usd(pagado), '$0', false, false));
    $('b-abrir').hidden = !n;
    lista();
    if (window.shieldApp) window.shieldApp.hecho('crash');
    paso('p-lunes');
    if (innerWidth < 860) $('cartera').scrollIntoView({ block: 'start', behavior: quieto ? 'auto' : 'smooth' });
  }

  $('b-otra').addEventListener('click', async () => {
    Object.assign(dibujo, { precios: [134.2, 135.9, 134.8, 135.4, 135], luces: 1, noche: 0, suya: null, mia: null, pagos: [], corte: null });
    $('v-intento').textContent = ''; seLiquida = false;
    $('v-detras').textContent = 'Nothing'; $('f-reserva').hidden = $('f-cuando').hidden = $('f-quien').hidden = $('intento').hidden = $('b-abrir').hidden = true;
    await nueva(); await pantallas(); tablero(base.hora - 900, PRECIO); lista();
    paso('p-prestar'); deuda();
    if (innerWidth < 860) $('cartera').scrollIntoView({ block: 'start', behavior: quieto ? 'auto' : 'smooth' });
  });

  $('b-liquidar').addEventListener('click', async () => {
    const r = await mundo.liquidar('tu');
    $('v-intento').textContent = r.ok ? 'Done: the shares are gone.' : r.error === 'position is healthy' ? 'Lista\'s contract says no: “position is healthy”.' : 'There is no loan left.';
    if (r.ok) { seLiquida = true; await pantallas(); }
  });
  $('b-saltar').addEventListener('click', () => { prisa = true; });
  // private before, provable after: the rule and the addresses, never what is left
  $('b-abrir').addEventListener('click', async () => {
    const malos = await mundo.comprobar();
    const c = $('v-cuando'); c.removeAttribute('role'); c.removeAttribute('aria-label'); c.textContent = 'The debt would reach 70% of the shares\' value after another 10% fall'; void c.offsetWidth; c.classList.add('abierto');
    for (const li of pagos().children) if (!li.querySelector('.si')) li.append(el('span', { className: 'si', textContent: '✓' }));
    $('v-intento').textContent = malos ? 'Some address does not match.' : 'Each address was made from your loan and a secret, before the fall. It could only repay your debt or give the money back to you. What is left stays yours to know.';
    $('b-abrir').hidden = true;
  });

  addEventListener('resize', () => { medir(); rotular(); });
  deuda(); medir(); rotular();
  document.fonts && document.fonts.ready.then(() => { medir(); rotular(); });
})();
