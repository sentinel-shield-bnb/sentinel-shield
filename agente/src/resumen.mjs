// What the owner's first screen shows: the reserve, as the last pass saw it, the loan with where it breaks, and
// what has come in and gone out. All of it is in the agent's own notes: nothing is asked of anybody, and it only
// travels through the owner's channel (canal.mjs).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { leerDepositos, terminado } from "./depositos.mjs";
import { leerVentas } from "./garantia.mjs";
import { leerSalida, salidaPendiente } from "./retirada.mjs";

/** How many movements are told. */
const CUANTOS = 12;
/** A top-up that nobody paid is told of for as long as its address is good, and no longer. */
const VIGENTE_MS = 3 * 24 * 3600_000;

const leer = (ruta, porDefecto) => (existsSync(ruta) ? JSON.parse(readFileSync(ruta, "utf8")) : porDefecto);

/** What the reserve holds: {cuando, usdc, usdt, zec, precio, valor, cuenta}. Null until a pass has read it. */
export function reserva(datos) {
  const s = leer(join(datos, "saldos.json"), null);
  if (!s?.disponible) return null;
  const { zec } = s, usdc = s.disponible.usdc ?? "0", usdt = s.disponible.usdt ?? "0";
  return {
    cuando: new Date(s.t).toISOString(), usdc, usdt, zec: zec?.cantidad ?? null, precio: zec?.precio ?? null,
    valor: Number(usdc) + Number(usdt) + (zec?.valor ?? 0),
    // of the ZEC only half counts to defend with (garantia.mjs)
    cuenta: Number(usdc) + Number(usdt) + (zec?.cuenta ?? 0),
    error: s.error ?? null,
  };
}

/** A loan as its last pass read it: `e` is its state (defensa.mjs). The numbers with which the phone draws where it breaks. */
export function prestamo(e) {
  const p = e?.plan;
  if (!p) return null;
  return { moneda: p.moneda, deuda: p.deuda, colateral: p.colateral ?? null, precio: p.precio ?? null, minimo: p.minimo ?? null, ltv: p.ltv, previsto: p.ltv_previsto ?? null, lltv: p.lltv, disparo: p.disparo, objetivo: p.objetivo, abierta: p.abierta ?? null, decision: p.decision };
}

/** The rescues of a loan, oldest first: those of its spent vaults, and the last one if its vault has not been left yet. */
export function rescates(x, e) {
  const l = (x.gastados ?? []).filter((g) => g.ultima).map((g) => ({ ...g.ultima, vault: g.vault }));
  if (e?.ultima && !l.some((u) => u.tx_rescate === e.ultima.tx_rescate)) l.push({ ...e.ultima, vault: x.vault });
  return l;
}

/** A way out of the reserve that stopped halfway, which the owner has to finish or close. */
export function aMedias(datos) {
  const s = salidaPendiente(datos);
  return s ? { cantidad: s.cantidad, moneda: s.simbolo, a: s.destino, enviada: s.estado === "enviada" } : null;
}

/** What has come into the reserve and gone out of it, the latest first. */
export function movimientos({ datos, prestamos = [], pasadas = {}, ahora = Date.now() }) {
  const out = [];
  for (const d of leerDepositos(join(datos, "depositos.json"))) {
    if (terminado(d) ? d.estado !== "SUCCESS" && !d.recibido : !d.visto && ahora - Date.parse(d.creado) > VIGENTE_MS) continue;
    out.push({ que: "in", cuando: d.terminado ?? d.visto ?? d.creado, cantidad: d.abonado ?? d.recibido ?? null, moneda: d.llega, de: d.moneda, red: d.red, estado: d.estado === "SUCCESS" ? "done" : terminado(d) ? "back" : d.visto ? "coming" : "waiting" });
  }
  for (const x of prestamos) {
    for (const u of rescates(x, pasadas[`${x.mercado}:${String(x.prestatario).toLowerCase()}`])) {
      out.push({ que: "rescue", cuando: u.cuando, cantidad: u.repagado, moneda: u.moneda ?? null, tx: u.tx_rescate ?? null, vault: u.vault, antes: u.deuda_antes ?? null, despues: u.deuda_despues ?? null, zec: u.venta?.vendido ?? null, quien: u.que === "guest" ? "guest" : u.que === "manual" ? "owner" : "agent" });
    }
  }
  for (const v of leerVentas(datos)) if (v.estado === "done") out.push({ que: "change", cuando: v.hecha, cambio: v.cambio, por: v.por, para: v.para });
  const s = leerSalida(datos);
  if (s?.op_envio && s.llego !== undefined) out.push({ que: "out", cuando: s.movida, cantidad: s.llego ?? s.cantidad, moneda: s.red === "zec" ? "ZEC" : s.simbolo, a: s.destino });
  return out.filter((m) => m.cuando).sort((a, b) => Date.parse(b.cuando) - Date.parse(a.cuando)).slice(0, CUANTOS);
}
