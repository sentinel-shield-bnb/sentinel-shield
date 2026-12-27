// The policy the owner signs: the agent can only withdraw BSC USDT or USDC to the addresses of its
// vaults, within a daily USD budget and a per-payment limit. With the invisible collateral on
// (garantia.mjs), it can also change ZEC and dollars into each other inside the confidential balance.
import { createHash } from "node:crypto";
import { BNB_ASSET, CADENA, USDT_DECIMALES, ZEC_ASSET, moneda, monedaDeAsset as deReserva } from "./config.mjs";

const DIRECCION = /^0x[0-9a-fA-F]{40}$/;
/** To word the rules: the reserve's currencies; ZEC, with the invisible collateral or while a way out is open; and
 * BNB, for the gas of somebody's own wallet. */
const monedaDeAsset = (a) => deReserva(a) ?? { [ZEC_ASSET]: { simbolo: "ZEC", decimales: 8, red: "Zcash" }, [BNB_ASSET]: { simbolo: "BNB", decimales: 18 } }[a] ?? null;

/** "12.5" -> atomic units (bigint) with `decimales`. Digits and one dot only. */
export function aAtomico(texto, decimales = USDT_DECIMALES) {
  const s = String(texto).trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`invalid amount: ${texto}`);
  const frac = m[2] ?? "";
  if (frac.length > decimales) throw new Error(`too many decimals in ${texto} (at most ${decimales})`);
  return BigInt(m[1]) * 10n ** BigInt(decimales) + BigInt(frac.padEnd(decimales, "0") || "0");
}

/** Atomic units -> exact decimal text. */
export function deAtomico(valor, decimales = USDT_DECIMALES) {
  const v = BigInt(valor);
  const base = 10n ** BigInt(decimales);
  const entero = v / base;
  const frac = (v % base).toString().padStart(decimales, "0").replace(/0+$/, "");
  return frac ? `${entero}.${frac}` : `${entero}`;
}

export function direccion(d) {
  if (!DIRECCION.test(String(d))) throw new Error(`invalid EVM address: ${d}`);
  return String(d).toLowerCase();
}

/**
 * @param {{destinos: string[], presupuestoDiarioUsd: string|number, maximoPorPago: string|number,
 *          accionesPorHora?: number, monedas?: string[]}} p
 */
export function construirPolitica(p) {
  const destinos = [...new Set((p.destinos ?? []).map(direccion))];
  if (destinos.length === 0) throw new Error("at least one destination is needed");
  if (destinos.length > 256) throw new Error("at most 256 destinations");
  const presupuesto = String(p.presupuestoDiarioUsd);
  if (!/^\d+(\.\d{1,2})?$/.test(presupuesto) || Number(presupuesto) <= 0) {
    throw new Error(`invalid daily budget: ${presupuesto} (USD, up to 2 decimals)`);
  }
  const maximo = aAtomico(p.maximoPorPago);
  if (maximo <= 0n) throw new Error("the per-payment limit must be greater than zero");
  const monedas = [...new Set((p.monedas ?? ["usdt", "usdc"]).map((x) => moneda(x)))];
  const porHora = p.accionesPorHora ?? 6;
  if (!Number.isInteger(porHora) || porHora < 1 || porHora > 60) throw new Error("actions per hour: from 1 to 60");
  return {
    frozen: false,
    actions: ["withdraw"],
    confidential: true,
    owner_approval: false,
    assets: monedas.map((m) => m.asset),
    limits: { per_transaction: Object.fromEntries(monedas.map((m) => [m.asset, maximo.toString()])) },
    max_actions_per_hour: porHora,
    destinations: {
      mode: "only",
      list: destinos.map((address) => ({ action: "withdraw", chain: CADENA, address, memo: null })),
    },
    budget: { daily_usd: presupuesto, weekly_usd: null, monthly_usd: null },
    timelock_ms: 0,
  };
}

/**
 * The same rules with the invisible collateral: the agent may also `swap`, up to `tope` ZEC (atomic) at once.
 * What can leave the balance, and where to, stays as it was. A sale and the payment it is for both count in the
 * day's budget, `diario`.
 */
export function conGarantia(politica, { tope, diario }) {
  return {
    ...politica,
    actions: [...new Set([...politica.actions, "swap"])],
    assets: [...new Set([...politica.assets, ZEC_ASSET])],
    limits: { ...politica.limits, per_transaction: { ...politica.limits?.per_transaction, [ZEC_ASSET]: String(tope) } },
    budget: { ...politica.budget, daily_usd: String(diario) },
  };
}

/** The same rules with some BNB, up to `tope` (atomic) at once: the agent may change dollars into it, to send a wallet
 * of its owner's what its transactions take. */
export const conGas = (politica, { tope }) => ({
  ...politica,
  actions: [...new Set([...politica.actions, "swap"])],
  assets: [...new Set([...politica.assets, BNB_ASSET])],
  limits: { ...politica.limits, per_transaction: { ...politica.limits?.per_transaction, [BNB_ASSET]: String(tope) } },
});

/** And without it. `diario`: the day's budget there was before. */
export function sinGarantia(politica, { diario }) {
  const { [ZEC_ASSET]: _, ...limites } = politica.limits?.per_transaction ?? {};
  return {
    ...politica,
    actions: politica.actions.filter((a) => a !== "swap"),
    assets: politica.assets.filter((a) => a !== ZEC_ASSET),
    limits: { ...politica.limits, per_transaction: limites },
    budget: { ...politica.budget, daily_usd: diario ?? politica.budget?.daily_usd ?? null },
  };
}

/** Whether some rules let the agent change ZEC inside the balance. */
export const cambiaZec = (politica) => Boolean(politica?.actions?.includes("swap") && activosDe(politica).includes(ZEC_ASSET));

/** The addresses the policy allows withdrawing to on BSC. */
export function destinosDe(politica) {
  return (politica?.destinations?.list ?? [])
    .filter((d) => d.action === "withdraw" && d.chain === CADENA)
    .map((d) => d.address.toLowerCase());
}

/** What the owner is about to sign, as readable lines (shown on the owner's page). */
export function resumir(politica) {
  const l = [];
  const activos = Array.isArray(politica.assets) ? politica.assets : [];
  const nombre = (a) => (monedaDeAsset(a) ? `${monedaDeAsset(a).simbolo} (${monedaDeAsset(a).red ?? "BNB Chain"})` : a);
  l.push(`Actions: ${politica.actions.join(", ")} · from the confidential balance: ${politica.confidential ? "yes" : "NO"}`);
  l.push(`Assets: ${activos.length ? activos.map(nombre).join(", ") : politica.assets}`);
  for (const a of activos) {
    const maximo = politica.limits?.per_transaction?.[a];
    if (maximo) l.push(`At most ${deAtomico(maximo, monedaDeAsset(a)?.decimales ?? USDT_DECIMALES)} ${monedaDeAsset(a)?.simbolo ?? a} ${politica.actions.includes("swap") ? "at once" : "per payment"}`);
  }
  if (politica.actions.includes("swap")) l.push("Changes between currencies happen inside the confidential balance: nothing leaves it. NEAR's rules limit how much is spent in them, not what is bought or at what price");
  l.push(`Budget: ${politica.budget.daily_usd ?? "no"} USD per day · at most ${politica.max_actions_per_hour ?? "unlimited"} actions per hour`);
  l.push(`Destinations (${politica.destinations.mode}):`);
  for (const d of politica.destinations.list) l.push(`  ${d.action} on ${d.chain === "zec" ? "Zcash" : d.chain ?? "NEAR Intents"} to ${d.address}`);
  l.push(`Delay before each payment: ${politica.timelock_ms / 1000} s · owner approval per payment: ${politica.owner_approval ? "yes" : "no"} · frozen: ${politica.frozen ? "YES" : "no"}`);
  return l;
}

/** The currencies the policy allows paying. */
export const activosDe = (politica) => (Array.isArray(politica?.assets) ? politica.assets : []);

/** Sorted-key JSON, the Agent API's canonical form (a value that is not JSON is an error). */
function canonicoApi(v) {
  if (Array.isArray(v)) return `[${v.map(canonicoApi).join(",")}]`;
  if (v !== null && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicoApi(v[k])}`).join(",")}}`;
  const r = JSON.stringify(v);
  if (r === undefined) throw new Error("the policy holds a value that is not JSON");
  return r;
}

/**
 * The `agent_policy_hash` the owner's wallet stores for a policy revision:
 * sha256(canonical({domain, tenantId, agentId, revision, policy})), the same commitment the SDK
 * computes for revision 1 (`agentCreateCommitment` without a grant). The owner's page recomputes it.
 */
export function compromisoPolitica({ tenantId, agentId, revision, policy }) {
  return createHash("sha256").update(canonicoApi({ domain: "near-intents-agent-api.policy.v1", tenantId, agentId, revision, policy }), "utf8").digest("hex");
}

/** NEAR's owner message (the JSON text of an off-chain message), or null. */
export function leerMensaje(texto) {
  try {
    const o = JSON.parse(texto);
    return o && typeof o === "object" && !Array.isArray(o) ? o : null;
  } catch {
    return null;
  }
}

/** The domain of NEAR's grant messages (seen on mainnet, December 2026). */
export const DOMINIO_GRANT = "near-intents-agent-api.agent-grant.v6";

/**
 * Whether a passkey grant_issue binds exactly this credential to this agent, field by field, as the
 * owner's page checks it. Returns {ok, motivo, mensaje}.
 */
export function revisarGrant(generado, { tenantId, agentId, credential }) {
  const m = typeof generado?.preview?.offchain_message?.payload === "string" ? leerMensaje(generado.preview.offchain_message.payload) : null;
  if (!m) return { ok: false, motivo: "the passkey request carries no message Shield can read" };
  if (m.domain !== DOMINIO_GRANT) return { ok: false, motivo: `NEAR's grant message has a format Shield does not know (${m.domain ?? "no domain"})` };
  const f = [];
  if (m.agent_id !== agentId) f.push("it is for another agent");
  if (m.tenant_id !== tenantId) f.push("it is for another API account");
  if (m.network !== "mainnet") f.push(`it is for ${m.network}`);
  let igual = false;
  try {
    igual = canonicoApi(m.credential) === canonicoApi(credential);
  } catch { /* no credential */ }
  if (!igual) f.push("it binds another credential");
  if (!(m.expires_at_ms > Date.now())) f.push("it has already expired");
  return f.length ? { ok: false, motivo: f.join("; "), mensaje: m } : { ok: true, mensaje: m };
}

/** The domain of NEAR's owner messages (seen on mainnet, December 2026). */
export const DOMINIO_DUENO = "near-intents-agent-api.owner-admin.v2";

const limpio = (h) => String(h ?? "").toLowerCase().replace(/^0x/, "");

/**
 * Whether a passkey policy_update commits to exactly this policy, as the owner's page checks it:
 * a wallet request's one store_wallet_policy call, or NEAR's owner message field by field (action,
 * agent, tenant, revision, network, the policy itself, and `target_id`, the policy's hash).
 * Returns {ok, motivo, esperado}.
 */
export function revisarCambio(generado, { tenantId, agentId, revision, policy }) {
  const esperado = compromisoPolitica({ tenantId, agentId, revision, policy });
  const pv = generado?.preview ?? {};
  if (pv.wallet_request) {
    const llamadas = (pv.wallet_request.request?.external ?? []).flatMap((x) => x.actions ?? []);
    const c = llamadas.filter((a) => a.action === "function_call" && a.payload?.function_name === "store_wallet_policy");
    let h = null;
    try {
      h = c.length === 1 ? limpio(JSON.parse(Buffer.from(c[0].payload.args, "base64").toString("utf8")).agent_policy_hash) : null;
    } catch { /* below */ }
    return h === esperado ? { ok: true, esperado, campo: "agent_policy_hash" } : { ok: false, esperado, motivo: "the policy hash the passkey would store does not commit to this policy" };
  }
  const m = typeof pv.offchain_message?.payload === "string" ? leerMensaje(pv.offchain_message.payload) : null;
  if (!m) return { ok: false, esperado, motivo: "the passkey request carries no message Shield can read" };
  if (m.domain !== DOMINIO_DUENO) return { ok: false, esperado, motivo: `NEAR's owner message has a format Shield does not know (${m.domain ?? "no domain"})` };
  const f = [];
  if (m.action !== "update_policy") f.push(`it asks to ${m.action ?? "do something else"}`);
  if (m.agent_id !== agentId) f.push("it is for another agent");
  if (m.tenant_id !== tenantId) f.push("it is for another API account");
  if (m.expected_revision !== revision - 1) f.push(`it changes revision ${m.expected_revision}, not ${revision - 1}`);
  if (m.network !== "mainnet") f.push(`it is for ${m.network}`);
  let igual = false;
  try {
    igual = canonicoApi(m.policy) === canonicoApi(policy);
  } catch { /* no policy in the message */ }
  if (!igual) f.push("the policy inside it is not this one");
  if (limpio(m.target_id) !== esperado) f.push("the policy hash the passkey would sign (target_id) does not commit to this policy");
  return f.length ? { ok: false, esperado, motivo: f.join("; ") } : { ok: true, esperado, campo: "target_id" };
}
