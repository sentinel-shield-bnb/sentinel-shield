// NEAR's payment receipts, kept so that anyone can check them later without asking NEAR or Shield.
//
// The Agent API writes every settled payment as a leaf of a public, append-only log. A witness
// signs the log's head, and the payer gets a receipt: the payment's terms and which leaf commits to
// them. A receipt names no account, agent or key, so it can be handed to anyone.
//
// A proof, here, is a receipt plus what is needed to check it: the head the witness signed and the
// log's tiles between that leaf and it. The defense service stores one when a payment settles (NEAR
// deletes a receipt's terms after 90 days) and publishes it after the rescue. This same file, bundled
// with NEAR's own SDK into web/near.js, checks it in the visitor's browser with no request to anyone.
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { NoteError, logTileReader, verifyReceipt } from "@near-intents-agent-api/sdk";

export const API_URL = "https://api.agentsonintents.com";
/** The log's public tiles, its name, and the witness's key: pinned here, never read from an answer. */
export const LOG_URL = "https://log.agentsonintents.com/";
export const LOG_ORIGEN = "api.agentsonintents.com/log";
export const TESTIGO_CLAVE = "598165a18b588f504e159c0e2573d73983ae22bf15cf80d36902276d63a11101";

const utf8 = (t) => new TextEncoder().encode(t);
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const deHex = (h) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const aBase64 = (b) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(""));
function deBase64(t, que) {
  try {
    return Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  } catch {
    throw new NoteError(`${que} is not base64`);
  }
}

/** What a payment carries as its reference: the hash of the decision behind it. */
export const referenciaDe = (texto) => `sha256:${hex(sha256(utf8(texto)))}`;

/**
 * The log's head inside a witness's answer ({ payload, signature }), once its signature is checked
 * against the pinned key. With `nonce`, the answer must also be to that question, so it is recent.
 */
export function cabezaTestigo(sobre, { origen = LOG_ORIGEN, clave = TESTIGO_CLAVE, nonce = null } = {}) {
  const { payload, signature } = sobre ?? {};
  if (typeof payload !== "string" || typeof signature !== "string") throw new NoteError("the witness's answer is malformed");
  const firma = deBase64(signature, "the witness's signature");
  // the same message and rules as the SDK's fetchWitnessCheckpoint, which does not return the answer itself
  const mensaje = utf8(`naa-checkpoint-witness/v1/response\n${payload}`);
  if (firma.length !== 64 || !ed25519.verify(firma, mensaje, deHex(clave), { zip215: false })) throw new NoteError("the log's witness did not sign this head");
  const x = JSON.parse(payload);
  if (nonce !== null && x.nonce !== nonce) throw new NoteError("the witness answered another question");
  // three lines, each ended by a newline: the log's name, its number of leaves and its root
  const [origin, size, root, fin, ...mas] = String(x.checkpoint).split("\n");
  if (origin !== origen) throw new NoteError(`the head is of another log: ${origin}`);
  if (!/^(0|[1-9][0-9]*)$/.test(size ?? "") || fin !== "" || mas.length) throw new NoteError("the log's head is malformed");
  return { origin, size: BigInt(size), root: deBase64(root, "the log's root"), extensions: [] };
}

/**
 * Checks a stored proof. Nothing is asked to anyone: the witness's signature covers the head, the
 * tiles lead from the payment's leaf to it, and NEAR's SDK does that part. Returns what was proved.
 */
export async function comprobarPrueba(prueba, { origen = LOG_ORIGEN, clave = TESTIGO_CLAVE } = {}) {
  const cabeza = cabezaTestigo(prueba?.witness, { origen, clave });
  const hojas = prueba.tiles ?? {};
  const readTile = async (ruta) => (Object.hasOwn(hojas, ruta) ? deBase64(hojas[ruta], `tile ${ruta}`) : null);
  const v = await verifyReceipt(prueba.receipt, { origin: origen, trusted: cabeza, readTile });
  return { id: v.correlationId, liquidado: v.settledAt, terminos: v.terms, hoja: v.leafIndex, hojas: cabeza.size };
}

/** Asks the witness for the log's current head, with a fresh nonce. Returns its answer and the head in it. */
export async function pedirCabeza({ api = API_URL, origen = LOG_ORIGEN, clave = TESTIGO_CLAVE } = {}) {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
  const r = await fetch(new URL(`/tee/witness?nonce=${nonce}`, api), { signal: AbortSignal.timeout(10_000), cache: "no-store", redirect: "error" });
  if (!r.ok) throw new Error(`the log's witness did not answer: HTTP ${r.status}`);
  const texto = await r.text();
  if (texto.length > 16_384) throw new NoteError("the witness's answer is too long");
  const { payload, signature } = JSON.parse(texto);
  const sobre = { payload, signature };
  return { sobre, cabeza: cabezaTestigo(sobre, { origen, clave, nonce }) };
}

/**
 * The proof of a receipt: checked now against the live log, and kept with what it took. Throws
 * ReceiptNotCoveredError or LogUnavailableError (try again later: neither is about the receipt).
 */
export async function reunirPrueba(receipt, { api = API_URL, log = LOG_URL, origen = LOG_ORIGEN, clave = TESTIGO_CLAVE } = {}) {
  const { sobre, cabeza } = await pedirCabeza({ api, origen, clave });
  const leer = logTileReader(log);
  const tiles = {};
  const readTile = async (ruta) => {
    const b = await leer(ruta);
    if (b) tiles[ruta] = aBase64(b);
    return b;
  };
  await verifyReceipt(receipt, { origin: origen, trusted: cabeza, readTile });
  const { version, origin, leaf_index, opening, terms } = receipt;
  const prueba = { receipt: { version, origin, leaf_index, opening, terms }, witness: sobre, tiles };
  // and checked again as a visitor will: only from what is kept
  await comprobarPrueba(prueba, { origen, clave });
  return prueba;
}
