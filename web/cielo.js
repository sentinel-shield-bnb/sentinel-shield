// This site keeps the hours of New York's regular session: day while it is open, night while it isn't.
(() => {
  'use strict';
  // NYSE's holidays, and the days it closes at 13:00
  const FIESTAS = '2026-12-25 2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24';
  const MEDIAS = '2026-12-24 2027-11-26';
  function abierta(ms) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    const dia = `${p.year}-${p.month}-${p.day}`, minuto = p.hour * 60 + Number(p.minute);
    return !/^S/.test(p.weekday) && !FIESTAS.includes(dia) && minuto >= 570 && minuto < (MEDIAS.includes(dia) ? 780 : 960);
  }
  globalThis.shieldCielo = { abierta };
  if (typeof document === 'undefined') return;
  function mirar() {
    const si = abierta(Date.now()), p = document.getElementById('hora-ny');
    // on the home page the sky follows the bell (finde.js)
    if (!document.documentElement.hasAttribute('data-campana')) {
      document.documentElement.dataset.hora = si ? 'dia' : 'noche';
      const m = document.querySelector('meta[name="theme-color"]');
      if (m) m.content = si ? '#a5d0f5' : '#17143d';
      if (p) p.textContent = si ? 'It’s day here: New York’s regular session is open.' : 'It’s night here: New York’s regular session is closed.';
    }
  }
  mirar();
  document.addEventListener('DOMContentLoaded', mirar);
  setInterval(mirar, 30_000);
})();
