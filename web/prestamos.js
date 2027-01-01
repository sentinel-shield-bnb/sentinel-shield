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

  const limpio = (x) => String(x).slice(2).toLowerCase();
  /**
   * A reader that is never deployed: an eth_call without a destination runs this code, with the markets'
   * ids after it, and answers what the code returns. In each market it asks Moolah for the position of one
   * address, and it returns only those with something in them: which market, debt shares and collateral.
   * A question about 350 markets weighs 23 kB this way and its answer next to nothing; call by call they
   * were 340 kB between both. Through the mixnet, that is seconds instead of minutes.
   */
  const lector = (moolah, quien) => [
    '6393c5206260e01b5f52', // the call will be position(bytes32,address)…
    `73${limpio(quien)}602452`, // …and always about this address
    '610100608d5b', // the answers go from 0x100 on, and the markets start after this code
    '38811060375750', // is any market left?
    '61010080910390f3', // no: return the answers
    '5b602081600439', // yes: put it in the call…
    `6060608060445f73${limpio(moolah)}5afa`, // …and ask Moolah
    '6062575f5ffd5b', // if that fails, so does all of this
    '60a05160c0511715608657', // neither debt nor collateral: on to the next
    '80825260a051826020015260c05182604001529060600190', // otherwise keep which market it is, its debt shares and its collateral
    '5b602001602756', // the next market
  ].join('');
  const LECTOR = 141;
  /** The data of that eth_call for these markets. */
  const ligera = (moolah, quien, ids) => `0x${lector(moolah, quien)}${ids.map(limpio).join('')}`;

  /** The positions with something in them, asked the light way: [{m, participaciones, colateral}]. */
  async function posiciones({ quien, mercados, contratos, pedir }) {
    const w = A.palabras(await pedir([{ data: ligera(contratos.moolah, quien, mercados.map((m) => m.id)) }, 'latest']));
    const usados = [];
    for (let i = 0; i + 2 < w.length; i += 3) usados.push({ m: mercados[(Number(w[i]) - LECTOR) / 32], participaciones: w[i + 1], colateral: w[i + 2] });
    if (w.length % 3 || usados.some((u) => !u.m)) throw Object.assign(new Error('an answer that makes no sense'), { rpc: true });
    return usados;
  }

  /**
   * The loans of `quien` in `mercados` (radar.json's): [{m, colateral, deuda, estado: {precio,
   * usdColateral, usdPrestado, abierta, minimo}}]. It asks about every market at once, so the node
   * learns which address is of interest, but not in which market. `ligero` asks it in one light question,
   * for a slow road, and the long way if the node answers that with an error (one with `rpc`).
   */
  async function leer({ quien, mercados, contratos = LISTA, pedir, ligero = false }) {
    if (!esDireccion(quien)) throw new Error('not a BNB Chain address');
    const k = contratos;
    let usados = null;
    if (ligero) {
      try {
        usados = await posiciones({ quien, mercados, contratos, pedir });
      } catch (e) {
        if (!e.rpc) throw e;
      }
    }
    if (!usados) {
      usados = [];
      const r = await agregado(mercados.map((m) => ({ to: k.moolah, data: A.llamada('position(bytes32,address)', m.id, quien) })), pedir);
      r.forEach((x, i) => {
        if (!x.ok) return;
        const [, prestado, colateral] = A.palabras(x.data);
        if (prestado > 0n || colateral > 0n) usados.push({ m: mercados[i], participaciones: prestado, colateral });
      });
    }
    if (!usados.length) return [];
    const llamadas = [];
    for (const { m } of usados) {
      const params = [m.loan, m.collateral, m.oracle, m.irm, m.casa ? 0n : BigInt(m.lltv)];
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

  global.shieldPrestamos = { MULTICALL, LISTA, esDireccion, agregado, ligera, leer };
})(typeof window !== 'undefined' ? window : globalThis);
