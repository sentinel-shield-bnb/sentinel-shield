// Inside Shield's app for iPhone and Android (movil/), the wallet is the phone's. This page shows and asks; the app reads by
// itself what it would sign, shows it to its owner and signs it. The key never comes here. In a browser, this file does
// nothing.
(function (global) {
  'use strict';
  const canal = global.ReactNativeWebView, C = global.shieldCartera, raiz = document.documentElement;
  if (!raiz.hasAttribute('data-movil') || !canal || !C) return;
  const esperan = new Map(), oyen = new Map();
  let n = 0;
  /** Asks the app for something: what can be asked is in movil/src/nucleo/puente.ts. */
  const pedir = (op, datos = {}) => new Promise((ok, mal) => {
    const id = ++n;
    esperan.set(id, { ok, mal });
    canal.postMessage(JSON.stringify({ shield: 1, id, op, ...datos }));
  });
  const M = {
    pedir,
    contesta({ id, ok, r, error, nombre }) {
      const e = esperan.get(id);
      if (!e) return;
      esperan.delete(id);
      // with this code, «its owner has said no» is told from a failure (lista.js)
      ok ? e.ok(r) : e.mal(Object.assign(new Error(error), nombre ? { name: nombre, code: 4001 } : {}));
    },
    sucede(que, datos) { for (const f of oyen.get(que) || []) f(datos); },
    cuando(que, f) { oyen.set(que, [...(oyen.get(que) || []), f]); },
    /** The phone's wallet: its address, its name and its passkey's public part. Null until the app says it. */
    cartera: null,
  };
  global.shieldMovil = M;

  const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const aBuffer = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer;
  /** The app's answer, as a browser gives a passkey's. */
  const comoPasaporte = (f) => ({
    id: f.id, rawId: aBuffer(f.id), type: 'public-key', authenticatorAttachment: 'platform',
    response: { clientDataJSON: aBuffer(f.clientDataJSON), authenticatorData: aBuffer(f.authenticatorData), signature: aBuffer(f.signature), userHandle: null },
    getClientExtensionResults: () => ({}),
  });

  M.lista = pedir('hola').then((h) => {
    M.cartera = h.cartera;
    // the addresses of its loans, one for each share (lista.js): the app of before doesn't have them
    if (!Array.isArray(M.cartera.suyas) || !M.cartera.suyas.length) M.cartera.suyas = null;
    M.version = h.version;
    raiz.style.setProperty('--m-arriba', `${Number(h.margen.arriba) || 0}px`);
    raiz.style.setProperty('--m-abajo', `${Number(h.margen.abajo) || 0}px`);
    const { id, publica, direccion, nombre } = h.cartera;
    C.apuntar({ id, publica, direccion, nombre });
    return h;
  });
  M.cuando('cartera', (x) => { if (!M.cartera) return; Object.assign(M.cartera, x); C.apuntar({ id: M.cartera.id, nombre: M.cartera.nombre }); });

  // ----- the wallet, in place of the one that a passkey opens in the page (cartera.js)
  const suya = async (firma = null) => { await M.lista; return { id: M.cartera.id, direccion: M.cartera.direccion, clave: null, movil: true, firma }; };
  const { todas } = C;
  Object.assign(C, {
    puede: () => M.lista.then(() => true, () => false),
    todas: () => (M.cartera ? todas().filter((x) => x.id === M.cartera.id) : []),
    guardada: () => C.todas()[0] || null,
    abrir: async (_, { mensaje = null } = {}) => suya(mensaje ? comoPasaporte(await pedir('sesion', { mensaje })) : null),
    crear: () => suya(),
    averiguar: async () => C.guardada(), // its public key came with it
    nombrar: () => pedir('ajustes'),
    firmarCon: async (id, reto, mensaje) => comoPasaporte(await (mensaje ? pedir('sesion', { mensaje }) : pedir('pasaporte', { reto: b64(reto), nota: '' }))),
    llave: () => Promise.reject(new Error("In the app, an agent stands behind this phone's own wallet. For another one, open Shield in a browser.")),
  });
  // what the owner of an agent signs, such as its rules (privado.js)
  const credenciales = {
    async get({ publicKey: o } = {}) {
      const l = (o && o.allowCredentials) || [];
      if (!o || (l.length && !l.some((c) => b64(c.id) === (M.cartera || {}).id))) throw new Error("That agent isn't of the wallet that is open.");
      const t = document.getElementById('pv-firma-t');
      return comoPasaporte(await pedir('pasaporte', { reto: b64(o.challenge), nota: (t && t.textContent) || '' }));
    },
    create: () => C.llave(),
  };
  Object.defineProperty(navigator, 'credentials', { configurable: true, get: () => credenciales });
})(window);
