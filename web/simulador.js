// The crash simulator on the home page: the same loan on its own and with Shield while the stock
// falls. The plan is the one «Check a loan» and the watcher use (abi.js), asked again after every
// tenth of a point, as the live agent does every minute.
(function (global) {
  'use strict';
  const A = global.shieldAbi;
  const E18 = 10n ** 18n, E36 = 10n ** 36n;
  /** Shield's default rules: a 10 % drop assumed off-hours, trigger 5 and target 10 points below the limit. */
  const REGLAS = { caida: 10, disparo: 5, objetivo: 10 };
  const MINIMO = 15n * E18;

  /**
   * garantia and deuda in dollars, limite and caida in %. Returns both endings: LTV in %, whether
   * the loan crossed its limit, the penalty, and what Shield moved in how many rescues.
   */
  function simular({ garantia = 10_000, deuda = 6_500, limite = 75, caida = 17, reglas = REGLAS } = {}) {
    const lltv = BigInt(Math.round(limite * 100)) * 10n ** 14n;
    const colateral = BigInt(garantia) * E18;
    const inicial = BigInt(deuda) * E18;
    let d = inicial, movido = 0n, rescates = 0, solo = null, con = null;
    for (let i = 0; i <= Math.round(caida * 10); i++) {
      const precio = (E36 * BigInt(1000 - i)) / 1000n;
      const base = { colateral, precio, lltv, caidaPct: reglas.caida, disparoPuntos: reglas.disparo, objetivoPuntos: reglas.objetivo, minimo: MINIMO };
      const p = A.plan({ ...base, deuda: d });
      if (p.decision === 'defender') {
        d -= p.repago;
        movido += p.repago;
        rescates += 1;
      }
      solo = A.plan({ ...base, deuda: inicial });
      con = A.plan({ ...base, deuda: d });
    }
    // Moolah's liquidation incentive: 1 / (0.3 LLTV + 0.7), at most 1.15
    const castigo = Math.min(1.15, 1 / (0.3 * (limite / 100) + 0.7)) - 1;
    const pct = (x) => (x.ltv == null ? 0 : A.aPct(x.ltv));
    const usd = (x) => Number(x / 10n ** 14n) / 1e4;
    const liquidado = pct(solo) >= limite;
    return {
      solo: { ltv: pct(solo), liquidado, castigo: liquidado ? deuda * castigo : 0 },
      shield: { ltv: pct(con), liquidado: pct(con) >= limite, movido: usd(movido), rescates, deuda: usd(d) },
    };
  }

  global.shieldSimulador = { simular, REGLAS };
})(typeof window !== 'undefined' ? window : globalThis);
