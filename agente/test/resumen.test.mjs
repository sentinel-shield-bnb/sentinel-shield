// What the owner's first screen shows, out of the agent's own notes.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { aMedias, movimientos, prestamo, rescates, reserva } from "../src/resumen.mjs";

const carpeta = (f = {}) => {
  const d = mkdtempSync(join(tmpdir(), "resumen-"));
  for (const [n, x] of Object.entries(f)) writeFileSync(join(d, n), JSON.stringify(x));
  return d;
};
const AHORA = Date.parse("2026-12-27T18:00:00Z");

test("the reserve is what the last pass read, and of the ZEC only half counts", () => {
  assert.equal(reserva(carpeta()), null);
  assert.equal(reserva(carpeta({ "saldos.json": { t: AHORA, disponible: null, error: "no answer" } })), null);
  const r = reserva(carpeta({ "saldos.json": { t: AHORA, disponible: { usdc: "12.5", usdt: "0.5" }, zec: { cantidad: "0.01", precio: 400, valor: 4, cuenta: 2 }, otros: [], error: null } }));
  assert.deepEqual(r, { cuando: "2026-12-27T18:00:00.000Z", usdc: "12.5", usdt: "0.5", zec: "0.01", precio: 400, valor: 17, cuenta: 15, error: null });
  // with no invisible collateral, dollars and nothing else
  assert.deepEqual(reserva(carpeta({ "saldos.json": { t: AHORA, disponible: { usdc: "3", usdt: "0" }, zec: null } })), { cuando: "2026-12-27T18:00:00.000Z", usdc: "3", usdt: "0", zec: null, precio: null, valor: 3, cuenta: 3, error: null });
});

test("a loan nobody has read yet has no numbers, and one that has says what the phone draws", () => {
  assert.equal(prestamo(undefined), null);
  assert.equal(prestamo({ error: "no answer" }), null);
  assert.deepEqual(prestamo({ plan: { moneda: "USDC", deuda: "30", colateral: "0.4", precio: 140, minimo: "15", ltv: 53.5, ltv_previsto: 59.4, lltv: 75, disparo: 70, objetivo: 65, abierta: true, decision: "vigilar", bloque: 1 } }),
    { moneda: "USDC", deuda: "30", colateral: "0.4", precio: 140, minimo: "15", ltv: 53.5, previsto: 59.4, lltv: 75, disparo: 70, objetivo: 65, abierta: true, decision: "vigilar" });
});

test("the last rescue counts once, whether its vault has been left or not", () => {
  const u = (n) => ({ cuando: `2026-12-2${n}T10:00:00Z`, repagado: String(n), moneda: "USDC", tx_rescate: `0x${n}`, que: "rescue" });
  assert.equal(rescates({}, null).length, 0);
  assert.equal(rescates({ gastados: [{ ultima: u(1) }, { ultima: null }] }, { ultima: u(1) }).length, 1);
  assert.deepEqual(rescates({ gastados: [{ vault: "0xa", ultima: u(1) }], vault: "0xb" }, { ultima: u(2) }).map((x) => [x.repagado, x.vault]), [["1", "0xa"], ["2", "0xb"]]);
});

test("a way out that stopped halfway is told of until it is closed", () => {
  const s = { cantidad: "4", simbolo: "USDC", destino: "u1abc", estado: "abierta" };
  assert.equal(aMedias(carpeta()), null);
  assert.deepEqual(aMedias(carpeta({ "salida.json": s })), { cantidad: "4", moneda: "USDC", a: "u1abc", enviada: false });
  assert.equal(aMedias(carpeta({ "salida.json": { ...s, estado: "enviada" } })).enviada, true);
  assert.equal(aMedias(carpeta({ "salida.json": { ...s, estado: "cerrada" } })), null);
});

test("the movements come latest first: what came in, each rescue, each change and the last way out", () => {
  const datos = carpeta({
    "depositos.json": [
      { op: "a", red: "zec", moneda: "ZEC", llega: "USDC", creado: "2026-12-24T07:00:00Z", terminado: "2026-12-24T07:10:00Z", estado: "SUCCESS", recibido: "0.02", abonado: "8.1" },
      // asked for and never paid: told of for three days
      { op: "b", red: "bsc", moneda: "USDC", llega: "USDC", creado: "2026-12-20T07:00:00Z", estado: "PENDING_DEPOSIT" },
      { op: "c", red: "bsc", moneda: "USDC", llega: "USDC", creado: "2026-12-27T12:00:00Z", estado: "PENDING_DEPOSIT" },
      // it expired with nothing in it, and it is nobody's business
      { op: "d", red: "bsc", moneda: "USDC", llega: "USDC", creado: "2026-12-25T07:00:00Z", terminado: "2026-12-26T07:00:00Z", estado: "FAILED", fallo: "deposit_expired" },
      { op: "e", red: "zec", moneda: "ZEC", llega: "ZEC", creado: "2026-12-27T15:00:00Z", visto: "2026-12-27T15:05:00Z", estado: "PROCESSING" },
    ],
    "ventas.json": [{ id: "1", estado: "done", hecha: "2026-12-27T16:40:00Z", cambio: "0.02 ZEC", por: "9 USDC", para: "rescue" }, { id: "2", estado: "failed" }],
    "salida.json": { estado: "cerrada", op_envio: "x", llego: "0.01", red: "zec", destino: "u1abc", simbolo: "USDC", cantidad: "4", movida: "2026-12-26T06:00:00Z" },
  });
  const x = { mercado: "0xaa", prestatario: "0xBB", gastados: [{ ultima: { cuando: "2026-12-24T17:00:00Z", repagado: "3", moneda: "USDC", tx_rescate: "0x1", que: "guest" } }] };
  const pasadas = { "0xaa:0xbb": { ultima: { cuando: "2026-12-27T16:45:00Z", repagado: "9.07", moneda: "USDC", tx_rescate: "0x2", que: "rescue" } } };
  const l = movimientos({ datos, prestamos: [x], pasadas, ahora: AHORA });
  assert.deepEqual(l.map((m) => [m.que, m.cantidad ?? m.cambio ?? null, m.moneda ?? m.por, m.estado ?? m.quien ?? m.para ?? m.a]), [
    ["rescue", "9.07", "USDC", "agent"], ["change", "0.02 ZEC", "9 USDC", "rescue"], ["in", null, "ZEC", "coming"], ["in", null, "USDC", "waiting"], ["out", "0.01", "ZEC", "u1abc"], ["rescue", "3", "USDC", "guest"], ["in", "8.1", "USDC", "done"],
  ]);
  // no more than a screen of them
  const muchos = carpeta({ "ventas.json": Array.from({ length: 30 }, (_, i) => ({ id: String(i), estado: "done", hecha: new Date(AHORA - i * 1000).toISOString(), cambio: "1 ZEC", por: "2 USDC", para: "owner" })) });
  assert.equal(movimientos({ datos: muchos, ahora: AHORA }).length, 12);
  assert.deepEqual(movimientos({ datos: carpeta(), ahora: AHORA }), []);
});
