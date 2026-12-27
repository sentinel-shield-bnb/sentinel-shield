// What travels between the server and the owner's page: signing links and pasted answers.
import { createPublicKey } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { ORIGEN, PAGINA_DUENO, RP_ID } from "./config.mjs";

const B64U = /^[A-Za-z0-9_-]+$/;

export const empaquetar = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
/** The signing request, compressed (deflate-raw): a policy with many vaults still fits in a link a
 * phone opens whole. The page inflates it with the browser's own DecompressionStream. */
export const comprimir = (o) => deflateRawSync(Buffer.from(JSON.stringify(o), "utf8"), { level: 9 }).toString("base64url");

export function desempaquetar(texto) {
  const t = String(texto).replace(/\s+/g, "");
  if (!t || !B64U.test(t)) throw new Error("what was pasted is not the block from the owner's page");
  try {
    return JSON.parse(Buffer.from(t, "base64url").toString("utf8"));
  } catch {
    throw new Error("what was pasted cannot be read: copy all of it");
  }
}

export const enlaceRegistro = () => `${PAGINA_DUENO}#registro`;

/**
 * Link that opens the owner's page with the signing request. Besides the challenge, it carries the
 * message the challenge hashes (`w` NEAR wallet request or `m` off-chain message) and, in `extra`,
 * what the page needs to recompute the rest on the phone: the policy (`p`), its revision (`rev`),
 * the tenant (`ten`), the first grant (`g`) and the seals of new vaults (`vs`).
 */
export const enlaceFirma = (generado, lineas, extra = {}) => `${PAGINA_DUENO}#z=${comprimir(datosFirma(generado, lineas, extra))}`;

/** The same request as it is, for a page that already talks to the agent (personas.mjs). */
export function datosFirma(generado, lineas, extra = {}) {
  if (generado?.intent?.standard !== "webauthn") throw new Error(`a passkey signature was expected, not ${generado?.intent?.standard}`);
  const pv = generado.preview ?? {};
  const aviso = typeof pv.summary === "string" ? pv.summary : null;
  return {
    v: 2, t: generado.type, c: generado.correlation_id, r: lineas, s: aviso, o: generado.intent.payload, e: generado.expires_at,
    w: pv.wallet_request, m: pv.offchain_message, ag: generado.agent_id, ...extra,
  };
}

/** Validates the block the page returns after creating the passkey. */
export function leerRegistro(texto) {
  const r = desempaquetar(texto);
  if (r.tipo !== "registro") throw new Error("that block is not the passkey creation block");
  if (r.rp_id !== RP_ID || r.origin !== ORIGEN) throw new Error(`the passkey belongs to ${r.origin} (${r.rp_id}), not to ${ORIGEN}`);
  if (!B64U.test(r.credential_id ?? "") || !B64U.test(r.public_key ?? "")) throw new Error("the passkey id or public key is missing");
  let clave;
  try {
    clave = createPublicKey({ key: Buffer.from(r.public_key, "base64url"), format: "der", type: "spki" });
  } catch {
    throw new Error("the passkey public key is invalid");
  }
  if (clave.asymmetricKeyType !== "ec" || clave.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("the passkey does not use P-256 (ES256)");
  }
  return { type: "passkey", credential_id: r.credential_id, public_key: r.public_key, rp_id: r.rp_id, origin: r.origin };
}

/** Validates a signature block and returns the `signed_data` for submit-intent. */
export function leerFirma(texto, generado) {
  const r = desempaquetar(texto);
  if (r.tipo !== "firma" || !r.credential) throw new Error("that block is not a signature");
  if (r.c !== generado.correlation_id) throw new Error("that signature belongs to another request: open this request's link");
  const c = r.credential;
  const campos = [c.id, c.rawId, c.response?.clientDataJSON, c.response?.authenticatorData, c.response?.signature];
  if (c.type !== "public-key" || campos.some((x) => typeof x !== "string" || !B64U.test(x))) {
    throw new Error("the signature is incomplete");
  }
  const cliente = JSON.parse(Buffer.from(c.response.clientDataJSON, "base64url").toString("utf8"));
  if (cliente.type !== "webauthn.get" || cliente.challenge !== generado.intent.payload.challenge) {
    throw new Error("the signature is not for this request");
  }
  if (cliente.origin !== ORIGEN) throw new Error(`the signature was made on ${cliente.origin}, not on ${ORIGEN}`);
  return { ...generado.intent, credential: c };
}
