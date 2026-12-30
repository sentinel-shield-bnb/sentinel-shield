// A wallet in a moment: a real account of BNB Chain whose key comes out of a passkey, with Face ID, a
// fingerprint or the device's PIN. Nothing to install and no words to write down.
//
// A passkey can answer the same question with the same 32 secret bytes every time (WebAuthn's `prf`), only
// on this site and only after it has seen its owner. The account's key is made from them here in the page.
// It is not stored anywhere and is sent to nobody: closing the page forgets it, and the passkey makes it
// again. So this site can't open the wallet, and can't bring it back either: whoever loses the passkey loses
// it, unless they have taken its key to another wallet.
(function (global) {
  'use strict';
  const enc = new TextEncoder();
  /** The order of secp256k1: a key is a number under it. */
  const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
  const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const de64 = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  /** What the passkey is asked. Changing it would change every wallet. */
  const pregunta = async () => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('shield-wallet-v1')));

  /** The passkey's 32 bytes -> the account's private key. */
  async function claveDe(secreto) {
    const k = await crypto.subtle.importKey('raw', secreto, 'HKDF', false, ['deriveBits']);
    for (let i = 0; ; i++) {
      const b = hex(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('shield-wallet-v1'), info: enc.encode(`bnb-chain|${i}`) }, k, 256));
      const n = BigInt('0x' + b);
      if (n > 0n && n < N) return '0x' + b;
    }
  }

  const corta = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const LUGAR = 'shield.pasaporte', TODAS = 'shield.pasaportes';
  const leer = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  /** The passkey of Shield's owner, on their device (console.js): its id, or «si» if it hasn't been seen since that is kept. */
  const dueno = () => { try { return localStorage.getItem('shield.dueno'); } catch (e) { return null; } };
  /** This site has passkeys that open no wallet, and a device shows them all together. What to say of one of those. */
  function deOtraCosa(id) {
    if (id === dueno()) return "That is the passkey of Shield's owner: it opens the owner's side, and no wallet. Choose another one.";
    const de = Object.entries(leer('shield.agentes') || {}).find(([, x]) => x && x.id === id);
    return de ? `That passkey is the one of the agent behind ${corta(de[0])}, and it opens no wallet. Choose another one.` : null;
  }
  /** The wallets that were made or opened in this browser, the last one first: which passkey opens each, its address and its
   * name. None of it is secret. */
  function todas() {
    const g = leer(LUGAR), l = leer(TODAS);
    return [g, ...(Array.isArray(l) ? l : []).filter((x) => !g || !x || x.id !== g.id)].filter((x) => x && x.id && x.direccion && !deOtraCosa(x.id));
  }
  const guardada = () => todas()[0] || null;
  const poner = (l) => { try { l[0] ? localStorage.setItem(LUGAR, JSON.stringify(l[0])) : localStorage.removeItem(LUGAR); localStorage.setItem(TODAS, JSON.stringify(l.slice(0, 20))); } catch (e) { /* private browsing: the passkey is still there to be chosen */ } };
  const guardar = (x) => poner([x, ...todas().filter((y) => y.id !== x.id)]);
  /** From the list, the one to open now. */
  const elegir = (id) => { const x = todas().find((y) => y.id === id); if (x) guardar(x); };
  /** What is known of one, from outside: the app for phones says whose wallet it has (puente.js). */
  const apuntar = (x) => guardar({ ...(todas().find((y) => y.id === x.id) || {}), ...x });
  /** Takes one off the list, when its passkey is gone. The wallet is where it was: whoever has its passkey opens it again. */
  const olvidar = (id) => poner(todas().filter((y) => y.id !== id));

  /** Whether this browser can ask its device for a passkey at all. Wallets' own browsers, on phones, can't. */
  async function puede() {
    try { return !!(global.PublicKeyCredential && navigator.credentials && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (e) { return false; }
  }

  const NO_PRF = "This device made a passkey that can't open a wallet. It takes iOS 18.4, macOS 15, Android with Google's password manager, or an up-to-date Windows 11. You can connect MetaMask instead.";
  const secretoDe = (c) => { const p = c.getClientExtensionResults().prf; return p && p.results && p.results.first ? new Uint8Array(p.results.first) : null; };
  /** With `reto`, the passkey signs that on the way: so one look at the phone opens the wallet and its agent too (privado.js). */
  async function preguntar(id, reto) {
    const c = await navigator.credentials.get({ publicKey: {
      challenge: reto || crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname, userVerification: 'required', timeout: 120_000,
      allowCredentials: id ? [{ type: 'public-key', id: de64(id) }] : [], extensions: { prf: { eval: { first: await pregunta() } } },
    } });
    const s = secretoDe(c), otra = deOtraCosa(b64(c.rawId));
    if (otra || !s) throw new Error(otra || NO_PRF);
    return { id: b64(c.rawId), secreto: s, firma: c };
  }

  // ----- its name. The device shows it wherever it keeps its passkeys, and somebody may have several
  const NOMBRE = 'Shield wallet';
  const enNombre = (t) => String(t || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 32);
  /** Tells the device what the passkey is called now: the wallet's name and its address, which nobody knew when it was made.
   * Each time it changes, and not again. Not every browser has a way to say it: there it keeps the name that it was given. */
  function decir() {
    const g = guardada(), P = global.PublicKeyCredential;
    if (!g || !g.usuario || !P || !P.signalCurrentUserDetails) return;
    if (dueno() === 'si') return; // the owner's is among them, and nobody knows yet which: it mustn't be the one that changes
    const name = `${g.nombre || NOMBRE} · ${corta(g.direccion)}`;
    if (g.dicho === name) return;
    guardar({ ...g, dicho: name });
    // nobody waits for the answer: there are versions of Safari where it never comes
    try { Promise.resolve(P.signalCurrentUserDetails({ rpId: location.hostname, userId: g.usuario, name, displayName: name })).catch(() => {}); } catch (e) { /* the name stays as it was */ }
  }
  function nombrar(nombre) {
    const g = guardada();
    if (g) guardar({ ...g, nombre: enNombre(nombre) || NOMBRE });
    decir();
  }

  /** Its public key, when it has just been made: what an agent of their own needs of it. Null if it can't be read, and '' if
   * the browser says that it is RSA's: NEAR doesn't take those, and they open the wallet all the same. */
  const publicaDe = async ({ response: r }) => {
    try { return b64((await import('./webauthn.js')).spkiDeRegistro(r)); } catch (e) { /* what follows */ }
    try { return r.getPublicKeyAlgorithm() === -257 ? '' : null; } catch (e) { return null; }
  };
  /** What the passkey signed to open the wallet: half of what it takes to work out that key later (averiguar). */
  let vista = null;

  const abierta = async ({ id, secreto, publica, firma, nombre, usuario, agente }, direccionDe) => {
    const clave = await claveDe(secreto), direccion = direccionDe(clave);
    const antes = todas().find((x) => x.id === id) || {}, p = publica == null ? antes.publica : publica;
    vista = firma ? { id, r: firma.response } : null;
    // whose passkey it is, for the device: it says so each time that it opens the wallet
    const u = usuario || (firma && firma.response.userHandle && firma.response.userHandle.byteLength ? b64(firma.response.userHandle) : antes.usuario);
    guardar({ ...antes, id, direccion, ...(p == null ? {} : { publica: p }), ...(u ? { usuario: u } : {}), ...(nombre ? { nombre } : {}), ...(agente === undefined ? {} : { agente }) });
    decir();
    return { id, clave, direccion, firma };
  };
  /** Whether this wallet has an agent of its own: then one Face ID opens both. Until this is called nobody knows, unless the
   * wallet was made here: its agent may have been made in another browser. */
  const anotarAgente = (si) => { const g = guardada(); if (g && g.agente !== si) guardar({ ...g, agente: si }); };

  /** Makes a new passkey, and the wallet that comes out of it. `direccionDe` turns a private key into its address. */
  async function crear(direccionDe, nombre) {
    const usuario = crypto.getRandomValues(new Uint8Array(16)), suyo = enNombre(nombre);
    // where its address can't be added to it later (decir), the day and the hour tell it from the others
    const llamada = suyo || (global.PublicKeyCredential && PublicKeyCredential.signalCurrentUserDetails ? NOMBRE : `${NOMBRE}, ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date())}`);
    const c = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { id: location.hostname, name: 'Shield' },
      user: { id: usuario, name: llamada, displayName: llamada },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], timeout: 120_000, attestation: 'none',
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, extensions: { prf: { eval: { first: await pregunta() } } },
    } });
    const id = b64(c.rawId), p = c.getClientExtensionResults().prf;
    if (!p || p.enabled === false) throw new Error(NO_PRF);
    // some give the answer with the new passkey, and others want to be asked for it
    const secreto = secretoDe(c), publica = await publicaDe(c);
    return abierta({ ...(secreto ? { id, secreto } : await preguntar(id)), publica, nombre: suyo, usuario: b64(usuario), agente: false }, direccionDe);
  }
  /** Opens the wallet again: the one of this device, or the one of whichever passkey its owner chooses. Some browsers
   * forget what a page kept after a week without visiting it, and on another device nothing was kept: the passkey is there. */
  async function abrir(direccionDe, { cualquiera = false, reto = null } = {}) {
    const g = cualquiera ? null : guardada();
    return abierta(await preguntar(g && g.id, reto), direccionDe);
  }
  /** The public key of the wallet's passkey, for one that was made on another device or that this browser had forgotten:
   * nobody says it any more, but it comes out of two signatures (webauthn.js). One is from when the wallet was opened, and
   * the other is asked for now. */
  async function averiguar() {
    const g = guardada(), firma = async () => (await firmarCon(g.id, crypto.getRandomValues(new Uint8Array(32)))).response;
    let k = null;
    if (g.publica !== '') {
      const otra = await firma(), una = vista && vista.id === g.id ? vista.r : await firma();
      k = await (await import('./webauthn.js')).spkiDeFirmas(una, otra);
    }
    if (!k) throw new Error("This device made a passkey of a kind that NEAR Intents doesn't take, so this wallet can't have an agent. One made on a phone can.");
    guardar({ ...guardada(), publica: b64(k) });
    return guardada();
  }

  // ----- a passkey that opens no wallet: it only owns the agent behind the loan of one that isn't from here (privado.js)
  async function llave(nombre) {
    const c = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { id: location.hostname, name: 'Shield' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: nombre, displayName: nombre },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], timeout: 120_000, attestation: 'none',
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    } });
    const publica = await publicaDe(c);
    if (!publica) throw new Error("This browser doesn't say what an agent needs of its owner. Update it, or try another one.");
    return { id: b64(c.rawId), publica };
  }
  /** Its signature over `reto`. Without `id`, its owner chooses which. */
  const firmarCon = (id, reto) => navigator.credentials.get({ publicKey: { challenge: reto, rpId: location.hostname, userVerification: 'required', timeout: 120_000, allowCredentials: id ? [{ type: 'public-key', id: de64(id) }] : [] } });

  global.shieldCartera = { crear, abrir, averiguar, nombrar, guardada, todas, elegir, olvidar, apuntar, puede, claveDe, anotarAgente, llave, firmarCon };
})(typeof window !== 'undefined' ? window : globalThis);
