// The owner's private panel. Every pass, the defense service writes the panel's data to the public
// website, encrypted (AES-256-GCM) with a key that only the owner's link carries, after the # (a
// browser never sends that part to a server). Anyone can download the file; without the link it is
// noise. The page decrypts it on the phone, and with no key it shows made-up demo data instead.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { enlaceRecarga, terminado } from "./depositos.mjs";
import { resumir } from "./politica.mjs";

export const AAD_PANEL = "shield-panel-v1";
// the auditor's view is encrypted under its own key and its own label: a panel key cannot open it,
// nor the other way round
export const AAD_AUDITOR = "shield-auditor-v1";
export const WEB_SHIELD = "https://shield.h10xindex.xyz";

const b64u = (b) => Buffer.from(b).toString("base64url");

/** Reads the panel key (32 bytes) from `ruta`, or null if there is none yet. */
export function leerClavePanel(ruta) {
  if (!existsSync(ruta)) return null;
  const k = Buffer.from(readFileSync(ruta, "utf8").trim(), "base64url");
  if (k.length !== 32) throw new Error(`${ruta} does not hold a 32-byte key`);
  return k;
}

/** Makes a new panel key (replacing the old one: old links stop working) and returns it. */
export function nuevaClavePanel(ruta) {
  const k = randomBytes(32);
  writeFileSync(`${ruta}.tmp`, `${b64u(k)}\n`, { mode: 0o600 });
  renameSync(`${ruta}.tmp`, ruta);
  return k;
}

export const enlacePanel = (clave, base = WEB_SHIELD) => `${base}/panel.html#k=${b64u(clave)}`;

/** {v, alg, iv, ct}: ct is the ciphertext followed by GCM's 16-byte tag, as WebCrypto expects it. */
export function cifrarPanel(datos, clave, aad = AAD_PANEL) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", clave, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(JSON.stringify(datos), "utf8"), c.final(), c.getAuthTag()]);
  return { v: 1, alg: "A256GCM", iv: b64u(iv), ct: b64u(ct) };
}

/** The reverse, for tests and for «panel» to check what it wrote. */
export function descifrarPanel(caja, clave, aad = AAD_PANEL) {
  const ct = Buffer.from(caja.ct, "base64url");
  const d = createDecipheriv("aes-256-gcm", clave, Buffer.from(caja.iv, "base64url"));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(ct.subarray(ct.length - 16));
  return JSON.parse(Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]).toString("utf8"));
}

const DIA = 24 * 3600_000;

/**
 * What the panel shows, from what the service already has: the protected loans and their state, the
 * confidential balance, the keeper's gas and the agent's credential. Warnings are worked out here,
 * so the page only displays them.
 */
export function datosPanel({ version, modo, ahora, prestamos, estado, saldos = null, gas = null, credencial = null, depositos = [] }) {
  const avisos = [];
  const aviso = (nivel, texto) => avisos.push({ nivel, texto });
  if (modo !== "real") aviso("info", "Simulation mode: rescues are computed and logged, not paid. «mode live» turns them on.");
  const lista = prestamos.map((x) => {
    const e = estado[`${x.mercado}:${x.prestatario.toLowerCase()}`] ?? {};
    const reserva = (x.reserva ?? []).filter((v) => v.estado === "armado").length;
    const a = x.adelanto?.activo ? (e.adelanto?.vault === x.vault ? e.adelanto : {}) : null;
    if (x.estado === "pendiente") aviso("aviso", `${x.simbolo}: awaiting the owner's signature, not defended yet.`);
    if (x.estado === "armado" && reserva === 0) aviso("aviso", `${x.simbolo}: no sealed vault left in reserve. After the next rescue the loan would stay on a public vault: «reseal».`);
    if (e.error) aviso("aviso", `${x.simbolo}: the last pass failed: ${e.error}`);
    if (a?.error) aviso("aviso", `${x.simbolo}: the last prefund failed: ${a.error}`);
    const corto = e.ultima?.corto;
    if (corto && !(Number(saldos?.disponible?.[String(e.ultima.moneda).toLowerCase()] ?? 0) + (saldos?.zec?.cuenta ?? 0) >= Number(corto))) aviso("aviso", `${x.simbolo}: the last rescue took what was left of the reserve and was ${corto} ${e.ultima.moneda} short. Top it up: «deposit».`);
    return {
      simbolo: x.simbolo,
      mercado: x.mercado,
      prestatario: x.prestatario,
      estado: x.estado,
      vault: x.vault,
      revelado: Boolean(x.revelado),
      caida: x.caida,
      reserva,
      gastados: (x.gastados ?? []).map((g) => ({ vault: g.vault, cuando: g.cuando ?? null, tx: g.tx ?? null })),
      revisado: e.revisado ?? null,
      plan: e.plan ?? null,
      adelanto: a === null ? null : { cuando: a.cuando ?? null, pagado: a.pagado ?? null, nota: a.nota ?? null, simulado: Boolean(a.simulado) },
      ultima: e.ultima ? { cuando: e.ultima.cuando, repagado: e.ultima.repagado, moneda: e.ultima.moneda ?? null, tx: e.ultima.tx_rescate ?? e.ultima.tx_defend ?? null, vault: e.ultima.vault ?? null, adelantado: Boolean(e.ultima.adelanto) } : null,
      error: e.error ?? null,
    };
  });
  if (saldos?.otros?.length) aviso("aviso", `There is something in the reserve that Shield never puts there: ${saldos.otros.join(", ")}. If it wasn't you, «freeze» the agent and look at its rules.`);
  if (gas) {
    if (gas.rescates !== null && gas.rescates < 5) aviso("aviso", `The keeper has gas for about ${gas.rescates} rescues: «keeper fund --chain base».`);
    if (gas.siguiente) aviso("info", `A new keeper is waiting for gas (${gas.siguiente.saldo_bnb} BNB so far).`);
  }
  if (credencial?.tipo === "token") aviso("info", "The agent still uses a bearer token: «key-grant» binds it to its own key.");
  if (credencial?.caduca) {
    const dias = Math.floor((Date.parse(credencial.caduca) - ahora) / DIA);
    if (dias < 14) aviso("aviso", `The agent's key expires in ${Math.max(dias, 0)} days (${credencial.caduca.slice(0, 10)}): after that it cannot pay, so renew its grant before then.`);
  }
  return {
    v: 1,
    generado: new Date(ahora).toISOString(),
    version,
    modo: modo === "real" ? "live" : "simulation",
    prestamos: lista,
    saldos,
    gas,
    credencial,
    // the latest top-ups of the reserve; a ZEC one still open links to its page
    recargas: depositos.slice(-5).reverse().map((d) => ({
      cuando: d.creado, moneda: d.moneda, red: d.red, estado: d.estado, visto: d.visto ?? null, recibido: d.recibido ?? null, abonado: d.abonado ?? null, llega: d.llega,
      minimo: d.minimo, caduca: d.caduca, pagina: d.red === "zec" && !terminado(d) ? enlaceRecarga(d) : null,
    })),
    avisos,
  };
}

// --- the auditor's link: selective disclosure -------------------------------------------------------

const DIAS_AUDITOR = 30;

/** The auditor's access (auditor.json): its key, label and expiry; null if there is none. */
export function leerAuditor(ruta) {
  if (!existsSync(ruta)) return null;
  const a = JSON.parse(readFileSync(ruta, "utf8"));
  const clave = Buffer.from(a.clave ?? "", "base64url");
  if (clave.length !== 32) throw new Error(`${ruta} does not hold a 32-byte key`);
  return { clave, etiqueta: a.etiqueta ?? null, creado: a.creado ?? null, caduca: a.caduca ?? null };
}

/** A new auditor access, replacing any earlier one (its link stops opening anything). */
export function nuevoAuditor(ruta, { dias = DIAS_AUDITOR, etiqueta = null, ahora = Date.now() } = {}) {
  if (!(Number(dias) > 0 && Number(dias) <= 366)) throw new Error("the auditor's link lasts 1 to 366 days");
  const clave = randomBytes(32);
  const a = { clave: b64u(clave), etiqueta, creado: new Date(ahora).toISOString(), caduca: new Date(ahora + Number(dias) * DIA).toISOString() };
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(a, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${ruta}.tmp`, ruta);
  return { ...a, clave };
}

/** Removes the auditor's access. Returns whether there was one. */
export function quitarAuditor(ruta) {
  if (!existsSync(ruta)) return false;
  unlinkSync(ruta);
  return true;
}

export const enlaceAuditor = (clave, base = WEB_SHIELD) => `${base}/panel.html#a=${b64u(clave)}`;

/** The reserve as a range, not an amount: enough to judge solvency, too coarse to plan against. */
export function rangoReserva(usd) {
  if (usd == null || !Number.isFinite(usd)) return null;
  const tramos = [[0, 10], [10, 100], [100, 1_000], [1_000, 10_000], [10_000, 100_000], [100_000, 1_000_000]];
  const t = tramos.find(([a, b]) => usd >= a && usd < b);
  return t ? { desde: t[0], hasta: t[1] } : { desde: 1_000_000, hasta: null };
}

/** The policy as the auditor sees it: limits, assets and budget, but only how many destinations. */
export function politicaParaAuditor(p) {
  if (!p?.policy) return null;
  const pol = p.policy;
  const n = pol.destinations?.list?.length ?? 0;
  const lineas = resumir({ ...pol, destinations: { ...pol.destinations, list: [] } }).map((l) =>
    l.startsWith("Destinations (") ? `Destinations (${pol.destinations?.mode}): ${n} addresses, every one signed by the owner's passkey (withheld here)` : l);
  const dia = p.usage?.budget?.daily;
  return { revision: p.revision ?? null, estado: p.status ?? null, lineas, destinos: n, gastado_hoy_usd: dia?.spent_usd ?? null, limite_diario_usd: dia?.limit_usd ?? pol.budget?.daily_usd ?? null };
}

/**
 * What the auditor's link shows: that each protected loan is protected and armed, every rescue with
 * its amounts and transactions, the signed policy's limits and the agent's credential, and the
 * reserve as a range. Not shown: the rules (drop, trigger, target), the forecast, the exact reserve
 * or the addresses of unspent vaults. Those are what a liquidator would need to plan around a defense.
 */
export function datosAuditor({ version, modo, ahora, prestamos, estado, saldos = null, politica = null, credencial = null, acceso }) {
  // the invisible collateral goes in for the part of its price that counts (garantia.mjs)
  const total = saldos?.disponible ? Object.values(saldos.disponible).reduce((a, x) => a + Number(x || 0), 0) + (saldos.zec?.cuenta ?? 0) : null;
  const lista = prestamos.map((x) => {
    const e = estado[`${x.mercado}:${x.prestatario.toLowerCase()}`] ?? {};
    const rescates = (x.gastados ?? [])
      .filter((g) => g.ultima || g.tx)
      .map((g) => ({ cuando: g.ultima?.cuando ?? g.cuando ?? null, vault: g.vault, tx: g.ultima?.tx_rescate ?? g.ultima?.tx_defend ?? g.tx ?? null, repagado: g.ultima?.repagado ?? null, moneda: g.ultima?.moneda ?? null, deuda_antes: g.ultima?.deuda_antes ?? null, deuda_despues: g.ultima?.deuda_despues ?? null, adelantado: Boolean(g.ultima?.adelanto) }));
    if (e.ultima && !rescates.some((r) => r.tx && r.tx === (e.ultima.tx_rescate ?? e.ultima.tx_defend))) {
      rescates.push({ cuando: e.ultima.cuando, vault: e.ultima.vault ?? null, tx: e.ultima.tx_rescate ?? e.ultima.tx_defend ?? null, repagado: e.ultima.repagado, moneda: e.ultima.moneda ?? null, deuda_antes: e.ultima.deuda_antes ?? null, deuda_despues: e.ultima.deuda_despues ?? null, adelantado: Boolean(e.ultima.adelanto) });
    }
    rescates.sort((a, b) => String(b.cuando).localeCompare(String(a.cuando)));
    return {
      simbolo: x.simbolo,
      mercado: x.mercado,
      prestatario: x.prestatario,
      estado: x.estado,
      vaults_sellados: (x.estado === "armado" ? 1 : 0) + (x.reserva ?? []).filter((v) => v.estado === "armado").length,
      revisado: e.revisado ?? null,
      al_dia: Boolean(e.revisado) && ahora - Date.parse(e.revisado) < 10 * 60_000 && !e.error,
      rescates,
    };
  });
  const ultimo = lista.flatMap((x) => x.rescates).find((r) => Number(r.repagado) > 0);
  return {
    v: 1,
    tipo: "auditor",
    generado: new Date(ahora).toISOString(),
    version,
    modo: modo === "real" ? "live" : "simulation",
    acceso: { etiqueta: acceso?.etiqueta ?? null, creado: acceso?.creado ?? null, caduca: acceso?.caduca ?? null },
    prestamos: lista,
    reserva: total == null ? null : { rango_usd: rangoReserva(total), cubre_rescates: ultimo ? Math.min(10, Math.floor(total / Number(ultimo.repagado))) : null, consultado: saldos?.consultado ?? null },
    politica: politicaParaAuditor(politica),
    credencial: credencial ? { tipo: credencial.tipo, huella: credencial.huella ?? null, caduca: credencial.caduca ?? null } : null,
    oculto: ["the rules: forecast drop, trigger and target", "the forecast and the LTV the defense waits for", "the exact reserve balance", "the addresses of vaults not spent yet"],
  };
}
