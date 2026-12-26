// «Try to rob the reserve»: the visitor gives an address, and the agent in the enclave asks NEAR Intents, for
// real, to pay it. The rules the owner signed don't name that address, so NEAR refuses. What NEAR said comes
// signed by the agent's own key, the one the machine's attestation commits to: this page checks both.
(function () {
  'use strict';
  const T = window.shieldTee;
  const $ = (id) => document.getElementById(id);
  let origen = null;
  let maquina = null; // {ok, texto, jwk}, once Intel's signature has been looked at
  let intento = null; // {a, r, ms}: the one on the page

  function el(tag, attrs, ...hijos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else e.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) e.append(h instanceof Node ? h : String(h));
    return e;
  }
  const titulo = (t, d) => el('p', { class: 'titulo' }, t, d ? ' ' : null, d ? el('span', {}, d) : null);
  const boton = (t, f, clase = 'boton') => {
    const b = el('button', { type: 'button', class: clase }, t);
    b.addEventListener('click', f);
    return b;
  };
  /** Where to go once it's done: app.js keeps count. */
  const sigue = () => el('a', { class: 'boton', href: 'verificar.html', 'data-tras': 'rob' });
  const pintar = (...x) => $('caja').replaceChildren(...x.filter(Boolean));
  const corta = (h) => `${h.slice(0, 6)}…${h.slice(-4)}`;
  // NEAR's codes are long words: on a phone they break after an underscore
  const codigo = (t) => String(t).split(/(?<=_)/).flatMap((x, i) => (i ? [el('wbr'), x] : [x]));
  const segundos = (ms) => `${(ms / 1000).toFixed(1)} s`;
  const b64 = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  /** The same text the agent signs (agente/src/robo.mjs, declaracionRobo). */
  const declaracion = (r) => ['shield-robbery-v1', r.to.toLowerCase(), r.amount, r.asset, r.refused ? 'refused' : 'paid', r.code || '', r.request || '', r.at].join('|');

  /** true, false, or null if this browser can't check an Ed25519 signature. */
  async function firmado(r) {
    let clave;
    try {
      clave = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: r.proof.jwk.x }, 'Ed25519', false, ['verify']);
    } catch (e) {
      return null;
    }
    return crypto.subtle.verify('Ed25519', clave, b64(r.proof.signature), new TextEncoder().encode(declaracion(r)));
  }

  function pasos(quien) {
    const { a, r } = intento;
    const lista = [
      ['Your browser checks the machine', maquina ? maquina.texto : 'Reading Intel’s signature…', Boolean(maquina && maquina.ok)],
      ['The agent signs the order with its key', r ? `${r.amount} ${r.asset} of the reserve, to ${corta(r.to)}.` : `1 USDC of the reserve, to ${a ? corta(a) : 'an address made up for this'}.`, Boolean(r)],
      ['NEAR Intents answers', r ? (r.refused ? `No, in ${segundos(r.ms)}. ${r.code}` : 'Yes. That should never happen.') : 'The question goes through the mixnet: some seconds.', Boolean(r)],
      ['Your browser checks who says so', quien ? quien.texto : 'The agent signs NEAR’s answer.', Boolean(quien && quien.ok)],
    ];
    const ahora = lista.findIndex((x) => !x[2]);
    $('pasos').replaceChildren(...lista.map(([t, d, si], i) => el('li', { class: si ? 'si' : i === ahora ? 'ahora' : null }, t, el('span', {}, d))));
  }

  async function quienLoDice(r) {
    const vale = await firmado(r);
    if (vale === null) return { ok: false, texto: 'This browser can’t check that kind of signature. An updated one can.' };
    if (!vale) return { ok: false, falsa: true, texto: 'The signature is wrong.' };
    if (!maquina) return null;
    if (!maquina.ok) return { ok: false, texto: 'It is signed, and the machine can’t be checked right now.' };
    return maquina.jwk && maquina.jwk.x === r.proof.jwk.x
      ? { ok: true, texto: 'Signed by the key Intel’s signature commits to: it was made inside, and it’s still there.' }
      : { ok: false, falsa: true, texto: 'It is signed with another key, not the one that machine holds.' };
  }

  function resultado() {
    const { r } = intento;
    pintar(
      titulo(r.refused ? 'NEAR said no' : 'NEAR paid it', segundos(r.ms)),
      el('dl', {},
        el('div', {}, el('dt', {}, 'Asked for'), el('dd', {}, `${r.amount} ${r.asset} of the reserve`)),
        el('div', {}, el('dt', {}, 'For'), el('dd', { class: 'direccion-z' }, r.to)),
        el('div', {}, el('dt', {}, 'Answer'), el('dd', {}, r.refused ? [`${r.http} `, codigo(r.code)] : 'accepted')),
        r.request ? el('div', {}, el('dt', {}, 'Request'), el('dd', { class: 'direccion-z' }, r.request)) : null),
      el('p', { class: 'letra' }, r.refused
        ? 'It was a real order, not a rehearsal. That address isn’t on the list the owner signed with Face ID, so nothing moved. A thief with our agent’s key gets the same answer.'
        : 'That should never happen, and the owner has just been told.'),
      el('div', { class: 'botones' }, r.refused ? sigue() : null, boton('Try again', formulario, r.refused ? 'boton secundario' : 'boton')));
    if (r.refused) window.shieldApp.hecho('rob');
  }

  const MOTIVOS = {
    address: 'That isn’t an address of BNB Chain. It is 0x and 40 more letters and numbers.',
    unused: 'That address has never sent anything on BNB Chain. Use one that has, or one made up for this.',
    busy: 'Somebody else is trying right now. Wait a few seconds.',
    wait: 'Too many attempts in a row. Try again in a minute.',
    closed: 'Not that one, or not right now: the agent only asks for what NEAR will refuse, and never for what could be paid.',
    down: 'NEAR Intents didn’t answer in time. Try again.',
  };

  async function robar(a) {
    intento = { a, r: null };
    pintar(titulo('Asking NEAR…'), el('p', {}, 'The agent is asking for it right now, with its real key.'));
    pasos(null);
    try {
      const f = await fetch(`${origen}/rob`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(a ? { to: a } : {}) });
      if (!f.ok) throw new Error('down');
      const r = await f.json();
      if (!r.tried) return formulario(null, MOTIVOS[r.reason] || MOTIVOS.down, a);
      intento.r = r;
      resultado();
      const mio = intento;
      const mira = async () => {
        const q = await quienLoDice(r);
        if (intento !== mio) return;
        pasos(q);
        if (q && q.falsa) pintar(titulo('That answer isn’t our agent’s'), el('p', {}, 'Somebody on the way may have written it. Don’t believe what it says.'), el('div', { class: 'botones' }, boton('Try again', formulario)));
      };
      maquina ? await mira() : (pasos(null), espera.then(mira));
    } catch (e) {
      formulario(null, MOTIVOS.down, a);
    }
  }

  function formulario(_, error, antes) {
    $('pasos').replaceChildren();
    const campo = el('input', { id: 'ladron', class: 'direccion-z', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: '0x…', value: antes || null });
    const ir = () => {
      const a = campo.value.trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return formulario(null, MOTIVOS.address, a);
      return robar(a);
    };
    campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') ir(); });
    pintar(
      titulo('Where should it send 1 USDC?'),
      el('label', { for: 'ladron' }, 'Your address on BNB Chain'), campo,
      error ? el('p', { class: 'error', role: 'alert' }, error) : null,
      el('div', { class: 'botones' }, boton('Ask NEAR for it', ir), boton('Use a made-up address', () => robar(null), 'boton secundario')),
      el('p', { class: 'letra' }, 'NEAR Intents and a BNB Chain node will see the address you write. We don’t keep it.'));
  }

  // the machine is checked once, beside everything else: the same check as the enclave's page
  const espera = T.comprobarPublicado().then((x) => {
    if (!x.app) return;
    maquina = x.resultado.ok ? { ok: true, texto: 'It runs the published code: Intel’s signature is right.', jwk: x.atestacion.jwk } : { ok: false, texto: 'Something doesn’t match. See the enclave’s page.' };
  }).catch(() => { maquina = { ok: false, texto: 'It can’t be checked right now. The enclave’s page says more.' }; });

  (async () => {
    pintar(titulo('Asking the enclave…'));
    try {
      const r = await fetch('tee-app.json', { cache: 'no-store' });
      if (!r.ok) throw new Error('none');
      const o = String((await r.json()).origen).replace(/\/+$/, '');
      if (!/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(o)) throw new Error('This website names no enclave that can be trusted.');
      origen = o;
      formulario();
    } catch (e) {
      pintar(titulo('Not open yet'), el('p', {}, e.message === 'none' ? 'This page talks to Shield’s enclave, and there is none yet.' : 'The enclave can’t be found. Try again in a minute.'));
    }
  })();
})();
