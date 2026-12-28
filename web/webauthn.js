// The Shield owner's passkey: creating it and signing the owner's actions with Face ID.
// Used by dueno.html and tested by the agent in Node. No dependencies.
//
// Everything between the server and this page travels in the URL fragment (#...), which the
// browser never sends to any server, and goes back to the server copied by hand.

const enc = new TextEncoder();
const dec = new TextDecoder();

export function aB64u(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function deB64u(texto) {
  const t = String(texto).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9_-]*$/.test(t)) throw new Error("not base64url");
  const b = atob(t.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((t.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** Object -> one block of text that is easy to copy (base64url of its JSON). */
export function empaquetar(objeto) {
  return aB64u(enc.encode(JSON.stringify(objeto)));
}

export function desempaquetar(texto) {
  return JSON.parse(dec.decode(deB64u(texto)));
}

/** A signing request from a `#z=` link: deflate-raw, inflated by the browser itself. */
export async function descomprimir(texto) {
  if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot open Shield's signing links: update it (iOS 16.4 or later).");
  const flujo = new Blob([deB64u(texto)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return JSON.parse(await new Response(flujo).text());
}

// --- registration ----------------------------------------------------------------------------

export function opcionesDeRegistro({ rpId, usuario }) {
  return {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { id: rpId, name: "Shield" },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: usuario, displayName: usuario },
    // ES256, as the Agent API requires for passkey owners
    pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
    attestation: "none",
    timeout: 120000,
  };
}

// Minimal CBOR: just enough to read attestationObject and the COSE key.
function cbor(b, i = 0) {
  const ini = b[i++];
  const tipo = ini >> 5;
  let n = ini & 31;
  const largo = (k) => {
    let v = 0;
    for (let j = 0; j < k; j++) v = v * 256 + b[i++];
    return v;
  };
  if (n === 24) n = largo(1);
  else if (n === 25) n = largo(2);
  else if (n === 26) n = largo(4);
  else if (n === 27) n = largo(8);
  else if (n > 27) throw new Error("unsupported CBOR");
  switch (tipo) {
    case 0: return [n, i];
    case 1: return [-1 - n, i];
    case 2: return [b.slice(i, i + n), i + n];
    case 3: return [dec.decode(b.slice(i, i + n)), i + n];
    case 4: {
      const a = [];
      for (let k = 0; k < n; k++) { let v; [v, i] = cbor(b, i); a.push(v); }
      return [a, i];
    }
    case 5: {
      const m = new Map();
      for (let k = 0; k < n; k++) { let c, v; [c, i] = cbor(b, i); [v, i] = cbor(b, i); m.set(c, v); }
      return [m, i];
    }
    case 7: return [n === 20 ? false : n === 21 ? true : null, i];
    default: throw new Error("unsupported CBOR");
  }
}

const SPKI_P256 = Uint8Array.from([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
  0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04,
]);

/** The P-256 public key as SPKI from the attestationObject (if the browser has no getPublicKey). */
export function spkiDeAttestation(attestationObject) {
  const [ao] = cbor(new Uint8Array(attestationObject));
  const auth = ao.get("authData");
  if (!(auth instanceof Uint8Array)) throw new Error("attestationObject without authData");
  if (!(auth[32] & 0x40)) throw new Error("authData without a credential");
  const largoId = (auth[53] << 8) | auth[54];
  const [cose] = cbor(auth, 55 + largoId);
  const x = cose.get(-2), y = cose.get(-3);
  if (cose.get(1) !== 2 || cose.get(3) !== -7 || cose.get(-1) !== 1 || x?.length !== 32 || y?.length !== 32) {
    throw new Error("the passkey is not ES256 on P-256");
  }
  const spki = new Uint8Array(SPKI_P256.length + 64);
  spki.set(SPKI_P256);
  spki.set(x, SPKI_P256.length);
  spki.set(y, SPKI_P256.length + 32);
  return spki;
}

/**
 * The public key of a passkey that has just been made, as SPKI. Not every browser says it when asked: an iPhone gave none,
 * neither in Safari nor in Chrome (28 December 2026), and some password managers answer null or throw. What the passkey
 * gave when it was made has it all the same.
 */
export function spkiDeRegistro(r) {
  let k = null;
  try { k = typeof r.getPublicKey === "function" ? r.getPublicKey() : null; } catch { /* a password manager's, in the browser's place */ }
  k = k && k.byteLength ? new Uint8Array(k) : spkiDeAttestation(r.attestationObject);
  if (k.length !== SPKI_P256.length + 64 || !SPKI_P256.every((x, i) => x === k[i])) throw new Error("the passkey is not ES256 on P-256");
  return k;
}

/** What the owner copies to the server after creating the passkey: nothing secret. */
export function respuestaDeRegistro(cred, rpId, origen) {
  return { tipo: "registro", credential_id: aB64u(cred.rawId), public_key: aB64u(spkiDeRegistro(cred.response)), rp_id: rpId, origin: origen };
}

// --- the public key of a passkey that was made somewhere else --------------------------------

// P-256 (FIPS 186): y² = x³ - 3x + B, over the numbers under P. G is its base point, and N how many points there are.
const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const G = [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n];

const resto = (a, m) => { const r = a % m; return r < 0n ? r + m : r; };
function inverso(a, m) {
  let [x, y, u, v] = [resto(a, m), m, 1n, 0n];
  while (x > 1n) { const q = y / x; [x, y, u, v] = [y - q * x, x, v - q * u, u]; }
  return resto(u, m);
}
function potencia(a, e, m) {
  let r = 1n;
  for (let b = resto(a, m); e > 0n; e >>= 1n, b = (b * b) % m) if (e & 1n) r = (r * b) % m;
  return r;
}
/** Two points of the curve, added. Null is the one at infinity. */
function suma(a, b) {
  if (!a || !b) return a || b;
  if (a[0] === b[0] && resto(a[1] + b[1], P) === 0n) return null;
  const l = resto(a[0] === b[0] ? (3n * a[0] * a[0] - 3n) * inverso(2n * a[1], P) : (b[1] - a[1]) * inverso(b[0] - a[0], P), P);
  const x = resto(l * l - a[0] - b[0], P);
  return [x, resto(l * (a[0] - x) - a[1], P)];
}
function veces(n, a) {
  let r = null;
  for (let b = a; n > 0n; n >>= 1n, b = suma(b, b)) if (n & 1n) r = suma(r, b);
  return r;
}
const aNumero = (b) => b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
const en32 = (n) => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * (31 - i))) & 255n));
const junta = (...l) => Uint8Array.from(l.flatMap((x) => [...x]));

/** The two numbers of an ES256 signature, out of the DER it comes in. */
function numerosDe(firma) {
  const b = new Uint8Array(firma);
  const numero = (i) => { if (b[i] !== 2) throw new Error("not an ES256 signature"); return [aNumero(b.subarray(i + 2, i + 2 + b[i + 1])), i + 2 + b[i + 1]]; };
  if (b[0] !== 0x30 || b[1] !== b.length - 2) throw new Error("not an ES256 signature");
  const [r, i] = numero(2), [s, fin] = numero(i);
  if (fin !== b.length || r < 1n || r >= N || s < 1n || s >= N) throw new Error("not an ES256 signature");
  return [r, s];
}

/**
 * A passkey says its public key only when it is made. But only two keys can have made a signature, and just one of them
 * made another one too. So with two answers of `navigator.credentials.get` it is worked out here, for a wallet that was made
 * on another device, or that its browser has forgotten. Null if they aren't of ES256, or not of the same passkey.
 */
export async function spkiDeFirmas(una, otra) {
  const sha = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
  const firmado = async (r) => junta(new Uint8Array(r.authenticatorData), await sha(r.clientDataJSON));
  const firmo = async (spki, r) => crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" }, await crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]),
    junta(...numerosDe(r.signature).map(en32)), await firmado(r),
  );
  try {
    const [r, s] = numerosDe(una.signature), e = aNumero(await sha(await firmado(una)));
    // the point that the signature hides: it says its x, and there are two with that one
    const y = potencia(r * r * r - 3n * r + B, (P + 1n) / 4n, P), w = inverso(r, N);
    for (const R of [[r, y], [r, P - y]]) {
      const q = suma(veces(resto(-e * w, N), G), veces(resto(s * w, N), R));
      const spki = q && junta(SPKI_P256, en32(q[0]), en32(q[1]));
      if (spki && await firmo(spki, una) && await firmo(spki, otra)) return spki;
    }
  } catch { /* another kind of passkey */ }
  return null;
}

// --- signing ---------------------------------------------------------------------------------

/** The Agent API's `webauthn` payload -> navigator.credentials.get options. */
export function opcionesDeFirma(payload) {
  return {
    challenge: deB64u(payload.challenge),
    rpId: payload.rpId,
    allowCredentials: (payload.allowCredentials ?? []).map((c) => ({ type: "public-key", id: deB64u(c.id) })),
    userVerification: payload.userVerification ?? "required",
    timeout: payload.timeout ?? 120000,
  };
}

/** The passkey's answer in the AuthenticationResponseJSON format the Agent API expects. */
export function respuestaDeFirma(cred) {
  const r = cred.response;
  const out = {
    id: cred.id ?? aB64u(cred.rawId),
    rawId: aB64u(cred.rawId),
    type: "public-key",
    response: {
      clientDataJSON: aB64u(r.clientDataJSON),
      authenticatorData: aB64u(r.authenticatorData),
      signature: aB64u(r.signature),
    },
    clientExtensionResults: typeof cred.getClientExtensionResults === "function" ? cred.getClientExtensionResults() : {},
  };
  if (r.userHandle && r.userHandle.byteLength) out.response.userHandle = aB64u(r.userHandle);
  if (cred.authenticatorAttachment === "platform" || cred.authenticatorAttachment === "cross-platform") {
    out.authenticatorAttachment = cred.authenticatorAttachment;
  }
  return out;
}
