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

  const LUGAR = 'shield.pasaporte';
  /** The wallet made on this device, if there is one: which passkey opens it, and its address. Neither is secret. */
  function guardada() {
    try { const x = JSON.parse(localStorage.getItem(LUGAR)); return x && x.id && x.direccion ? x : null; } catch (e) { return null; }
  }
  const guardar = (x) => { try { localStorage.setItem(LUGAR, JSON.stringify(x)); } catch (e) { /* private browsing: the passkey is still there to be chosen */ } };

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
    const s = secretoDe(c);
    if (!s) throw new Error(NO_PRF);
    return { id: b64(c.rawId), secreto: s, firma: c };
  }

  const abierta = async ({ id, secreto, publica, firma }, direccionDe) => {
    const clave = await claveDe(secreto), direccion = direccionDe(clave), g = guardada();
    // a passkey says its public half only when it is made: whoever wants an agent of their own needs it
    const antes = g && g.id === id ? g : {}, p = publica || antes.publica;
    guardar({ id, direccion, ...(p ? { publica: p } : {}), ...(antes.agente ? { agente: true } : {}) });
    return { id, clave, direccion, firma };
  };
  /** Whether this wallet has an agent of its own: then one Face ID opens both. */
  const anotarAgente = (si) => { const g = guardada(); if (g && !!g.agente !== si) { const { agente: _, ...x } = g; guardar(si ? { ...x, agente: true } : x); } };

  /** Makes a new passkey, and the wallet that comes out of it. `direccionDe` turns a private key into its address. */
  async function crear(direccionDe) {
    const c = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { id: location.hostname, name: 'Shield' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Shield wallet', displayName: 'Shield wallet' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], timeout: 120_000, attestation: 'none',
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, extensions: { prf: { eval: { first: await pregunta() } } },
    } });
    const id = b64(c.rawId), p = c.getClientExtensionResults().prf;
    if (!p || p.enabled === false) throw new Error(NO_PRF);
    // some give the answer with the new passkey, and others want to be asked for it
    const secreto = secretoDe(c), k = c.response.getPublicKey && c.response.getPublicKey();
    return abierta({ ...(secreto ? { id, secreto } : await preguntar(id)), publica: k ? b64(k) : null }, direccionDe);
  }
  /** Opens the wallet again: the one of this device, or the one of whichever passkey its owner chooses. Some browsers
   * forget what a page kept after a week without visiting it, and on another device nothing was kept: the passkey is there. */
  async function abrir(direccionDe, { cualquiera = false, reto = null } = {}) {
    const g = cualquiera ? null : guardada();
    return abierta(await preguntar(g && g.id, reto), direccionDe);
  }

  // ----- a passkey that opens no wallet: it only owns the agent behind the loan of one that isn't from here (privado.js)
  async function llave(nombre) {
    const c = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { id: location.hostname, name: 'Shield' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: nombre, displayName: nombre },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], timeout: 120_000, attestation: 'none',
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    } });
    const k = c.response.getPublicKey && c.response.getPublicKey();
    if (!k) throw new Error("This browser doesn't say what an agent needs of its owner. Update it, or try another one.");
    return { id: b64(c.rawId), publica: b64(k) };
  }
  /** Its signature over `reto`. Without `id`, its owner chooses which. */
  const firmarCon = (id, reto) => navigator.credentials.get({ publicKey: { challenge: reto, rpId: location.hostname, userVerification: 'required', timeout: 120_000, allowCredentials: id ? [{ type: 'public-key', id: de64(id) }] : [] } });

  global.shieldCartera = { crear, abrir, guardada, puede, claveDe, anotarAgente, llave, firmarCon };
})(typeof window !== 'undefined' ? window : globalThis);
