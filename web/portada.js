'use strict';
// The home page: the crash simulator, the week with «now» on it, and what Shield's radar has found on
// Lista (datos/resumen.json). Nothing is sent anywhere.
(() => {
  const $ = (id) => document.getElementById(id);
  const entero = (n) => Math.round(n).toLocaleString('en-US');
  const usd = (n) => '$' + entero(n);
  const uno = (n, palabra) => `${entero(n)} ${palabra}${n === 1 ? '' : 's'}`;

  // ----- the simulator
  function pintar() {
    const caida = Number($('caida').value);
    const r = window.shieldSimulador.simular({ caida });
    $('caida-valor').textContent = `−${caida}%`;
    const barra = (id, ltv, clase) => {
      $(id).style.setProperty('width', Math.min(100, ltv).toFixed(1) + '%');
      $(id).className = clase;
    };
    barra('barra-solo', r.solo.ltv, r.solo.liquidado ? 'mal' : r.solo.ltv >= 70 ? 'justo' : 'solo');
    barra('barra-shield', r.shield.ltv, '');
    $('ltv-solo').textContent = r.solo.liquidado ? 'Liquidated' : `${r.solo.ltv.toFixed(1)}% LTV`;
    $('ltv-solo').className = 'ltv-n' + (r.solo.liquidado ? ' baja' : '');
    $('texto-solo').textContent = r.solo.liquidado
      ? `The shares are seized at the low, plus up to ${usd(r.solo.castigo)} in penalty.`
      : 'Still under its limit, with nobody watching it.';
    $('ltv-shield').textContent = `${r.shield.ltv.toFixed(1)}% LTV`;
    $('texto-shield').textContent = `${usd(r.shield.movido)} moved from the owner's reserve into their own debt, in ${uno(r.shield.rescates, 'rescue')}. Penalty: $0.`;
  }
  // read out once the slider rests, not on every step
  const anunciar = () => {
    $('sim-voz').textContent = `Stock down ${$('caida').value} percent. On its own: ${$('ltv-solo').textContent}. With Shield: ${$('ltv-shield').textContent}.`;
  };
  $('caida').addEventListener('input', pintar);
  $('caida').addEventListener('change', anunciar);
  for (const b of document.querySelectorAll('[data-caida]')) {
    b.addEventListener('click', () => {
      $('caida').value = b.dataset.caida;
      pintar();
      anunciar();
    });
  }
  pintar();

  // ----- the week: where New York's clock is right now
  const partesNY = (ms, o) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...o }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const horaNY = (ms) => partesNY(ms, { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const DIAS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  function ahora() {
    const p = horaNY(Date.now());
    const dia = DIAS.indexOf(p.weekday);
    const horas = dia * 24 + Number(p.hour) + Number(p.minute) / 60;
    $('tira').style.setProperty('--ahora', ((horas / 168) * 100).toFixed(2) + '%');
    $('tira').classList.add('viva');
    [...$('dias').children].forEach((x, i) => { x.className = i === dia ? 'hoy' : ''; });
  }
  ahora();
  setInterval(ahora, 60_000);

  // ----- what the radar has found
  function cuando(ms) {
    const hoy = horaNY(ms).weekday === horaNY(Date.now()).weekday && ms - Date.now() < 86_400_000;
    return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: hoy ? undefined : 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
  }
  function hace(ms) {
    const m = Math.max(1, Math.round((Date.now() - ms) / 60_000));
    return m < 90 ? `${uno(m, 'minute')} ago` : `${uno(m / 60, 'hour')} ago`;
  }
  function vivo(d) {
    if (d.version) $('version').textContent = 'v' + d.version;
    const w = d.wallStreet;
    $('bolsa').textContent = w && w.nextChange > Date.now() ? `Right now New York is ${w.open ? 'open' : 'closed'}, until ${cuando(w.nextChange)} there.` : '';
    const L = d.loans || {}, q = d.liquidations || {};
    if (!L.count) return;
    $('radar-n').textContent = usd(L.debtUsd);
    $('radar-t').textContent = (d.coverage || {}).complete
      ? `is borrowed against stocks on Lista, in ${uno(L.count, 'loan')}.`
      : `is borrowed against stocks on Lista, in the ${uno(L.count, 'loan')} our radar has found so far.`;
    // the smallest fall of all stocks at once that would put loans within a liquidator's reach
    const e = (d.exposure || []).find((x) => x.dropPct >= 10 && x.loans > 0);
    $('caen').hidden = !e;
    if (e) {
      $('caen-n').textContent = uno(e.loans, 'loan');
      $('caen-t').textContent = `could be liquidated if stocks fell ${e.dropPct}%. NVIDIA fell 17% on DeepSeek Monday.`;
    }
    $('liq').hidden = !(q.dated > 0);
    if (q.dated > 0) {
      $('liq-n').textContent = `${entero(q.offHours)} of ${entero(q.dated)}`;
      $('liq-t').textContent = `liquidations of these loans came while Wall Street was closed.${q.penaltyUsd >= 1 ? ` In all, borrowers lost about ${usd(q.penaltyUsd)} in penalties.` : ''}`;
    }
    $('radar-hace').textContent = d.generated_ms ? `, ${hace(d.generated_ms)}` : '';
    $('vivo').hidden = false;
  }
  async function cargar() {
    try {
      const r = await fetch('datos/resumen.json?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) vivo(await r.json());
    } catch (e) { /* no data yet: the page reads the same without these lines */ }
  }
  cargar();
  setInterval(cargar, 120_000);
})();
