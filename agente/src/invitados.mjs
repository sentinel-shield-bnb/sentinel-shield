// Real rescues that a guest can launch from the browser. The owner opens the website's button to everyone
// («guest open»), or makes a link with a code for somebody («guest new»), and whoever presses it orders a
// small rescue of the owner's own loan, for real: the agent pays a sealed vault from the confidential
// balance and the vault repays the loan.
//
// What a guest can do is that and nothing else. The amount, the loan and the vault are the owner's, the
// money can only pay the owner's debt, and the limits below keep the defense its share of the policy, and
// whoever has a code their share of the button.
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
/** Guests' rescues in a day, all together. In an hour, half of the payments that the signed rules allow. */
export const POR_DIA = 40;
/** What a policy allows in an hour if the owner says nothing (politica.mjs). */
const ACCIONES_POR_HORA = 6;
/** Of all that, what the button for everyone can take: the rest is for whoever brings a code. */
const PARTE_PUBLICA = 2 / 3;
/** The name of the button for everyone, among the links. */
export const TODOS = "Everyone";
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
/** How many guests' rescues fit in an hour: the signed rules say how many payments do. */
export const porHora = (datos) => Math.max(1, Math.floor((leer(join(datos, "agente.json"), {}).porHora ?? ACCIONES_POR_HORA) / 2));
const parteDeTodos = (n) => Math.max(1, Math.floor(n * PARTE_PUBLICA + 1e-9));

/** Makes a link, whose code is shown once: here only its hash stays. Or, `publico`, the button for everyone. */
export function invitar({ datos, nombre, usos = 3, cantidad = "1", dias = 45, mercado, prestatario, publico = false, ahora = Date.now() }) {
  const n = publico ? TODOS : String(nombre ?? "").trim();
  if (!n || n.length > 60 || (!publico && n === TODOS)) throw new Error("a name for the link, up to 60 characters: --name \"Judges\"");
  const tope = publico ? 200 : 20;
  if (!Number.isInteger(usos) || usos < 1 || usos > tope) throw new Error(`--uses goes from 1 to ${tope}`);
  if (!/^\d+(\.\d{1,2})?$/.test(String(cantidad)) || !(Number(cantidad) >= 0.1 && Number(cantidad) <= 5)) throw new Error("--amount goes from 0.1 to 5");
  if (!Number.isInteger(dias) || dias < 1 || dias > 120) throw new Error("--days goes from 1 to 120");
  const lista = leerInvitados(datos);
  if (lista.some((x) => x.nombre === n && !x.quitado && ahora <= Date.parse(x.hasta))) throw new Error(publico ? "the button is already open to everyone: «guest close» closes it" : `there is already a link called «${n}»: «guest off --name "${n}"» takes it back`);
  const codigo = publico ? null : randomBytes(16).toString("base64url");
  const x = { id: randomUUID(), nombre: n, ...(publico ? { publico: true } : { huella: huella(codigo) }), usos, cantidad: String(cantidad), mercado, prestatario, creado: new Date(ahora).toISOString(), hasta: new Date(ahora + dias * DIA).toISOString() };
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
 * What a code can do now, or anybody without one. `abierto`: whether the defense would take it. The
 * reasons that would tell something about the reserve or the loan are all the same one, «closed».
 */
export function turno({ datos, codigo, abierto, ahora = Date.now() }) {
  const lista = leerInvitados(datos);
  const vale = (y) => !y.quitado && ahora <= Date.parse(y.hasta);
  const sin = codigo === undefined || codigo === null || codigo === "";
  const x = sin ? lista.findLast((y) => y.publico && vale(y)) : CODIGO.test(String(codigo)) ? lista.find((y) => y.huella && y.huella === huella(codigo)) : null;
  if (!x || !vale(x)) return { valido: false };
  const todos = pedidos(datos).filter(cuenta);
  const quedan = Math.max(0, x.usos - todos.filter((p) => p.invitado === x.id).length);
  // everyone counts for the hour and for the day, and the button for everyone also has its own share
  const caben = porHora(datos);
  const grupos = [[todos, caben, POR_DIA], ...(x.publico ? [[todos.filter((p) => p.publico), parteDeTodos(caben), parteDeTodos(POR_DIA)]] : [])];
  const en = (v, ms) => v.filter((p) => ahora - Date.parse(p.pedido) < ms);
  const lleno = grupos.some(([v, , d]) => en(v, DIA).length >= d);
  const espera = Math.max(...grupos.map(([v, h]) => { const u = en(v, HORA); return u.length >= h ? Date.parse(u.at(-h).pedido) + HORA - ahora : 0; }));
  const curso = todos.find((p) => enMarcha(p, ahora)) ?? null;
  // a link just made waits for the defense's next pass, which says nothing of the loan
  const hecho = Date.parse(x.creado);
  const nuevo = !abierto && ahora - hecho < 5 * 60_000 && (leer(rutaAbierto(datos), null)?.visto ?? 0) < hecho;
  const motivo = !quedan ? "used" : curso ? "busy" : nuevo ? "new" : !abierto || lleno ? "closed" : espera ? "wait" : null;
  return { valido: true, invitado: x, quedan, espera: Math.ceil(espera / 60_000), motivo };
}

/** Writes an order down for the defense to take. */
export function pedir({ datos, codigo, abierto, ahora = Date.now() }) {
  const t = turno({ datos, codigo, abierto, ahora });
  if (!t.valido || t.motivo) return { ...t, pedido: null };
  const p = { id: randomUUID(), invitado: t.invitado.id, nombre: t.invitado.nombre, ...(t.invitado.publico ? { publico: true } : {}), cantidad: t.invitado.cantidad, mercado: t.invitado.mercado, prestatario: t.invitado.prestatario, pedido: new Date(ahora).toISOString(), estado: "asked" };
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
