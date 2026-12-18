// La politica que firma el dueno: el agente solo puede retirar USDT o USDC de BSC a las direcciones
// de sus vaults, dentro de un presupuesto diario en USD y de un maximo por pago.
import { CADENA, USDT_DECIMALES, moneda, monedaDeAsset } from "./config.mjs";

const DIRECCION = /^0x[0-9a-fA-F]{40}$/;

/** "12.5" -> unidades atomicas (bigint) con `decimales`. Solo cifras y un punto. */
export function aAtomico(texto, decimales = USDT_DECIMALES) {
  const s = String(texto).trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`cantidad no valida: ${texto}`);
  const frac = m[2] ?? "";
  if (frac.length > decimales) throw new Error(`demasiados decimales en ${texto} (maximo ${decimales})`);
  return BigInt(m[1]) * 10n ** BigInt(decimales) + BigInt(frac.padEnd(decimales, "0") || "0");
}

/** Unidades atomicas -> texto decimal exacto. */
export function deAtomico(valor, decimales = USDT_DECIMALES) {
  const v = BigInt(valor);
  const base = 10n ** BigInt(decimales);
  const entero = v / base;
  const frac = (v % base).toString().padStart(decimales, "0").replace(/0+$/, "");
  return frac ? `${entero}.${frac}` : `${entero}`;
}

export function direccion(d) {
  if (!DIRECCION.test(String(d))) throw new Error(`direccion EVM no valida: ${d}`);
  return String(d).toLowerCase();
}

/**
 * @param {{destinos: string[], presupuestoDiarioUsd: string|number, maximoPorPago: string|number,
 *          accionesPorHora?: number, monedas?: string[]}} p
 */
export function construirPolitica(p) {
  const destinos = [...new Set((p.destinos ?? []).map(direccion))];
  if (destinos.length === 0) throw new Error("hace falta al menos un destino (la direccion de la vault)");
  if (destinos.length > 256) throw new Error("como mucho 256 destinos");
  const presupuesto = String(p.presupuestoDiarioUsd);
  if (!/^\d+(\.\d{1,2})?$/.test(presupuesto) || Number(presupuesto) <= 0) {
    throw new Error(`presupuesto diario no valido: ${presupuesto} (USD, hasta 2 decimales)`);
  }
  const maximo = aAtomico(p.maximoPorPago);
  if (maximo <= 0n) throw new Error("el maximo por pago tiene que ser mayor que cero");
  const monedas = [...new Set((p.monedas ?? ["usdt", "usdc"]).map((x) => moneda(x)))];
  const porHora = p.accionesPorHora ?? 6;
  if (!Number.isInteger(porHora) || porHora < 1 || porHora > 60) throw new Error("acciones por hora: de 1 a 60");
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

/** Las direcciones a las que la politica deja retirar en BSC. */
export function destinosDe(politica) {
  return (politica?.destinations?.list ?? [])
    .filter((d) => d.action === "withdraw" && d.chain === CADENA)
    .map((d) => d.address.toLowerCase());
}

/** Lo que el dueno va a firmar, en lineas legibles (en ingles: se ve en la pagina del dueno). */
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

/** Las monedas que la politica deja pagar. */
export const activosDe = (politica) => (Array.isArray(politica?.assets) ? politica.assets : []);
