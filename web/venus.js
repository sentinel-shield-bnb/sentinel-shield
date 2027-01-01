// The loans that aren't against a share: on Venus, BNB Chain's other lending market, with BNB, bitcoin or ether behind them.
// What a wallet signs there, and what each thing is called. Reading them is the same as on Lista, with the same questions,
// because the contract that answers them is ours and speaks as Lista's does (contracts/src/VenusAdapter.sol): the one by which
// Shield's vaults pay a loan on Venus too. No network and no page in here; lista.js uses it, and both are tested in Node
// against ethers.
(function (global) {
  'use strict';
  const A = global.shieldAbi;
  /** Ours: the one that answers, and the factory of the vaults of these loans. Their addresses come out of their code, and the
   * agent works them out by itself (agente/src/venus.mjs). */
  const ADAPTADOR = '0x1a312C86a6B325FB0951934B3fEcD3a20221CC7a', FABRICA = '0x9Ef929eb6e644D0771271987884d89c3a7e0553D';
  const COMPTROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384';
  const USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', COBRA = '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8';
  const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
  /** A market here is what backs the loan and what is owed: `guarda` is Venus's contract that keeps the first, and `cobra` the
   * one that is paid. `lltv`: what can be owed of its worth before it is liquidated, until the chain says (`factors`).
   * `precios`: Chainlink's record of its price. */
  const uno = (symbol, id, collateral, guarda, precios) => ({ casa: 'Venus', symbol, id, loan: USDC, loanSymbol: 'USDC', collateral, oracle: COBRA, irm: guarda, lltv: '800000000000000000', decLoan: 18, decCollateral: 18, guarda, cobra: COBRA, precios });
  const MERCADOS = [
    uno('WBNB', '0x75e6f38384da6b571464157367033dbe9926ef818b66070df67af812e6f3e289', WBNB, '0x6bCa74586218dB34cdB402295796b79663d816e9', '0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE'),
    uno('BTCB', '0x847451f97629a3e1920dea3ead225db1fffeb783a0a0c0abb2e3c5a43620a37d', '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', '0x882C173bC7Ff3b7786CA16dfeD3DFFfb9Ee7847B', '0x264990fbd0A4796A3E3d8E37C4d5F87a3aCa5Ebf'),
    uno('ETH', '0xf21af7e77d4f894a19af7ef9626c49776ac999dffb6519a71a6afe5b0b17b5b1', '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', '0xf508fCD89b8bd15579dc79A6827cB4686A3592c8', '0x9ef1B8c0E4F7dc8bF5719Ea496883DC6401d5b2e'),
  ];
  const esSuyo = (m) => !!m && m.casa === 'Venus';
  const de = (id) => MERCADOS.find((m) => m.id === String(id).toLowerCase()) || null;
  /** Less than this isn't worth a loan: what would be left under it, Shield pays whole (agente/src/venus.mjs). */
  const PISO = 5;
  const TODO = (1n << 256n) - 1n;

  // ----- what is signed. Amounts are BigInt, in atomic units
  const tx = (to, f, ...x) => ({ to, data: A.llamada(f, ...x), venus: true });
  const casa = (m) => ({
    nombre: 'Venus', toma: m.guarda, cobra: m.cobra,
    dejar: (_, n) => tx(m.guarda, 'mint(uint256)', n),
    /** Until this is said, what is kept there backs nothing. */
    entrar: () => ({ to: COMPTROLLER, data: '0x' + A.selector('enterMarkets(address[])') + A.palabra(32n) + A.palabra(1n) + A.palabra(m.guarda), venus: true }),
    /** To whoever signs, and to nobody else. */
    pedir: (_, n) => tx(m.cobra, 'borrow(uint256)', n),
    devolver: (_, { n = 0n, partes = 0n }) => tx(m.cobra, 'repayBorrow(uint256)', partes ? TODO : n),
    /** `vales`: all that Venus keeps of it, as it counts it. */
    retirar: (_, n, quien, vales = 0n) => (vales ? tx(m.guarda, 'redeem(uint256)', vales) : tx(m.guarda, 'redeemUnderlying(uint256)', n)),
  });
  /** BNB and its token are the same thing, one for one: lending markets and exchanges want the token. */
  const envolver = (n) => ({ to: WBNB, data: '0x' + A.selector('deposit()'), value: n });
  const desenvolver = (n) => ({ to: WBNB, data: A.llamada('withdraw(uint256)', n) });
  /** Venus answers some of its refusals with a number, and no error: what a node says that one of these would return. */
  const niega = (r) => { const w = r && r.length > 2 ? A.palabras(r) : []; const n = w.length ? w[w.length - 1] : 0n; return n ? Number(n) : 0; };

  // ----- what is asked besides
  /** How much can be borrowed and owed against that, the whole account (Venus judges it together), what Venus keeps of it as
   * it counts it, whether it backs the loans, and what is charged. */
  const preguntas = (m, quien) => [
    { to: ADAPTADOR, data: A.llamada('factors(bytes32)', m.id) }, { to: ADAPTADOR, data: A.llamada('account(address)', quien) }, { to: m.guarda, data: A.llamada('balanceOf(address)', quien) },
    { to: COMPTROLLER, data: A.llamada('checkMembership(address,address)', quien, m.guarda) }, { to: m.cobra, data: A.llamada('borrowRatePerBlock()') },
  ];
  /** A block every 0.45 s. */
  const AL_ANO = 31_536_000 / 0.45;
  /**
   * What those answers mean. `resto`: what the rest of that account adds to this loan, in dollars: what it owes elsewhere less
   * what its other collateral can answer for. 0 for an address that only has this. `pos`: {colateral, deuda} in atomic units,
   * with the price of each in dollars.
   */
  function respuestas(r, { colateral, deuda, precio, prestado }) {
    const w = r.map((x) => (x.ok && x.data.length > 2 ? A.palabras(x.data) : null)), [f, c, v, e, t] = w, n = (x) => Number(x) / 1e18;
    if (!f || !c) return null;
    const lt = n(f[1]), otras = n(c[2]) - n(deuda) * prestado - (n(c[1]) - n(colateral) * precio * lt);
    return { cf: n(f[0]), lltv: f[1], resto: Math.abs(otras) < 0.02 ? 0 : otras, vales: v ? v[0] : 0n, dentro: !!e && e[0] !== 0n, anual: t ? (Math.exp(n(t[0]) * AL_ANO) - 1) * 100 : null };
  }

  /** The week of each price, out of Chainlink's own record on the chain: first how often it writes, and then some of them. */
  const RONDA = 'getRoundData(uint80)';
  async function semana(varias, { puntos = 56, dias = 7, ahora = Date.now() } = {}) {
    const leer = (x) => { const w = x && x.ok && x.data.length >= 2 + 64 * 5 ? A.palabras(x.data) : null; return w && w[3] ? { id: w[0], p: Number(w[1]) / 1e8, t: Number(w[3]) } : null; };
    const ultimas = (await varias(MERCADOS.map((m) => ({ to: m.precios, data: A.llamada('latestRoundData()') })))).map(leer);
    const antes = (await varias(MERCADOS.map((m, i) => ({ to: m.precios, data: A.llamada(RONDA, ultimas[i] ? ultimas[i].id - 2000n : 0n) })))).map(leer);
    const l = MERCADOS.map((m, i) => { const [u, a] = [ultimas[i], antes[i]]; if (!u || !a || u.t <= a.t) return null; const cada = (u.t - a.t) / 2000, n = (dias * 86_400) / cada; return { m, u, ids: Array.from({ length: puntos }, (_, k) => u.id - BigInt(Math.round((n * (puntos - 1 - k)) / (puntos - 1)))) }; }).filter(Boolean);
    const r = (await varias(l.flatMap((x) => x.ids.map((id) => ({ to: x.m.precios, data: A.llamada(RONDA, id) }))))).map(leer), desde = ahora / 1000 - (dias + 1) * 86_400;
    return new Map(l.map((x, i) => [x.m.symbol, r.slice(i * puntos, (i + 1) * puntos).filter((y) => y && y.p > 0 && y.t > desde).map((y) => [y.t * 1000, y.p])]).filter(([, s]) => s.length > 8));
  }

  /** What lista.js's questions go to, for these. Lista's switch and its prices in dollars know them as well. */
  const contratos = (k) => ({ ...k, moolah: ADAPTADOR });
  global.shieldVenus = { ADAPTADOR, FABRICA, COMPTROLLER, MERCADOS, PISO, WBNB, esSuyo, de, casa, envolver, desenvolver, niega, preguntas, respuestas, semana, contratos };
})(typeof window !== 'undefined' ? window : globalThis);
