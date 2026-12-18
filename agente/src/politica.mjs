// The policy the owner signs: the agent can only withdraw BSC USDT or USDC to the addresses of its
// vaults, within a daily USD budget and a per-payment limit.
import { CADENA, USDT_DECIMALES, moneda, monedaDeAsset } from "./config.mjs";

const DIRECCION = /^0x[0-9a-fA-F]{40}$/;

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
  const nombre = (a) => (monedaDeAsset(a) ? `${monedaDeAsset(a).simbolo} (BNB Chain)` : a);
  l.push(`Actions: ${politica.actions.join(", ")} · from the confidential balance: ${politica.confidential ? "yes" : "NO"}`);
  l.push(`Assets: ${activos.length ? activos.map(nombre).join(", ") : politica.assets}`);
  for (const a of activos) {
    const maximo = politica.limits?.per_transaction?.[a];
    if (maximo) l.push(`At most ${deAtomico(maximo, monedaDeAsset(a)?.decimales ?? USDT_DECIMALES)} ${monedaDeAsset(a)?.simbolo ?? a} per payment`);
  }
  l.push(`Budget: ${politica.budget.daily_usd ?? "no"} USD per day · at most ${politica.max_actions_per_hour ?? "unlimited"} actions per hour`);
  l.push(`Destinations (${politica.destinations.mode}):`);
  for (const d of politica.destinations.list) l.push(`  ${d.action} on ${d.chain ?? "NEAR Intents"} to ${d.address}`);
  l.push(`Delay before each payment: ${politica.timelock_ms / 1000} s · owner approval per payment: ${politica.owner_approval ? "yes" : "no"} · frozen: ${politica.frozen ? "YES" : "no"}`);
  return l;
}

/** The currencies the policy allows paying. */
export const activosDe = (politica) => (Array.isArray(politica?.assets) ? politica.assets : []);
