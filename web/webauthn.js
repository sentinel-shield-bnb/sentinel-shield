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

/** What the owner copies to the server after creating the passkey: nothing secret. */
export function respuestaDeRegistro(cred, rpId, origen) {
  const r = cred.response;
  let spki = typeof r.getPublicKey === "function" ? r.getPublicKey() : null;
  if (typeof r.getPublicKeyAlgorithm === "function" && r.getPublicKeyAlgorithm() !== -7) {
    throw new Error("the passkey is not ES256");
  }
  spki = spki ? new Uint8Array(spki) : spkiDeAttestation(r.attestationObject);
  return { tipo: "registro", credential_id: aB64u(cred.rawId), public_key: aB64u(spki), rp_id: rpId, origin: origen };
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
