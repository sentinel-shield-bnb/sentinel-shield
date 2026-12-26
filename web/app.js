// What the pages of the app share: which of the four things the visitor has already done to the loan, kept
// on this tab only; where to go next; and the code of a judge's link, which any page can bring.
(function () {
  'use strict';
  const PASOS = { crash: ['crash.html', 'crash the market'], save: ['live.html', 'save it yourself'], rob: ['near.html', 'rob the reserve'], check: ['verificar.html', 'check our word'] };
  const ORDEN = Object.keys(PASOS);
  const leer = (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
  const guardar = (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) { /* private browsing: it just isn't remembered */ } };
  const hechos = () => (leer('shield.hechos') || '').split(',').filter((x) => ORDEN.includes(x));

  /** The next of the four that is still to be done, after `paso`; or back to the loan. */
  function siguiente(paso) {
    const h = hechos(), i = ORDEN.indexOf(paso);
    const q = [...ORDEN.slice(i + 1), ...ORDEN.slice(0, i)].find((p) => !h.includes(p));
    return q ? { href: PASOS[q][0], texto: `Next: ${PASOS[q][1]}` } : { href: './', texto: 'Back to the loan' };
  }
  function marcar() {
    const h = hechos();
    for (const a of document.querySelectorAll('[data-paso]')) a.classList.toggle('hecho', h.includes(a.dataset.paso));
    for (const a of document.querySelectorAll('[data-tras]')) {
      const s = siguiente(a.dataset.tras);
      a.href = s.href;
      a.textContent = s.texto;
      a.hidden = !h.includes(a.dataset.tras);
    }
    const n = document.getElementById('cuantas'), todo = h.length === ORDEN.length;
    if (n) n.textContent = todo ? 'You have tried everything, and the loan is still standing.' : h.length ? `${h.length} of 4 done.` : '';
    // and whoever has done the four finds the front page changed
    if (todo && document.getElementById('peor')) {
      document.getElementById('peor').textContent = 'You did your worst.';
      document.getElementById('entrada').textContent = 'You crashed its market, saved it, tried to rob it and checked our word. It is still standing.';
    }
  }
  /** One of the four is done. */
  function hecho(paso) {
    const h = hechos();
    if (!h.includes(paso)) guardar('shield.hechos', [...h, paso].join(','));
    marcar();
  }

  // a link with a code can lead to any page; the one with the button finds it here
  const codigo = (/^#(?:code=)?([A-Za-z0-9_-]{22})$/.exec(location.hash) || [])[1];
  if (codigo) guardar('shield.codigo', codigo);
  const conCodigo = document.getElementById('con-codigo');
  if (conCodigo) conCodigo.hidden = !leer('shield.codigo');

  // a link can lead to a part that is folded
  const abrir = () => {
    const d = /^#[a-z]+$/.test(location.hash) && document.querySelector(`details${location.hash}`);
    if (d) { d.open = true; d.scrollIntoView(); }
  };
  window.addEventListener('hashchange', abrir);
  abrir();

  window.shieldApp = { hecho, hechos, siguiente, marcar, codigo: () => leer('shield.codigo') };
  marcar();
  window.addEventListener('pageshow', marcar);
})();
