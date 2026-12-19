// The owner's private panel. Every pass, the defense service writes the panel's data to the public
// website, encrypted (AES-256-GCM) with a key that only the owner's link carries, after the # (a
// browser never sends that part to a server). Anyone can download the file; without the link it is
// noise. The page decrypts it on the phone, and with no key it shows made-up demo data instead.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

export const AAD_PANEL = "shield-panel-v1";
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
export function cifrarPanel(datos, clave) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", clave, iv);
  c.setAAD(Buffer.from(AAD_PANEL));
  const ct = Buffer.concat([c.update(JSON.stringify(datos), "utf8"), c.final(), c.getAuthTag()]);
  return { v: 1, alg: "A256GCM", iv: b64u(iv), ct: b64u(ct) };
}

/** The reverse, for tests and for «panel» to check what it wrote. */
export function descifrarPanel(caja, clave) {
  const ct = Buffer.from(caja.ct, "base64url");
  const d = createDecipheriv("aes-256-gcm", clave, Buffer.from(caja.iv, "base64url"));
  d.setAAD(Buffer.from(AAD_PANEL));
  d.setAuthTag(ct.subarray(ct.length - 16));
  return JSON.parse(Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]).toString("utf8"));
}

const DIA = 24 * 3600_000;

/**
 * What the panel shows, from what the service already has: the protected loans and their state, the
 * confidential balance, the keeper's gas and the agent's credential. Warnings are worked out here,
 * so the page only displays them.
 */
export function datosPanel({ version, modo, ahora, prestamos, estado, saldos = null, gas = null, credencial = null }) {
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
    avisos,
  };
}
