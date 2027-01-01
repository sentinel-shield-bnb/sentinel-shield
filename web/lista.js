// What the app asks a wallet to sign, and what it reads first: Lista's lending contract, for the loan, and
// Uniswap or PancakeSwap, for buying and selling the shares, whichever gives more. It only builds calls and
// reads answers; how they travel is up to whoever uses it (usar.js). No network and no page in here; tested
// in Node against ethers.
(function (global) {
  'use strict';
  const A = global.shieldAbi;
  const P = '(address,address,address,address,uint256)';
  /**
   * The two exchanges where these shares trade on BNB Chain. PancakeSwap v3 is Uniswap v3's code, so one asks both the
   * same way: a contract that says what would come out, a router that swaps, the pool fees they may use, and the pool
   * that takes each currency to USDT, which is what the shares trade against.
   */
  const CASAS = [
    { nombre: 'Uniswap', precios: '0x78D78E420Da98ad378D7799bE8f4AF69033EB077', router: '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2', comisiones: [500, 100, 3000, 10000], puente: { USDC: 100, BNB: 500 } },
    { nombre: 'PancakeSwap', precios: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997', router: '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4', comisiones: [2500, 500, 100, 10000], puente: { USDC: 100, BNB: 100 } },
  ];
  const DINERO = {
    USDT: { simbolo: 'USDT', token: '0x55d398326f99059fF775485246999027B3197955', decimales: 18 },
    USDC: { simbolo: 'USDC', token: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimales: 18 },
    BNB: { simbolo: 'BNB', token: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', decimales: 18, nativo: true },
  };

  const limpio = (x) => String(x).replace(/^0x/i, '').toLowerCase();
  /** The words of a `bytes`: its length and its content, padded. */
  const octetos = (h) => { const d = limpio(h); return A.palabra(BigInt(d.length / 2)) + d.padEnd(Math.ceil(d.length / 64) * 64, '0'); };
  const params = (m) => [m.loan, m.collateral, m.oracle, m.irm, BigInt(m.lltv)];

  // ----- Lista (Moolah). `m` is a market of radar.json; amounts are BigInt, in atomic units
  const aprobar = (token, quien, n) => ({ to: token, data: A.llamada('approve(address,uint256)', quien, n) });
  const lista = (moolah) => ({
    dejar: (m, n, de) => ({ to: moolah, data: A.llamada(`supplyCollateral(${P},uint256,address,bytes)`, params(m), n, de, 256n) + A.palabra(0n) }),
    pedir: (m, n, de) => ({ to: moolah, data: A.llamada(`borrow(${P},uint256,uint256,address,address)`, params(m), n, 0n, de, de) }),
    /** `partes`: with the debt shares instead of an amount, nothing is left owing. */
    devolver: (m, { n = 0n, partes = 0n }, de) => ({ to: moolah, data: A.llamada(`repay(${P},uint256,uint256,address,bytes)`, params(m), n, partes, de, 288n) + A.palabra(0n) }),
    retirar: (m, n, de) => ({ to: moolah, data: A.llamada(`withdrawCollateral(${P},uint256,address,address)`, params(m), n, de, de) }),
  });

  // ----- the exchanges
  /** token, fee, token, fee, token: the way a swap goes. */
  const camino = (pasos) => '0x' + pasos.map((x) => (typeof x === 'number' ? x.toString(16).padStart(6, '0') : limpio(x))).join('');
  function ruta({ casa, accion, comision, con, vender = false }) {
    const d = DINERO[con].token, u = DINERO.USDT.token;
    const ida = con === 'USDT' ? [u, comision, accion] : [d, casa.puente[con], u, comision, accion];
    return camino(vender ? ida.reverse() : ida);
  }
  /** What to ask an exchange, to know what `n` would give by the way `r`. */
  const cuanto = (casa, r, n) => ({ to: casa.precios, data: '0x' + A.selector('quoteExactInput(bytes,uint256)') + A.palabra(64n) + A.palabra(n) + octetos(r) });
  /** Every way to swap `n`: what to ask, one question each, to compare the answers. */
  const caminos = ({ accion, con, n, vender = false }) => CASAS.flatMap((casa) => casa.comisiones.map((comision) => {
    const r = ruta({ casa, accion, comision, con, vender });
    return { casa, comision, r, ...cuanto(casa, r, n) };
  }));
  /** How far an exchange is from Lista's own price, in %, when `n` buys `sale` shares there: over it when it asks more.
   * `precio` is Lista's, as its contract gives it. Null if one of them gives none. */
  const distancia = ({ n, sale, precio }) => (n > 0n && sale > 0n && precio > 0n ? (Number(n) / Number(sale) / (Number(precio) / 1e36) - 1) * 100 : null);
  /** Of those, the one that gives most: `respuestas` are [{ok, data}], in the same order. Null if none gives anything. */
  function mejor(todos, respuestas) {
    let m = null;
    respuestas.forEach((x, i) => {
      const sale = x.ok ? A.palabras(x.data)[0] ?? 0n : 0n; // the first word is what would come out
      if (sale > 0n && (!m || sale > m.sale)) m = { ...todos[i], sale };
    });
    return m;
  }
  /**
   * Every way to take `n` of any token here into another one, at both exchanges: straight, and through USDT, which is what
   * all of them trade against. `de` and `a` are their addresses; BNB's is that of its token, WBNB.
   */
  function caminosEntre({ de, a, n }) {
    const X = limpio(de), Y = limpio(a), U = limpio(DINERO.USDT.token), dineros = Object.values(DINERO).map((d) => limpio(d.token));
    return CASAS.flatMap((casa) => {
      // the pool that takes a currency to USDT is known, and those of the shares have to be tried
      const tramo = (t) => { const d = Object.keys(casa.puente).find((k) => limpio(DINERO[k].token) === t); return d ? [casa.puente[d]] : casa.comisiones; };
      const directos = dineros.includes(X) || dineros.includes(Y) ? casa.comisiones.map((c) => [X, c, Y]) : [];
      const porUsdt = X === U || Y === U ? [] : tramo(X).flatMap((c) => tramo(Y).map((e) => [X, c, U, e, Y]));
      return [...directos, ...porUsdt].map((p) => { const r = camino(p); return { casa, r, ...cuanto(casa, r, n) }; });
    });
  }
  /**
   * The swap itself, inside a multicall with a deadline: `minimo` or nothing, before `hasta` or not at all. With `nativo`,
   * what comes out is BNB: the exchange keeps its token a moment (address 2, for these routers, is themselves), and hands it
   * over unwrapped.
   */
  function cambiar({ casa, r, n, minimo, quien, hasta, valor = 0n, nativo = false }) {
    const uno = A.selector('exactInput((bytes,address,uint256,uint256))') + A.palabra(32n) + A.palabra(128n) + A.palabra(nativo ? 2n : quien) + A.palabra(n) + A.palabra(nativo ? 0n : minimo) + octetos(r);
    const partes = nativo ? [uno, A.selector('unwrapWETH9(uint256,address)') + A.palabra(minimo) + A.palabra(quien)] : [uno], cuerpos = partes.map(octetos);
    let sitio = 32n * BigInt(partes.length);
    const lugares = cuerpos.map((c) => { const x = A.palabra(sitio); sitio += BigInt(c.length / 2); return x; }).join('');
    return { to: casa.router, value: valor, data: '0x' + A.selector('multicall(uint256,bytes[])') + A.palabra(BigInt(hasta)) + A.palabra(64n) + A.palabra(BigInt(partes.length)) + lugares + cuerpos.join('') };
  }

  /**
   * The gas a transaction is signed with: a third more than what it is worked out to take, at a price a little over the
   * node's. BNB Chain wants all of it to be there beforehand, and gives back what isn't used. Whoever has little left can
   * do with less than that, down to what it takes and no less.
   */
  function gasQueCabe({ precio, gas, hay }) {
    let precioGas = (precio * 11n) / 10n, tope = (gas * 13n) / 10n;
    if (precioGas * tope > hay) precioGas = precio;
    if (precioGas * tope > hay) tope = hay > 0n && precioGas > 0n ? hay / precioGas : 0n;
    if (tope < gas) throw new Error('insufficient funds for gas');
    return { precioGas, gas: tope };
  }

  // ----- reading
  /** An address with the capitals that let a wallet notice a wrong letter (EIP-55). */
  function conMayusculas(a) {
    const s = limpio(a), h = global.shieldKeccak.keccak256(new TextEncoder().encode(s));
    return '0x' + [...s].map((c, i) => (((h[i >> 1] >> (i % 2 ? 0 : 4)) & 15) > 7 ? c.toUpperCase() : c)).join('');
  }
  const saldo = (token, quien) => ({ to: token, data: A.llamada('balanceOf(address)', quien) });
  const permiso = (token, de, a) => ({ to: token, data: A.llamada('allowance(address,address)', de, a) });
  const numero = (x, dec = 18) => Number(x) / 10 ** dec;
  /** Decimal text to atomic units, cut to what the token has: "12.5" -> 12500000000000000000n. Null if it isn't a number. */
  function atomico(t, dec = 18) {
    const m = /^(\d{1,15})(?:[.,](\d*))?$/.exec(String(t).trim());
    return m ? BigInt(m[1]) * 10n ** BigInt(dec) + BigInt(((m[2] || '') + '0'.repeat(dec)).slice(0, dec) || '0') : null;
  }

  /**
   * Lista's markets that an agent can stand behind, the enclave's (agente/src/mesa.mjs): each share's, in USDC. They are also
   * the ones where somebody has put money to lend: of some hundred shares that Lista takes, most have a market and nobody
   * who lends in it.
   */
  const DEFIENDE = {
    '0x2c5ae93255b92d59b25cafc9d735eb4c7f45bf5701b4eb71513aa6f1bb4d1a45': 'Tesla', '0x0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a': 'NVIDIA',
    '0x7a65955ee178e358a5a28b5485be9d58ea6b2f8f3f211f961b8ce8fbf7d9728d': 'Google', '0xb2417cd4f8b62a1a06f43efc0ec7f6c4c6cbe8db65b55717c066b29c96524006': 'Meta',
    '0x9986fc26a854d69991a695fadf6e6f93e49a39ea7d9528c7b12caf7a5da523da': 'S&P 500', '0x3af25f66f76bd1024a1d5165bef8a49c30d7c6ef1a2292821551a3adf998e387': 'Nasdaq 100',
    '0xadaf17b1970910e49b5c0ec75fcea3ecd52e97de4ca90531b41e4c4cbaf60ba1': 'Circle', '0xe52b068bb5b6225de1800b434bdd465246faea79352000acad88bdff312eab95': 'SpaceX',
  };
  const defiende = (m) => !!m && String(m.id).toLowerCase() in DEFIENDE;
  /** What to ask Lista to know how much is left to lend in each, and what it answers, in dollars. Null if it doesn't say. */
  const loQueQueda = (moolah, l) => l.map((m) => ({ to: moolah, data: A.llamada('market(bytes32)', m.id) }));
  const queda = (x) => { const w = x && x.ok && x.data.length > 2 ? A.palabras(x.data) : null; return w ? numero(w[0] > w[2] ? w[0] - w[2] : 0n) : null; };
  /** Under this, in dollars, nobody new can borrow: Lista lends from 15. */
  const POCO = 16;

  /** What Lista lends against, one market per share: the one that an agent can defend, or the one in USDC, which is where
   * the money is. */
  function mercados(radar) {
    const de = new Map();
    for (const m of (radar && radar.markets) || []) {
      if (!['USDC', 'USDT'].includes(m.loanSymbol) || m.decCollateral !== 18 || m.decLoan !== 18) continue;
      const y = de.get(m.symbol);
      if (defiende(y)) continue;
      if (defiende(m)) { de.set(m.symbol, m); continue; }
      if (!y || Number(m.borrowedUsd) > Number(y.borrowedUsd) || (Number(m.borrowedUsd) === Number(y.borrowedUsd) && m.loanSymbol === 'USDC')) de.set(m.symbol, m);
    }
    return [...de.values()].sort((a, b) => Number(b.borrowedUsd) - Number(a.borrowedUsd) || a.symbol.localeCompare(b.symbol));
  }

  /**
   * A loan as it would be with `colateral` shares and `deuda` owed (numbers), at `precio` dollars: how much of its
   * worth is borrowed, the price at which it can be liquidated and how far down that is, in %.
   */
  function cuentas({ colateral, deuda, precio, lltv }) {
    const l = Number(lltv) / 1e18, valor = colateral * precio;
    const limite = colateral > 0 ? deuda / (colateral * l) : 0;
    return { valor, ltv: valor > 0 ? (deuda / valor) * 100 : 0, lltv: l * 100, limite, caida: precio > 0 && deuda > 0 ? Math.max(0, (1 - limite / precio) * 100) : null, maximo: valor * l };
  }

  /** What a wallet's or a contract's error means, in words. */
  function porque(e) {
    const t = String((e && (e.data?.message || e.message)) || e || '');
    if (e && (e.code === 4001 || e.code === 'ACTION_REJECTED') || /user (rejected|denied)|rejected the request/i.test(t)) return 'You cancelled it in your wallet. Nothing happened.';
    if (e && e.code === -32002) return 'Your wallet already has a request open: finish it there.';
    if (/insufficient funds/i.test(t)) return 'There is not enough BNB in the wallet for the gas. A few cents are enough.';
    if (/insufficient collateral|unhealthy/i.test(t)) return 'Lista says no: the shares would be worth too little for that debt.';
    if (/insufficient liquidity/i.test(t)) return 'Lista has not that much to lend against this share right now. Try a smaller amount.';
    if (/remain borrow too low|min ?loan|below min/i.test(t)) return 'Lista does not leave so small a loan: repay all of it, or leave more than its minimum.';
    if (/transfer amount exceeds balance|STF|TRANSFER_FROM_FAILED/i.test(t)) return 'The wallet has less than that.';
    if (/Too little received/i.test(t)) return 'The price moved while you were signing. Nothing was swapped: try again.';
    if (/Transaction too old/i.test(t)) return 'It took too long to be signed. Nothing was swapped: try again.';
    if (/paused|not enabled|market.*(closed|disabled)/i.test(t)) return 'Lista has this share switched off right now.';
    const m = /execution reverted:? ?"?([^"\n]{3,120})/i.exec(t);
    return m ? `The contract says no: ${m[1].trim()}.` : t.slice(0, 200) || 'It did not work, and nobody says why.';
  }

  global.shieldLista = { CASAS, DINERO, params, aprobar, lista, ruta, cuanto, caminos, caminosEntre, distancia, mejor, cambiar, gasQueCabe, conMayusculas, saldo, permiso, numero, atomico, mercados, DEFIENDE, defiende, loQueQueda, queda, POCO, cuentas, porque };
})(typeof window !== 'undefined' ? window : globalThis);
