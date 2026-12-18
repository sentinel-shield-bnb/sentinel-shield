// Lo que va y viene entre el servidor y la pagina del dueno: enlaces de firma y respuestas pegadas.
import { createPublicKey } from "node:crypto";
import { ORIGEN, PAGINA_DUENO, RP_ID } from "./config.mjs";

const B64U = /^[A-Za-z0-9_-]+$/;

export const empaquetar = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");

export function desempaquetar(texto) {
  const t = String(texto).replace(/\s+/g, "");
  if (!t || !B64U.test(t)) throw new Error("lo pegado no es el bloque de la pagina del dueno");
  try {
    return JSON.parse(Buffer.from(t, "base64url").toString("utf8"));
  } catch {
    throw new Error("lo pegado no se puede leer: copialo entero");
  }
}

export const enlaceRegistro = () => `${PAGINA_DUENO}#registro`;

/** Enlace que abre la pagina del dueno con la peticion de firma y su resumen. */
export function enlaceFirma(generado, lineas) {
  if (generado?.intent?.standard !== "webauthn") throw new Error(`se esperaba una firma con passkey, no ${generado?.intent?.standard}`);
  const aviso = typeof generado.preview?.summary === "string" ? generado.preview.summary : null;
  return `${PAGINA_DUENO}#f=${empaquetar({ v: 1, t: generado.type, c: generado.correlation_id, r: lineas, s: aviso, o: generado.intent.payload, e: generado.expires_at })}`;
}

/** Valida el bloque que devuelve la pagina tras crear la passkey. */
export function leerRegistro(texto) {
  const r = desempaquetar(texto);
  if (r.tipo !== "registro") throw new Error("ese bloque no es el de crear la passkey");
  if (r.rp_id !== RP_ID || r.origin !== ORIGEN) throw new Error(`la passkey es de ${r.origin} (${r.rp_id}), no de ${ORIGEN}`);
  if (!B64U.test(r.credential_id ?? "") || !B64U.test(r.public_key ?? "")) throw new Error("faltan el id o la clave publica de la passkey");
  let clave;
  try {
    clave = createPublicKey({ key: Buffer.from(r.public_key, "base64url"), format: "der", type: "spki" });
  } catch {
    throw new Error("la clave publica de la passkey no es valida");
  }
  if (clave.asymmetricKeyType !== "ec" || clave.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("la passkey no usa P-256 (ES256)");
  }
  return { type: "passkey", credential_id: r.credential_id, public_key: r.public_key, rp_id: r.rp_id, origin: r.origin };
}

/** Valida el bloque de una firma y devuelve el `signed_data` para submit-intent. */
export function leerFirma(texto, generado) {
  const r = desempaquetar(texto);
  if (r.tipo !== "firma" || !r.credential) throw new Error("ese bloque no es una firma");
  if (r.c !== generado.correlation_id) throw new Error("esa firma es de otra peticion: abre el enlace de esta");
  const c = r.credential;
  const campos = [c.id, c.rawId, c.response?.clientDataJSON, c.response?.authenticatorData, c.response?.signature];
  if (c.type !== "public-key" || campos.some((x) => typeof x !== "string" || !B64U.test(x))) {
    throw new Error("la firma esta incompleta");
  }
  const cliente = JSON.parse(Buffer.from(c.response.clientDataJSON, "base64url").toString("utf8"));
  if (cliente.type !== "webauthn.get" || cliente.challenge !== generado.intent.payload.challenge) {
    throw new Error("la firma no es de esta peticion");
  }
  if (cliente.origin !== ORIGEN) throw new Error(`la firma se hizo en ${cliente.origin}, no en ${ORIGEN}`);
  return { ...generado.intent, credential: c };
}
