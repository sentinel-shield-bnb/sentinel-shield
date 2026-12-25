// Alerts on this device, from the owner's panel. The browser makes a subscription of its own; this page
// hands it to the enclave published with the website, encrypted with a key that comes from the panel's, and
// the enclave sends each alert encrypted for this device alone. No account and no app: iPhone (from the
// Home Screen), Android and computers all have this in the browser.
(function () {
  'use strict';
  const te = new TextEncoder();
  const AAD_PIDE = 'shield-alerts-v1';
  const AAD_RESPONDE = 'shield-alerts-reply-v1';
  const bytes = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const texto = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  /** The same key the enclave derives from the panel's (agente/src/alertas.mjs). */
  async function derivar(k) {
    const base = await crypto.subtle.importKey('raw', bytes(k), 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('shield'), info: te.encode(AAD_PIDE) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function cerrar(clave, m) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(AAD_PIDE) }, clave, te.encode(JSON.stringify(m)));
    return { v: 1, alg: 'A256GCM', iv: texto(iv), ct: texto(ct) };
  }
  async function abrir(clave, c) {
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(c.iv), additionalData: te.encode(AAD_RESPONDE) }, clave, bytes(c.ct))));
  }

  const zona = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  const enCasa = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // an iPad says it is a Mac, with fingers
  const esIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const sabe = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  function esteAparato() {
    const u = navigator.userAgent;
    const que = /iPhone/.test(u) ? 'iPhone' : esIos() ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Macintosh/.test(u) ? 'Mac' : /Linux|CrOS/.test(u) ? 'Linux' : 'Browser';
    const con = /Edg\//.test(u) ? 'Edge' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : '';
    return con && !['iPhone', 'iPad'].includes(que) ? `${que}, ${con}` : que;
  }

  /** What an alert looks like, drawn on the page. */
  function dibujo(el, titulo, cuerpo) {
    return el('div', { class: 'aviso-dibujo', role: 'img', 'aria-label': `An alert: ${titulo}. ${cuerpo}` },
      el('img', { src: 'icono-192.png', alt: '', width: '40', height: '40' }),
      el('div', {}, el('strong', {}, titulo), el('span', {}, cuerpo)));
  }

  /** The card on the demo: what it is and what it looks like. Nothing to press. */
  function muestra({ caja, el }) {
    caja.replaceChildren(el('article', { class: 'tarjeta alertas' }, el('h3', {}, 'Alerts on your devices'),
      dibujo(el, 'Shield paid 2.10 USDT', 'Your TSLAB loan crossed its line and is safe again. No shares sold.'),
      el('p', { class: 'det' }, 'iPhone, Android or computer, with no app to install. Each alert leaves the enclave through the Nym mixnet, encrypted for that device: Apple and Google carry it and can’t read it.')));
  }

  /** The card on the real panel. `k`: the panel's key. */
  async function montar({ k, caja, el }) {
    const carta = (...x) => caja.replaceChildren(el('article', { class: 'tarjeta alertas' }, el('h3', {}, 'Alerts'), ...x.filter(Boolean)));
    const nota = (t) => el('p', { class: 'det' }, t);
    const boton = (t, f, clase = 'boton') => {
      const b = el('button', { type: 'button', class: clase }, t);
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await f();
        } catch (e) {
          pintar(e.message || String(e));
        }
      });
      return b;
    };
    let origen = null;
    let estado = null;
    let registro = null;
    let sub = null;
    const clave = await derivar(k);
    async function pedir(m) {
      let r;
      try {
        r = await fetch(`${origen}/alerts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(await cerrar(clave, { t: Date.now(), ...m })) });
      } catch (e) {
        throw new Error('The enclave does not answer now. Try again in a minute.');
      }
      const x = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(x.error ? `The enclave says: ${x.error}.` : 'The enclave did not take it.');
      return abrir(clave, x);
    }

    async function encender() {
      // the browser only asks right after a touch: this goes first
      const p = await Notification.requestPermission();
      if (p !== 'granted') return pintar();
      sub = await registro.pushManager.getSubscription();
      // one made with another key (another enclave) can't be used
      if (sub && texto(sub.options.applicationServerKey || new ArrayBuffer(0)) !== estado.key) {
        await sub.unsubscribe();
        sub = null;
      }
      sub = sub || await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(estado.key) });
      const j = sub.toJSON();
      estado = await pedir({ op: 'on', sub: { endpoint: j.endpoint, keys: j.keys }, name: esteAparato(), zone: zona() });
      pintar(estado.sent && estado.sent < 300 ? 'Done. The first one is on its way: it crosses the mixnet, so give it a few seconds.' : 'This device is on, but its first alert has not gone through. Send a test in a minute.');
    }
    async function apagar() {
      const e = sub.endpoint;
      estado = await pedir({ op: 'off', endpoint: e });
      await sub.unsubscribe().catch(() => null);
      sub = null;
      pintar();
    }

    function pintar(dicho) {
      const otros = (estado && estado.devices) || [];
      const lista = otros.length ? nota(`On: ${otros.map((d) => `${d.name} (since ${d.since})`).join(' · ')}`) : null;
      const di = dicho ? el('p', { class: 'dicho', role: 'status' }, dicho) : null;
      if (Notification.permission === 'denied') return carta(el('p', {}, 'This browser blocks Shield’s alerts. Allow them in its settings, under notifications, and come back.'), di, lista);
      if (estado.on && sub) {
        const opcion = (v, titulo, porque) => {
          const i = el('input', { type: 'radio', name: 'cuando', value: v, id: `cuando-${v}` });
          i.checked = (estado.mode || 'now') === v;
          i.addEventListener('change', async () => {
            try {
              estado = await pedir({ op: 'mode', endpoint: sub.endpoint, mode: v, zone: zona() });
              pintar();
            } catch (e) {
              pintar(e.message);
            }
          });
          return el('label', { for: `cuando-${v}` }, i, el('span', {}, el('strong', {}, titulo), porque));
        };
        return carta(el('p', {}, 'This device is on. What needs you comes at once.'), di,
          el('fieldset', { class: 'cuando' }, el('legend', {}, 'And when Shield pays?'),
            opcion('now', 'Tell me at once', 'Whoever carries the alert can’t read it, but could match its time with the rescue on BNB Chain.'),
            opcion('daily', 'Every morning at nine', 'Whatever happened. From outside, a day with a rescue looks like a quiet one.')),
          el('div', { class: 'botones' }, boton('Send me a test', async () => {
            const r = await pedir({ op: 'test', endpoint: sub.endpoint });
            pintar(r.sent && r.sent < 300 ? 'Sent. It should be here in a few seconds.' : 'It has not gone through. Try again in a minute.');
          }, 'boton secundario'), boton('Turn it off here', apagar, 'boton secundario')), lista);
      }
      return carta(el('p', {}, 'Shield can tell you here when it pays, and when something needs you.'), di, el('div', { class: 'botones' }, boton('Alert me here', encender)), lista,
        nota('Each alert leaves the enclave through the Nym mixnet, encrypted for this device: whoever carries it can’t read it.'));
    }

    try {
      const r = await fetch('tee-app.json', { cache: 'no-store' });
      const app = r.ok ? await r.json() : null;
      const o = app && String(app.origen).replace(/\/+$/, '');
      if (!o || !/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(o)) return; // no enclave, no alerts
      origen = o;
      if (!sabe()) {
        // on an iPhone the browser only has them for what is on the Home Screen
        return carta(el('p', {}, esIos() && !enCasa()
          ? 'On an iPhone, alerts work from the Home Screen. Tap Share, then «Add to Home Screen», open Shield from there and turn them on.'
          : 'This browser has no alerts. Open your panel’s link in Safari, Chrome, Edge or Firefox.'));
      }
      registro = await navigator.serviceWorker.register('avisos-sw.js');
      await navigator.serviceWorker.ready;
      sub = await registro.pushManager.getSubscription();
      estado = await pedir({ op: 'state', endpoint: sub ? sub.endpoint : null });
      pintar();
    } catch (e) {
      carta(el('p', {}, 'Alerts can’t be set up right now.'), nota(e.message || String(e)), el('div', { class: 'botones' }, boton('Try again', () => montar({ k, caja, el }), 'boton secundario')));
    }
  }

  /** This device stops listening: the next alert finds nobody and the enclave drops it from its list. */
  async function soltar() {
    const r = sabe() && await navigator.serviceWorker.getRegistration();
    const s = r && await r.pushManager.getSubscription();
    if (s) await s.unsubscribe();
  }

  window.shieldAvisos = { montar, muestra, enCasa, soltar };
})();
