// Reads an address's bStock loans on Lista: which calls to make and what their answers mean. How the
// calls travel is up to whoever uses it: straight to a public node (radar.js), or through the Nym
// mixnet (nym.js). No network and no page in here; tested in Node.
(function (global) {
  'use strict';
  const A = global.shieldAbi;
  const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';
  // the contracts, in case shield.json does not load (the same ones the watcher checks)
  const LISTA = { moolah: '0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C', marketSwitch: '0xb4678C3E8B49d2b95Da48458f98805da193A8498', priceOracle: '0xf3afD82A4071f272F403dC176916141f44E6c750' };
  const esDireccion = (x) => /^0x[0-9a-fA-F]{40}$/.test(String(x));

  /** Calls through Multicall3, 100 at a time: [{to, data}] -> [{ok, data}]. `pedir(params)` makes an eth_call. */
  async function agregado(llamadas, pedir) {
    const out = [];
    for (let i = 0; i < llamadas.length; i += 100) {
      out.push(...A.decodificarAgregado(await pedir([{ to: MULTICALL, data: A.codificarAgregado(llamadas.slice(i, i + 100)) }, 'latest'])));
    }
    return out;
  }

  /**
   * The loans of `quien` in `mercados` (radar.json's): [{m, colateral, deuda, estado: {precio,
   * usdColateral, usdPrestado, abierta, minimo}}]. It asks about every market at once, so the node
   * learns which address is of interest, but not in which market.
   */
  async function leer({ quien, mercados, contratos = LISTA, pedir }) {
    if (!esDireccion(quien)) throw new Error('not a BNB Chain address');
    const k = contratos;
    const r = await agregado(mercados.map((m) => ({ to: k.moolah, data: A.llamada('position(bytes32,address)', m.id, quien) })), pedir);
    const usados = [];
    r.forEach((x, i) => {
      if (!x.ok) return;
      const [, prestado, colateral] = A.palabras(x.data);
      if (prestado > 0n || colateral > 0n) usados.push({ m: mercados[i], participaciones: prestado, colateral });
    });
    if (!usados.length) return [];
    const llamadas = [];
    for (const { m } of usados) {
      const params = [m.loan, m.collateral, m.oracle, m.irm, BigInt(m.lltv)];
      llamadas.push(
        { to: k.moolah, data: A.llamada('market(bytes32)', m.id) },
        { to: k.moolah, data: A.llamada('getPrice((address,address,address,address,uint256))', params) },
        { to: k.priceOracle, data: A.llamada('peek(address)', m.collateral) },
        { to: k.priceOracle, data: A.llamada('peek(address)', m.loan) },
        { to: k.marketSwitch, data: A.llamada('isEnabled(address)', m.collateral) },
        { to: k.moolah, data: A.llamada('minLoan((address,address,address,address,uint256))', params) });
    }
    const s = await agregado(llamadas, pedir);
    return usados.map(({ m, participaciones, colateral }, i) => {
      const [mk, gp, pc, pl, on, ml] = s.slice(6 * i, 6 * i + 6).map((x) => (x.ok ? A.palabras(x.data) : null));
      const peekC = pc ? pc[0] : null;
      const peekL = pl ? pl[0] : null;
      const precio = gp ? gp[0] : peekC && peekL ? A.precioMercado(peekC, peekL, m.decCollateral, m.decLoan) : null;
      return {
        m,
        colateral,
        deuda: mk ? A.deudaDe(participaciones, mk[2], mk[3]) : 0n,
        estado: {
          precio: precio || 0n,
          usdColateral: peekC ? Number(peekC) / 1e8 : null,
          usdPrestado: peekL ? Number(peekL) / 1e8 : null,
          abierta: on ? on[0] !== 0n : null,
          minimo: ml ? ml[0] : 0n,
        },
      };
    });
  }

  global.shieldPrestamos = { MULTICALL, LISTA, esDireccion, agregado, leer };
})(typeof window !== 'undefined' ? window : globalThis);
