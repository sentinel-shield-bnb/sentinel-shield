// What the page may ask of the app, and nothing else. The page is Shield's site, shown inside the app; it never gets a key:
// it asks for a signature, and the app reads by itself what it would be signing. Each thing that comes is looked at here
// before anything is done with it.
import { CADENA, CUANTAS_SUYAS, DELEGADO, SITIO } from "./contratos.ts";
import { deB64u } from "./octetos.ts";
import { esDireccion } from "./llaves.ts";
import type { Transaccion } from "./transaccion.ts";

export type Mensaje = { id: number } & (
  | { op: "hola" }
  /** A transaction. `nota` is what the page says that it is for. `cuenta`: 0, the wallet's own; from 1 on, the address of a
   * loan (llaves.ts). */
  | { op: "firmar"; tx: Transaccion; nota: string; cuenta: number }
  /** The private line with the enclave: the text whose hash the wallet's passkey signs (pasaporte.ts). */
  | { op: "sesion"; mensaje: string }
  /** Any other signature of that passkey, such as the rules of an agent. */
  | { op: "pasaporte"; reto: Uint8Array; nota: string }
  | { op: "copiar"; texto: string }
  | { op: "compartir"; texto: string }
  | { op: "escanear" }
  | { op: "ajustes" }
  | { op: "respaldo" }
  | { op: "vibrar"; como: "toque" | "bien" | "mal" }
  | { op: "salir"; url: string }
  | { op: "fuera" }
);

/** Whether an address is of Shield's site: only its pages are shown inside, and only they are listened to. */
export const delSitio = (url: unknown): boolean => typeof url === "string" && url.startsWith(SITIO) && /^([/?#]|$)/.test(url.slice(SITIO.length));

/** The most that a transaction may cost in fees: 0.02 BNB, many times what any of these takes. */
const TOPE_GAS = 2n * 10n ** 16n;
const numero = (x: unknown): bigint => {
  if (typeof x !== "string" || !/^(0x[0-9a-fA-F]{1,64}|\d{1,78})$/.test(x)) throw new Error("a number is missing");
  return BigInt(x);
};
const texto = (x: unknown, largo: number): string => (typeof x === "string" ? x.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, largo) : "");

function transaccion(t: unknown): Transaccion {
  const x = (t ?? {}) as Record<string, unknown>;
  if (!esDireccion(x.a)) throw new Error("it doesn't say who for");
  if (typeof x.datos !== "string" || x.datos.length > 20_002 || !/^0x([0-9a-fA-F]{2})*$/.test(x.datos)) throw new Error("its data can't be read");
  const tx: Transaccion = { cadena: CADENA, nonce: numero(x.nonce), precioGas: numero(x.precioGas), gas: numero(x.gas), a: x.a, valor: numero(x.valor), datos: x.datos };
  if (tx.nonce > 1n << 53n || tx.gas > 30_000_000n) throw new Error("its numbers make no sense");
  if (tx.gas * tx.precioGas > TOPE_GAS) throw new Error("the fee is far more than it should be");
  if (x.delega === undefined || x.delega === null) return tx;
  // whoever an address is handed over to can do anything with it: there is only one, and the app knows which
  if (typeof x.delega !== "string" || x.delega.toLowerCase() !== DELEGADO) throw new Error("it would hand the address over to a contract that the app doesn't know");
  return { ...tx, delega: DELEGADO };
}
function deCuenta(x: unknown): number {
  if (x === undefined) return 0;
  if (!Number.isInteger(x) || (x as number) < 0 || (x as number) > CUANTAS_SUYAS) throw new Error("there is no such address in this wallet");
  return x as number;
}

/** A message of the page as it comes. Null if it isn't for the app; throws, with its id, if it is and is wrong. */
export function entender(crudo: unknown): Mensaje | null {
  if (typeof crudo !== "string" || crudo.length > 60_000) return null;
  let m: Record<string, unknown>;
  try { m = JSON.parse(crudo) as Record<string, unknown>; } catch { return null; }
  if (!m || typeof m !== "object" || m.shield !== 1 || !Number.isSafeInteger(m.id)) return null;
  const id = m.id as number;
  try {
    switch (m.op) {
      case "hola": case "escanear": case "ajustes": case "respaldo": case "fuera": return { id, op: m.op };
      case "firmar": return { id, op: "firmar", tx: transaccion(m.tx), nota: texto(m.nota, 120), cuenta: deCuenta(m.cuenta) };
      case "sesion": return { id, op: "sesion", mensaje: typeof m.mensaje === "string" ? m.mensaje.slice(0, 600) : "" };
      case "pasaporte": {
        const reto = deB64u(typeof m.reto === "string" ? m.reto : "");
        if (reto.length < 16 || reto.length > 128) throw new Error("there is nothing to sign");
        return { id, op: "pasaporte", reto, nota: texto(m.nota, 160) };
      }
      case "copiar": case "compartir": {
        const t = texto(m.texto, 400);
        if (!t) throw new Error("there is nothing to copy");
        return { id, op: m.op, texto: t };
      }
      case "vibrar": return { id, op: "vibrar", como: m.como === "bien" || m.como === "mal" ? m.como : "toque" };
      case "salir": {
        if (typeof m.url !== "string" || !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/|$|\?|#)/i.test(m.url) || m.url.length > 2000) throw new Error("that isn't a link");
        return { id, op: "salir", url: m.url };
      }
      default: throw new Error("this version of the app doesn't know that. Update it.");
    }
  } catch (e) {
    throw Object.assign(new Error(e instanceof Error ? e.message : "it can't be read"), { id });
  }
}

/** The answer, as the line of JavaScript that hands it to the page. */
export const respuesta = (id: number, r: { ok: true; r: unknown } | { ok: false; error: string; nombre?: string }): string => `window.shieldMovil && window.shieldMovil.contesta(${JSON.stringify({ id, ...r })}); true;`;
/** Something that the page hasn't asked for, such as another wallet having been chosen. */
export const suceso = (que: string, datos: unknown = null): string => `window.shieldMovil && window.shieldMovil.sucede(${JSON.stringify(que)}, ${JSON.stringify(datos)}); true;`;

/** What is done with an address that the page wants to go to. Only the app's own page is inside: the rest of the site has what
 * is for browsers, and opens in one. */
export function adonde(url: string, deArriba = true): "dentro" | "fuera" | "nada" {
  if (url === "about:blank" || (delSitio(url) && /^\/app\.html([?#]|$)/.test(url.slice(SITIO.length)))) return "dentro";
  if (!deArriba) return "nada";
  return /^https:\/\//i.test(url) ? "fuera" : "nada";
}
