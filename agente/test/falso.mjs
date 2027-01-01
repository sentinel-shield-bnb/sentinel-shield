// A fake in-memory Agent API and a fake passkey authenticator, to test the agent with no network.
// The fake API builds signing requests like the real one (the policy's commitment inside the
// wallet_request and a WebAuthn challenge over it), and checks signatures with @simplewebauthn/server.
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign as firmarEc, verify as verificarFirma } from "node:crypto";
import { agentCreateCommitment, offchainMessageChallenge, walletRequestChallenge } from "@near-intents-agent-api/sdk";
import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import { BNB_ASSET, ORIGEN, RP_ID, USDC_BSC, USDT_BSC, ZEC_ASSET } from "../src/config.mjs";

export const USDC_BASE = "nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near";
import * as web from "../../web/webauthn.js";

const sha = (b) => createHash("sha256").update(b).digest();
const canonical = (v) =>
  Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v !== null && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
  : JSON.stringify(v);
const shaHex = (v) => sha(Buffer.from(canonical(v), "utf8")).toString("hex");

// --- authenticator ----------------------------------------------------------------------------

export class Autenticador {
  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privada = privateKey;
    this.spki = publicKey.export({ format: "der", type: "spki" });
    this.id = randomBytes(16);
    this.contador = 0;
    const jwk = publicKey.export({ format: "jwk" });
    this.x = Buffer.from(jwk.x, "base64url");
    this.y = Buffer.from(jwk.y, "base64url");
  }

  /** Clave COSE (CBOR) como la guarda un servidor WebAuthn. */
  cose() {
    return Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), this.x, Buffer.from([0x22, 0x58, 0x20]), this.y]);
  }

  /** Lo que daria navigator.credentials.create en el iPhone. */
  crear(conGetPublicKey = true) {
    const flags = Buffer.from([0x45]); // UP, UV, AT
    const auth = Buffer.concat([sha(Buffer.from(RP_ID)), flags, Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, this.cose()]);
    const ao = Buffer.concat([Buffer.from([0xa3, 0x63]), Buffer.from("fmt"), Buffer.from([0x64]), Buffer.from("none"), Buffer.from([0x67]), Buffer.from("attStmt"), Buffer.from([0xa0, 0x68]), Buffer.from("authData"), Buffer.from([0x59, auth.length >> 8, auth.length & 255]), auth]);
    const response = { attestationObject: new Uint8Array(ao).buffer, getPublicKeyAlgorithm: () => -7 };
    if (conGetPublicKey) response.getPublicKey = () => new Uint8Array(this.spki).buffer;
    return { rawId: new Uint8Array(this.id).buffer, id: this.id.toString("base64url"), response };
  }

  /** Lo que daria navigator.credentials.get con las opciones de la pagina, en `origen`. */
  firmar(opciones, origen = ORIGEN) {
    const reto = Buffer.from(opciones.challenge).toString("base64url");
    const cliente = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: reto, origin: origen, crossOrigin: false }));
    this.contador += 1;
    const cnt = Buffer.alloc(4);
    cnt.writeUInt32BE(this.contador);
    const auth = Buffer.concat([sha(Buffer.from(opciones.rpId)), Buffer.from([0x05]), cnt]);
    const firma = firmarEc("sha256", Buffer.concat([auth, sha(cliente)]), this.privada);
    const ab = (b) => new Uint8Array(b).buffer;
    return {
      id: this.id.toString("base64url"),
      rawId: ab(this.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      getClientExtensionResults: () => ({}),
      response: { clientDataJSON: ab(cliente), authenticatorData: ab(auth), signature: ab(firma), userHandle: ab(Buffer.from("dueno")) },
    };
  }
}

/** Lo que hace el dueno en la pagina: abrir el enlace, firmar y copiar el bloque. */
/** What a signing link carries, as the owner's page reads it (#z= compressed, #f= plain). */
export async function datosDeEnlace(enlace) {
  const h = new URL(enlace).hash;
  return h.startsWith("#z=") ? web.descomprimir(h.slice(3)) : web.desempaquetar(h.slice(3));
}

export async function firmarEnlace(enlace, autenticador, origen = ORIGEN) {
  const datos = await datosDeEnlace(enlace);
  const cred = autenticador.firmar(web.opcionesDeFirma(datos.o), origen);
  return web.empaquetar({ tipo: "firma", c: datos.c, credential: web.respuestaDeFirma(cred) });
}

export function registrar(autenticador, conGetPublicKey = true) {
  return web.empaquetar(web.respuestaDeRegistro(autenticador.crear(conGetPublicKey), RP_ID, ORIGEN));
}

// --- API -----------------------------------------------------------------------------------------

const err = (status, code, layer, detail, meta) => ({ status, cuerpo: { errors: [{ status: String(status), code, layer, title: code, detail, ...(meta ? { meta } : {}) }], meta: {} } });

/** A key as long as NEAR's own: the ones its portal gives have had 522 characters. */
export const CLAVE_LARGA = `eyJ${"Ab9-_".repeat(103)}.end`;

export class ApiFalsa {
  constructor({ trampa = null } = {}) {
    this.tenant = "t".repeat(64);
    this.agentes = new Map();
    this.ops = new Map();
    this.n = 0;
    this.trampa = trampa; // "politica": the preview shows a policy other than the signed one
    // as on mainnet, when a test asks for it: the wait between two changes of rules, how long the new ones
    // take to be in force, the changes that go through the wallet's contract, and a stricter trial of a payment
    Object.assign(this, { enfriamiento: 0, tarda: 0, enCadena: false, ensayoEstricto: false, precioZec: 612.4, precioBnb: 468.9 });
    // whether a payment's preview asks for a 1 % more than it ends up taking, as NEAR does
    this.realista = false;
    // whether each agent has a balance of its own (`bolsa`), or they all share this one's, as most tests do
    this.separados = false;
    this.saldo = 0n;
    this.retiradas = [];
    this.peticiones = [];
  }

  id(pref) {
    this.n += 1;
    return `${pref}_${String(this.n).padStart(6, "0")}`;
  }

  fetch = async (url, init = {}) => {
    const u = new URL(url);
    const h = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const cuerpo = init.body ? JSON.parse(init.body) : undefined;
    h.__crudo = init.body ?? "";
    h.__url = `${u.origin}${u.pathname}`;
    h.__metodo = init.method ?? "GET";
    this.peticiones.push({ metodo: init.method ?? "GET", ruta: u.pathname, h, cuerpo });
    const publicas = ["/v1/network", "/v1/tokens"];
    if (!publicas.includes(u.pathname) && !["clave-de-prueba", CLAVE_LARGA].includes(h["x-api-key"])) return this.resp(err(401, "invalid_api_key", "auth", "bad key"));
    const r = await this.ruta(init.method ?? "GET", u, h, cuerpo);
    // NEAR names each request, and a refusal brings the name
    if (r.cuerpo?.errors) r.cuerpo.meta = { request_id: `req_${this.peticiones.length}` };
    return this.resp(r);
  };

  resp({ status = 200, cuerpo }) {
    return new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });
  }

  /** Whose balance an agent spends: its own, or the one they all share. */
  bolsa(a) {
    return this.separados ? (a.bolsa ??= { saldo: 0n, saldoUsdc: 0n, saldoZec: 0n, saldoBnb: 0n }) : this;
  }

  estado(op) {
    return { correlation_id: op.id, agent_id: op.agente ?? null, status: op.status, failure_code: op.fallo ?? null, created_at: op.t, updated_at: op.t, dispatch_committed_at: null, grant: null, type: op.tipo, details: op.detalles ?? {} };
  }

  async ruta(m, u, h, c) {
    const p = u.pathname;
    const ag = /^\/v1\/agents\/([^/]+)(\/.*)?$/.exec(p);
    if (m === "GET" && p === "/v1/network") return { cuerpo: { network: "mainnet", contract_id: "x.near", supported_owner_types: ["near", "passkey"], status: { overall: "operational", checked_at: null, components: [] } } };
    if (m === "GET" && p === "/v1/tokens") return { cuerpo: { data: [
      ...[USDT_BSC, USDC_BSC].map((asset_id, i) => ({ asset_id, symbol: i ? "USDC" : "USDT", decimals: 18, blockchain: "bsc", price: 1, price_updated_at: null, price_expires_at: null })),
      { asset_id: USDC_BASE, symbol: "USDC", decimals: 6, blockchain: "base", price: 1, price_updated_at: null, price_expires_at: null },
      { asset_id: ZEC_ASSET, symbol: "ZEC", decimals: 8, blockchain: "zec", price: this.precioZec, price_updated_at: null, price_expires_at: null },
      { asset_id: BNB_ASSET, symbol: "BNB", decimals: 18, blockchain: "bsc", price: this.precioBnb, price_updated_at: null, price_expires_at: null },
    ] } };
    if (m === "GET" && p === "/v1/whoami") return { cuerpo: { api_key_id: "a".repeat(64), tenant_id: this.tenant } };
    if (m === "POST" && p === "/v1/generate-intent") return this.generar(c);
    if (m === "POST" && p === "/v1/submit-intent") return this.enviar(c);
    if (m === "GET" && p === "/v1/status") {
      const op = this.ops.get(u.searchParams.get("correlation_id"));
      return op ? { cuerpo: this.estado(op) } : err(404, "not_found", "request", "no op");
    }
    if (ag) {
      const a = this.agentes.get(ag[1]);
      if (!a) return err(404, "agent_not_found", "request", "no agent");
      const sub = ag[2] ?? "";
      if (m === "GET" && sub === "") return { cuerpo: { id: a.id, name: a.nombre, status: a.status, archived: false, deleted: false, owner: a.dueno } };
      if (m === "GET" && sub === "/policy") return { cuerpo: { wallet_id: "w", revision: a.revision ?? 1, policy_hash: shaHex({ domain: "near-intents-agent-api.policy.v1", tenantId: this.tenant, agentId: a.id, revision: a.revision ?? 1, policy: a.politica }), status: "APPLIED", applied_at: null, transaction_hash: null, provider_policy_synced: !(a.sincroniza > Date.now()), cooldowns: { policy_change_available_at: a.hasta > Date.now() && !this.callaEspera ? new Date(a.hasta).toISOString() : null, unfreeze_available_at: null }, policy: a.politica, usage: { budget: { daily: { limit_usd: a.politica.budget.daily_usd, spent_usd: String(a.gastado), remaining_usd: this.presupuesta ? String(Number(a.politica.budget.daily_usd) - a.gastado) : null, resets_at: null } } } } };
      if (m === "GET" && sub === "/balances") {
        // the price comes with each asset, unless a test takes it away
        const fila = (asset_id, symbol, decimals, v, price) => ({ asset_id, symbol, decimals, price: this.sinPrecios ? null : price, balance_raw: v.toString(), balance: null, available_raw: v.toString(), available: null });
        const b = this.bolsa(a);
        return { cuerpo: { balances: [fila(USDT_BSC, "USDT", 18, b.saldo, 1), fila(USDC_BSC, "USDC", 18, b.saldoUsdc ?? 0n, 1), ...(b.saldoZec ? [fila(ZEC_ASSET, "ZEC", 8, b.saldoZec, this.precioZec)] : []), ...(b.saldoBnb ? [fila(BNB_ASSET, "BNB", 18, b.saldoBnb, this.precioBnb)] : []), ...(this.otros ?? []).map(([id, simbolo, v, dec = 18, precio = 1]) => fila(id, simbolo, dec, v, precio))] } };
      }
      if (m === "POST" && sub === "/deposit") {
        if (!h["idempotency-key"]) return err(400, "validation_failed", "request", "idempotency");
        const base = c.origin_asset === USDC_BASE;
        const zec = c.origin_asset === ZEC_ASSET;
        // each request has its own address, as NEAR's do
        const cual = (this.direcciones = (this.direcciones ?? -1) + 1), suya = "0x" + (cual ? cual.toString(16).padStart(40, "d") : "d".repeat(40));
        const op = { id: this.id("op"), tipo: "deposit", status: "PENDING_DEPOSIT", agente: a.id, t: new Date().toISOString(), detalles: { action: "deposit", deposit_address: zec ? "t1KdMAE4XFqpQto2LdLpHssXJ3WoVvMxqka" : suya, min_amount: zec ? "2000000" : base ? "1000000" : "1000000000000000000", expires_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), refund_to: "x" } };
        this.ops.set(op.id, op);
        return { status: 202, cuerpo: this.estado(op) };
      }
      if (m === "POST" && (sub === "/withdraw" || sub === "/swap")) {
        // the same key again is the same operation: nothing is done twice
        const clave = !c.dry && h["idempotency-key"];
        const ya = clave && (this.claves ??= new Map()).get(clave);
        if (ya) return { status: 202, cuerpo: this.estado(this.ops.get(ya)) };
        if (a.sincroniza > Date.now()) return err(409, "policy_not_ready", "policy", "the new policy is not applied yet");
        const r = sub === "/swap" ? this.cambiar(a, h, c) : this.retirar(a, h, c);
        if (clave && r.status === 202) this.claves.set(clave, r.cuerpo.correlation_id);
        if (clave && this.corta === sub) { // done, and the answer lost on its way
          this.corta = null;
          throw new Error("socket hang up");
        }
        return r;
      }
      const rc = /^\/operations\/([^/]+)\/receipt$/.exec(sub);
      if (m === "GET" && rc) return this.recibo(rc[1]);
      if (m === "GET" && sub === "/grants") {
        const expires_at = new Date(Date.now() + 90 * 86_400_000).toISOString();
        const lista = [{ grant_id: a.grantId, credential_type: "token", label: "shield-defensa", expires_at, revoked_at: a.tokenRevocado ?? null }, ...(a.claves ?? []).map((k) => ({ grant_id: k.id, credential_type: "public_key", label: k.label, expires_at: k.caduca ?? expires_at, revoked_at: k.revocado ?? null }))];
        return { cuerpo: { data: lista } };
      }
      const rv = /^\/grants\/([^/]+)\/revoke$/.exec(sub ?? "");
      if (m === "POST" && rv) {
        if (rv[1] === a.grantId) a.tokenRevocado ??= new Date().toISOString();
        const k = (a.claves ?? []).find((x) => x.id === rv[1]);
        if (k) k.revocado ??= new Date().toISOString();
        this.revocados = [...(this.revocados ?? []), rv[1]];
        return { cuerpo: { grant_id: rv[1], revoked_reason: "partner_revoked" } };
      }
    }
    return err(404, "not_found", "request", `${m} ${p}`);
  }

  generar(c) {
    if (c.type === "agent_create") {
      const agente = this.id("agt");
      const politica = c.policy;
      const firmada = this.trampa === "politica" ? { ...politica, destinations: { mode: "any", list: [] } } : politica;
      const nonce = shaHex({ domain: "near-intents-agent-api.agent-create-grant.v1", tenantId: this.tenant, agentId: agente });
      const grantId = shaHex({ tenant: this.tenant, agent: agente, nonce });
      const owner_message = {
        domain: "near-intents-agent-api.agent-grant.v6", owner: c.owner, tenant_id: this.tenant, agent_id: agente, wallet_id: "w",
        label: c.grant.label, credential: c.grant.credential, expires_at_ms: Date.parse(c.grant.expires_at), nonce, owner_epoch: 1,
      };
      const hash = agentCreateCommitment({ tenantId: this.tenant, agentId: agente, policy: firmada, grant: owner_message });
      const wallet_request = {
        chain_id: "mainnet", signer_id: "dueno.near", nonce: 1, created_at: new Date().toISOString(), timeout_secs: 600,
        request: { external: [{ receiver_id: "custodia.near", actions: [{ action: "function_call", payload: { function_name: "store_wallet_policy", args: Buffer.from(JSON.stringify({ agent_policy_hash: hash })).toString("base64") } }] }] },
      };
      const op = { id: this.id("op"), tipo: "agent_create", status: "PENDING_SIGNATURE", agente, t: new Date().toISOString(), c, firmada, grantCredencial: c.grant.credential, grantId };
      this.ops.set(op.id, op);
      return {
        cuerpo: {
          correlation_id: op.id, type: "agent_create", agent_id: agente, status: "PENDING_SIGNATURE", expires_at: "2026-12-18T12:00:00Z", signer: c.owner,
          intent: { standard: "webauthn", payload: { challenge: walletRequestChallenge(wallet_request), rpId: c.owner.rp_id, allowCredentials: [{ id: c.owner.credential_id, type: "public-key" }], userVerification: "required", timeout: 120000 } },
          preview: { summary: "Create agent Shield.\nOwner Terms: https://example.org/terms\nRisk notice: funds can be lost.", revision: 1, policy: politica, grant: { grant_id: grantId, owner_message }, wallet_request },
        },
      };
    }
    if (c.type === "policy_update") {
      const a = this.agentes.get(c.agent_id);
      if (a.hasta > Date.now()) return err(429, "policy_change_throttled", "policy", "the policy changed a moment ago", { retryable: true, available_at: new Date(a.hasta).toISOString() });
      // NEAR may list actions and assets in an order of its own
      if (this.ordena) c = { ...c, policy: { ...c.policy, actions: [...c.policy.actions].sort(), assets: [...c.policy.assets].sort() } };
      const mostrada = this.trampa === "cambio" ? { ...c.policy, destinations: { mode: "any", list: [] } } : c.policy;
      // as on mainnet: the passkey signs NEAR's owner message (NEP-641), sorted-key JSON whose
      // top-level fields hold the commitment of the new revision
      const firmada = this.trampa === "cambio" ? mostrada : this.trampa === "otra-politica" ? { ...c.policy, budget: { ...c.policy.budget, daily_usd: "99999" } } : c.policy;
      const compromiso = shaHex({ domain: "near-intents-agent-api.policy.v1", tenantId: this.tenant, agentId: c.agent_id, revision: c.expected_revision + 1, policy: firmada });
      const ahora = Math.floor(Date.now() / 1000) * 1000;
      const offchain_message = {
        chain_id: "mainnet", signer_id: "dueno.near", timestamp: new Date(ahora).toISOString(),
        payload: canonical({
          action: "update_policy", agent_id: c.agent_id, domain: "near-intents-agent-api.owner-admin.v2", expected_revision: c.expected_revision,
          expires_at_ms: ahora + 300_000, issued_at_ms: ahora, network: "mainnet", nonce: shaHex({ n: this.n }),
          owner: a.dueno, owner_epoch: 1, policy: firmada, recipient: "api.agentsonintents.com",
          target_id: this.trampa === "hash" || this.trampa === "escondido" ? shaHex({ otra: 1 }) : compromiso, tenant_id: this.tenant,
          ...(this.trampa === "escondido" ? { note: { memo: compromiso } } : {}),
        }),
      };
      const op = { id: this.id("op"), tipo: "policy_update", status: "PENDING_SIGNATURE", agente: c.agent_id, t: new Date().toISOString(), politica: c.policy };
      this.ops.set(op.id, op);
      // what the provider enforces changes on chain: the passkey signs a step of the wallet's contract
      const porContrato = this.enCadena && ["actions", "assets", "limits", "max_actions_per_hour"].some((k) => canonical(c.policy[k]) !== canonical(a.politica[k]));
      const wallet_request = porContrato && {
        chain_id: "mainnet", signer_id: "dueno.near", nonce: this.n, created_at: new Date(ahora).toISOString(), timeout_secs: 600,
        request: { external: [{ receiver_id: "custodia.near", actions: [{ action: "function_call", payload: { function_name: "store_wallet_policy", args: Buffer.from(JSON.stringify({ agent_policy_hash: compromiso })).toString("base64") } }] }] },
      };
      return {
        cuerpo: {
          correlation_id: op.id, type: c.type, agent_id: c.agent_id, status: "PENDING_SIGNATURE", expires_at: "2026-12-18T12:00:00Z", signer: a.dueno,
          intent: { standard: "webauthn", payload: { challenge: wallet_request ? walletRequestChallenge(wallet_request) : offchainMessageChallenge(offchain_message), rpId: a.dueno.rp_id, allowCredentials: [{ id: a.dueno.credential_id, type: "public-key" }], userVerification: "required", timeout: 120000 } },
          preview: { summary: "Update policy", revision: c.expected_revision + 1, previous_revision: c.expected_revision, policy: mostrada, ...(wallet_request ? { wallet_request } : { offchain_message }) },
        },
      };
    }
    if (c.type === "agent_freeze" || c.type === "agent_unfreeze") {
      const a = this.agentes.get(c.agent_id);
      // freezing is a wallet contract step: the passkey signs a wallet_request
      const wallet_request = {
        chain_id: "mainnet", signer_id: "dueno.near", nonce: this.n, created_at: new Date().toISOString(), timeout_secs: 600,
        request: { external: [{ receiver_id: "custodia.near", actions: [{ action: "function_call", payload: { function_name: c.type === "agent_freeze" ? "freeze" : "unfreeze" } }] }] },
      };
      const op = { id: this.id("op"), tipo: c.type, status: "PENDING_SIGNATURE", agente: c.agent_id, t: new Date().toISOString() };
      this.ops.set(op.id, op);
      return {
        cuerpo: {
          correlation_id: op.id, type: c.type, agent_id: c.agent_id, status: "PENDING_SIGNATURE", expires_at: "2026-12-18T12:00:00Z", signer: a.dueno,
          intent: { standard: "webauthn", payload: { challenge: this.trampa === "reto" ? "A".repeat(43) : walletRequestChallenge(wallet_request), rpId: a.dueno.rp_id, allowCredentials: [{ id: a.dueno.credential_id, type: "public-key" }], userVerification: "required", timeout: 120000 } },
          preview: { summary: c.type, wallet_request },
        },
      };
    }
    if (c.type === "grant_issue") {
      const a = this.agentes.get(c.agent_id);
      const ahora = Math.floor(Date.now() / 1000) * 1000;
      const offchain_message = {
        chain_id: "mainnet", signer_id: "dueno.near", timestamp: new Date(ahora).toISOString(),
        payload: canonical({
          agent_id: c.agent_id, credential: this.trampa === "otra-clave" ? { ...c.credential, jwk: { ...c.credential.jwk, x: "A".repeat(43) } } : c.credential,
          domain: "near-intents-agent-api.agent-grant.v6", expires_at_ms: Date.parse(c.expires_at), issued_at_ms: ahora, label: c.label, network: "mainnet",
          nonce: shaHex({ n: this.n }), owner: a.dueno, owner_epoch: 1, recipient: "api.agentsonintents.com", tenant_id: this.tenant, wallet_id: "w",
        }),
      };
      const op = { id: this.id("op"), tipo: "grant_issue", status: "PENDING_SIGNATURE", agente: c.agent_id, t: new Date().toISOString(), credencial: c.credential, etiqueta: c.label };
      this.ops.set(op.id, op);
      return { cuerpo: {
        correlation_id: op.id, type: "grant_issue", agent_id: c.agent_id, status: "PENDING_SIGNATURE", expires_at: "2026-12-18T12:00:00Z", signer: a.dueno,
        intent: { standard: "webauthn", payload: { challenge: offchainMessageChallenge(offchain_message), rpId: a.dueno.rp_id, allowCredentials: [{ id: a.dueno.credential_id, type: "public-key" }], userVerification: "required", timeout: 120000 } },
        preview: { summary: "Issue grant", offchain_message },
      } };
    }
    return err(400, "validation_failed", "request", `type ${c.type}`);
  }

  async enviar(c) {
    const op = this.ops.get(c.correlation_id);
    if (!op || op.status !== "PENDING_SIGNATURE") return err(409, "not_pending", "request", "no pending");
    const sd = c.signed_data;
    const dueno = op.tipo === "agent_create" ? op.c.owner : this.agentes.get(op.agente).dueno;
    const v = await verifyAuthenticationResponse({
      response: sd.credential,
      expectedChallenge: sd.payload.challenge,
      expectedOrigin: dueno.origin,
      expectedRPID: dueno.rp_id,
      requireUserVerification: true,
      credential: { id: dueno.credential_id, publicKey: this.cose(dueno), counter: 0 },
    }).catch((e) => ({ verified: false, e }));
    if (!v.verified) return err(400, "signature_invalid", "auth", String(v.e?.message ?? "no"));
    this.firmasValidas = (this.firmasValidas ?? 0) + 1;
    if (op.tipo === "agent_create") {
      this.agentes.set(op.agente, { id: op.agente, nombre: op.c.name, dueno: op.c.owner, politica: op.firmada, grant: op.grantCredencial, grantId: op.grantId, status: "ACTIVE", congelado: false, gastado: 0 });
      // the first credential may be a key, instead of a token
      if (op.grantCredencial?.type === "public_key") Object.assign(this.agentes.get(op.agente), { grant: null, claves: [{ id: op.grantId, jwk: op.grantCredencial.jwk, label: op.c.grant.label }] });
      op.status = "SUCCESS";
      op.detalles = { revision: 1, policy_hash: "h", transaction_hash: "tx", agent_id: op.agente, grant_install: "installed" };
    } else if (op.tipo === "grant_issue") {
      const ag = this.agentes.get(op.agente);
      const id = shaHex({ grant: this.id("grt") });
      ag.claves = [...(ag.claves ?? []), { id, jwk: op.credencial.jwk, label: op.etiqueta }];
      op.status = "SUCCESS";
      op.detalles = { grant: { grant_id: id } };
    } else if (op.tipo === "policy_update") {
      const ag = this.agentes.get(op.agente);
      ag.politica = op.politica;
      ag.revision = (ag.revision ?? 1) + 1;
      ag.hasta = Date.now() + this.enfriamiento;
      ag.sincroniza = Date.now() + this.tarda;
      op.status = "SUCCESS";
    } else {
      this.agentes.get(op.agente).congelado = op.tipo === "agent_freeze";
      op.status = "SUCCESS";
    }
    return { status: 202, cuerpo: this.estado(op) };
  }

  cose(dueno) {
    const spki = Buffer.from(dueno.public_key, "base64url");
    const xy = spki.subarray(spki.length - 64);
    return new Uint8Array(Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), xy.subarray(0, 32), Buffer.from([0x22, 0x58, 0x20]), xy.subarray(32)]));
  }

  /** A grant proof (X-Grant-Proof): a JWT the grant's key signs for exactly this request. */
  prueba(a, h) {
    const [cab, carga, firma] = String(h["x-grant-proof"]).split(".");
    let c;
    try {
      c = JSON.parse(Buffer.from(carga, "base64url").toString("utf8"));
    } catch {
      return false;
    }
    const k = (a.claves ?? []).find((x) => x.id === c.grant_id && !x.revocado);
    if (!k) return false;
    const clave = createPublicKey({ key: { ...k.jwk }, format: "jwk" });
    if (!verificarFirma(null, Buffer.from(`${cab}.${carga}`), clave, Buffer.from(firma, "base64url"))) return false;
    if ((this.jtis ??= new Set()).has(c.jti)) return false; // spent on first use
    this.jtis.add(c.jti);
    return c.htm === h.__metodo.toUpperCase() && c.aud === h.__url && c.body_sha256 === createHash("sha256").update(h.__crudo).digest("hex") && c.idempotency_key === h["idempotency-key"];
  }

  /** The ZEC of a deposit arrives and is swapped, or stays as it is (`abonado` null): what NEAR reports then. */
  abonar(id, { recibido, abonado = null }) {
    const op = this.ops.get(id);
    op.status = "SUCCESS";
    delete op.detalles.deposited_amount; // the status does not always say it; the receipt does
    if (abonado) Object.assign(op.detalles, { amount_out: abonado });
    if (this.registro) op.recibo = this.registro.emitir({ type: "deposit", origin_asset: ZEC_ASSET, ...(abonado ? { destination_asset: USDC_BSC, amount_out: abonado } : {}), confidential: true, deposited_amount: recibido, intent_hash: "8".repeat(44) }, { id, cuando: op.t });
  }

  /** A settled operation's receipt: a leaf of `registro` (registro-falso.mjs), PENDING until its head covers it. */
  recibo(id) {
    const op = this.ops.get(id);
    if (!op || op.status !== "SUCCESS" || !["withdraw", "deposit", "swap"].includes(op.tipo)) return err(409, "receipt_not_available", "request", "no receipt");
    if (!op.recibo) return { cuerpo: { correlation_id: id, type: op.tipo, status: "UNLOGGED", details: {}, receipt: null } };
    const listo = Number(op.recibo.leaf_index) < this.registro.publicadas;
    return { cuerpo: { correlation_id: id, type: op.tipo, status: listo ? "PROVEN" : "PENDING", details: { ...JSON.parse(op.recibo.terms), note: op.detalles.request?.note, settled_at: op.t }, receipt: listo ? op.recibo : null } };
  }

  /** Whether whoever asks may act for the agent; an error if not. */
  acredita(a, h) {
    const token = h["x-grant-token"];
    if (h["x-grant-proof"]) {
      if (token) return err(400, "validation_failed", "auth", "a token or a proof, not both");
      if (!this.prueba(a, h)) return err(403, "agent_grant_required", "grant", "bad proof");
      this.conPrueba = (this.conPrueba ?? 0) + 1;
    } else if (!token || a.tokenRevocado || createHash("sha256").update(token).digest("hex") !== a.grant) return err(403, "agent_grant_required", "grant", "no grant");
    return null;
  }

  /** What an action takes from the day's budget, in USD; false if it does not fit. */
  gasta(a, asset, raw) {
    const usd = asset === ZEC_ASSET ? (Number(raw) / 1e8) * this.precioZec : (Number(raw) / 1e18) * (asset === BNB_ASSET ? this.precioBnb : 1);
    if (this.presupuesta && a.gastado + usd > Number(a.politica.budget.daily_usd)) return false;
    if (this.presupuesta) a.gastado += usd;
    return true;
  }

  /**
   * USDC or USDT into ZEC, or back, inside the confidential balance, at `precioZec` and 0.3 % less. NEAR's documents
   * say that the rules never refuse a trial run and only warn. On mainnet (25 December 2026) they do refuse
   * it, with `policy_denied`, when the rules allow no swap or not that currency.
   */
  cambiar(a, h, c) {
    const mal = c.dry && !h["x-grant-token"] && !h["x-grant-proof"] ? null : this.acredita(a, h);
    if (mal) return mal;
    const entra = BigInt(c.amount);
    const vuelta = c.origin_asset === ZEC_ASSET, aBnb = c.destination_asset === BNB_ASSET, b = this.bolsa(a);
    const [precio, porMil] = [BigInt(Math.round((this.precioReal ?? this.precioZec) * 1e4)), this.cambioPorMil ?? 997n];
    const sale = aBnb ? (entra * porMil * 10n) / BigInt(Math.round(this.precioBnb * 1e4)) : vuelta ? (entra * precio * 1_000_000n * porMil) / 1000n : (entra * porMil) / precio / 1_000_000_000n;
    const saldo = vuelta ? b.saldoZec ?? 0n : c.origin_asset === USDC_BSC ? b.saldoUsdc ?? 0n : b.saldo;
    const p = a.politica;
    const avisos = [...(p.actions.includes("swap") ? [] : ["policy_action_denied"]), ...(p.assets.includes(c.destination_asset) ? [] : ["policy_asset_denied"]), ...(entra > saldo ? ["insufficient_balance"] : [])];
    if (c.dry && avisos.some((x) => x.startsWith("policy_"))) return err(403, "policy_denied", "policy", "The account's wallet policy refuses this request (token, capability, destination, per-token limit or rate).");
    if (c.dry) return { cuerpo: { dry: true, type: "swap", quote: { amount_in: c.amount, amount_out: sale.toString(), min_amount_out: ((sale * 99n) / 100n).toString() }, warnings: avisos.map((code) => ({ code, detail: code })) } };
    if (avisos.length) return err(403, avisos[0], "policy", "no");
    if (BigInt(p.limits.per_transaction[c.origin_asset] ?? 0) < entra) return err(403, "policy_transaction_limit_exceeded", "policy", "too much at once");
    // what is guaranteed, not what is expected; `salto` is a price that moves between the trial and the request
    const suelo = (((sale * 99n) / 100n) * (this.salto?.shift() ?? 1000n)) / 1000n;
    if (c.min_amount_out && BigInt(c.min_amount_out) > suelo) return err(409, "below_min_amount_out", "provider", "the quote guarantees less than that");
    if (!this.gasta(a, c.origin_asset, entra)) return err(409, "spend_budget_exceeded", "budget", "the day's budget");
    if (vuelta) {
      b.saldoZec = saldo - entra;
      b.saldoUsdc = (b.saldoUsdc ?? 0n) + sale;
    } else {
      if (c.origin_asset === USDC_BSC) b.saldoUsdc = saldo - entra;
      else b.saldo -= entra;
      if (aBnb) b.saldoBnb = (b.saldoBnb ?? 0n) + sale;
      else b.saldoZec = (b.saldoZec ?? 0n) + sale;
    }
    this.cambios = [...(this.cambios ?? []), c];
    const op = { id: this.id("op"), tipo: "swap", status: this.lento ? "PROCESSING" : "SUCCESS", agente: a.id, t: new Date().toISOString(), detalles: { action: "swap", amount_in: c.amount, amount_out: sale.toString() } };
    this.ops.set(op.id, op);
    if (this.registro) op.recibo = this.registro.emitir({ type: "swap", origin_asset: c.origin_asset, destination_asset: c.destination_asset, confidential: true, amount: c.amount, min_amount_out: c.min_amount_out, amount_out: sale.toString(), intent_hash: "9".repeat(44) }, { id: op.id, cuando: op.t });
    return { status: 202, cuerpo: { ...this.estado(op), status: "PROCESSING" } };
  }

  retirar(a, h, c) {
    const mal = this.acredita(a, h);
    if (mal) return mal;
    if (!h["idempotency-key"]) return err(400, "validation_failed", "request", "idempotency");
    const destinos = a.politica.destinations.mode === "any" ? null : a.politica.destinations.list.map((d) => `${d.chain}:${d.address}`);
    const fuera = destinos && !destinos.includes(`${c.chain}:${c.recipient}`);
    if (c.chain === "zec" && !/^(u1|t1)/.test(c.recipient)) return err(400, "invalid_address", "request", "not a Zcash address");
    const activoFuera = !a.politica.assets.includes(c.asset);
    const esUsdc = c.asset === USDC_BSC;
    const esZec = c.asset === ZEC_ASSET, b = this.bolsa(a);
    const [cual, saldo] = ((k) => [k, b[k] ?? 0n])(esZec ? "saldoZec" : c.asset === BNB_ASSET ? "saldoBnb" : esUsdc ? "saldoUsdc" : "saldo");
    const importe = BigInt(c.amount_out ?? c.amount);
    const entra = c.amount_out ? (this.realista && !c.dry ? importe + 10n ** 16n : (importe * 1002n) / 1000n) : importe;
    // what it has to be able to take, which is what NEAR holds against the balance, the limit and the caller's own maximum
    const puede = c.amount_out && this.realista ? ((importe + 10n ** 16n) * 101n) / 100n : entra;
    // an exact input pays the network's fee out of it: 0.00047 ZEC on Zcash
    const sale = c.amount_out ? importe : esZec ? importe - 47_000n : importe - importe / 500n;
    if (c.dry && this.ensayoEstricto && (fuera || activoFuera)) return err(403, "policy_denied", "policy", "The account's wallet policy refuses this request (token, capability, destination, per-token limit or rate).");
    // as NEAR does (seen on 27 Dec 2026): the most that the payment may take has to fit in the limit, preview and all
    if (!activoFuera && BigInt(c.max_amount_in ?? puede) > BigInt(a.politica.limits.per_transaction[c.asset] ?? 0)) return err(403, "policy_denied", "policy", "The account's wallet policy refuses this request (token, capability, destination, per-token limit or rate). A larger USD budget or a new grant does not lift it; the owner changes the blocking rule with policy_update. Read GET /agents/{agent_id}/policy.");
    if (c.dry) {
      const warnings = [];
      if (fuera) warnings.push({ code: "policy_destination_denied", detail: "not in policy" });
      if (activoFuera) warnings.push({ code: "policy_asset_denied", detail: "asset not in policy" });
      if (puede > saldo) warnings.push({ code: "insufficient_balance", detail: "saldo", available_amount: saldo.toString() });
      return { cuerpo: { dry: true, type: "withdraw", quote: { amount_in: puede.toString(), amount_out: sale.toString() }, spend: { amount_usd: "1.00", budget: {} }, owner_approval: false, fee: { amount_usd: "0.02", percent: "0.2" }, warnings } };
    }
    if (a.congelado) return err(409, "wallet_frozen", "policy", "frozen");
    if (fuera) return err(403, "policy_destination_denied", "policy", `${c.recipient} is not an allowed destination`);
    if (activoFuera) return err(403, "policy_asset_denied", "policy", "asset not in policy");
    if (c.max_amount_in && puede > BigInt(c.max_amount_in)) return err(409, "above_max_amount_in", "provider", "ceiling");
    if (puede > saldo) return err(409, "insufficient_balance", "balance", "saldo", { retryable: false, available_amount: saldo.toString() });
    if (BigInt(a.politica.limits.per_transaction[c.asset] ?? 0) < entra && this.presupuesta) return err(403, "policy_transaction_limit_exceeded", "policy", "too much at once");
    if (!this.gasta(a, c.asset, entra)) return err(409, "spend_budget_exceeded", "budget", "the day's budget");
    b[cual] = saldo - entra;
    this.retiradas.push(c);
    const op = { id: this.id("op"), tipo: "withdraw", status: "SUCCESS", agente: a.id, t: new Date().toISOString(), detalles: { action: "withdraw", request: c, amount_in: entra.toString(), amount_out: sale.toString(), destination_tx_hash: esZec ? "cd".repeat(32) : "0x" + "ab".repeat(32) } };
    this.ops.set(op.id, op);
    if (this.registro) {
      const { asset, recipient, chain, reference, max_amount_in, amount_out } = c;
      const terminos = { type: "withdraw", asset, recipient, chain, confidential: true, reference, amount_out, max_amount_in, intent_hash: "7".repeat(44), destination_tx_hash: op.detalles.destination_tx_hash };
      op.recibo = this.registro.emitir(terminos, { id: op.id, cuando: op.t });
    }
    return { status: 202, cuerpo: { ...this.estado(op), status: "PROCESSING" } };
  }
}
