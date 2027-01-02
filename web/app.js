// What the pages share: which of the visit's four steps have been taken, kept on this tab only; where to go next from a page
// that does one of them on its own; and the code of a judge's link, which any page can bring.
(function () {
  'use strict';
  const PASOS = { borrow: 'judges.html#borrow', save: 'judges.html#danger', rob: 'judges.html#rob', check: 'judges.html#check' };
  const ORDEN = Object.keys(PASOS);
  const leer = (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
  const guardar = (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) { /* private browsing: it just isn't remembered */ } };
  // the crash is not one of the four: it has a page of its own
  const hechos = () => (leer('shield.hechos') || '').split(',').filter((x) => x === 'crash' || ORDEN.includes(x));

  /** The step of the visit that is still to be done, after `paso`; or a loan of one's own. */
  function siguiente(paso) {
    const h = hechos(), i = ORDEN.indexOf(paso);
    const q = [...ORDEN.slice(i + 1), ...ORDEN.slice(0, i + 1)].find((p) => !h.includes(p));
    return q ? { href: PASOS[q], texto: h.some((p) => ORDEN.includes(p)) ? 'Go on with the visit' : 'Now with real money' } : { href: 'app.html', texto: 'Now with a loan of your own' };
  }
  function marcar() {
    const h = hechos();
    for (const a of document.querySelectorAll('[data-tras]')) {
      const s = siguiente(a.dataset.tras);
      a.href = s.href;
      a.textContent = s.texto;
      a.hidden = !h.includes(a.dataset.tras);
    }
  }
  /** One of them is done. */
  function hecho(paso) {
    const h = hechos();
    if (!h.includes(paso)) guardar('shield.hechos', [...h, paso].join(','));
    marcar();
  }

  // a link with a code can lead to any page; the one with the button finds it here
  const codigo = (/^#(?:code=)?([A-Za-z0-9_-]{22})$/.exec(location.hash) || [])[1];
  if (codigo) guardar('shield.codigo', codigo);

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

  /**
   * The clock of whoever waits for a rescue, in seconds, downwards: from what it can take (`tope`), and from `pagado` at the
   * most once NEAR Intents has paid, which is most of it. That jump goes down quickly and not at once. It stops at zero.
   */
  window.shieldCuentaAtras = ({ tope, pagado }, desde = Date.now(), ahora = Date.now) => {
    let fin = desde + tope * 1000, ve = Infinity;
    const falta = () => Math.max(0, Math.ceil((fin - ahora()) / 1000));
    return { pagado: () => { fin = Math.min(fin, ahora() + pagado * 1000); pagado = Infinity; }, lee: () => (ve = ve === Infinity ? falta() : Math.min(ve, Math.max(falta(), ve - 2))) };
  };
  window.shieldApp = { hecho, hechos, siguiente, marcar, codigo: () => leer('shield.codigo') };
  marcar();
  window.addEventListener('pageshow', marcar);

  // where to get the app for phones: movil.json says it (deploy/instalar_web.sh, movil/compilar.sh). Both are always there,
  // a phone's own first, and the one that isn't out yet says so. A phone is told how to open the one that it has, and a
  // computer has a code to take one of them to a phone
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
        const k = a.dataset.tienda, sale = hay.includes(k);
        a.hidden = !hay.length;
        if (sale) a.href = x[k]; else a.textContent = `${NOMBRE[k]}, soon`;
        a.classList.toggle('pronto', !sale);
        a.classList.toggle('suya', SO === k);
        a.classList.toggle('secundario', !sale || (SO ? SO !== k : hay.length > 1));
      }
      for (const a of todos('[data-tienda-de]')) a.hidden = !hay.includes(a.dataset.tiendaDe) || (!!SO && SO !== a.dataset.tiendaDe);
      ver('[data-tienda-no]', !hay.length);
    });
  }

  // the app for phones (movil/): its rooms go over the dapp's, once all of it is here
  if (document.documentElement && document.documentElement.dataset.movil && document.getElementById('app')) document.addEventListener('DOMContentLoaded', () => { for (const s of ['sinnombre.js', 'movil.js']) { const g = document.createElement('script'); g.src = s; g.async = false; document.head.append(g); } });
})();
