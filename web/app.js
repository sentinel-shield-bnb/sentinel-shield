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
    return q ? { href: PASOS[q][0], texto: `Next: ${PASOS[q][1]}` } : { href: 'app.html', texto: 'Now with a loan of your own' };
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
    if (n) n.hidden = !h.length;
    // and whoever has done the four finds the page of the challenges changed
    if (todo && document.getElementById('reto-t')) {
      document.getElementById('reto-t').textContent = 'You did your worst.';
      document.getElementById('reto-l').textContent = 'You crashed its market, saved it, tried to rob it and checked our word. It is still standing.';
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

  // the row of places inside a part is wider than a phone: the one where we are comes into sight
  const aqui = document.querySelector('.apartados [aria-current]');
  if (aqui) { const n = aqui.parentElement; n.scrollLeft = aqui.offsetLeft - n.offsetLeft - (n.clientWidth - aqui.offsetWidth) / 2; }

  // the way into one's own wallet knows whether this device has made one (cartera.js)
  const tiene = () => { try { return !!JSON.parse(localStorage.getItem('shield.pasaporte')).direccion; } catch (e) { return false; } };
  for (const a of document.querySelectorAll('[data-wallet]')) if (tiene()) a.textContent = a.dataset.wallet === 'largo' ? 'Open your wallet' : 'Open wallet';

  window.shieldApp = { hecho, hechos, siguiente, marcar, codigo: () => leer('shield.codigo') };
  marcar();
  window.addEventListener('pageshow', marcar);

  // where to get the app for phones, when it is somewhere: movil/compilar.sh writes it
  const movil = document.getElementById('en-el-movil');
  if (movil) fetch('movil.json').then((r) => (r.ok ? r.json() : {})).then((x) => {
    const va = { ios: /^https:\/\/testflight\.apple\.com\/join\/\w+$/, android: /^[\w.-]+\.apk$/ };
    for (const a of movil.querySelectorAll('[data-en]')) if (va[a.dataset.en].test(x[a.dataset.en] || '')) { a.href = x[a.dataset.en]; a.hidden = movil.hidden = false; }
  }).catch(() => {});

  // the app for phones (movil/): its rooms go over the dapp's, once all of it is here
  if (document.documentElement && document.documentElement.dataset.movil && document.getElementById('app')) document.addEventListener('DOMContentLoaded', () => { const g = document.createElement('script'); g.src = 'movil.js'; document.head.append(g); });
})();
