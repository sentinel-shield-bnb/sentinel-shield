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

  // the way into one's own wallet: the one that this browser has made (cartera.js), or the app for phones
  const tiene = () => { try { return !!JSON.parse(localStorage.getItem('shield.pasaporte')).direccion; } catch (e) { return false; } };
  if (tiene()) for (const a of document.querySelectorAll('[data-wallet]')) { a.textContent = a.dataset.wallet === 'largo' ? 'Open your wallet' : 'Open wallet'; a.href = 'app.html'; }

  window.shieldApp = { hecho, hechos, siguiente, marcar, codigo: () => leer('shield.codigo') };
  marcar();
  window.addEventListener('pageshow', marcar);

  // where to get the app for phones: movil.json says it (deploy/instalar_web.sh, movil/compilar.sh). A phone is shown its
  // own way and how to open the one that it has, and a computer both ways and a code to take one of them to a phone
  const SO = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform || '')) ? 'ios' : /Android/i.test(navigator.userAgent) ? 'android' : '';
  const todos = (s) => document.querySelectorAll(s), ver = (s, si) => { for (const e of todos(s)) e.hidden = !si; };
  if (todos('[data-tienda]').length) {
    ver('[data-en-ordenador]', !SO);
    ver('[data-abre]', !!SO);
    // on Android, the link itself knows where to go if the app isn't there
    if (SO === 'android') for (const a of todos('[data-abre] a')) a.href = 'intent://open#Intent;scheme=shieldh10x;package=xyz.h10xindex.shield;S.browser_fallback_url=https%3A%2F%2Fshield.h10xindex.xyz%2Fget;end';
    const BIEN = { ios: /^https:\/\/testflight\.apple\.com\/join\/\w+$/, android: /^[\w.-]+\.apk$/ }, NOMBRE = { ios: 'iPhone', android: 'Android' };
    fetch('movil.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((x) => {
      const hay = Object.keys(BIEN).filter((k) => BIEN[k].test(x[k] || ''));
      for (const a of todos('[data-tienda]')) {
        const k = a.dataset.tienda;
        a.hidden = !hay.includes(k) || (!!SO && SO !== k);
        if (!a.hidden) a.href = x[k];
        a.classList.toggle('secundario', !SO && hay.length > 1);
      }
      for (const a of todos('[data-tienda-de]')) a.hidden = !hay.includes(a.dataset.tiendaDe) || (!!SO && SO !== a.dataset.tiendaDe);
      const falta = SO ? !hay.includes(SO) : !hay.length;
      ver('[data-tienda-no]', falta);
      if (falta && hay.length) for (const p of todos('[data-tienda-no]')) p.textContent = `The one for ${NOMBRE[SO]} isn't out yet. The one for ${NOMBRE[hay[0]]} is.`;
    });
  }

  // the app for phones (movil/): its rooms go over the dapp's, once all of it is here
  if (document.documentElement && document.documentElement.dataset.movil && document.getElementById('app')) document.addEventListener('DOMContentLoaded', () => { for (const s of ['sinnombre.js', 'movil.js']) { const g = document.createElement('script'); g.src = s; g.async = false; document.head.append(g); } });
})();
