// The owner's channel into the enclave: how the owner's phone gives orders to an agent that lives in a
// TEE, and types its secrets, without the server, Phala or anyone on the way seeing either.
//
//   1. The phone asks the enclave for an attestation with a nonce of its own (tee.mjs). The quote
//      commits to the public key of this channel, made in memory when the enclave started, so the
//      phone knows that only that enclave, running the published code, can read what it sends.
//   2. The owner's passkey signs, with Face ID, a challenge that ties that key, a key the phone has just
//      made and the nonce. The enclave obeys one passkey only: the one whose hash its compose pins.
//   3. Both derive two AES-256-GCM keys from an ECDH (P-256) and HKDF-SHA256, one per direction. Every
//      message is numbered, so none can be repeated, reordered or answered with another's reply.
//
// Whoever has an agent of their own in here (personas.mjs) talks to it the same way, with their own passkey, and reaches
// nothing but that agent. And whoever has none yet opens a channel with no signature, which is only good to ask for one.
//
// The other end is web/canal.js. Sessions live in memory: a restart of the enclave closes them all.
import { createCipheriv, createDecipheriv, createECDH, createHash, createPublicKey, hkdfSync, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { p256 } from "@noble/curves/nist.js";
import { ORIGEN, RP_ID } from "./config.mjs";

export const ETIQUETA_SESION = "shield-sesion-v1";
export const ETIQUETA_CANAL = "shield-canal-v1";
/** A session ends this long after its last message, and in any case this long after it began. */
export const SESION_OCIOSA_MS = 15 * 60_000;
export const SESION_MAXIMA_MS = 2 * 3600_000;
/** An attestation's nonce can open a session for this long, once. */
const NONCE_MS = 10 * 60_000;
const MAX_NONCES = 500;
const MAX_SESIONES = 4;
const MAX_INTENTOS_MINUTO = 20;
/** The same for everybody else: their sessions never take the owner's place. */
const MAX_VISITAS = 80;
const MAX_VISITAS_MINUTO = 40;
/** Of whoever comes with a signature, apart: those who bring none can't leave them out. */
const MAX_FIRMADAS_MINUTO = 120;

const b64u = (b) => Buffer.from(b).toString("base64url");
const de = (t) => Buffer.from(String(t ?? ""), "base64url");
const sha256 = (...p) => createHash("sha256").update(Buffer.concat(p.map((x) => (Buffer.isBuffer(x) ? x : Buffer.from(x))))).digest();
const SPKI_P256 = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");

export class ErrorCanal extends Error {
  constructor(mensaje, codigo = 403) {
    super(mensaje);
    this.codigo = codigo;
  }
}

/** The owner's hash, as the enclave's compose pins it: SHA-256 of the passkey's public key (SPKI, DER). */
export function huellaDueno(spkiB64u) {
  const k = createPublicKey({ key: de(spkiB64u), format: "der", type: "spki" });
  if (k.asymmetricKeyType !== "ec" || k.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("the owner's passkey does not use P-256");
  return sha256(k.export({ format: "der", type: "spki" })).toString("hex");
}

/** What the passkey signs to open a session (32 bytes): the channel's key, the phone's and the nonce. */
export const retoSesion = ({ canal, epk, nonce }) => sha256(Buffer.from(`${ETIQUETA_SESION}|${canal}|${epk}|${nonce}`, "utf8"));

/**
 * Whose passkey made this WebAuthn assertion over `reto`, on Shield's site and with Face ID: {huella, publica}, its hash
 * and its public key (SPKI). A signature doesn't say its key, but allows four at most: `admite(huella)` says which one
 * is somebody known here. Throws if anything is off or nobody is.
 */
export function quienFirma({ firma, reto, admite, rpId = RP_ID, origen = ORIGEN }) {
  const cliente = de(firma?.clientDataJSON);
  const auth = de(firma?.authenticatorData);
  const der = de(firma?.signature);
  let c;
  try {
    c = JSON.parse(cliente.toString("utf8"));
  } catch {
    throw new ErrorCanal("the passkey's answer cannot be read");
  }
  if (c.type !== "webauthn.get" || c.challenge !== b64u(reto)) throw new ErrorCanal("the passkey signed something else");
  if (c.origin !== origen || c.crossOrigin === true) throw new ErrorCanal(`the passkey signed on ${String(c.origin).slice(0, 80)}, not on ${origen}`);
  if (auth.length < 37 || !auth.subarray(0, 32).equals(sha256(rpId))) throw new ErrorCanal("the passkey belongs to another site");
  if ((auth[32] & 0x05) !== 0x05) throw new ErrorCanal("the passkey did not verify its owner (Face ID)");
  const firmado = Buffer.concat([auth, sha256(cliente)]);
  let s;
  try {
    s = p256.Signature.fromBytes(der, "der");
  } catch {
    throw new ErrorCanal("the passkey's signature cannot be read");
  }
  for (let rec = 0; rec < 4; rec++) {
    let spki;
    try {
      spki = Buffer.concat([SPKI_P256, Buffer.from(new p256.Signature(s.r, s.s, rec).recoverPublicKey(sha256(firmado)).toBytes(false))]);
    } catch {
      continue; // no point for this candidate
    }
    const huella = sha256(spki).toString("hex");
    if (!admite(huella)) continue;
    // the usual verification, by OpenSSL, with the key that has that hash
    if (verify("sha256", firmado, createPublicKey({ key: spki, format: "der", type: "spki" }), der)) return { huella, publica: b64u(spki) };
  }
  throw new ErrorCanal("that passkey is not one this enclave knows");
}

/** Checks that it is the owner's, of which only the hash is pinned. */
export function comprobarPasskey({ duenoSha256, ...o }) {
  const esperada = Buffer.from(String(duenoSha256), "hex");
  if (esperada.length !== 32) throw new Error("the owner's hash is not configured");
  try {
    return Boolean(quienFirma({ ...o, admite: (h) => timingSafeEqual(Buffer.from(h, "hex"), esperada) }));
  } catch (e) {
    if (/not one this enclave knows/.test(e.message)) throw new ErrorCanal("that passkey is not the owner's");
    throw e;
  }
}

const cifrar = (clave, aad, objeto) => {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", clave, iv);
  c.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([c.update(JSON.stringify(objeto), "utf8"), c.final(), c.getAuthTag()]);
  return { iv: b64u(iv), ct: b64u(ct) };
};

const descifrar = (clave, aad, { iv, ct }) => {
  const x = de(ct);
  const d = createDecipheriv("aes-256-gcm", clave, de(iv));
  d.setAAD(Buffer.from(aad, "utf8"));
  d.setAuthTag(x.subarray(x.length - 16));
  return JSON.parse(Buffer.concat([d.update(x.subarray(0, x.length - 16)), d.final()]).toString("utf8"));
};

export class Canal {
  /** `conoce(huella)`: whether somebody has an agent of their own here with that passkey.
   * @param {{duenoSha256: string, ahora?: () => number, origen?: string, rpId?: string, conoce?: (huella: string) => boolean}} o */
  constructor(o) {
    this.conoce = o.conoce ?? null;
    this.dueno = String(o.duenoSha256 ?? "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(this.dueno)) throw new Error("SHIELD_OWNER must be the SHA-256 of the owner's passkey (64 hex characters)");
    this.ahora = o.ahora ?? Date.now;
    this.origen = o.origen ?? ORIGEN;
    this.rpId = o.rpId ?? RP_ID;
    // made in memory at each start and never written: an old recording cannot be opened later
    this.ecdh = createECDH("prime256v1");
    this.ecdh.generateKeys();
    this.publica = b64u(this.ecdh.getPublicKey());
    this.nonces = new Map();
    this.sesiones = new Map();
    this.intentos = [];
    this.visitas = new Map();
    this.intentosVisitas = [];
    this.intentosFirmados = [];
  }

  /** Remembers the nonce of an attestation just given: a session needs one, and uses it up. */
  anotarNonce(nonce) {
    const t = this.ahora();
    for (const [n, cuando] of this.nonces) if (t - cuando > NONCE_MS || this.nonces.size >= MAX_NONCES) this.nonces.delete(n);
    this.nonces.set(nonce, t);
  }

  limpiar() {
    const t = this.ahora();
    for (const l of [this.sesiones, this.visitas]) for (const [id, s] of l) if (t - s.ultimo > SESION_OCIOSA_MS || t - s.inicio > SESION_MAXIMA_MS) l.delete(id);
  }

  /**
   * Opens a session for the owner's phone, or with `persona`, for somebody else's: the one with an agent here, if the
   * passkey says so, or nobody yet. Returns the answer to send, the first one encrypted.
   */
  abrir({ nonce, epk, firma, persona }, saludo = {}) {
    const t = this.ahora(), otra = persona !== undefined;
    if (otra && !this.conoce) throw new ErrorCanal("this enclave takes orders from its owner only");
    const [suyos, tope] = !otra ? ["intentos", MAX_INTENTOS_MINUTO] : firma ? ["intentosFirmados", MAX_FIRMADAS_MINUTO] : ["intentosVisitas", MAX_VISITAS_MINUTO];
    this[suyos] = this[suyos].filter((x) => t - x < 60_000);
    if (this[suyos].length >= tope) throw new ErrorCanal("too many attempts, try again in a minute", 429);
    this[suyos].push(t);
    const visto = this.nonces.get(nonce);
    if (visto === undefined || t - visto > NONCE_MS) throw new ErrorCanal("ask for a new attestation first: this one is used or too old", 409);
    const reto = retoSesion({ canal: this.publica, epk, nonce });
    let quien = null;
    if (!otra) comprobarPasskey({ firma, reto, duenoSha256: this.dueno, rpId: this.rpId, origen: this.origen });
    else if (firma) quien = quienFirma({ firma, reto, admite: (h) => this.conoce(h), rpId: this.rpId, origen: this.origen });
    this.nonces.delete(nonce);
    let secreto;
    try {
      secreto = this.ecdh.computeSecret(de(epk));
    } catch {
      throw new ErrorCanal("the phone's key is not valid", 400);
    }
    const clave = (quien) => Buffer.from(hkdfSync("sha256", secreto, reto, `${ETIQUETA_CANAL}|${quien}`, 32));
    this.limpiar();
    const l = otra ? this.visitas : this.sesiones;
    // whoever has come with a signature is the last to lose their place
    while (l.size >= (otra ? MAX_VISITAS : MAX_SESIONES)) l.delete(([...l].find(([, y]) => y.persona && !y.persona.huella) ?? [l.keys().next().value])[0]);
    const s = b64u(randomBytes(16));
    // `persona`: whose agent this session can reach. With nobody's yet, `huella` waits for the one that it makes
    const x = { telefono: clave("phone"), enclave: clave("enclave"), n: 0, inicio: t, ultimo: t, ...(otra ? { persona: { huella: quien?.huella ?? null } } : {}) };
    l.set(s, x);
    return { v: 1, s, ...cifrar(x.enclave, `${ETIQUETA_CANAL}|enclave|${s}|0`, { ok: true, caduca: new Date(t + SESION_MAXIMA_MS).toISOString(), ...saludo }) };
  }

  /**
   * Reads one message of an open session, hands it to `atender` and returns the encrypted answer. An
   * error inside `atender` travels encrypted too; one of the channel itself (session, number, seal) throws.
   * `atender` gets the session's `persona` too, which the owner's hasn't.
   */
  async recibir({ s, n, iv, ct }, atender) {
    this.limpiar();
    const x = this.sesiones.get(s) ?? this.visitas.get(s);
    if (!x) throw new ErrorCanal("the session has ended: unlock again", 401);
    if (!Number.isSafeInteger(n) || n <= x.n) throw new ErrorCanal("a message out of order", 409);
    let m;
    try {
      m = descifrar(x.telefono, `${ETIQUETA_CANAL}|phone|${s}|${n}`, { iv, ct });
    } catch {
      throw new ErrorCanal("a message that does not open", 400);
    }
    // only a message that opened moves the counter: noise cannot close the owner's session
    if (n <= x.n) throw new ErrorCanal("a message out of order", 409);
    x.n = n;
    x.ultimo = this.ahora();
    let r;
    try {
      r = { ok: true, ...(await atender(m, x.persona)) };
    } catch (e) {
      r = { ok: false, error: e.message };
    }
    return { v: 1, n, ...cifrar(x.enclave, `${ETIQUETA_CANAL}|enclave|${s}|${n}`, r) };
  }
}
