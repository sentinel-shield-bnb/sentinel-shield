// Passkey del dueno de Shield: crear la passkey y firmar las acciones del dueno con Face ID.
// Lo usa la pagina dueno.html y lo prueba el agente en Node. Sin dependencias.
//
// Todo lo que pasa entre el servidor y esta pagina va en el fragmento de la URL (#...), que el
// navegador no envia a ningun servidor, y vuelve al servidor copiado a mano.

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
  if (!/^[A-Za-z0-9_-]*$/.test(t)) throw new Error("no es base64url");
  const b = atob(t.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((t.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** Objeto -> un solo bloque de texto facil de copiar (base64url de su JSON). */
export function empaquetar(objeto) {
  return aB64u(enc.encode(JSON.stringify(objeto)));
}

export function desempaquetar(texto) {
  return JSON.parse(dec.decode(deB64u(texto)));
}

// --- registro --------------------------------------------------------------------------------

export function opcionesDeRegistro({ rpId, usuario }) {
  return {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { id: rpId, name: "Shield" },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: usuario, displayName: usuario },
    // ES256, como pide la Agent API para los duenos con passkey
    pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
    attestation: "none",
    timeout: 120000,
  };
}

// CBOR minimo: lo justo para leer attestationObject y la clave COSE.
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
  else if (n > 27) throw new Error("CBOR no admitido");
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
    default: throw new Error("CBOR no admitido");
  }
}

const SPKI_P256 = Uint8Array.from([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
  0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04,
]);

/** Clave publica P-256 en SPKI a partir del attestationObject (si el navegador no da getPublicKey). */
export function spkiDeAttestation(attestationObject) {
  const [ao] = cbor(new Uint8Array(attestationObject));
  const auth = ao.get("authData");
  if (!(auth instanceof Uint8Array)) throw new Error("attestationObject sin authData");
  if (!(auth[32] & 0x40)) throw new Error("authData sin credencial");
  const largoId = (auth[53] << 8) | auth[54];
  const [cose] = cbor(auth, 55 + largoId);
  const x = cose.get(-2), y = cose.get(-3);
  if (cose.get(1) !== 2 || cose.get(3) !== -7 || cose.get(-1) !== 1 || x?.length !== 32 || y?.length !== 32) {
    throw new Error("la passkey no es ES256 sobre P-256");
  }
  const spki = new Uint8Array(SPKI_P256.length + 64);
  spki.set(SPKI_P256);
  spki.set(x, SPKI_P256.length);
  spki.set(y, SPKI_P256.length + 32);
  return spki;
}

/** Lo que el dueno copia al servidor tras crear la passkey: nada secreto. */
export function respuestaDeRegistro(cred, rpId, origen) {
  const r = cred.response;
  let spki = typeof r.getPublicKey === "function" ? r.getPublicKey() : null;
  if (typeof r.getPublicKeyAlgorithm === "function" && r.getPublicKeyAlgorithm() !== -7) {
    throw new Error("la passkey no es ES256");
  }
  spki = spki ? new Uint8Array(spki) : spkiDeAttestation(r.attestationObject);
  return { tipo: "registro", credential_id: aB64u(cred.rawId), public_key: aB64u(spki), rp_id: rpId, origin: origen };
}

// --- firma -----------------------------------------------------------------------------------

/** El payload `webauthn` de la Agent API -> opciones de navigator.credentials.get. */
export function opcionesDeFirma(payload) {
  return {
    challenge: deB64u(payload.challenge),
    rpId: payload.rpId,
    allowCredentials: (payload.allowCredentials ?? []).map((c) => ({ type: "public-key", id: deB64u(c.id) })),
    userVerification: payload.userVerification ?? "required",
    timeout: payload.timeout ?? 120000,
  };
}

/** La respuesta de la passkey en el formato AuthenticationResponseJSON que espera la Agent API. */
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
