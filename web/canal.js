// The owner's phone end of the channel into the enclave (the other end is agente/src/canal.mjs). It
// opens only after the enclave's attestation checks out here (tee.js), and only with the owner's
// passkey. What travels is encrypted for that enclave: neither this website's server, nor Phala, nor
// anyone on the way can read an order, a secret or an answer.
import { aB64u, deB64u } from "./webauthn.js";

const ETIQUETA_SESION = "shield-sesion-v1";
const ETIQUETA_CANAL = "shield-canal-v1";
const enc = new TextEncoder();
const dec = new TextDecoder();

/** What the passkey signs: the enclave's channel key, this phone's and the nonce. */
export const mensajeSesion = ({ canal, epk, nonce }) => `${ETIQUETA_SESION}|${canal}|${epk}|${nonce}`;
export async function retoSesion(x) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(mensajeSesion(x))));
}

async function llamar(url, cuerpo) {
  let r;
  try {
    r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo), cache: "no-store" });
  } catch {
    // `corte`: what was sent may have got there all the same, as when a phone's owner looks at another app meanwhile
    throw Object.assign(new Error("The enclave does not answer. It may be restarting: try again in a minute."), { corte: true });
  }
  let j = null;
  try {
    j = await r.json();
  } catch {
    // an error page of the gateway, not the enclave's answer
  }
  if (!r.ok || !j) throw Object.assign(new Error(j?.error ?? `The enclave answered HTTP ${r.status}.`), { estado: r.status });
  return j;
}

export class Canal {
  /**
   * `firmar(reto, mensaje)` asks the passkey for a signature over those 32 bytes (navigator.credentials.get), which are the
   * hash of `mensaje`: the app for phones looks at it to know that it only opens this line (puente.js). With `persona`, it is
   * not Shield's owner who calls, but somebody with an agent of their own in there; without `firmar`, somebody who still
   * has none, and can only ask for one.
   */
  static async abrir({ origen, atestacion, nonce, firmar = null, persona = false }) {
    const par = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const epk = aB64u(await crypto.subtle.exportKey("raw", par.publicKey));
    const sobre = { canal: atestacion.canal, epk, nonce }, reto = await retoSesion(sobre);
    const suya = await crypto.subtle.importKey("raw", deB64u(atestacion.canal), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const secreto = await crypto.subtle.importKey("raw", await crypto.subtle.deriveBits({ name: "ECDH", public: suya }, par.privateKey, 256), "HKDF", false, ["deriveKey"]);
    const clave = (quien, uso) => crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: reto, info: enc.encode(`${ETIQUETA_CANAL}|${quien}`) }, secreto, { name: "AES-GCM", length: 256 }, false, [uso]);
    const c = new Canal();
    c.origen = origen;
    c.mia = await clave("phone", "encrypt");
    c.suya = await clave("enclave", "decrypt");
    const r = await llamar(`${origen}/sesion`, { v: 1, nonce, epk, ...(firmar ? { firma: await firmar(reto, mensajeSesion(sobre)) } : {}), ...(persona ? { persona: true } : {}) });
    c.s = r.s;
    c.n = 0;
    // only the enclave of that attestation can have written this
    c.saludo = await c.leer(0, r);
    c.cola = Promise.resolve();
    return c;
  }

  async leer(n, { iv, ct }) {
    let t;
    try {
      t = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64u(iv), additionalData: enc.encode(`${ETIQUETA_CANAL}|enclave|${this.s}|${n}`) }, this.suya, deB64u(ct));
    } catch {
      throw new Error("An answer that the enclave did not write: close this page and unlock again.");
    }
    return JSON.parse(dec.decode(t));
  }

  /** Sends one message and returns the enclave's answer; an error of the order itself is thrown as text. */
  pedir(mensaje) {
    const turno = this.cola.then(async () => {
      const n = ++this.n;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(`${ETIQUETA_CANAL}|phone|${this.s}|${n}`) }, this.mia, enc.encode(JSON.stringify(mensaje)));
      const r = await this.leer(n, await llamar(`${this.origen}/canal`, { v: 1, s: this.s, n, iv: aB64u(iv), ct: aB64u(ct) }));
      if (!r.ok) throw new Error(r.error ?? "The enclave refused it.");
      return r;
    });
    // one at a time and in order: the enclave refuses a number it has already passed
    this.cola = turno.catch(() => {});
    return turno;
  }
}
