// The decision behind a payment, written down before the payment is requested.
//
// The text holds what the watcher read (block, debt, collateral, price), the loan's sealed rules and
// what they give. Its hash travels as the payment's reference, which NEAR's receipt commits to. The
// text stays on this server, with a random salt so the hash says nothing by itself, and is published
// with the rescue. Then anyone can check that the decision was fixed when the payment was requested,
// not written afterwards, and compute it again (web/verificar.html does both).
import { randomBytes } from "node:crypto";
import { referenciaDe } from "./recibo.mjs";

export const FORMATO = "shield-decision-1";
/** All that NEAR is told about why it pays: neither the rules nor the forecast. */
export const NOTA = "Shield: the reason is the salted hash in the reference, published after the rescue.";

/**
 * @param {{que: "rescue"|"prefund"|"manual", x: object, p: object, paga: bigint, repago?: bigint, habia?: bigint, simbolo: string, ahora: number}} o
 *   x: the protected loan (its rules); p: the watcher's plan; paga: what this payment sends; habia: what
 *   the vault already held; venta: the ZEC sold for it (garantia.mjs), if it was all paid with that. The
 *   payment carries the hash of this text, so it also vouches for which sale it was.
 * @returns {{texto: string, referencia: string}}
 */
export function escribirDecision({ que, x, p, paga, repago = 0n, habia = 0n, venta = null, simbolo, ahora }) {
  const texto = JSON.stringify({
    format: FORMATO,
    what: que,
    decidedAt: new Date(ahora).toISOString(),
    loan: { pair: x.simbolo, market: x.mercado, borrower: x.prestatario, ...(p.casa ? { venue: p.casa } : {}) },
    vault: x.vault,
    asset: simbolo,
    read: {
      block: p.bloque ?? null,
      collateral: p.colateral?.cantidad_raw ?? null,
      debt: p.deuda_raw ?? null,
      // on Venus the debt is all that the account owes, and this is the part that can be paid: what it owes of this asset
      ...(p.suya_raw ? { debtInAsset: p.suya_raw } : {}),
      price: p.precio_raw ?? null,
      lltv: p.lltv_raw ?? null,
      minimumLoan: p.prestamo_minimo_raw ?? null,
      stockOnLista: p.accion_abierta === false ? "off" : "on",
      newYorkClosed: p.fuera_de_horario ?? null,
      lower24hPrice: p.senal?.usada ? { market: p.senal.mercado, usd: p.senal.precio_usd, factor: p.senal.factor } : null,
    },
    rules: { dropPct: x.caida, triggerPoints: x.disparo, targetPoints: x.objetivo },
    plan: { assumedDropPct: p.caida_pct, ltvPct: p.ltv_pct ?? null, forecastLtvPct: p.ltv_previsto_pct ?? null, repay: repago.toString() },
    vaultHeld: habia.toString(),
    pay: paga.toString(),
    ...(venta ? { sold: { asset: "ZEC", amount: venta.sale, for: simbolo, got: venta.entra, nearOperation: venta.op, at: venta.hecha } } : {}),
    salt: randomBytes(32).toString("hex"),
  });
  return { texto, referencia: referenciaDe(texto) };
}
