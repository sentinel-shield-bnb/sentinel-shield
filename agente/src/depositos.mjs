// Top-ups of the confidential reserve: every deposit address asked for, and what came in through it.
//
// A ZEC top-up also has a page. web/zec.html shows its address as a QR code and follows the money
// until it is in the reserve. It reads that from a small file the defense service writes under a random
// name, which only the top-up's link carries, after the # (a browser never sends that part). So the page
// can only show addresses this server got from NEAR Intents: a forged link finds no file.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { ORIGEN } from "./config.mjs";
import { deAtomico } from "./politica.mjs";

/** How long a finished top-up's file stays on the website. */
export const DIAS_PAGINA = 7;
const FINALES = new Set(["SUCCESS", "REFUNDED", "FAILED"]);

export const leerDepositos = (ruta) => (existsSync(ruta) ? JSON.parse(readFileSync(ruta, "utf8")) : []);

export function guardarDepositos(ruta, lista) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(lista, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${ruta}.tmp`, ruta);
}

/** Notes a deposit address just obtained. `desde` is what is sent, `m` the currency it lands as. */
export function anotarDeposito(ruta, { op, cadena, desde, m, detalles, cantidad = null, ahora = Date.now() }) {
  const d = {
    id: randomBytes(16).toString("hex"),
    op,
    red: cadena,
    moneda: desde.simbolo,
    decimales: desde.decimales,
    precio_usd: desde.precio ?? null,
    llega: m.simbolo,
    llega_decimales: m.decimales,
    direccion: detalles.deposit_address,
    minimo: detalles.min_amount ? deAtomico(detalles.min_amount, desde.decimales) : null,
    cantidad: cantidad ? String(cantidad) : null,
    caduca: detalles.expires_at ?? null,
    creado: new Date(ahora).toISOString(),
    estado: "PENDING_DEPOSIT",
  };
  guardarDepositos(ruta, [...leerDepositos(ruta), d]);
  return d;
}

export const terminado = (d) => FINALES.has(d.estado);

const importes = (d, x) => {
  const entra = x?.deposited_amount ?? x?.amount_in;
  if (entra) d.recibido = deAtomico(entra, d.decimales);
  if (d.estado !== "SUCCESS") return;
  if (x?.amount_out) d.abonado = deAtomico(x.amount_out, d.llega_decimales);
  // ZEC that stays in ZEC: nothing was changed on the way, and NEAR may say only one of the two
  if (d.llega === d.moneda) {
    d.abonado ??= d.recibido;
    d.recibido ??= d.abonado;
  }
};

/** What NEAR's status says now, into the note. Returns whether anything changed. */
export function actualizarDeposito(d, s, ahora = Date.now()) {
  const x = s.details ?? {};
  const antes = JSON.stringify([d.estado, d.visto, d.recibido, d.abonado]);
  d.estado = s.status;
  d.fallo = s.failure_code ?? null;
  d.visto ??= x.deposit_seen_at ?? (["PROCESSING", "SUCCESS"].includes(s.status) ? new Date(ahora).toISOString() : null);
  importes(d, x);
  if (terminado(d)) d.terminado ??= new Date(ahora).toISOString();
  return JSON.stringify([d.estado, d.visto, d.recibido, d.abonado]) !== antes;
}

/** The amounts as the receipt has them: NEAR's status does not always say how much was sent. */
export function completarDeposito(ruta, op, detalles) {
  const lista = leerDepositos(ruta);
  const d = lista.find((x) => x.op === op);
  if (!d) return;
  importes(d, detalles);
  guardarDepositos(ruta, lista);
}

const EN_PALABRAS = { PENDING_DEPOSIT: "waiting for the money", SUCCESS: "in the reserve", REFUNDED: "sent back", FAILED: "failed" };

/** One line for `deposit list`. */
export function lineaDeposito(d) {
  const que = d.recibido ?? d.cantidad;
  return [
    `${d.creado.slice(0, 16).replace("T", " ")} UTC`,
    `${que ? `${que} ` : ""}${d.moneda} from ${d.red}`,
    d.abonado ? (d.llega === d.moneda ? "kept as it came, in the reserve" : `${d.abonado} ${d.llega} ${EN_PALABRAS.SUCCESS}`) : d.fallo === "deposit_expired" ? "expired: nothing arrived" : (EN_PALABRAS[d.estado] ?? "on its way"),
    ...(d.publico ? ["shown on the ZEC page"] : []),
    d.op,
  ].join(" · ");
}

/** Whether a top-up has a page of its own (only ZEC does), and whether it is still up. */
export const conPagina = (d, ahora = Date.now()) => d.red === "zec" && !(d.terminado && ahora - Date.parse(d.terminado) > DIAS_PAGINA * 86_400_000);
export const archivoDePagina = (d) => `recarga-${d.id}.json`;
export const enlaceRecarga = (d) => `${ORIGEN}/zec.html#t=${d.id}`;

const PASO = { PENDING_DEPOSIT: "waiting", SUCCESS: "credited", REFUNDED: "returned" };

/** What the top-up's page shows: no operation, agent or balance. */
export function vistaDePagina(d, ahora = Date.now()) {
  const paso = d.estado === "FAILED" ? (d.fallo === "deposit_expired" ? "expired" : "failed") : (PASO[d.estado] ?? "seen");
  return {
    v: 1,
    asset: d.moneda,
    address: d.direccion,
    minimum: d.minimo,
    amount: d.cantidad,
    usdPrice: d.precio_usd,
    expiresAt: d.caduca,
    lands: d.llega,
    step: paso === "waiting" && d.visto ? "seen" : paso,
    received: d.recibido ?? null,
    credited: d.abonado ?? null,
    updatedAt: new Date(ahora).toISOString(),
  };
}
