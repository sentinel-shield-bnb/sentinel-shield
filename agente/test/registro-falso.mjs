// A small transparency log like NEAR's, in memory: a Merkle tree (RFC 6962) served as 256-wide tiles,
// a witness that signs its head, and receipts that commit to a payment's terms. The tests read it
// with NEAR's own SDK, so a mistake in this copy of the format shows up as a failure.
import { createHash, randomBytes } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";

const sha = (...b) => createHash("sha256").update(Buffer.concat(b.map((x) => Buffer.from(x)))).digest();
const hexSha = (t) => createHash("sha256").update(t).digest("hex");

export class RegistroFalso {
  constructor({ origen = "api.agentsonintents.com/log", hojas = 3 } = {}) {
    this.origen = origen;
    this.secreto = ed25519.utils.randomSecretKey();
    this.clave = Buffer.from(ed25519.getPublicKey(this.secreto)).toString("hex");
    this.hojas = Array.from({ length: hojas }, (_, i) => sha([0], Buffer.from(`leaf ${i}`)));
    this.publicadas = this.hojas.length; // the witnessed head covers this many
    this.pedidas = [];
  }

  /** Adds other people's leaves, so the receipts are not at the edge of the tree. */
  crecer(n) {
    const desde = this.hojas.length;
    for (let i = 0; i < n; i++) this.hojas.push(sha([0], Buffer.from(`more ${desde + i}`)));
    this.publicar();
  }

  /** The witness signs a head that covers every leaf so far. */
  publicar() {
    this.publicadas = this.hojas.length;
  }

  emitir(terminos, { id = "op_prueba", cuando = "2026-12-22T10:00:00.000Z" } = {}) {
    const terms = JSON.stringify(terminos);
    const opening = `near-intents-agent-api/audit/v1\n${JSON.stringify({ action: "execute.receipt", createdAt: cuando, evidenceHash: hexSha(terms), resourceId: id, salt: randomBytes(32).toString("base64") })}`;
    this.hojas.push(sha([0], sha(opening)));
    return { version: 1, origin: this.origen, leaf_index: String(this.hojas.length - 1), opening, terms };
  }

  /** The hashes of one level, only of complete subtrees. */
  nivel(n, tamano = this.publicadas) {
    let fila = this.hojas.slice(0, tamano);
    for (let i = 0; i < n; i++) {
      const arriba = [];
      for (let j = 0; j + 1 < fila.length; j += 2) arriba.push(sha([1], fila[j], fila[j + 1]));
      fila = arriba;
    }
    return fila;
  }

  raiz(hojas = this.hojas.slice(0, this.publicadas)) {
    if (hojas.length === 1) return hojas[0];
    let k = 1;
    while (k * 2 < hojas.length) k *= 2;
    return sha([1], this.raiz(hojas.slice(0, k)), this.raiz(hojas.slice(k)));
  }

  testigo(nonce, secreto = this.secreto) {
    const payload = JSON.stringify({ nonce, checkpoint: `${this.origen}\n${this.publicadas}\n${this.raiz().toString("base64")}\n` });
    const signature = Buffer.from(ed25519.sign(Buffer.from(`naa-checkpoint-witness/v1/response\n${payload}`), secreto)).toString("base64");
    return { payload, signature };
  }

  tesela(ruta) {
    const m = /^tile\/(\d+)\/((?:x\d{3}\/)*\d{3})(?:\.p\/(\d+))?$/.exec(ruta);
    if (!m) return null;
    const indice = Number(m[2].replaceAll("x", "").replaceAll("/", ""));
    const ancho = m[3] ? Number(m[3]) : 256;
    const fila = this.nivel(8 * Number(m[1])).slice(indice * 256, indice * 256 + ancho);
    return fila.length === ancho ? Buffer.concat(fila) : null;
  }

  /** What the witness and the log answer over HTTPS. */
  fetch = async (url) => {
    const u = new URL(url);
    this.pedidas.push(`${u.host}${u.pathname}`);
    if (this.caido) throw new TypeError("fetch failed");
    if (u.pathname === "/tee/witness") return Response.json(this.testigo(u.searchParams.get("nonce")));
    const b = this.tesela(u.pathname.slice(1));
    return b ? new Response(b) : new Response("", { status: 404 });
  };
}
