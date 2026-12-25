// Real rescues that a guest can launch from the browser: a judge, for one. The owner makes a link with a
// code («guest new»), and whoever has it can order a small rescue of the owner's own loan, for real: the
// agent pays a sealed vault from the confidential balance and the vault repays the loan.
//
// What a guest can do is that and nothing else. The amount, the loan and the vault are the owner's, the
// money can only pay the owner's debt, and the limits below keep the defense its share of the policy.
//
// Two processes work on it without sharing a file to write: the enclave's server writes each order
// (one file, `asked`), and the defense takes it between two passes and writes how it goes. So a guest's
// rescue never runs beside another one.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ORIGEN } from "./config.mjs";

const HORA = 3600_000;
const DIA = 24 * HORA;
/** A code: 128 bits, in base64url. Only its hash is kept. */
export const CODIGO = /^[A-Za-z0-9_-]{22}$/;
/** An order that has not moved for this long belongs to a process that is no longer there. */
const PERDIDA_MS = 10 * 60_000;
/** At most this many guests' rescues in an hour, of the six payments a policy allows by default. */
export const POR_HORA = 3;
export const POR_DIA = 12;
/** What a guest never touches: these last units of the reserve, and the last sealed vault. */
export const RESTO_RESERVA = 5;
export const VAULTS_MINIMOS = 2;

const huella = (codigo) => createHash("sha256").update(String(codigo)).digest("hex");
const leer = (ruta, porDefecto) => (existsSync(ruta) ? JSON.parse(readFileSync(ruta, "utf8")) : porDefecto);
function guardar(ruta, valor, modo = 0o600) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: modo });
  renameSync(`${ruta}.tmp`, ruta);
}

export const rutaInvitados = (datos) => join(datos, "invitados.json");
export const carpetaPedidos = (datos) => join(datos, "directo");
export const leerInvitados = (datos) => leer(rutaInvitados(datos), []);
export const enlaceInvitado = (codigo) => `${ORIGEN}/live.html#${codigo}`;

/** Makes a link. Its code is shown once: here only its hash stays. */
export function invitar({ datos, nombre, usos = 3, cantidad = "1", dias = 45, mercado, prestatario, ahora = Date.now() }) {
  const n = String(nombre ?? "").trim();
  if (!n || n.length > 60) throw new Error("a name for the link, up to 60 characters: --name \"Judges\"");
  if (!Number.isInteger(usos) || usos < 1 || usos > 20) throw new Error("--uses goes from 1 to 20");
  if (!/^\d+(\.\d{1,2})?$/.test(String(cantidad)) || !(Number(cantidad) >= 0.5 && Number(cantidad) <= 5)) throw new Error("--amount goes from 0.5 to 5");
  if (!Number.isInteger(dias) || dias < 1 || dias > 120) throw new Error("--days goes from 1 to 120");
  const lista = leerInvitados(datos);
  if (lista.some((x) => x.nombre === n && !x.quitado)) throw new Error(`there is already a link called «${n}»: «guest off --name "${n}"» takes it back`);
  const codigo = randomBytes(16).toString("base64url");
  const x = { id: randomUUID(), nombre: n, huella: huella(codigo), usos, cantidad: String(cantidad), mercado, prestatario, creado: new Date(ahora).toISOString(), hasta: new Date(ahora + dias * DIA).toISOString() };
  guardar(rutaInvitados(datos), [...lista, x]);
  return { codigo, invitado: x };
}

/** Takes back one link, or all of them. Returns how many were open. */
export function desinvitar({ datos, nombre = null, ahora = Date.now() }) {
  let n = 0;
  const lista = leerInvitados(datos).map((x) => {
    if (x.quitado || (nombre && x.nombre !== nombre)) return x;
    n += 1;
    return { ...x, quitado: new Date(ahora).toISOString() };
  });
  if (n) guardar(rutaInvitados(datos), lista);
  return n;
}

/** Every order, oldest first. */
export function pedidos(datos) {
  const d = carpetaPedidos(datos);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => /^[0-9a-f-]{36}\.json$/.test(f)).map((f) => leer(join(d, f), null)).filter(Boolean)
    .sort((a, b) => String(a.pedido).localeCompare(String(b.pedido)));
}
export const guardarPedido = (datos, p) => {
  mkdirSync(carpetaPedidos(datos), { recursive: true, mode: 0o700 });
  guardar(join(carpetaPedidos(datos), `${p.id}.json`), p);
};

/** One that ended with nothing paid gives its turn back. */
const cuenta = (p) => !(p.estado === "failed" && !p.pagado);
export const enMarcha = (p, ahora) => !["done", "failed"].includes(p.estado) && ahora - Date.parse(p.movido ?? p.pedido) < PERDIDA_MS;

/** Whether the defense would take a guest's rescue now. It writes it on each pass, and here it is read. */
const rutaAbierto = (datos) => join(datos, "invitados-abierto.json");
export const anotarAbierto = (datos, abierto, ahora = Date.now()) => guardar(rutaAbierto(datos), { abierto, visto: ahora });
export function estaAbierto(datos, ahora = Date.now()) {
  const a = leer(rutaAbierto(datos), null);
  return Boolean(a?.abierto) && ahora - a.visto < PERDIDA_MS;
}

/**
 * What a code can do now. `abierto`: whether the defense would take it. The reasons that would tell
 * something about the reserve or the loan are all the same one, «closed», and only a code gets it.
 */
export function turno({ datos, codigo, abierto, ahora = Date.now() }) {
  const x = CODIGO.test(String(codigo ?? "")) ? leerInvitados(datos).find((y) => y.huella === huella(codigo)) : null;
  if (!x || x.quitado || ahora > Date.parse(x.hasta)) return { valido: false };
  const todos = pedidos(datos).filter(cuenta);
  const quedan = Math.max(0, x.usos - todos.filter((p) => p.invitado === x.id).length);
  const hora = todos.filter((p) => ahora - Date.parse(p.pedido) < HORA);
  const dia = todos.filter((p) => ahora - Date.parse(p.pedido) < DIA);
  const espera = hora.length >= POR_HORA ? Date.parse(hora.at(-POR_HORA).pedido) + HORA - ahora : 0;
  const curso = todos.find((p) => enMarcha(p, ahora)) ?? null;
  // a link just made waits for the defense's next pass, which says nothing of the loan
  const hecho = Date.parse(x.creado);
  const nuevo = !abierto && ahora - hecho < 5 * 60_000 && (leer(rutaAbierto(datos), null)?.visto ?? 0) < hecho;
  const motivo = !quedan ? "used" : curso ? "busy" : nuevo ? "new" : !abierto || dia.length >= POR_DIA ? "closed" : espera ? "wait" : null;
  return { valido: true, invitado: x, quedan, espera: Math.ceil(espera / 60_000), motivo };
}

/** Writes an order down for the defense to take. */
export function pedir({ datos, codigo, abierto, ahora = Date.now() }) {
  const t = turno({ datos, codigo, abierto, ahora });
  if (!t.valido || t.motivo) return { ...t, pedido: null };
  const p = { id: randomUUID(), invitado: t.invitado.id, nombre: t.invitado.nombre, cantidad: t.invitado.cantidad, mercado: t.invitado.mercado, prestatario: t.invitado.prestatario, pedido: new Date(ahora).toISOString(), estado: "asked" };
  guardarPedido(datos, p);
  return { ...t, quedan: t.quedan - 1, pedido: p };
}

/** What everyone may read of an order while it runs: nothing that points to the vault before it exists. */
export function pedidoPublico(p) {
  if (!p) return null;
  const { id, cantidad, pedido, estado, pasos = {}, moneda = null } = p;
  const fin = p.estado === "done" ? { vault: p.vault, nearOperation: p.op, paymentTx: p.tx_pago, rescueTx: p.tx_rescate, debtBefore: p.deuda_antes, debtAfter: p.deuda_despues, repaid: p.repagado } : {};
  return { id, amount: cantidad, asset: moneda, asked: pedido, state: estado, steps: pasos, ...fin };
}
