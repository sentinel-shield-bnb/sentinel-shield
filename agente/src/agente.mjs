// Shield's agent on the NEAR Intents Agent API.
//
// What the server can do: read, ask for deposit addresses and, with its grant, withdraw USDT or USDC
// to the addresses the owner signed into the policy; and, if the owner signed that too, change ZEC and
// dollars into each other inside the confidential balance (garantia.mjs). What only the owner can do,
// with the passkey: create the agent, change its rules, freeze it and unfreeze it.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  AgentApiError,
  LogUnavailableError,
  ReceiptNotCoveredError,
  createGrantCredential,
  createIdempotencyKey,
  createWorkloadKey,
  jwkThumbprintUri,
  localJwkSigner,
  fetchWitnessCheckpoint,
  verifyAgentCreateIntent,
  verifyOperationProof,
  verifyPasskeyChallenge,
} from "@near-intents-agent-api/sdk";
import { API_URL, CADENA, LOG_ORIGEN, MONEDAS, TESTIGO_CLAVE, ZEC, moneda, monedaDeAsset, monedaDeToken, rutas } from "./config.mjs";
import { NOTA } from "./decision.mjs";
import { anotarDeposito, enlaceRecarga } from "./depositos.mjs";
import { enlaceFirma, enlaceRegistro, leerFirma, leerRegistro } from "./dueno.mjs";
import { reunirPrueba } from "./recibo.mjs";
import { aAtomico, activosDe, cambiaZec, conGarantia, construirPolitica, deAtomico, destinosDe, direccion, leerMensaje, resumir, revisarCambio, revisarGrant } from "./politica.mjs";

const EN_CURSO = new Set(["PROCESSING", "QUEUED"]);

/** An error for the user: its message is shown without a stack trace. */
export class Aviso extends Error {}

/**
 * The most that can reach its destination out of what is left, in whole cents: at this quote's fee, and
 * with the 1 % of room that every payment asks for.
 */
const loQueCabe = (disponible, sale, entra, decimales) => {
  const centimo = 10n ** BigInt(Math.max(0, decimales - 2));
  const x = (BigInt(disponible ?? 0) * 100n) / 101n - (entra - sale);
  return x > 0n ? (x / centimo) * centimo : 0n;
};

/** What the door (puerta/) answered, when it is the door that did not open. */
const PUERTA = {
  403: "the door does not let this destination through: it is not in puerta/flujos.json",
  502: "it could not be reached through the Nym mixnet",
  503: "the door (shield-door) is not running, and there is no other way out",
};
function dePuerta(e) {
  for (let x = e, i = 0; x && i < 5; x = x.cause, i++) {
    const m = /Proxy response \((\d{3})\)|Failed to establish tunnel .* HTTP\/1\.\d (\d{3})/s.exec(String(x.message ?? ""));
    if (m) return PUERTA[m[1] ?? m[2]] ?? `the door answered ${m[1] ?? m[2]}`;
  }
  return null;
}

/** A read of a loan that has not come back, or not whole: the next try may do better. */
export class SinRespuesta extends Error {}
const DE_RED = /HTTP error (?:408|429|5\d\d)|error sending request|connection|timed? ?out|max retries|does not answer/i;
/** What one read may take. Alone and straight it is half a second; through the mixnet, a few. */
export const LECTURA_MS = 50_000;

export function describirError(e) {
  const puerta = dePuerta(e);
  if (puerta) return puerta;
  if (e instanceof AgentApiError) {
    const extra = [e.layer && `layer ${e.layer}`, e.availableAmount && `available ${deAtomico(e.availableAmount)}`, e.minAmount && `minimum ${deAtomico(e.minAmount)}`]
      .filter(Boolean)
      .join(", ");
    return `${e.code}${extra ? ` (${extra})` : ""}: ${e.detail ?? e.title ?? e.message}`;
  }
  const causa = e?.cause?.code ?? e?.cause?.message;
  return `${e?.message ?? String(e)}${causa && causa !== e?.message ? ` (${causa})` : ""}`;
}

function escribirJson(ruta, valor) {
  const tmp = `${ruta}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(valor, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, ruta);
}

const leerJson = (ruta) => JSON.parse(readFileSync(ruta, "utf8"));
/** How people name networks, as NEAR Intents names them in /v1/tokens. */
const REDES = { bnb: "bsc", "bnb chain": "bsc", bep20: "bsc", zcash: "zec", arbitrum: "arb", solana: "sol", ethereum: "eth", polygon: "pol", optimism: "op", avalanche: "avax", tron: "tron" };
/** JSON with sorted keys, to compare policies. */
const canonico = (v) =>
  Array.isArray(v) ? `[${v.map(canonico).join(",")}]`
  : v !== null && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(",")}}`
  : JSON.stringify(v ?? null);
/** Two policies that say the same, whatever the order NEAR lists actions, assets and destinations in. */
const mismaPolitica = (a, b) => {
  const orden = (p) => p && canonico({ ...p, ...Object.fromEntries(["actions", "assets"].filter((k) => Array.isArray(p[k])).map((k) => [k, [...p[k]].sort()])), destinations: { ...p.destinations, list: (p.destinations?.list ?? []).map(canonico).sort() } });
  return Boolean(a) && orden(a) === orden(b);
};
const unaLinea = (t, max) => String(t).replace(/\s+/g, " ").trim().slice(0, max);
/** A readable amount in a currency (USDT by default). */
const importeDe = (raw, m = MONEDAS.usdt) => `${deAtomico(raw, m.decimales)} ${m.simbolo}`;
/** The network an asset of NEAR Intents comes from, by its number there, for the owner to read. */
const RED_DE = { base: "Base", eth: "Ethereum", arb: "Arbitrum", sol: "Solana", bnb: "BNB Chain", pol: "Polygon", avax: "Avalanche", 56: "BNB Chain", 137: "Polygon", 43114: "Avalanche", 10: "Optimism" };
const redDe = (asset) => RED_DE[(/^nep141:([a-z]+)-0x/.exec(asset) ?? /^nep245:v2_1\.omni\.hot\.tg:(\d+)_/.exec(asset))?.[1]] ?? null;
/** What there is in the balance that Shield doesn't pay with. */
export const deOtro = (x) => {
  const que = `${x.cantidad ?? "some"} ${x.simbolo ?? x.asset}${x.red ? ` of ${x.red}'s` : ""}${x.valor !== null && x.simbolo !== "USDC" && x.simbolo !== "USDT" ? `, about ${x.valor.toFixed(2)} USD` : ""}`;
  return x.raro
    ? `WARNING: there is something else in the balance that nobody should have put there: ${que}. If it wasn't you, «freeze» the agent.`
    : `And ${que} (${x.asset}), left over from a top-up or a change. It is yours, and Shield doesn't pay with it.`;
};

/** The JSON a watcher's command answers. Watchers before 0.16 could print a warning before it (a 24/7
 * price source that does not answer, say), and that must never stop a defense. */
export function jsonDe(salida) {
  const t = String(salida);
  return JSON.parse(t.slice(Math.max(0, t.search(/^[{[]/m))));
}

/** The most that may leave the balance for a payment: 5 % over it, or ten cents if that is more, because
 * part of the fee is fixed. The real request then goes out with what the preview says. */
export const conHolgura = (importe, decimales) => {
  const [parte, fija] = [(importe * 105n) / 100n, importe + 10n ** BigInt(decimales) / 10n];
  return parte > fija ? parte : fija;
};

/** What a payment's fee can come to, at most: 2 %, or 5 cents if that is more. */
const conFee = (importe, decimales) => {
  const [parte, fija] = [(importe * 102n) / 100n, importe + 10n ** BigInt(decimales) / 20n];
  return parte > fija ? parte : fija;
};
/** The most that fits in a limit with its fee, in whole cents. */
const cabeEn = (limite, decimales) => {
  const centimo = 10n ** BigInt(Math.max(0, decimales - 2)), [a, b] = [(limite * 100n) / 102n, limite - 10n ** BigInt(decimales) / 20n], x = a < b ? a : b;
  return x > 0n ? (x / centimo) * centimo : 0n;
};
/** The code of a payment that is larger than the rules let through at once. */
export const PASADO = "over_the_limit";

export class Agente {
  /**
   * @param {{api: import("@near-intents-agent-api/sdk").AgentApi, io: {decir: (t: string) => void, preguntar: (t: string) => Promise<string>},
   *          datos?: string, shield?: string, ejecutar?: Function, esperaMaxMs?: number}} o
   */
  constructor(o) {
    this.api = o.api;
    this.io = o.io;
    this.datos = o.datos ?? rutas().datos;
    this.shield = o.shield ?? rutas().shield;
    this.ejecutar = o.ejecutar ?? promisify(execFile);
    this.esperaMaxMs = o.esperaMaxMs ?? 15 * 60_000;
    // inside the enclave (enclave.mjs): the owner's phone asks it for an attestation of the key it grants
    this.tee = o.tee ?? Boolean(process.env.SHIELD_ENCLAVE);
    // the cover for the watcher's reads (null: none). Tests give their own watcher and no cover.
    this.cubierta = o.cubierta !== undefined ? o.cubierta : o.ejecutar ? null : rutas().cubierta;
    this._avisosCubierta = new Set();
    // an order of the owner's reads again when a read does not come back; the defense, on its next pass
    this.lecturas = o.lecturas ?? 1;
    // how an order that waits calls the owner back: with null, whether there is any device to tell
    this.avisar = o.avisar ?? null;
    mkdirSync(join(this.datos, "ops"), { recursive: true, mode: 0o700 });
  }

  decir(...l) {
    for (const x of l) this.io.decir(x);
  }

  ruta(n) {
    return join(this.datos, n);
  }

  agente() {
    if (!existsSync(this.ruta("agente.json"))) throw new Aviso("there is no agent yet: create it with «create»");
    return leerJson(this.ruta("agente.json"));
  }

  /** The invisible collateral as the owner signed it (garantia.mjs), or null if it is not on. */
  garantia() {
    const g = existsSync(this.ruta("garantia.json")) ? leerJson(this.ruta("garantia.json")) : null;
    return g?.activa ? g : null;
  }

  /**
   * The client the agent acts with. With a key-bound grant (`key-grant`), every request is signed by
   * the agent's own key (X-Grant-Proof) and no bearer secret is used; otherwise, the grant token.
   */
  asistente() {
    const k = this.ruta("clave-grant.json");
    if (existsSync(k)) {
      const { grantId, privateJwk } = leerJson(k);
      return this.api.forGrantProof({ grantId, signer: localJwkSigner(privateJwk) });
    }
    const r = this.ruta("grant.token");
    if (!existsSync(r)) throw new Aviso("there is no grant to act with: create the agent with «create»");
    return this.api.forGrant(readFileSync(r, "utf8").trim());
  }

  /** How the agent authenticates its actions now. */
  credencial() {
    if (existsSync(this.ruta("clave-grant.json"))) return { tipo: "key", ...leerJson(this.ruta("clave-grant.json")) };
    if (existsSync(this.ruta("grant.token"))) return { tipo: "token" };
    return { tipo: "none" };
  }

  /** A free preview of a 1-unit payment to the policy's first destination: proves the agent can act. */
  async probarCredencial() {
    const { agent_id } = this.agente();
    const politica = (await this.api.getPolicy(agent_id)).policy;
    const destino = destinosDe(politica)[0];
    const m = activosDe(politica).map(monedaDeAsset).find(Boolean) ?? moneda("usdt");
    if (!destino) throw new Aviso("the policy has no destination to try a preview with");
    const importe = aAtomico("1", m.decimales);
    await this.asistente().withdraw(agent_id, { asset: m.asset, amount_out: importe.toString(), chain: CADENA, recipient: destino, max_amount_in: ((importe * 105n) / 100n).toString(), dry: true }, { idempotencyKey: createIdempotencyKey() });
    return true;
  }

  /** What a payment of `cantidad` would take out of the balance, asked with a free preview; it fails if
   * NEAR does not take payments that small. Nothing moves. */
  async cuesta({ cantidad, moneda: clave }) {
    const { agent_id } = this.agente();
    const destino = destinosDe((await this.api.getPolicy(agent_id)).policy)[0];
    if (!destino) throw new Aviso("the policy has no destination to try a preview with");
    const m = moneda(clave);
    const importe = aAtomico(cantidad, m.decimales);
    const q = await this.asistente().withdraw(agent_id, { asset: m.asset, amount_out: importe.toString(), chain: CADENA, recipient: destino, max_amount_in: conHolgura(importe, m.decimales).toString(), dry: true }, { idempotencyKey: createIdempotencyKey() });
    return deAtomico(BigInt(q.quote?.amount_in ?? importe), m.decimales);
  }

  /** Whether the agent has a key of its own here and NEAR still accepts it (neither revoked nor expired). */
  async claveVale() {
    const c = this.credencial();
    if (c.tipo !== "key") return false;
    const g = (await this.api.listGrants(this.agente().agent_id)).find((x) => x.grant_id === c.grantId);
    return Boolean(g && !g.revoked_at && !(Date.parse(g.expires_at) <= Date.now()));
  }

  /**
   * Replaces the agent's bearer token with a key that never leaves this server: generates an
   * Ed25519 key, the owner signs a grant bound to its public part, and from then on the agent
   * signs every request with it. The old token keeps working until «revoke-token».
   */
  async grantConClave({ dias = 90 } = {}) {
    const { agent_id } = this.agente();
    if (await this.claveVale()) throw new Aviso("the agent already acts with its own key: nothing to do");
    if (existsSync(this.ruta("clave-grant.json"))) {
      renameSync(this.ruta("clave-grant.json"), this.ruta("clave-grant.revocada.json"));
      this.decir("The key the agent had here was revoked or has expired: a new one takes its place.");
    }
    const { privateJwk, publicJwk } = createWorkloadKey("Ed25519");
    const huella = jwkThumbprintUri(publicJwk).split(":").pop();
    writeFileSync(this.ruta("clave-grant.pendiente.json"), `${JSON.stringify({ privateJwk, publicJwk, creada: new Date().toISOString() })}\n`, { mode: 0o600 });
    const credential = { type: "public_key", jwk: publicJwk };
    const etiqueta = "shield-defense (key-bound)";
    const g = await this.api.generateIntent({
      type: "grant_issue", agent_id, label: etiqueta, credential,
      expires_at: new Date(Date.now() + dias * 86_400_000).toISOString(),
    });
    const ten = await this.tenant();
    const rv = revisarGrant(g, { tenantId: ten, agentId: agent_id, credential });
    if (!rv.ok) throw new Aviso(`what the passkey would sign does not match: ${rv.motivo}. Nothing is signed`);
    const lineas = [
      this.tee ? "Give the agent a credential bound to a key created inside Shield's TEE, which never leaves it:" : "Give the agent a credential bound to a key that never leaves the Shield server:",
      `  Ed25519 key, fingerprint ${huella}`,
      `  label «${etiqueta}», valid until ${new Date(rv.mensaje.expires_at_ms).toISOString().slice(0, 10)}`,
      "From then on every request of the agent is signed by that key: no bearer token is needed.",
    ];
    this.decir("You are about to sign:", ...lineas.map((l) => `  ${l}`), `Check that the phone shows the same fingerprint: ${huella.slice(0, 16)}…`);
    // in a TEE, the phone asks the enclave for an attestation of this exact key before signing
    const s = await this.firmarComoDueno(g, lineas, { ten, jwk: publicJwk, ...(this.tee ? { tee: true } : {}) });
    if (s.status !== "SUCCESS") throw new Aviso(`the grant ended in ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`);
    let grantId = s.details?.grant?.grant_id;
    if (!grantId) {
      const gs = await this.api.listGrants(agent_id);
      grantId = gs.find((x) => x.credential_type === "public_key" && !x.revoked_at && x.label === etiqueta)?.grant_id;
    }
    if (!grantId) throw new Aviso("the grant was issued but its ID cannot be found: the key stays in clave-grant.pendiente.json");
    writeFileSync(this.ruta("clave-grant.json"), `${JSON.stringify({ grantId, privateJwk, publicJwk, huella, emitida: new Date().toISOString(), caduca: new Date(Date.now() + dias * 24 * 3600_000).toISOString() })}\n`, { mode: 0o600 });
    rmSync(this.ruta("clave-grant.pendiente.json"), { force: true });
    try {
      await this.probarCredencial();
    } catch (e) {
      // the key does not work: back to the token, and say so
      renameSync(this.ruta("clave-grant.json"), this.ruta("clave-grant.fallida.json"));
      throw new Aviso(`the key-bound grant ${grantId} was issued but a payment preview with it failed (${e.message}): the agent keeps using its token`);
    }
    this.decir(
      `Key-bound grant ${grantId}: issued, and a payment preview signed with the key was accepted.`,
      this.tee
        ? "From now on the agent signs every request with the key made in this enclave. Any key given to it before still works until «revoke-others» revokes them."
        : `From now on the agent signs every request with its own key.${existsSync(this.ruta("grant.token")) ? " The old token still works as a fallback: «revoke-token» revokes it and deletes it from this server." : ""}`,
    );
    return { grantId, huella };
  }

  /** Revokes the agent's token grants (the API key is enough) once the key-bound grant works, and
   * deletes the token from this server: then no bearer secret is left. */
  async revocarToken() {
    const { agent_id } = this.agente();
    if (!existsSync(this.ruta("clave-grant.json"))) throw new Aviso("first give the agent its own key: «key-grant»");
    await this.probarCredencial();
    const gs = await this.api.listGrants(agent_id);
    const viejos = gs.filter((x) => x.credential_type === "token" && !x.revoked_at);
    for (const x of viejos) await this.api.revokeGrant(agent_id, x.grant_id);
    rmSync(this.ruta("grant.token"), { force: true });
    this.decir(viejos.length
      ? `Revoked ${viejos.length} token grant${viejos.length === 1 ? "" : "s"} (${viejos.map((x) => x.grant_id).join(", ")}) and deleted the token from this server. The agent acts only with its key now.`
      : "No live token grant was left; the token file is deleted. The agent acts only with its key.");
    return viejos.map((x) => x.grant_id);
  }

  /** Revokes every grant of the agent but the one it acts with here (the API key is enough): after
   * a move into the enclave, the key the server used stops working. */
  async revocarOtros() {
    const { agent_id } = this.agente();
    const mia = this.credencial();
    if (mia.tipo !== "key") throw new Aviso("first give the agent its own key here: «key-grant»");
    await this.probarCredencial();
    const otras = (await this.api.listGrants(agent_id)).filter((x) => !x.revoked_at && x.grant_id !== mia.grantId);
    for (const x of otras) await this.api.revokeGrant(agent_id, x.grant_id);
    escribirJson(this.ruta("clave-unica.json"), { grantId: mia.grantId, cuando: new Date().toISOString() });
    this.decir(otras.length
      ? `Revoked ${otras.length} other grant${otras.length === 1 ? "" : "s"} (${otras.map((x) => x.label ?? x.grant_id).join(", ")}): only the key in here can act for the agent now.`
      : "No other grant was left: only the key in here can act for the agent.");
    return otras.map((x) => x.grant_id);
  }

  /** Follows an operation until it ends, or for `maxMs`. An answer that does not come is asked for again:
   * the operation goes on at NEAR whether or not the question got there. */
  async esperar(id, maxMs = this.esperaMaxMs) {
    const fin = Date.now() + maxMs;
    let s = null;
    let fallo = null;
    do {
      try {
        s = await this.api.getStatus(id, s ? { waitMs: Math.max(1000, Math.min(30_000, fin - Date.now())) } : {});
        fallo = null;
      } catch (e) {
        if (e instanceof AgentApiError && e.status < 500 && e.status !== 429) throw e;
        fallo = e;
        await new Promise((ok) => setTimeout(ok, Math.min(2000, Math.max(0, fin - Date.now()))));
      }
    } while ((fallo || EN_CURSO.has(s.status)) && Date.now() < fin);
    if (!s) throw fallo;
    return s;
  }

  /** The API key's tenant (part of every policy hash). */
  async tenant() {
    this._tenant ??= (await this.api.whoami()).tenant_id;
    return this._tenant;
  }

  /** Hands the owner a request to sign and brings back the block with the signature: a link that opens the owner's
   * page, and a paste. Somebody who is already on a page that talks to their agent signs there (personas.mjs). */
  async pedirFirma(generado, lineas, extra) {
    this.decir("", `Open this link on the iPhone and sign with Face ID (${generado.type}, valid until ${generado.expires_at}):`, "", enlaceFirma(generado, lineas, extra), "");
    return this.io.preguntar("Paste the block the page gives you: ");
  }

  /** Shows the signing request, collects the passkey signature and submits it. `extra` goes with the request,
   * so the owner's page can recompute on the phone what the passkey signs. */
  async firmarComoDueno(generado, lineas, extra = {}) {
    if (!verifyPasskeyChallenge(generado)) {
      throw new Aviso("the passkey challenge does not match what the API says is being signed: nothing is signed");
    }
    const aviso = generado.preview?.summary;
    if (aviso) this.decir("", "What NEAR Intents says about this signature (the page shows it before the button):", ...String(aviso).split("\n").map((l) => `  ${l}`));
    const mostrado = new Date().toISOString();
    const firmado = leerFirma(await this.pedirFirma(generado, lineas, extra), generado);
    await this.api.submitIntent({ type: generado.type, correlation_id: generado.correlation_id, signed_data: firmado });
    // evidence of what the owner was shown and signed (the API terms ask to keep it)
    mkdirSync(this.ruta("aceptaciones"), { recursive: true, mode: 0o700 });
    escribirJson(this.ruta(join("aceptaciones", `${generado.correlation_id}.json`)), {
      tipo: generado.type, correlation_id: generado.correlation_id, agent_id: generado.agent_id, aviso: aviso ?? null, lineas,
      reto: generado.intent.payload.challenge, credencial: firmado.credential.id, mostrado, firmado: new Date().toISOString(),
    });
    this.decir("Signature sent. Waiting for NEAR to apply it...");
    return this.esperar(generado.correlation_id);
  }

  // --- commands -----------------------------------------------------------------------------

  async red() {
    const n = await this.api.getNetwork();
    this.decir(`Agent API: ${n.status.overall} · network ${n.network} · owner types: ${n.supported_owner_types.join(", ")}`);
    for (const c of n.status.components ?? []) if (c.status !== "operational") this.decir(`  ${c.id}: ${c.status}${c.reason ? ` (${c.reason})` : ""}`);
    const tokens = await this.api.getTokens();
    for (const m of Object.values(MONEDAS)) {
      const t = tokens.find((x) => x.asset_id === m.asset);
      this.decir(t ? `BSC ${m.simbolo}: ${t.asset_id} · ${t.decimals} decimals · price ${t.price ?? "-"}` : `WARNING: ${m.asset} is no longer in /v1/tokens`);
    }
    const w = await this.api.whoami();
    this.decir(`API key: valid (id ${String(w.api_key_id).slice(0, 12)}…)`);
    if (existsSync(this.ruta("agente.json"))) {
      const a = this.agente();
      const v = await this.api.getAgent(a.agent_id);
      this.decir(`Agent ${a.agent_id}: ${v.status ?? "?"}`);
      const p = await this.api.getPolicy(a.agent_id);
      this.decir(`Policy: revision ${p.revision ?? "-"} · ${p.status ?? "-"} (signing requests are checked by «check-signing» and on the owner's phone)`);
      const cr = this.credencial();
      this.decir(cr.tipo === "key" ? `Agent credential: its own Ed25519 key (fingerprint ${String(cr.huella).slice(0, 16)}…), every request signed${existsSync(this.ruta("grant.token")) ? "; the old token is still there until «revoke-token»" : "; no bearer token on this server"}` : "Agent credential: a bearer grant token («key-grant» binds it to a key instead)");
    } else {
      this.decir("Agent: not created yet");
    }
  }

  /**
   * Asks NEAR to prepare a policy change identical to the current one and checks what the passkey
   * would sign, as the owner's page does. Nothing is signed: the request just expires.
   */
  async comprobarFirma({ que = "policy" } = {}) {
    if (que === "grant") return this.comprobarFirmaGrant();
    const a = this.agente();
    const ten = await this.tenant();
    const actual = await this.api.getPolicy(a.agent_id);
    if (!actual.policy || actual.revision == null) throw new Aviso("the current policy is not ready yet (policy_not_ready)");
    const pedir = (policy) => this.api.generateIntent({ type: "policy_update", agent_id: a.agent_id, expected_revision: actual.revision, policy });
    let g;
    try {
      g = await pedir(actual.policy);
    } catch (e) {
      const n = actual.policy.max_actions_per_hour ?? 6;
      this.decir(`NEAR would not prepare an unchanged policy (${e.code ?? unaLinea(e.message, 120)}): trying with ${n === 60 ? 59 : n + 1} actions per hour instead, which is never signed either.`);
      g = await pedir({ ...actual.policy, max_actions_per_hour: n === 60 ? 59 : n + 1 });
    }
    const pv = g.preview ?? {};
    this.decir(`Signing request ${g.correlation_id} (${g.type}, ${g.intent?.standard}): NOT signed; it expires at ${g.expires_at}.`);
    this.decir(`  The passkey would sign ${pv.wallet_request ? "a NEAR wallet request" : pv.offchain_message ? "a NEAR off-chain message" : "nothing Shield can read"}:`);
    for (const x of pv.wallet_request?.request?.external ?? []) for (const ac of x.actions ?? []) this.decir(`    ${ac.action === "transfer" ? "transfer" : ac.payload?.function_name} on ${x.receiver_id}`);
    const mensaje = pv.offchain_message ? leerMensaje(pv.offchain_message.payload) : null;
    if (mensaje) for (const [k, v] of Object.entries(mensaje)) this.decir(`    ${k}: ${unaLinea(typeof v === "string" ? v : JSON.stringify(v), 120)}`);
    else if (pv.offchain_message) this.decir(`    ${unaLinea(pv.offchain_message.payload, 600)}`);
    const reto = g.intent?.standard === "webauthn" && verifyPasskeyChallenge(g);
    this.decir(`  Challenge recomputed from it: ${reto ? "matches" : "DOES NOT MATCH"}`);
    const revision = pv.revision ?? actual.revision + 1;
    const rv = revisarCambio(g, { tenantId: ten, agentId: a.agent_id, revision, policy: pv.policy ?? null });
    const hash = rv.ok;
    this.decir(hash
      ? `  Policy hash recomputed here for revision ${revision}: ${rv.esperado.slice(0, 12)}… matches the message's «${rv.campo}», and every other field checks out`
      : `  DOES NOT MATCH: ${rv.motivo}`);
    this.decir(reto && hash
      ? "The owner's page will accept Shield's signing requests: it recomputes the same on the phone."
      : "The owner's page would refuse this kind of request: send this output to the developer before signing anything.");
    return { reto, hash };
  }

  /**
   * Asks NEAR to prepare the owner's signature for a grant bound to a key (a throwaway key, never
   * saved) and shows what the passkey would sign, field by field. Nothing is signed or kept.
   */
  async comprobarFirmaGrant() {
    const { agent_id } = this.agente();
    const { publicJwk } = createWorkloadKey("Ed25519");
    const g = await this.api.generateIntent({
      type: "grant_issue", agent_id, label: "shield-check (never signed)",
      credential: { type: "public_key", jwk: publicJwk }, expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const pv = g.preview ?? {};
    this.decir(`Signing request ${g.correlation_id} (${g.type}, ${g.intent?.standard}): NOT signed; it expires at ${g.expires_at}. The key in it is a throwaway one, not saved.`);
    this.decir(`  The passkey would sign ${pv.wallet_request ? "a NEAR wallet request" : pv.offchain_message ? "a NEAR off-chain message" : "nothing Shield can read"}:`);
    for (const x of pv.wallet_request?.request?.external ?? []) for (const ac of x.actions ?? []) this.decir(`    ${ac.action === "transfer" ? "transfer" : ac.payload?.function_name} on ${x.receiver_id}`);
    const mensaje = pv.offchain_message ? leerMensaje(pv.offchain_message.payload) : null;
    if (mensaje) for (const [k, v] of Object.entries(mensaje)) this.decir(`    ${k}: ${unaLinea(typeof v === "string" ? v : JSON.stringify(v), 160)}`);
    else if (pv.offchain_message) this.decir(`    ${unaLinea(pv.offchain_message.payload, 800)}`);
    const otros = Object.keys(pv).filter((k) => !["summary", "wallet_request", "offchain_message"].includes(k));
    if (otros.length) this.decir(`  Preview also carries: ${otros.map((k) => `${k} ${unaLinea(JSON.stringify(pv[k]), 160)}`).join(" · ")}`);
    const reto = g.intent?.standard === "webauthn" && verifyPasskeyChallenge(g);
    this.decir(`  Challenge recomputed from it: ${reto ? "matches" : "DOES NOT MATCH"}`);
    const texto = JSON.stringify(mensaje ?? pv.wallet_request ?? {});
    this.decir(`  The key's public part (x ${publicJwk.x.slice(0, 10)}…) ${texto.includes(publicJwk.x) ? "appears" : "does NOT appear"} in what the passkey signs`);
    return { reto, mensaje };
  }

  async registrarDueno() {
    this.decir(
      "Step 1: create the owner's passkey.",
      "Open this link on the iPhone (Safari) and tap «Create passkey»:",
      "",
      enlaceRegistro(),
      "",
    );
    const dueno = leerRegistro(await this.io.preguntar("Paste the block the page gives you: "));
    escribirJson(this.ruta("dueno.json"), dueno);
    this.decir(`Owner passkey saved (id ${dueno.credential_id.slice(0, 10)}…, ${dueno.rp_id}). It is only its public key.`);
    return dueno;
  }

  /**
   * Creates the agent, with its first rules and its first credential in one signature: a token, or with `conClave`, a
   * key made here that signs each request. `politica`: rules already built, instead of the parts to build them with.
   * `vaults`: the seals of the vaults among them, for the owner's page to recompute their addresses.
   */
  async crear({ destinos, presupuesto, maximo, porHora, nombre = "Shield", diasGrant = 90, monedas, politica = null, conClave = false, vaults = null }) {
    if (existsSync(this.ruta("agente.json"))) throw new Aviso(`there already is an agent: ${this.agente().agent_id}`);
    if (!existsSync(this.ruta("dueno.json"))) throw new Aviso("first the owner's passkey: «owner»");
    const dueno = leerJson(this.ruta("dueno.json"));
    politica ??= construirPolitica({ destinos, presupuestoDiarioUsd: presupuesto, maximoPorPago: maximo, accionesPorHora: porHora, monedas });
    // the agent's grant: what it acts with stays here, and the owner signs only its commitment or its public part
    const clave = conClave ? createWorkloadKey("Ed25519") : null;
    const { token, commitment } = clave ? {} : createGrantCredential();
    if (token) writeFileSync(this.ruta("grant.pendiente"), `${token}\n`, { mode: 0o600 });
    const grant = {
      label: "shield-defensa",
      credential: clave ? { type: "public_key", jwk: clave.publicJwk } : commitment,
      expires_at: new Date(Date.now() + diasGrant * 86_400_000).toISOString(),
    };
    if (clave) escribirJson(this.ruta("clave-grant.pendiente.json"), { ...clave, creada: new Date().toISOString() });
    const generado = await this.api.generateIntent({ type: "agent_create", name: nombre, owner: dueno, policy: politica, grant });
    // what the passkey signs must be exactly this policy and this grant
    verifyAgentCreateIntent(generado, { grant });
    const lineas = [...resumir(generado.preview.policy ?? politica), `Key for the Shield server ("${grant.label}") valid until ${grant.expires_at.slice(0, 10)}`];
    this.decir("Rules you are about to sign:", ...lineas.map((l) => `  ${l}`));
    const om = generado.preview.grant?.owner_message;
    const s = await this.firmarComoDueno(generado, lineas, { p: generado.preview.policy, ten: om?.tenant_id, g: om, ...(vaults ? { vs: vaults } : {}) });
    if (s.status !== "SUCCESS") throw new Aviso(`creation ended in ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`);
    const instalado = s.details?.grant_install;
    if (instalado !== "installed") throw new Aviso(`agent created, but not its grant: ${instalado ?? "no data"}`);
    if (clave) {
      const huella = jwkThumbprintUri(clave.publicJwk).split(":").pop();
      escribirJson(this.ruta("clave-grant.json"), { grantId: generado.preview.grant.grant_id, ...clave, huella, emitida: new Date().toISOString(), caduca: grant.expires_at });
      rmSync(this.ruta("clave-grant.pendiente.json"), { force: true });
    } else renameSync(this.ruta("grant.pendiente"), this.ruta("grant.token"));
    const a = { agent_id: generado.agent_id, nombre, creado: new Date().toISOString(), destinos: destinosDe(politica), porHora: politica.max_actions_per_hour, grant: { label: grant.label, expires_at: grant.expires_at } };
    escribirJson(this.ruta("agente.json"), a);
    this.decir(`Agent created: ${a.agent_id}. Its grant stays on the server; only your passkey can change the policy.`);
    return a;
  }

  /** The current policy, without printing it (for the owner's panel and the auditor's view). */
  async politicaActual() {
    const { agent_id } = this.agente();
    return this.api.getPolicy(agent_id);
  }

  async politica() {
    const { agent_id } = this.agente();
    const p = await this.api.getPolicy(agent_id);
    this.decir(`Policy: revision ${p.revision ?? "-"} · ${p.status ?? "-"} · synced: ${p.provider_policy_synced ? "yes" : "no"}`);
    if (p.policy) this.decir(...resumir(p.policy).map((l) => `  ${l}`));
    const dia = p.usage?.budget?.daily;
    if (dia?.limit_usd) this.decir(`Today's budget: ${dia.spent_usd ?? "0"} of ${dia.limit_usd} USD spent (${dia.remaining_usd ?? "-"} left, resets ${dia.resets_at ?? "-"})`);
    return p;
  }

  /**
   * A deposit address for the confidential balance. From BNB Chain by default; with `red` (base,
   * arbitrum, solana...), from another network: NEAR Intents converts it on the way and it lands as
   * BSC USDT or USDC (`destino`), so on BNB Chain nothing ties the reserve to the borrower's wallet.
   * From Zcash (`origen` zec) not even the network it comes from shows who sent it, if it leaves a
   * shielded balance; that top-up has its own page (depositos.mjs, web/zec.html). With `guardar` it stays
   * in ZEC there: the invisible collateral (garantia.mjs).
   */
  async deposito({ cantidad, origen, red = String(origen).toLowerCase() === "zec" ? "zec" : "bsc", destino, guardar = false } = {}) {
    const { agent_id } = this.agente();
    const cadena = REDES[String(red).toLowerCase()] ?? String(red).toLowerCase();
    origen ??= cadena === "zec" ? "zec" : "usdt";
    if (guardar) {
      if (cadena !== "zec" || String(origen).toLowerCase() !== "zec" || destino) throw new Aviso("only ZEC from Zcash is kept as it comes: «deposit --from zec --keep»");
      // ZEC that the signed rules don't name could neither be sold nor taken out
      if (!this.garantia()) throw new Aviso("the invisible collateral is not on yet, and until it is the agent could do nothing with that ZEC: «zec on» first");
    }
    // what lands in the confidential balance: BSC USDT or USDC (USDC unless said otherwise)
    const m = guardar ? ZEC : moneda(destino ?? (["usdt", "usdc"].includes(String(origen).toLowerCase()) ? origen : "usdc"));
    let desde;
    if (cadena === "bsc") {
      if (moneda(origen).clave !== m.clave) throw new Aviso("from BNB Chain the deposit stays in its own currency: leave out --to");
      desde = { asset: m.asset, decimales: m.decimales, simbolo: m.simbolo, nombre: `${m.simbolo} on BNB Smart Chain (BEP-20)` };
    } else {
      const tokens = await this.api.getTokens();
      const t = tokens.find((x) => x.blockchain === cadena && String(x.symbol).toUpperCase() === String(origen).toUpperCase());
      if (!t) {
        const hay = tokens.filter((x) => x.blockchain === cadena).map((x) => x.symbol);
        throw new Aviso(hay.length ? `NEAR Intents takes no ${origen} on ${cadena}; it takes: ${[...new Set(hay)].slice(0, 20).join(", ")}` : `NEAR Intents knows no network called ${red}`);
      }
      desde = { asset: t.asset_id, decimales: t.decimals, simbolo: t.symbol, nombre: cadena === "zec" ? "ZEC" : `${t.symbol} on ${cadena}`, precio: t.price ?? null };
    }
    const pet = { origin_asset: desde.asset };
    if (cadena !== "bsc" && !guardar) pet.destination_asset = m.asset;
    if (cantidad) pet.amount = aAtomico(cantidad, desde.decimales).toString();
    const r = await this.api.deposit(agent_id, pet, { idempotencyKey: createIdempotencyKey() });
    const d = r.details ?? {};
    if (!d.deposit_address) throw new Aviso("the API gave no deposit address: do not send anything");
    const origenM = { decimales: desde.decimales, simbolo: desde.simbolo };
    const nota = anotarDeposito(this.ruta("depositos.json"), { op: r.correlation_id, cadena, desde, m, detalles: d, cantidad });
    this.decir(
      `Send ${desde.nombre} to this address${cadena === "bsc" ? ", from your wallet" : cadena === "zec" ? ", from a shielded balance (Zodl, NoirWallet): then nobody can tell who sent it" : ", from a wallet or exchange account that has nothing to do with the loan"}:`,
      `  ${d.deposit_address}`,
      ...(cadena === "zec" ? [`  With its QR code, and the way to the reserve step by step (ready within a minute): ${enlaceRecarga(nota)}`] : []),
      `  Minimum: ${d.min_amount ? importeDe(d.min_amount, origenM) : "-"}${d.memo ? ` · memo: ${d.memo}` : ""} · before ${d.expires_at ?? "-"}`,
      cadena === "bsc"
        ? `It reaches the agent's confidential balance as ${m.simbolo}. Track it with: status ${r.correlation_id}`
        : guardar ? `It stays in ZEC in the agent's confidential balance, as your loan's invisible collateral: it is sold only if the loan needs it. Track it with: status ${r.correlation_id}`
        : `NEAR Intents converts it on the way: it reaches the agent's confidential balance as ${m.simbolo} on BNB Chain, and nothing on BNB Chain ties it to the borrower. Track it with: status ${r.correlation_id}`,
      "If you send less than the minimum, or after that time, the money goes back to the agent's balance, not to your wallet.",
    );
    return { ...r, nota };
  }

  /**
   * The whole confidential balance. `dolares`: what a rescue is paid with, { usdt: "0.49", usdc: "4" }. `zec`:
   * what there is of it, in atomic units, and NEAR's price. `otros`: anything else, and whether it is `raro`, which
   * is what nobody should have put there. Dollars of another network aren't, because a top-up can leave some, nor
   * are the cents that a change leaves over. `filas`, as NEAR gives them.
   */
  async balance() {
    const { agent_id } = this.agente();
    const b = await this.api.getBalances(agent_id);
    const filas = b.balances ?? b.data ?? [];
    const de = (asset) => filas.find((x) => (x.asset_id ?? x.asset) === asset);
    const hay = (u) => BigInt(u?.available_raw ?? u?.balance_raw ?? "0");
    const z = de(ZEC.asset);
    const mios = new Set([ZEC.asset, ...Object.values(MONEDAS).map((m) => m.asset)]);
    return {
      dolares: Object.fromEntries(Object.values(MONEDAS).map((m) => [m.clave, deAtomico(hay(de(m.asset)), m.decimales)])),
      zec: { raw: hay(z), precio: Number(z?.price) > 0 ? Number(z.price) : null },
      otros: filas.filter((x) => !mios.has(x.asset_id ?? x.asset) && BigInt(x.balance_raw ?? "0") > 0n).map((x) => {
        const asset = x.asset_id ?? x.asset, simbolo = x.symbol ?? null, cantidad = Number.isInteger(x.decimals) ? deAtomico(BigInt(x.balance_raw), x.decimals) : null;
        const valor = cantidad !== null && Number(x.price) > 0 ? Number(cantidad) * Number(x.price) : null;
        return { asset, simbolo, cantidad, valor, red: redDe(asset), raro: !["USDC", "USDT"].includes(simbolo) && !(valor !== null && valor < 1) };
      }),
      filas,
    };
  }

  /** What there is to pay a rescue with. With `callado` it only returns it: { usdt: "0.49", usdc: "4" }. */
  async saldo({ callado = false } = {}) {
    const { dolares, zec, otros, filas } = await this.balance();
    if (callado) return dolares;
    const out = {};
    for (const m of Object.values(MONEDAS)) {
      const u = filas.find((x) => (x.asset_id ?? x.asset) === m.asset);
      out[m.clave] = u ?? null;
      this.decir(`Confidential balance in ${m.simbolo}: ${importeDe(u?.balance_raw ?? "0", m)} · available ${importeDe(u?.available_raw ?? u?.balance_raw ?? "0", m)}`);
    }
    if (zec.raw > 0n) this.decir(`And in ZEC, your invisible collateral: ${importeDe(zec.raw, ZEC)}${zec.precio ? `, about ${((Number(zec.raw) / 1e8) * zec.precio).toFixed(2)} USD` : ""} («zec» says what it covers)`);
    this.decir(...otros.map(deOtro));
    return out;
  }

  /**
   * What the watcher has measured (`shield report --json`): the price gaps when Lista reopened a
   * switched-off stock, the price moves while the New York market was closed, and whether it is open now.
   */
  async historial() {
    try {
      const { stdout } = await this.ejecutar(this.shield, ["report", "--json"], { timeout: 60_000, maxBuffer: 4 << 20 });
      const j = jsonDe(stdout);
      return {
        huecos: Array.isArray(j.huecos) ? j.huecos : [],
        fuera: Array.isArray(j.fuera_de_horario) ? j.fuera_de_horario : [],
        bolsaAbierta: typeof j.bolsa_abierta === "boolean" ? j.bolsa_abierta : null,
      };
    } catch {
      return { huecos: [], fuera: [], bolsaAbierta: null };
    }
  }

  /**
   * Reads the defense plan the watcher computes (`shield posicion --json`). With `senal` (a
   * Hyperliquid perp dex, `xyz`), off-hours the forecast starts from that 24/7 market's price when it
   * is lower than Lista's.
   */
  async plan({ mercado, prestatario, caida = 0, soloCerrada = false, disparo, objetivo, senal = null, callado = false, lecturas = this.lecturas, cubierta = this.cubierta }) {
    const args = ["posicion", "--mercado", mercado, "--prestatario", prestatario, "--caida", String(caida), "--json"];
    if (soloCerrada) args.push("--off-hours-only");
    if (senal && senal !== "off") args.push("--signal", senal);
    if (disparo != null) args.push("--disparo-puntos", String(disparo));
    if (objetivo != null) args.push("--objetivo-puntos", String(objetivo));
    const p = jsonDe(await this.leerPlan(args, lecturas, cubierta));
    if (cubierta) this.avisarCubierta(p, mercado, prestatario);
    if (callado) return p;
    this.decir(
      `Loan ${p.colateral.simbolo}/${p.prestado.simbolo} · stock ${p.accion_abierta === false ? "CLOSED" : p.accion_abierta ? "open" : "?"} on Lista · New York ${p.fuera_de_horario ? "closed (off-hours)" : "open"} · debt ${p.deuda} ${p.prestado.simbolo}`,
      `LTV ${p.ltv_pct ?? "-"} % · forecast ${p.ltv_previsto_pct ?? "-"} % (drop ${p.caida_pct} %) · trigger ${p.disparo_pct} % · target ${p.objetivo_pct} % · LLTV ${p.lltv_pct} %`,
      ...(p.senal ? [`24/7 market ${p.senal.mercado}: ${p.senal.precio_usd} USD (${p.senal.diferencia_pct > 0 ? "+" : ""}${p.senal.diferencia_pct} % against Lista) · ${p.senal.usada ? "the forecast starts from it" : "not used"}`] : []),
      `Decision: ${p.decision}${p.decision === "defender" ? ` · repay ${p.repago} ${p.prestado.simbolo}` : ""}`,
    );
    return p;
  }

  /**
   * Runs the watcher for a plan. With the radar's cover list, the loan is read together with every
   * bStock market and borrower the radar knows, so the BSC RPC cannot tell which loan is watched.
   * A watcher older than 0.14 does not know the option: it is asked without it, with a warning.
   */
  async leerPlan(args, lecturas = this.lecturas, cubierta = this.cubierta) {
    for (let n = 1; ; n++) {
      try {
        return await this.leerUna(args, cubierta);
      } catch (e) {
        if (!(e instanceof SinRespuesta) || n >= lecturas) throw e;
        this.decir(`${e.message[0].toUpperCase()}${e.message.slice(1)}: asking again (${n + 1} of ${lecturas})…`);
      }
    }
  }

  async leerUna(args, cubierta = this.cubierta) {
    const opciones = { timeout: LECTURA_MS, maxBuffer: 1 << 20 };
    const correr = async (a) => {
      try {
        return (await this.ejecutar(this.shield, a, opciones)).stdout;
      } catch (e) {
        // stopped by the limit above: there is nothing in its output to say why
        if (e?.killed || e?.signal === "SIGTERM") throw new SinRespuesta(`the read of the loan did not come back within ${LECTURA_MS / 1000} seconds`);
        const dijo = /(?:^|\n)Error: ([^\n]+)/.exec(String(e?.stderr || e?.message || ""))?.[1];
        if (!dijo) throw e;
        // the watcher's own reason, without the command: whoever reads this has no use for it
        throw new (DE_RED.test(dijo) ? SinRespuesta : Error)(`the read of the loan failed: ${dijo.trim().replace(/\.$/, "").slice(0, 200)}`);
      }
    };
    if (!cubierta) return correr(args);
    try {
      return await correr([...args, "--cover", cubierta]);
    } catch (e) {
      if (!/unexpected argument '--cover'/.test(String(e?.stderr ?? e?.message ?? e))) throw e;
      if (!this._avisosCubierta.has("binario")) {
        this._avisosCubierta.add("binario");
        this.decir("WARNING: this watcher (shield) is older than the agent and reads each loan on its own, which tells the BSC RPC which loan is watched. Install both from the same version (deploy/instalar.sh).");
      }
      return correr(args);
    }
  }

  /**
   * Warns once per loan when its read named it to the RPC: the radar's cover list was missing, or
   * the radar has not seen this borrower yet (it adds borrowers from Moolah's events; with an RPC
   * that keeps old logs in BSC_LOGS_RPC_URL it finds every one since 18 June).
   */
  avisarCubierta(p, mercado, prestatario) {
    const c = p?.cubierta;
    if (!this.cubierta || !c || (c.incluido && c.cuentas > 1)) return;
    const clave = `${String(mercado).toLowerCase()}:${String(prestatario).toLowerCase()}`;
    if (this._avisosCubierta.has(clave)) return;
    this._avisosCubierta.add(clave);
    const por = c.cuentas <= 1 ? `the radar's cover list is missing or empty (${this.cubierta})` : "the radar has not seen this borrower yet";
    this.decir(`WARNING: the read of ${prestatario} named the loan to the BSC RPC: ${por}. Keep the radar running; with an RPC that keeps old logs (BSC_LOGS_RPC_URL) it knows every borrower since 18 June.`);
  }

  /**
   * Pays from the confidential balance: an exact amount to an address the signed policy allows. With
   * `decision` (decision.mjs), the payment carries its hash as the reference, which NEAR's receipt
   * commits to, and NEAR is not told the reason; without it, `motivo` goes in the execution's note.
   */
  async defender({ destino, cantidad, mercado, prestatario, caida, motivo, decision = null, simular = false, keeper = null, moneda: monedaPedida = "usdt", politica: leida = null }) {
    const { agent_id } = this.agente();
    const a = direccion(destino);
    let importe;
    let razon = motivo;
    let m;
    if (cantidad) {
      m = moneda(monedaPedida);
      importe = aAtomico(cantidad, m.decimales);
    } else {
      if (!mercado || !prestatario) throw new Aviso("give --amount, or --market and --borrower to compute it");
      const p = await this.plan({ mercado, prestatario, caida });
      m = monedaDeToken(p.prestado.token);
      if (!m) throw new Aviso(`the loan is in ${p.prestado.simbolo}; the agent pays USDT or USDC`);
      if (p.decision !== "defender") {
        this.decir("No defense is due: nothing to pay.");
        return null;
      }
      importe = BigInt(p.repago_raw);
      razon ??= `Forecast LTV ${p.ltv_previsto_pct}% with a ${p.caida_pct}% drop (trigger ${p.disparo_pct}%): repay ${p.repago} to get back to ${p.objetivo_pct}%`;
    }
    if (importe <= 0n) throw new Aviso("nothing to pay");
    const politica = ((await leida) ?? (await this.api.getPolicy(agent_id))).policy;
    const permitidos = destinosDe(politica);
    if (!permitidos.includes(a)) throw new Aviso(`${a} is not in the signed policy (${permitidos.join(", ") || "none"})`);
    if (!activosDe(politica).includes(m.asset)) throw new Aviso(`the signed policy does not allow paying ${m.simbolo}: change it with «change» (the owner signs)`);

    // the rules let so much out in one payment, its fee included. NEAR refuses the rest outright, preview and all
    // (seen on mainnet, by a few cents), so it is told here how much would go through
    const limite = BigInt(politica.limits?.per_transaction?.[m.asset] ?? 0);
    if (limite > 0n && conFee(importe, m.decimales) > limite) throw Object.assign(new Aviso(`${importeDe(importe, m)} and its fee are more than the signed rules let out in one payment (${importeDe(limite, m)}). «change» sets another limit, and the owner signs it`), { codigo: PASADO, cabe: cabeEn(limite, m.decimales) });
    const holgura = conHolgura(importe, m.decimales), asistente = this.asistente();
    const base = { asset: m.asset, amount_out: importe.toString(), chain: CADENA, recipient: a };
    // preview: fee, budget and policy warnings, without moving anything
    const q = await asistente.withdraw(agent_id, { ...base, max_amount_in: (limite > 0n && holgura > limite ? limite : holgura).toString(), dry: true });
    const entra = BigInt(q.quote?.amount_in ?? (importe * 103n) / 100n);
    this.decir(
      `Payment: ${importeDe(importe, m)} to ${a} on BSC · out of the balance ${importeDe(entra, m)} · fee ${q.fee ? `${q.fee.amount_usd} USD (${q.fee.percent} %)` : "-"}`,
      `Spend in USD: ${q.spend?.amount_usd ?? "-"}${q.owner_approval ? " · WAITS FOR THE OWNER'S APPROVAL" : ""}`,
    );
    for (const w of q.warnings ?? []) this.decir(`  warning ${w.code}: ${w.detail}`);
    const bloqueo = (q.warnings ?? []).find((w) => w.code.startsWith("policy_") || w.code.startsWith("spend_") || w.code === "insufficient_balance");
    if (simular) return { vistaPrevia: q };
    if (bloqueo) throw Object.assign(new Aviso(`not paying: ${bloqueo.code}`), { codigo: bloqueo.code, cabe: bloqueo.code === "insufficient_balance" ? loQueCabe(bloqueo.available_amount, importe, entra, m.decimales) : 0n });

    const peticion = {
      ...base,
      max_amount_in: (limite > 0n && (entra * 101n) / 100n > limite ? limite : (entra * 101n) / 100n).toString(),
      // never the address or the rules: an invisible vault's must not appear in any other record
      reference: decision?.referencia ?? `shield-${Date.now()}`,
      ...(decision ? { note: NOTA } : razon ? { note: unaLinea(razon, 500) } : {}),
    };
    // the decision's text stays here: NEAR gets only its hash
    const guardada = decision ? { decision: decision.texto } : {};
    // the key is saved before sending: if it breaks, the retry reuses it and nothing is paid twice
    const clave = createIdempotencyKey();
    const op = this.ruta(join("ops", `${clave}.json`));
    escribirJson(op, { clave, peticion, ...guardada, estado: "enviando", creado: new Date().toISOString() });
    let r;
    let s;
    try {
      r = await asistente.withdraw(agent_id, peticion, { idempotencyKey: clave });
      escribirJson(op, { clave, peticion, ...guardada, correlation_id: r.correlation_id, estado: r.status, creado: new Date().toISOString() });
      this.decir(`Sent: ${r.correlation_id} (${r.status}). Waiting for it to reach BSC...`);
      s = await this.esperar(r.correlation_id);
    } catch (e) {
      // refused by NEAR, or never out of here: nothing has moved. After any other failure the payment
      // may be on its way, and whoever tries again has to give it time
      e.pagoDudoso = Boolean(r) || !((e instanceof AgentApiError && e.status < 500) || dePuerta(e));
      throw e;
    }
    escribirJson(op, { clave, peticion, ...guardada, correlation_id: r.correlation_id, estado: s.status, fallo: s.failure_code, detalles: s.details, actualizado: new Date().toISOString() });
    const d = s.details ?? {};
    this.decir(
      `Result: ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`,
      ...(d.amount_out ? [`  Received at the destination: ${importeDe(d.amount_out, m)}`] : []),
      ...(d.amount_in ? [`  Out of the confidential balance: ${importeDe(d.amount_in, m)}`] : []),
      ...(d.destination_tx_hash ? [`  BSC transaction: https://bscscan.com/tx/${d.destination_tx_hash}`] : []),
    );
    if (EN_CURSO.has(s.status)) this.decir(`Still in progress: «status ${r.correlation_id}».`);
    if (keeper && s.status === "SUCCESS") s.defensa = await this.llamarDefend(keeper, a, importe);
    return s;
  }

  /** With the money in the vault, the keeper calls defend: it repays the debt on Lista. */
  async llamarDefend(keeper, vault, importe) {
    const antes = await keeper.estadoVault(vault);
    if (!antes) throw new Aviso(`${vault} is not a Shield vault: the money is there, but there is no defend to call`);
    const m = monedaDeToken(antes.token) ?? { simbolo: "", decimales: 18 };
    const saldo = await keeper.esperarSaldo(vault, importe);
    if (saldo < importe) this.decir(`WARNING: the vault holds ${importeDe(saldo, m)}, less than was paid; defend uses what is there.`);
    const d = await keeper.defend(vault);
    this.decir(
      `Defend: ${importeDe(d.repagado, m)} repaid on Lista · debt ${importeDe(d.deudaAntes, m)} -> ${importeDe(d.deudaDespues, m)}`,
      `  BSC transaction: https://bscscan.com/tx/${d.tx}${d.ruta ? ` · ${d.ruta === "private" ? "sent privately" : "public mempool"}` : ""}`,
    );
    return d;
  }

  /** For the demo: tries to pay an address the policy does not allow. It must be refused without moving anything. */
  async probarDestino({ destino, cantidad = "1", moneda: clave = "usdt" }) {
    const { agent_id } = this.agente();
    const a = direccion(destino);
    const m = moneda(clave);
    try {
      const r = await this.asistente().withdraw(
        agent_id,
        { asset: m.asset, amount: aAtomico(cantidad, m.decimales).toString(), chain: CADENA, recipient: a, note: "test: destination outside the policy" },
        { idempotencyKey: createIdempotencyKey() },
      );
      this.decir(`WARNING: the API accepted the payment to ${a} (${r.correlation_id}, ${r.status}). Check the policy and freeze the agent.`);
      return { rechazado: false, r };
    } catch (e) {
      if (e instanceof AgentApiError && e.code === "policy_destination_denied") {
        this.decir(`Refused by the signed policy, nothing moved: ${describirError(e)}`);
        return { rechazado: true, codigo: e.code };
      }
      throw e;
    }
  }

  async estado(id) {
    const s = await this.api.getStatus(id);
    this.decir(`${s.correlation_id}: ${s.type} · ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""} · updated ${s.updated_at}`);
    const d = s.details ?? {};
    for (const k of ["deposit_address", "amount_in", "amount_out", "expected_amount_out", "tx_hash", "destination_tx_hash", "intent_hash", "grant_install", "transaction_hash"]) {
      if (d[k] != null) this.decir(`  ${k}: ${/amount/.test(k) ? deAtomico(d[k], 18) : d[k]}`);
    }
    return s;
  }

  /**
   * NEAR's receipt of a settled payment or deposit, checked against the live log and kept with all it
   * takes to check it again without asking anyone: { estado: "PROVEN", prueba, detalles }. PENDING
   * while the log's head does not cover it yet; UNLOGGED if NEAR never will.
   */
  async recibo(id, registro = {}) {
    const { agent_id } = this.agente();
    const r = await this.api.getReceipt(agent_id, id);
    if (!r.receipt) return { estado: r.status, detalles: r.details };
    try {
      return { estado: "PROVEN", prueba: await reunirPrueba(r.receipt, registro), detalles: r.details };
    } catch (e) {
      // the log is a moment behind or did not answer: this says nothing about the receipt
      if (e instanceof ReceiptNotCoveredError || e instanceof LogUnavailableError) return { estado: "PENDING", detalles: r.details, espera: e.message };
      throw e;
    }
  }

  /** Cryptographic proof of an operation's trail, against the witness pinned here. */
  async prueba(id) {
    const { agent_id } = this.agente();
    const confiable = await fetchWitnessCheckpoint(API_URL, LOG_ORIGEN, TESTIGO_CLAVE);
    const doc = await this.api.getOperationProof(agent_id, id, { from_size: String(confiable.size) });
    const v = verifyOperationProof(doc, LOG_ORIGEN, confiable);
    this.decir(`Proof verified: ${v.proven.length} events in the transparency log (tree of ${v.checkpoint.size}).`);
    const texto = (x) => JSON.stringify(x, (_, y) => (typeof y === "bigint" ? y.toString() : y));
    for (const e of v.proven) {
      const campos = Object.entries(e.fields ?? {}).filter(([, y]) => y != null).slice(0, 4).map(([k, y]) => `${k}=${y}`).join(" ");
      this.decir(`  #${e.index} ${campos}${e.evidence ? ` · ${texto(e.evidence).slice(0, 160)}` : ""}`);
    }
    return v;
  }

  /** The owner signs a whole new policy (seeing it line by line before signing). `vaults` are the
   * seals of new vaults in it, so the owner's page can recompute their addresses. */
  /** Asks NEAR to prepare a change of rules, and checks that what the passkey would sign is that change. */
  async prepararPolitica(politica) {
    const a = this.agente();
    const actual = await this.api.getPolicy(a.agent_id);
    if (actual.policy === null || actual.revision === null) throw new Aviso("the current policy is not ready yet (policy_not_ready)");
    const g = await this.api.generateIntent({ type: "policy_update", agent_id: a.agent_id, expected_revision: actual.revision, policy: politica });
    // what the owner is shown must be exactly what was requested
    if (!mismaPolitica(g.preview?.policy, politica)) throw new Aviso("the API proposes a different policy from the one requested: nothing is signed");
    // and the hash the passkey stores must commit to it (the owner's page checks the same)
    const revision = g.preview?.revision ?? actual.revision + 1;
    const ten = await this.tenant();
    const rv = revisarCambio(g, { tenantId: ten, agentId: a.agent_id, revision, policy: g.preview.policy });
    if (!rv.ok) throw new Aviso(`what the passkey would sign does not match: ${rv.motivo}. Nothing is signed`);
    return { a, actual, g, revision, ten };
  }

  /**
   * NEAR leaves some minutes between two changes of rules (its documents say ten; five on 26 December
   * 2026), and refuses one asked before
   * (`policy_change_throttled`). Whoever has to wait is told until when and may leave; the signature is
   * asked for once they are back, because it is only good for five minutes.
   */
  async esperarTurno(hasta = null) {
    const fin = Date.parse(hasta ?? (await this.politicaActual()).cooldowns?.policy_change_available_at ?? "");
    const falta = fin - Date.now();
    if (!(falta > 0)) return false;
    const avisa = this.avisar && (await this.avisar(null));
    this.decir(
      `NEAR leaves some minutes between two changes of the rules: the next one can be signed at ${new Date(fin).toISOString().slice(11, 16)} UTC, in ${Math.ceil(falta / 60_000)} min.`,
      `This order waits for it. You can lock the phone or leave this page, and find it here when you come back.${avisa ? " An alert will tell you when." : ""}`,
    );
    await new Promise((ok) => setTimeout(ok, falta + Math.min(falta, 2000)));
    if (avisa) await this.avisar({ titulo: "Your signature is needed", texto: "NEAR lets your rules change again. Open the console: the order you left is waiting for you.", etiqueta: "signature", publico: true });
    await this.io.preguntar("It is time. Answer ok, and the signature comes: ");
    return true;
  }

  /** Until the rules just signed are in force: what is asked before is refused (`policy_not_ready`). */
  async reglasEnVigor() {
    const fin = Date.now() + this.esperaMaxMs;
    for (;;) {
      const p = await this.politicaActual();
      if (p.policy && (p.status ?? "APPLIED") === "APPLIED" && p.provider_policy_synced !== false) return p;
      if (p.status === "FAILED" || Date.now() > fin) throw new Aviso(`NEAR has your signature, and the rules are not in force yet (${p.status ?? "?"})`);
      await new Promise((ok) => setTimeout(ok, Math.min(3000, this.esperaMaxMs / 20)));
    }
  }

  async firmarPolitica(politica, extra = [], vaults = [], enlace = {}) {
    await this.esperarTurno();
    let listo;
    try {
      listo = await this.prepararPolitica(politica);
    } catch (e) {
      if (e?.code !== "policy_change_throttled" || !(await this.esperarTurno(e.availableAt))) throw e;
      listo = await this.prepararPolitica(politica);
    }
    const { a, actual, g, revision, ten } = listo;
    const lineas = [...extra, `Revision ${actual.revision} -> ${revision}`, ...resumir(g.preview.policy)];
    this.decir("New rules you are about to sign:", ...lineas.map((l) => `  ${l}`));
    // the link carries the policy only if NEAR's message does not (the page words it from the message),
    // and only the first server lines: the page shows the rules it worked out itself
    const s = await this.firmarComoDueno(g, lineas, {
      p: g.preview.offchain_message ? undefined : g.preview.policy, rev: revision, ten, vs: vaults,
      r: [...extra, `Revision ${actual.revision} -> ${revision}`], ...enlace,
    });
    if (s.status !== "SUCCESS") throw new Aviso(`the change ended in ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`);
    escribirJson(this.ruta("agente.json"), { ...a, destinos: destinosDe(politica), porHora: politica.max_actions_per_hour, cambiado: new Date().toISOString() });
    return s;
  }

  async cambiar({ destinos, presupuesto, maximo, porHora, monedas }) {
    const politica = this.conservar(construirPolitica({ destinos, presupuestoDiarioUsd: presupuesto, maximoPorPago: maximo, accionesPorHora: porHora, monedas }), (await this.politicaActual()).policy);
    const s = await this.firmarPolitica(politica);
    this.decir("Policy changed.");
    return s;
  }

  /** New rules keep the invisible collateral if it is on: without them its ZEC could not be sold. */
  conservar(nueva, actual) {
    const g = this.garantia();
    if (!g || !cambiaZec(actual)) return nueva;
    return conGarantia(nueva, { tope: actual.limits?.per_transaction?.[ZEC.asset] ?? g.tope, diario: nueva.budget.daily_usd });
  }

  /** Adds a destination, and its currency if missing, to the signed policy without touching the rest
   * (budget, per-payment limit, actions per hour). The owner signs. */
  async agregarDestino({ destino, moneda: clave, lineas = [], vault = null }) {
    return this.agregarDestinos({ destinos: [destino], moneda: clave, lineas, vaults: vault ? [vault] : [] });
  }

  /**
   * Adds several destinations at once (the vaults of a loan), with one owner signature. With `propios`
   * (a set of addresses), the policy keeps only those of its earlier destinations: the enclave drops the
   * vaults that were sealed outside it, whose seals someone else may know. `porHora`: the payments an
   * hour that the rules will allow, if they change too.
   */
  async agregarDestinos({ destinos: nuevos, moneda: clave, lineas = [], vaults = [], propios = null, porHora = null, alMenos = null }) {
    const a = this.agente();
    const actual = (await this.api.getPolicy(a.agent_id)).policy;
    if (!actual) throw new Aviso("the current policy is not ready yet (policy_not_ready)");
    // `alMenos`: {porHora, porDia} that these destinations need; more than that stays as it is
    const diario = actual.budget?.daily_usd;
    const porDia = alMenos?.porDia && !(Number(diario) >= Number(alMenos.porDia)) ? alMenos.porDia : null;
    if (alMenos?.porHora && !(actual.max_actions_per_hour >= alMenos.porHora)) porHora = alMenos.porHora;
    const ds = nuevos.map(direccion);
    const m = moneda(clave);
    const antes = destinosDe(actual);
    const destinos = propios ? antes.filter((d) => propios.has(d)) : antes;
    const fuera = antes.length - destinos.length;
    const claves = activosDe(actual).map((x) => monedaDeAsset(x)?.clave).filter(Boolean);
    const deHora = actual.max_actions_per_hour ?? undefined;
    if (!fuera && ds.every((d) => destinos.includes(d)) && claves.includes(m.clave) && (porHora ?? deHora) === deHora && porDia === null) return { status: "SUCCESS", sinCambios: true };
    const maximos = Object.entries(actual.limits?.per_transaction ?? {}).filter(([x]) => monedaDeAsset(x)).map(([, x]) => BigInt(x));
    if (!maximos.length) throw new Aviso("the current policy has no per-payment limit: use «change»");
    const maximo = maximos.reduce((x, y) => (y > x ? y : x));
    const politica = this.conservar(construirPolitica({
      destinos: [...destinos, ...ds],
      presupuestoDiarioUsd: porDia ?? diario,
      maximoPorPago: deAtomico(maximo, m.decimales),
      accionesPorHora: porHora ?? deHora,
      monedas: [...new Set([...claves, m.clave])],
    }), actual);
    if (porDia) lineas = [...lineas, `At most ${porDia} USD a day from now on (they were ${diario}).`];
    if (porHora && porHora !== deHora) lineas = [...lineas, `At most ${porHora} payments an hour from now on${deHora ? ` (they were ${deHora})` : ""}${porDia ? "" : ", inside the same daily budget"}.`];
    if (fuera) lineas = [...lineas, `The policy stops allowing ${fuera} destination${fuera === 1 ? "" : "s"} sealed outside this enclave.`];
    return this.firmarPolitica(politica, lineas, vaults);
  }

  async congelar() {
    const { agent_id } = this.agente();
    const g = await this.api.generateIntent({ type: "agent_freeze", agent_id });
    const s = await this.firmarComoDueno(g, ["Freeze the agent: every action is refused until the owner unfreezes it."]);
    this.decir(`Freeze: ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`);
    return s;
  }

  async descongelar() {
    const { agent_id } = this.agente();
    const g = await this.api.generateIntent({ type: "agent_unfreeze", agent_id });
    const s = await this.firmarComoDueno(g, ["Unfreeze the agent: it can act again inside its signed policy."]);
    this.decir(`Unfreeze: ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`);
    return s;
  }
}
