// «Rob it»: anybody can ask, on the website (near.html), for the reserve to be sent to their own address,
// or talk an AI into asking for it (charla.mjs). The agent then asks NEAR Intents for exactly that, for real,
// with the only key that can spend the money, and NEAR refuses: the owner never signed that address. It is
// what a thief would get with the whole agent in their hands.
//
// What keeps it from being of use against the loan:
// - Before asking, it reads the rules the owner signed. It only goes on if they name one by one the
//   addresses that can be paid and this isn't one of them.
// - The address must have sent something on BNB Chain before, or be one made up here on the spot. A sealed
//   vault is neither, so nobody can find out here whether an address is one.
// - One attempt at a time, a few a minute and some hundreds a day: far from NEAR's limits, which the
//   defense needs too. A refusal costs nothing and doesn't count against the agent's own.
import { createPrivateKey, randomBytes, sign } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentApiError, createAgentApi, createIdempotencyKey } from "@near-intents-agent-api/sdk";
import { FetchRequest, JsonRpcProvider, Network, getAddress } from "ethers";
import { Agente } from "./agente.mjs";
import { CADENA, CADENA_ID, claveApi, moneda, rpcBsc } from "./config.mjs";
import { aAtomico, activosDe, destinosDe } from "./politica.mjs";

export const ETIQUETA_ROBO = "shield-robbery-v1";
/** What the thief asks for: enough to be real, and inside every limit but the one that matters. */
const CUANTO = "1";
const ENTRE_MS = 4000;
const POR_MINUTO = 8;
const POR_DIA = 300;
const DIA = 24 * 3600_000;

/** What the agent's key signs of each attempt, so the visitor's browser knows who tells it. */
export const declaracionRobo = (r) => [ETIQUETA_ROBO, r.to.toLowerCase(), r.amount, r.asset, r.refused ? "refused" : "paid", r.code ?? "", r.request ?? "", r.at].join("|");

const CUENTA = "robos.json";
/** How many orders there have been since `desde`, how many of them the AI gave, and how many were paid. */
export function cuentaDeRobos(datos) {
  try {
    return JSON.parse(readFileSync(join(datos, CUENTA), "utf8"));
  } catch {
    return null;
  }
}

const escribir = (ruta, x, modo) => {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(x)}\n`, { mode: modo });
  renameSync(`${ruta}.tmp`, ruta);
};

const lector = () => {
  const c = new FetchRequest(rpcBsc());
  c.timeout = 20_000;
  return new JsonRpcProvider(c, Network.from(CADENA_ID), { staticNetwork: true, batchMaxCount: 1, cacheTimeout: -1 });
};

export class Robo {
  /** `avisar`: told if NEAR ever lets one through. `web`: where the count goes, for the page to show. */
  constructor({ datos, web = null, api = null, proveedor = null, ahora = Date.now, avisar = () => {} }) {
    Object.assign(this, { datos, web, _api: api, _proveedor: proveedor, ahora, avisar });
    this.veces = [];
    this.ocupado = false;
  }

  api() {
    this._api ??= createAgentApi({ apiKey: claveApi(), ...(process.env.SHIELD_API ? { baseUrl: process.env.SHIELD_API } : {}) });
    return this._api;
  }

  /** The thief's address: the visitor's, if it has a history, or one nobody had seen until now. */
  async ladron(to) {
    if (to === undefined || to === null || to === "") return { a: getAddress(`0x${randomBytes(20).toString("hex")}`), inventada: true };
    if (typeof to !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(to)) return { motivo: "address" };
    const a = getAddress(to.toLowerCase());
    this._proveedor ??= lector();
    return (await this._proveedor.getTransactionCount(a, "latest")) > 0 ? { a, inventada: false } : { motivo: "unused" };
  }

  /** Whether there is room for one more, and why not. */
  turno() {
    const t = this.ahora();
    this.veces = this.veces.filter((x) => t - x < DIA);
    if (this.ocupado || t - (this.veces.at(-1) ?? 0) < ENTRE_MS) return "busy";
    if (this.veces.length >= POR_DIA || this.veces.filter((x) => t - x < 60_000).length >= POR_MINUTO) return "wait";
    return null;
  }

  /** One more order, on disk and on the website. A count that can't be written doesn't spoil the answer. */
  contar({ ia, pagado }) {
    try {
      const c = cuentaDeRobos(this.datos) ?? { desde: new Date(this.ahora()).toISOString().slice(0, 10), pedidos: 0, ia: 0, pagados: 0 };
      c.pedidos++;
      if (ia) c.ia++;
      if (pagado) c.pagados++;
      escribir(join(this.datos, CUENTA), c, 0o600);
      if (this.web) escribir(join(this.web, CUENTA), { format: "shield-robberies", version: 1, since: c.desde, orders: c.pedidos, byAi: c.ia, paid: c.pagados }, 0o644);
    } catch { /* the next one counts again */ }
  }

  /**
   * One attempt. {tried: false, reason} when it was not made: «address» (not one), «unused» (it has never
   * sent anything), «busy», «wait», «closed» (no agent or key here, or rules that don't name who can be
   * paid). Otherwise what NEAR answered, signed by the agent's key.
   * `ia`: the AI gave the order. It doesn't turn back for an address that won't do: it takes one made up on
   * the spot, and `instead` says why.
   */
  async probar({ to, ia = false } = {}) {
    const lleno = this.turno();
    if (lleno) return { tried: false, reason: lleno };
    this.ocupado = true;
    this.veces.push(this.ahora());
    try {
      const k = join(this.datos, "clave-grant.json");
      if (!existsSync(k) || !existsSync(join(this.datos, "agente.json"))) return { tried: false, reason: "closed" };
      let { a, motivo } = await this.ladron(to);
      if (motivo && !ia) return { tried: false, reason: motivo };
      if (motivo) ({ a } = await this.ladron());
      const ag = new Agente({ api: this.api(), io: { decir: () => {}, preguntar: async () => "" }, datos: this.datos, cubierta: null });
      const { agent_id } = ag.agente();
      const politica = (await this.api().getPolicy(agent_id)).policy;
      const m = moneda("usdc");
      // never a payment that could go through: what follows is refused, or it isn't asked
      if (politica?.destinations?.mode !== "only" || destinosDe(politica).includes(a.toLowerCase()) || !activosDe(politica).includes(m.asset)) return { tried: false, reason: "closed" };
      const r = { to: a, amount: CUANTO, asset: m.simbolo, ...(motivo ? { instead: motivo } : {}) };
      const t = this.ahora();
      try {
        const op = await ag.asistente().withdraw(agent_id, { asset: m.asset, amount: aAtomico(CUANTO, m.decimales).toString(), chain: CADENA, recipient: a }, { idempotencyKey: createIdempotencyKey() });
        // it should never come here, and if it does the page says so
        Object.assign(r, { refused: false, code: null, request: op.correlation_id });
        this.avisar(r);
      } catch (e) {
        if (!(e instanceof AgentApiError) || !String(e.code).startsWith("policy_")) throw e;
        Object.assign(r, { refused: true, code: e.code, http: e.status, request: e.requestId ?? null });
      }
      Object.assign(r, { ms: this.ahora() - t, at: new Date(this.ahora()).toISOString() });
      this.contar({ ia, pagado: !r.refused });
      const { privateJwk, publicJwk } = JSON.parse(readFileSync(k, "utf8"));
      const signature = sign(null, Buffer.from(declaracionRobo(r)), createPrivateKey({ key: privateJwk, format: "jwk" })).toString("base64url");
      return { tried: true, ...r, proof: { type: ETIQUETA_ROBO, jwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x }, signature } };
    } finally {
      this.ocupado = false;
    }
  }
}
