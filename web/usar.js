// «Yours»: the whole way in one page, with the visitor's own wallet or with a practice one. Buy a tokenized
// share where it is cheapest, borrow against it on Lista, put Shield behind the loan, and all the way back.
// Each transaction is written here (lista.js), tried on the chain first and signed in the visitor's wallet:
// this site's server takes no part in it, and never learns the address.
//
// With money of ours (prestado.js), the account that borrows is a contract's, and the visitor's wallet only drives it:
// `E.cadena.modo` says then what changes in each part.
(function () {
  'use strict';
  const A = window.shieldAbi, L = window.shieldLista, P = window.shieldPrestamos;
  const $ = (id) => document.getElementById(id);
  const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
  const NUESTRO = '0xFcC4343f766Af57a157BCe775631eaC1736a3b38';
  const BSC = '0x38';
  const PARAMS = '(address,address,address,address,uint256)';
  const NOMBRES = {
    AAPL: 'Apple', AMD: 'AMD', AMZN: 'Amazon', ARM: 'Arm', AVGO: 'Broadcom', BABA: 'Alibaba', COIN: 'Coinbase', CRCL: 'Circle', GLD: 'Gold fund', GME: 'GameStop', GOOGL: 'Google', HOOD: 'Robinhood', IBM: 'IBM', INTC: 'Intel', JPM: 'JPMorgan',
    LLY: 'Eli Lilly', META: 'Meta', MSFT: 'Microsoft', MSTR: 'Strategy', MU: 'Micron', NFLX: 'Netflix', NVDA: 'NVIDIA', ORCL: 'Oracle', PLTR: 'Palantir', QQQ: 'Nasdaq 100', SPCX: 'SpaceX', SPY: 'S&P 500', TSLA: 'Tesla', TSM: 'TSMC',
  };
  const PRIMERAS = ['TSLAB', 'NVDAB', 'AAPLB', 'GOOGLB', 'QQQB', 'SPYB'];
  /** Shield's usual rules: a 10 % fall assumed, trigger 5 and target 10 points below the limit. */
  const REGLAS = { caida: 0.1, disparo: 0.05, objetivo: 0.1 };
  /** How much of the shares' worth is suggested to borrow: with practice money, closer to the edge. */
  const PROPONE = { true: 0.5, false: 0.65 };
  /** BNB that a wallet should keep for the gas of what comes after. */
  const GAS = 5n * 10n ** 14n;
  const ESPERA = 180_000;

  function el(tag, attrs, ...hijos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) e.setAttribute(k, v);
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) e.append(h instanceof Node ? h : String(h));
    return e;
  }
  const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const num = (x) => L.numero(x);
  const dos = (x) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const usd = (x) => '$' + dos(x);
  const cto = (x) => x.toLocaleString('en-US', { maximumFractionDigits: x >= 100 ? 1 : x >= 1 ? 3 : 5 });
  /** Down, never up: for amounts that are typed into a field and must not go over what there is. */
  const abajo = (x, d) => (Math.floor(x * 10 ** d + 1e-9) / 10 ** d).toString();
  const corta = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const enlace = (href, t) => el('a', { href, target: '_blank', rel: 'noopener' }, t);
  const guardar = (v) => { try { v ? localStorage.setItem('shield.cartera', v) : localStorage.removeItem('shield.cartera'); } catch (e) { /* private browsing */ } };
  const guardada = () => { try { return localStorage.getItem('shield.cartera'); } catch (e) { return null; } };

  /** The agent of whoever opened this wallet, if they have one in Shield's enclave (privado.js). */
  const privado = () => (E.cadena && E.cadena.propia && window.shieldPrivado && window.shieldPrivado.hay() ? window.shieldPrivado : null);
  const E = { cadena: null, m: null, de: null, mercados: [], prestamos: [], radar: null, series: new Map(), pestana: '', ocupado: false, comprar: true };
  const ciudad = window.shieldCiudad({ lienzo: $('ciudad'), raya: $('r-limite'), quieta: true });
  const nombre = (m = E.m) => NOMBRES[m.symbol.replace(/B$/, '')] || m.symbol.replace(/B$/, '');
  /** The same inside a sentence: «if NVIDIA falls», «if the S&P 500 falls». */
  const enFrase = (m) => nombre(m).replace(/^(?=Nasdaq|S&P|Gold)/, 'the ');
  /** What a token stands for. */
  const respaldo = (m = E.m) => (/^(QQQ|SPY|GLD)/.test(m.symbol) ? `shares of ${m.symbol.startsWith('SPY') ? 'an' : 'a'} ${nombre(m).replace(/ fund$/, '').replace('Gold', 'gold')} fund` : `${nombre(m)} shares`);

  // ----- BNB Chain, with the visitor's wallet to sign
  /** Another road to it, for whoever doesn't want its nodes to see where they are (privado.js). While it is on there is
   * no other: what can't go by it doesn't go. */
  let via = null;
  async function rpc(metodo, params) {
    if (via) {
      const r = await via(metodo, params);
      if (r.error) throw Object.assign(new Error(r.error.message), { suyo: /revert/i.test(r.error.message), data: r.error.data });
      return r.result;
    }
    let ultimo;
    for (const url of RPCS) {
      try {
        const j = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: metodo, params }) })).json();
        if (!j.error) return j.result;
        ultimo = Object.assign(new Error(j.error.message), { suyo: /revert/i.test(j.error.message), data: j.error.data });
        if (ultimo.suyo) break; // the contract's answer, that no other node will change
      } catch (e) { ultimo = e; }
    }
    throw ultimo;
  }
  const hex = (x) => '0x' + BigInt(x).toString(16);
  const enBnb = (quien, w = null) => ({
    real: true, quien, contratos: P.LISTA,
    varias: (ll) => P.agregado(ll, (params) => rpc('eth_call', params)),
    probar: ({ to, data, value = 0n }) => rpc('eth_call', [{ from: quien, to, data, value: hex(value) }, 'latest']),
    async enviar({ to, data = '0x', value = 0n }) {
      if (w.clave) return firmarAqui(quien, w.clave, { to, data, value });
      if ((await w.p.request({ method: 'eth_chainId' })) !== BSC) await irABnb(w.p);
      return w.p.request({ method: 'eth_sendTransaction', params: [{ from: quien, to, data, value: hex(value) }] });
    },
    async esperar(hash) {
      for (const t0 = Date.now(); Date.now() - t0 < ESPERA; await pausa(1200)) {
        const r = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null);
        if (r && r.status === '0x1') return;
        if (r) throw new Error('BNB Chain took it, and the contract refused it. Nothing changed but the gas.');
      }
      throw new Error("BNB Chain hasn't taken it yet. Look at it in your wallet, and reload this page when it's done.");
    },
  });
  /** With a wallet that a passkey opened, the page itself signs, and sends it through a public node. */
  async function firmarAqui(quien, clave, { to, data, value }) {
    const [nonce, precio, gas] = await Promise.all([rpc('eth_getTransactionCount', [quien, 'pending']), rpc('eth_gasPrice', []), rpc('eth_estimateGas', [{ from: quien, to, data, value: hex(value) }])]);
    const { cruda, hash } = window.shieldEvm.firmar({ clave, cadena: 56, nonce: BigInt(nonce), precioGas: (BigInt(precio) * 11n) / 10n, gas: (BigInt(gas) * 13n) / 10n, a: to, valor: value, datos: data });
    // if one node took it and its answer got lost, the other one says that it knows it already
    await rpc('eth_sendRawTransaction', [cruda]).catch((e) => { if (!/already known|known transaction|already exists/i.test(e.message)) throw e; });
    return hash;
  }
  async function irABnb(p) {
    try {
      await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: BSC }] });
    } catch (e) {
      if (e.code !== 4902 && !/unrecognized|add/i.test(e.message || '')) throw e;
      await p.request({ method: 'wallet_addEthereumChain', params: [{ chainId: BSC, chainName: 'BNB Smart Chain', nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 }, rpcUrls: [RPCS[0]], blockExplorerUrls: ['https://bscscan.com'] }] });
    }
  }

  // ----- the copy of BNB Chain, with a practice wallet (mundo.js)
  const cargadas = new Map();
  /** One of the site's scripts, when it is needed. */
  const guion = (src) => { if (!cargadas.has(src)) cargadas.set(src, traer(src).catch((e) => { cargadas.delete(src); throw e; })); return cargadas.get(src); };
  const traer = (src) => new Promise((ok, mal) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => mal(new Error('A part of this page did not load. Look at your connection and try again.')); document.head.append(s); });
  async function deEnsayo(precio) {
    await guion('evm.js');
    const base = await (await fetch('mundo.json')).json(), D = base.direcciones;
    const w = await window.shieldMundo.crear(base, { acciones: 0, precio });
    await w.fijar(precio);
    await w.dar(1000);
    return {
      real: false, quien: w.quien.tu, mundo: w, contratos: { moolah: D.moolah, marketSwitch: D.irm, priceOracle: D.irm },
      mercado: { symbol: 'NVDAB', loanSymbol: 'USDC', id: base.mercado, loan: D.usdc, collateral: D.nvdab, oracle: D.oraculo, irm: D.irm, lltv: base.lltv, decLoan: 18, decCollateral: 18 },
      varias: async (ll) => { const out = []; for (const x of ll) { const r = await w.leer(x.to, x.data); out.push({ ok: r.ok, data: r.datos || '0x' }); } return out; },
      probar: async ({ to, data }) => { const r = await w.leer(to, data); if (!r.ok) throw new Error('execution reverted: ' + r.error); },
      enviar: async ({ to, data }) => (await w.firmar(to, data)).hash,
      esperar: () => pausa(quieto ? 0 : 350),
    };
  }

  // ----- what the chain says of this wallet and the chosen share
  async function leer() {
    const { cadena: k, m } = E;
    if (!k || !m) return;
    const q = k.quien, c = k.contratos, p = L.params(m);
    const r = (await k.varias([
      L.saldo(m.collateral, q), L.saldo(L.DINERO.USDC.token, q), L.saldo(L.DINERO.USDT.token, q), { to: P.MULTICALL, data: A.llamada('getEthBalance(address)', q) },
      { to: c.moolah, data: A.llamada('position(bytes32,address)', m.id, q) }, { to: c.moolah, data: A.llamada('market(bytes32)', m.id) },
      { to: c.moolah, data: A.llamada(`getPrice(${PARAMS})`, p) }, { to: c.moolah, data: A.llamada(`minLoan(${PARAMS})`, p) },
      { to: c.marketSwitch, data: A.llamada('isEnabled(address)', m.collateral) }, { to: c.priceOracle, data: A.llamada('peek(address)', m.loan) },
    ])).map((x) => (x.ok && x.data.length > 2 ? A.palabras(x.data) : null));
    const [acciones, usdc, usdt, bnb, pos, mk, gp, ml, on, pl] = r;
    if (!pos || !mk || !gp) throw new Error("Lista's contract does not answer about this share right now.");
    const i = await k.varias([{ to: m.irm, data: A.llamada(`borrowRateView(${PARAMS},(uint128,uint128,uint128,uint128,uint128,uint128))`, p, mk) }]);
    if (E.cadena !== k || E.m !== m) return; // the visitor has moved on
    const tasa = i[0].ok && i[0].data.length > 2 ? num(A.palabras(i[0].data)[0]) : null;
    const deudaRaw = pos[1] ? A.deudaDe(pos[1], mk[2], mk[3]) : 0n;
    const enPrestado = Number(gp[0]) / 1e36, prestado = pl ? Number(pl[0]) / 1e8 : 1;
    E.de = {
      dinero: { USDC: usdc ? usdc[0] : 0n, USDT: usdt ? usdt[0] : 0n, BNB: bnb ? bnb[0] : 0n },
      accionesRaw: acciones ? acciones[0] : 0n, acciones: num(acciones ? acciones[0] : 0n),
      partes: pos[1], colateralRaw: pos[2], colateral: num(pos[2]), deudaRaw, deuda: num(deudaRaw),
      // the price in what is borrowed, that Lista goes by, and in dollars
      enPrestado, precio: enPrestado * prestado, prestado, minimo: num(ml ? ml[0] : 0n), hay: num(mk[0] > mk[2] ? mk[0] - mk[2] : 0n),
      abierta: on ? on[0] !== 0n : true, anual: tasa == null ? null : (Math.exp(tasa * 31_536_000) - 1) * 100,
    };
    pintar();
  }
  /** The loan as it stands, or with some shares and some debt more. */
  const cuentas = (acciones = 0, deuda = 0) => L.cuentas({ colateral: E.de.colateral + acciones, deuda: (E.de.deuda + deuda) * E.de.prestado, precio: E.de.precio, lltv: E.m.lltv });

  // ----- the card
  const usables = () => E.cadena && !E.cadena.mira;
  function pintar() {
    const d = E.de, m = E.m, c = cuentas(), k = E.cadena;
    $('precio').textContent = usd(d.precio);
    $('s-acciones').textContent = cto((k.mira ? 0 : d.acciones) + d.colateral);
    $('f-dolares').hidden = !!k.mira;
    $('s-dolares').textContent = usd(num(d.dinero.USDT) + num(d.dinero.USDC));
    $('s-deuda').textContent = usd(d.deuda * d.prestado);
    const V = privado(), oculto = k.mundo ? k.mundo.reserva : V ? V.oculto() : 0;
    $('f-oculto').hidden = !(V || (k.mundo && k.mundo.w.inicial > 0n));
    $('s-oculto').textContent = usd(oculto);
    const nuestra = k.real && k.quien.toLowerCase() === NUESTRO.toLowerCase() && m.symbol === 'NVDAB';
    const defendida = nuestra || (k.mundo && k.mundo.w.inicial > 0n) || (k.modo && k.modo.defendida()) || (V && V.defendida());
    $('t-comprar').classList.toggle('hecha', d.acciones + d.colateral > 0);
    $('t-pedir').classList.toggle('hecha', d.deuda > 0);
    $('t-defender').classList.toggle('hecha', !!defendida && d.deuda > 0);
    $('t-cerrar').disabled = !(d.deuda || d.colateral || d.acciones || k.modo);
    if (k.propia) pintarMia();
    // the public record
    $('v-donde').replaceChildren(...(k.real ? ['BNB Chain, ', enlace(`https://bscscan.com/address/${k.quien}#tokentxns`, corta(k.quien))] : [`The copy in this page, ${corta(k.quien)}`]));
    // a wallet that only NEAR Intents has paid has no past to look at
    $('f-quien').hidden = !(V && V.anonima());
    if (!$('f-quien').hidden && !$('v-quien').hasChildNodes()) $('v-quien').append(tachado('NEAR Intents paid it'));
    $('v-prestamo').textContent = d.deuda ? `${dos(d.deuda)} ${m.loanSymbol} on ${cto(d.colateral)} ${m.symbol}` : d.colateral ? `Nothing owed, ${cto(d.colateral)} ${m.symbol} locked` : 'None yet';
    $('v-limite').textContent = d.deuda ? `Below ${usd(c.limite)}, now ${usd(d.precio)}` : 'Nothing to take';
    if (defendida && d.deuda) $('v-detras').replaceChildren(tachado('a reserve in NEAR Intents'));
    else $('v-detras').textContent = 'Nothing';
    $('f-cuando').hidden = $('moraleja').hidden = !(defendida && d.deuda);
    if (!$('f-cuando').hidden && !$('v-cuando').hasChildNodes()) $('v-cuando').append(tachado('some points under it'));
    pintarPanel();
    dibujar();
  }
  const tachado = (t) => el('span', { class: 'tachado', role: 'img', 'aria-label': 'Hidden' }, t);
  function dibujar() {
    if (!E.m) return;
    const d = E.de, s = E.series.get(E.m.symbol);
    const mas = E.pestana === 'pedir' && usables() && d ? pedido() : null;
    const c = d && (mas ? cuentas(mas.acciones, mas.deuda) : cuentas());
    ciudad({ precios: s || [], ahora: d ? d.precio : null, limite: c && c.limite ? c.limite : null });
    $('t-precio').textContent = `${E.m.symbol} ${d ? dos(d.precio) : ''}`;
  }

  const PANELES = { comprar: pintarCompra, pedir: pintarPedido, defender: pintarDefensa, cerrar: pintarCierre };
  function abrir(p, foco = false) {
    E.pestana = p;
    for (const x of Object.keys(PANELES)) {
      $('p-' + x).hidden = x !== p;
      $('t-' + x).setAttribute('aria-selected', x === p);
      $('t-' + x).tabIndex = x === p ? 0 : -1;
    }
    if (foco) $('t-' + p).focus();
    fallo('');
    if (E.de) { pintarPanel(); dibujar(); }
  }
  const pintarPanel = () => E.de && PANELES[E.pestana] && PANELES[E.pestana]();
  function fallo(t) { $('fallo').textContent = t; $('fallo').hidden = !t; }
  /** What a field says, in atomic units; null if it isn't an amount. */
  const campo = (id) => { const x = L.atomico($(id).value.replace(/,(?=\d{3}\b)/g, '')); return x && x > 0n ? x : null; };

  // ----- buying and selling
  /** What `n` would give at the exchange that gives most. */
  async function cotizar({ con, n, vender = false, casa = null }) {
    if (!E.cadena.real) {
      // the copy has no exchange: this page plays it, at the oracle's price and with Uniswap's fee for these shares
      const p = BigInt(Math.round(E.de.precio * 1e8));
      const sale = ((vender ? (n * p) / 10n ** 8n : (n * 10n ** 8n) / p) * 9995n) / 10_000n;
      return { casa: null, sale };
    }
    const todos = L.caminos({ accion: E.m.collateral, con, n, vender }).filter((x) => !casa || x.casa === casa);
    return L.mejor(todos, await E.cadena.varias(todos));
  }
  const moneda = () => (E.cadena.real && !E.cadena.modo ? $('moneda').querySelector(':checked').value : 'USDC');
  /** Pays with what there is, until the visitor says otherwise. */
  function conLoQueHay() {
    const d = E.de.dinero, hay = ['USDT', 'USDC'].find((x) => num(d[x]) >= 1);
    if (!E.cadena.real || E.cadena.modo || E.pagaCon || !hay || num(d[moneda()]) >= 1) return;
    $('moneda').querySelector(`[value=${hay}]`).checked = true;
    // a wallet made here has been filled to buy with it, and another one may have a lot more
    if (E.cadena.propia || num(d[hay]) < Number($('pago').value)) $('pago').value = abajo(num(d[hay]), 2);
  }
  let turno = 0;
  /** Asks again a moment after the last key, and forgets the answers that come late. */
  function alEscribir(que) {
    const t = ++turno;
    setTimeout(() => { if (t === turno) que(() => t === turno).catch((e) => t === turno && fallo(L.porque(e))); }, 350);
  }

  function pintarCompra() {
    const k = E.cadena;
    $('moneda').hidden = !k.real || !!k.modo;
    if (!E.comprar && k.real && !k.modo) {
      for (const h of $('p-comprar').children) h.hidden = h.id !== 'comprar-aviso';
      $('comprar-aviso').replaceChildren(`Buying from here is closed right now. Get ${E.m.symbol} on Uniswap or PancakeSwap, on BNB Chain, and come back to borrow against it.`);
      return;
    }
    conLoQueHay();
    $('comprar-aviso').replaceChildren(...(k.modo ? k.modo.aviso() : k.real
      ? [`${E.m.symbol} is a bStock, a token backed by real ${respaldo()}. You buy it from Uniswap or PancakeSwap, not from us. `, `Its issuer doesn't offer it in some countries, among them the United States, the European Union, the United Kingdom, Australia and Japan, and it can freeze the tokens. `, enlace('https://www.binance.com/en/learn/bstocks', 'Read its terms'), ' before you buy.']
      : ["The copy has no exchange, so this page plays it, at NVIDIA's last price on Lista. The rest is real code."]));
    alEscribir(preciar);
  }
  async function preciar(sigue) {
    const k = E.cadena, con = moneda(), n = campo('pago'), tengo = E.de.dinero[con] - (k.modo ? k.modo.queda : 0n), t = $('comprar-t'), b = $('b-comprar');
    b.textContent = `Buy ${nombre()}`;
    b.disabled = true;
    if (!n) { t.textContent = 'Write how much to spend.'; return; }
    if (k.modo && (n > tengo || E.de.deuda)) { t.textContent = E.de.deuda ? 'What you borrow stays there, to pay it back. Shares are bought before borrowing.' : `There are ${dos(num(tengo))} USDC to spend.`; return; }
    const c = await (k.modo ? k.modo.cotizar(n) : cotizar({ con, n }));
    if (!sigue()) return;
    if (!c) { t.textContent = `Nobody sells ${E.m.symbol} for that much on Uniswap or PancakeSwap right now.`; return; }
    const sale = num(c.sale), gastado = con === 'BNB' ? null : num(n);
    const cada = gastado ? ` at ${usd(gastado / sale)} each` : '';
    const caro = gastado && gastado / sale / E.de.precio - 1 > 0.02;
    t.replaceChildren('About ', el('b', {}, `${cto(sale)} shares`), `${cada}${c.casa ? `, from ${c.casa.nombre}` : ''}. `, caro ? el('span', { class: 'alta' }, `That is ${((gastado / sale / E.de.precio - 1) * 100).toFixed(1)}% over Lista's price. `) : '', `You have ${con === 'BNB' ? cto(num(tengo)) : dos(num(tengo))} ${con}.`);
    const deje = k.real && !k.modo && n <= tengo && E.de.dinero.BNB - (con === 'BNB' ? n : 0n) < GAS;
    if (deje) t.append(el('span', { class: 'alta' }, ' Keep a little BNB in the wallet for the gas. A few cents are enough.'));
    b.disabled = E.ocupado || n > tengo;
  }
  const permitir = async (token, casa, n, texto) => {
    const [r] = await E.cadena.varias([L.permiso(token, E.cadena.quien, casa)]);
    return r.ok && A.palabras(r.data)[0] >= n ? [] : [{ t: texto, tx: () => L.aprobar(token, casa, n) }];
  };
  /** The steps of a swap: letting the exchange take the money, and the swap at a price asked again just before. */
  async function pasosDeCambio({ con, n, vender }) {
    const c = await cotizar({ con, n, vender }), m = E.m, k = E.cadena;
    if (!c) throw new Error('Nobody swaps that much right now.');
    const D = L.DINERO[con], entra = vender ? m.collateral : D.token, sale = vender ? D.token : m.collateral;
    const que = vender ? `${cto(num(n))} shares` : `${con === 'BNB' ? cto(num(n)) : dos(num(n))} ${con}`;
    if (!c.casa) return [{ t: `Swap ${que}`, propio: async () => (await k.mundo.cambiar({ vende: entra, compra: sale, n, sale: c.sale })).hash }];
    const antes = entra === D.token && D.nativo ? [] : await permitir(entra, c.casa.router, n, `Let ${c.casa.nombre} take ${que}`);
    return [...antes, {
      t: `Swap them for ${vender ? con : `${nombre()} shares`}`,
      tx: async () => {
        const x = await cotizar({ con, n, vender, casa: c.casa });
        if (!x) throw new Error('Too little received');
        return L.cambiar({ casa: x.casa, r: x.r, n, minimo: (x.sale * 995n) / 1000n, quien: k.quien, hasta: Math.floor(Date.now() / 1000) + 600, valor: !vender && D.nativo ? n : 0n });
      },
    }];
  }

  // ----- borrowing
  /** What the form asks for: shares and debt to add. */
  function pedido() {
    const a = campo('dejo'), p = campo('pido');
    return { accionesRaw: a || 0n, acciones: a ? num(a) : 0, deudaRaw: p || 0n, deuda: p ? num(p) : 0 };
  }
  let tocado = false;
  function pintarPedido() {
    const d = E.de;
    if (!tocado) { $('dejo').value = d.acciones ? abajo(d.acciones, 6) : ''; }
    $('pido-u').textContent = E.m.loanSymbol;
    limites(!tocado);
  }
  /** How much can be borrowed with those shares, and what would come of it. */
  function limites(propon = false) {
    const d = E.de, t = $('pedir-t'), b = $('b-pedir'), r = $('pido-r');
    const { acciones } = pedido();
    const con = cuentas(acciones), tope = Math.min((con.maximo * 0.995) / d.prestado - d.deuda, d.hay), min = d.deuda ? 0 : d.minimo;
    const cabe = tope >= min && tope > 0;
    r.disabled = $('pido').disabled = !cabe;
    r.min = min.toFixed(2); r.max = Math.max(min, tope).toFixed(2); r.step = '0.01';
    if (propon) $('pido').value = cabe ? abajo(Math.max(min + 0.01, Math.min(tope, (con.valor * (E.cadena.modo ? E.cadena.modo.propone : privado() ? privado().propone(E.m) : PROPONE[E.cadena.real])) / d.prestado - d.deuda)), 2) : '';
    const { deuda } = pedido(), nuevo = cuentas(acciones, deuda);
    r.value = deuda;
    r.style.setProperty('--lleno', `${Math.max(0, Math.min(100, ((deuda - min) / Math.max(0.01, tope - min)) * 100))}%`);
    b.textContent = deuda ? `Borrow ${dos(deuda)} ${E.m.loanSymbol}` : acciones ? `Lock ${cto(acciones)} shares more` : 'Borrow';
    b.disabled = E.ocupado || !(deuda || (acciones && d.deuda)) || !d.abierta || (!!deuda && (deuda > tope + 0.005 || d.deuda + deuda < d.minimo)) || acciones > d.acciones + 1e-9;
    if (!d.abierta) t.textContent = `Lista has ${enFrase()} switched off right now, so nobody can borrow against it.`;
    else if (!d.acciones && !d.colateral) t.textContent = `You have no ${nombre()} shares yet. Buy some first.`;
    else if (acciones > d.acciones + 1e-9) t.textContent = `You have ${cto(d.acciones)} shares.`;
    else if (!cabe) t.textContent = d.hay < d.minimo ? `Lista has nothing left to lend against ${enFrase()} right now.` : d.deuda ? "That's all these shares can take." : `Lista lends from ${dos(d.minimo)} ${E.m.loanSymbol}, and lets you borrow up to ${con.lltv.toFixed(0)}% of what the shares are worth. You need about ${usd((d.minimo * d.prestado) / (con.lltv / 100))} of them, and these are ${usd(con.valor)}.`;
    else if (deuda && d.deuda + deuda < d.minimo) t.textContent = `Lista lends from ${dos(d.minimo)} ${E.m.loanSymbol}.`;
    else if (!nuevo.limite) t.textContent = `Up to ${dos(tope)} ${E.m.loanSymbol}.`;
    else t.replaceChildren('They can take your shares if ', enFrase(), ' falls ', el('b', { class: nuevo.caida < 10 ? 'alta' : null }, `${nuevo.caida.toFixed(1)}%`), `, to ${usd(nuevo.limite)}. Everyone will see that price.${d.anual == null ? '' : ` Lista charges ${d.anual.toFixed(1)}% a year today.`}`);
    dibujar();
  }

  // ----- paying back and leaving
  function pintarCierre() {
    const d = E.de, m = E.m, u = m.loanSymbol, tengo = num(d.dinero[u] || 0n), modo = E.cadena.modo;
    $('f-acabar').hidden = !modo;
    // with an agent, the way back is as quiet as the way in
    $('c-fuera').hidden = !(privado() && !d.deuda && !d.colateral && !d.acciones && num(d.dinero.USDC) + num(d.dinero.USDT) >= 1);
    if (modo) { $('f-devolver').hidden = $('f-retirar').hidden = $('f-vender').hidden = true; return modo.cierre(); }
    $('f-devolver').hidden = !d.deuda;
    $('f-retirar').hidden = !d.colateral || !!d.deuda;
    $('f-vender').hidden = !d.acciones || !(E.comprar || !E.cadena.real);
    if (d.deuda) {
      if (!tocado) $('devuelvo').value = arriba(d.deuda);
      const n = campo('devuelvo'), todo = n && num(n) >= d.deuda - 0.005, queda = d.deuda - (n ? num(n) : 0);
      const mal = !n ? 'Write how much.' : !todo && queda < d.minimo ? `Lista doesn't keep loans under ${dos(d.minimo)} ${u}: pay all of it back, or at most ${dos(Math.max(0, d.deuda - d.minimo))}.` : (todo ? d.deuda : num(n)) > tengo ? `You have ${dos(tengo)} ${u}, so ${dos((todo ? d.deuda : num(n)) - tengo)} are missing.` : '';
      $('devolver-t').textContent = mal || (todo ? 'All of it, with the interest up to that moment. Then you can take your shares out.' : `You would still owe ${dos(queda)} ${u}.`);
      $('b-devolver').textContent = n ? `Pay back ${dos(todo ? d.deuda : num(n))} ${u}` : 'Pay back';
      $('b-devolver').disabled = E.ocupado || !!mal;
    }
    $('retirar-t').textContent = `You owe nothing. ${cto(d.colateral)} ${m.symbol} are waiting at Lista.`;
    $('b-retirar').disabled = E.ocupado;
    if (!$('f-vender').hidden) {
      if (!tocado) $('vendo').value = abajo(d.acciones, 6);
      alEscribir(tasar);
    }
  }
  const arriba = (x) => (Math.ceil(x * 100 - 1e-9) / 100).toFixed(2);
  const enVenta = () => { const n = campo('vendo'); return n && num(n) >= E.de.acciones - 1e-6 ? E.de.accionesRaw : n; };
  const porVender = () => (E.cadena.real && !privado() ? 'USDT' : 'USDC');
  async function tasar(sigue) {
    const n = enVenta(), t = $('vender-t'), b = $('b-vender');
    b.disabled = true;
    if (!n) { t.textContent = 'Write how many shares.'; return; }
    const c = await cotizar({ con: porVender(), n, vender: true });
    if (!sigue()) return;
    t.textContent = c ? `About ${dos(num(c.sale))} ${porVender()}${c.casa ? `, from ${c.casa.nombre}` : ''}.` : 'Nobody buys them on Uniswap or PancakeSwap right now.';
    b.disabled = E.ocupado || !c || n > E.de.accionesRaw;
  }

  // ----- signing
  /** Some transactions, one after another, and how each goes. Each one is tried on the chain before it is signed. */
  async function firmar(pasos, despues) {
    if (E.ocupado) return;
    E.ocupado = true;
    fallo('');
    const li = pasos.map(({ t }) => el('li', {}, el('strong', {}, t), el('span')));
    $('firmas').replaceChildren(...li);
    pintarPanel();
    let i = 0;
    try {
      for (; i < pasos.length; i++) {
        const p = pasos[i], dice = (...x) => li[i].lastChild.replaceChildren(...x);
        li[i].className = 'ahora';
        let hash;
        if (p.propio) hash = await p.propio();
        else {
          dice('Trying it on the chain');
          const tx = await probada(p.tx, i > 0);
          dice(E.cadena.real ? 'Sign it in your wallet' : '');
          hash = await E.cadena.enviar(tx);
          dice('Waiting for BNB Chain');
          await E.cadena.esperar(hash);
        }
        li[i].className = 'si';
        dice(E.cadena.real ? enlace(`https://bscscan.com/tx/${hash}`, 'Done') : 'Done');
      }
      tocado = false;
      await leer();
      if (despues) despues();
    } catch (e) {
      if (li[i]) { li[i].className = ''; li[i].lastChild.replaceChildren(); }
      fallo(L.porque(e));
    } finally {
      E.ocupado = false;
      pintarPanel();
    }
  }
  /** The node that answers may not have seen the step before yet: it is asked again for a few seconds. */
  async function probada(hacer, hayAntes) {
    for (let v = 0; ; v++) {
      const tx = await hacer();
      try { await E.cadena.probar(tx); return tx; } catch (e) { if (!hayAntes || v >= 5) throw e; await pausa(1500); }
    }
  }

  const q = () => L.lista(E.cadena.contratos.moolah);
  $('p-comprar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = campo('pago');
    if (!n || E.ocupado) return;
    try { await firmar(E.cadena.modo ? E.cadena.modo.comprar(n) : await pasosDeCambio({ con: moneda(), n, vender: false }), () => abrir('pedir')); } catch (x) { fallo(L.porque(x)); }
  });
  $('p-pedir').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (E.ocupado) return;
    const m = E.m, yo = E.cadena.quien, x = pedido();
    const n = x.acciones >= E.de.acciones - 1e-6 ? E.de.accionesRaw : x.accionesRaw;
    try {
      if (E.cadena.modo) return await firmar(E.cadena.modo.pedir(n, x.deudaRaw), () => abrir('defender'));
      const pasos = [];
      if (n) pasos.push(...await permitir(m.collateral, E.cadena.contratos.moolah, n, `Let Lista take ${cto(num(n))} shares`), { t: 'Lock them at Lista', tx: () => q().dejar(m, n, yo) });
      if (x.deudaRaw) pasos.push({ t: `Borrow ${dos(x.deuda)} ${m.loanSymbol}`, tx: () => q().pedir(m, x.deudaRaw, yo) });
      await firmar(pasos, () => abrir('defender'));
    } catch (y) { fallo(L.porque(y)); }
  });
  $('f-devolver').addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = E.de, m = E.m, n = campo('devuelvo'), todo = n && num(n) >= d.deuda - 0.005;
    if (!n || E.ocupado) return;
    // what is owed grows with every block: a little more is let go, and only what is owed is taken
    const deja = todo ? (d.deudaRaw * 1001n) / 1000n : n;
    try {
      await firmar([...await permitir(m.loan, E.cadena.contratos.moolah, deja, `Let Lista take ${dos(num(deja))} ${m.loanSymbol}`),
        { t: todo ? 'Pay all of it back' : `Pay back ${dos(num(n))} ${m.loanSymbol}`, tx: () => q().devolver(m, todo ? { partes: d.partes } : { n }, E.cadena.quien) }]);
    } catch (x) { fallo(L.porque(x)); }
  });
  $('f-retirar').addEventListener('submit', (e) => { e.preventDefault(); const n = E.de.colateralRaw; firmar([{ t: `Take ${cto(num(n))} shares out`, tx: () => q().retirar(E.m, n, E.cadena.quien) }]); });
  $('f-vender').addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = enVenta();
    if (!n || E.ocupado) return;
    try { await firmar(await pasosDeCambio({ con: porVender(), n, vender: true })); } catch (x) { fallo(L.porque(x)); }
  });

  // ----- defending
  function pintarDefensa() {
    const caja = $('p-defender'), d = E.de, k = E.cadena, m = E.m;
    if (k.modo) return k.modo.defensa(caja);
    if (!k.real) return pintarEnsayo(caja);
    if (privado()) return privado().defensa(caja);
    if (!d.deuda) { caja.replaceChildren(el('p', { class: 'pista' }, k.mira ? `${corta(k.quien)} owes nothing against ${enFrase()} on Lista.` : 'There is nothing to defend yet. Borrow first.')); return; }
    const c = cuentas(), l = Number(m.lltv) / 1e18;
    if (k.quien.toLowerCase() === NUESTRO.toLowerCase() && m.symbol === 'NVDAB') {
      caja.replaceChildren(el('p', { class: 'suceso' }, 'This one is ours, and Shield is behind it.'), el('p', { class: 'pista' }, `Everyone can see that it breaks at ${usd(c.limite)}. How much is hidden behind it, and when it pays, only its owner knows.`), el('a', { class: 'boton', href: 'verificar.html' }, 'See what it has paid'));
      return;
    }
    // where Shield would step in with its usual rules, and how much it would pay
    const disparo = l - REGLAS.disparo, objetivo = l - REGLAS.objetivo;
    const actua = c.limite * (l / (disparo * (1 - REGLAS.caida)));
    const ya = actua >= d.precio;
    let paga = ya ? d.deuda - (c.valor * (1 - REGLAS.caida) * objetivo) / d.prestado : d.deuda * (1 - objetivo / disparo);
    if (d.deuda - paga < d.minimo) paga = d.deuda;
    caja.replaceChildren(
      el('p', { class: 'suceso' }, `Everyone can see that ${k.mira ? 'this loan' : 'your loan'} breaks at ${usd(c.limite)}.`),
      el('p', { class: 'pista' }, ya ? `That is only ${c.caida.toFixed(1)}% away. With its usual rules, Shield would pay ` : `With its usual rules, Shield would pay about `, el('b', {}, `${dos(paga)} ${m.loanSymbol}`), paga === d.deuda ? `, which is all of it because Lista doesn't keep loans under ${dos(d.minimo)}, ${ya ? 'right now' : `if ${enFrase()} fell to ${usd(actua)}`}, from money nobody can see.` : ya ? ' of it right now, from money nobody can see.' : ` of it if ${enFrase()} fell to ${usd(actua)}, from money nobody can see. No share would be sold.`),
      ...deLosDemas(k));
  }
  /** Who else than us has Shield behind a loan: whoever makes an agent of their own, while there is room. */
  function deLosDemas(k) {
    const V = window.shieldPrivado, abierto = V && V.abierto(), copia = k.mira ? null : el('a', { class: 'boton secundario', href: 'crash.html' }, 'See it work on a copy');
    if (!abierto) return [el('p', { class: 'pista' }, 'Today it defends our own loan, and those of a few people with an agent of their own. There is no room for more right now.'), copia];
    if (!k.propia) return [el('p', { class: 'pista' }, `For a loan like this one, somebody needs an agent of their own. It takes a wallet made here, with ${CON}.`), copia];
    const b = el('button', { class: 'boton', type: 'button' }, 'Make an agent of my own');
    b.addEventListener('click', () => { $('mia').open = true; $('mia').scrollIntoView({ block: 'start', behavior: quieto ? 'auto' : 'smooth' }); });
    return [el('p', { class: 'pista' }, 'An agent of your own can do that, from a balance that nobody can see.'), b];
  }

  // the practice wallet hides some money, and then the visitor makes the price fall
  let caida = null; // {pct, desde, hasta, limite, pagado, veces, perdidas}
  function pintarEnsayo(caja) {
    const d = E.de, w = E.cadena.mundo;
    if (E.ocupado && caja.dataset.fase === 'cae') return;
    if (caida) {
      const c = caida;
      const bien = !c.perdidas;
      caja.dataset.fase = 'fin';
      const otra = el('button', { class: 'boton secundario', type: 'button' }, 'Start again');
      otra.addEventListener('click', ensayar);
      caja.replaceChildren(
        el('p', { class: 'suceso' }, bien ? `NVIDIA fell ${c.pct}%, and your shares are still yours.` : `NVIDIA fell ${c.pct}%, and the hidden money ran out.`),
        el('p', { class: 'pista' }, c.veces ? `Shield paid ${usd(c.pagado)} of your debt in ${c.veces === 1 ? 'one go' : `${c.veces} goes`}, from money nobody could see. ` : 'It never came close enough for Shield to pay anything. ', c.hasta < c.limite ? `Without it, a liquidator would have taken them below ${usd(c.limite)}.` : '', bien ? '' : ` A liquidator took ${cto(c.perdidas)} of your shares.`),
        el('div', { class: 'dos-botones' }, el('a', { class: 'boton', href: 'live.html' }, 'Now set off a real rescue'), otra));
      return;
    }
    if (!d.deuda) { caja.dataset.fase = ''; caja.replaceChildren(el('p', { class: 'pista' }, 'There is nothing to defend yet. Borrow first, and then hide some money behind the loan.')); return; }
    if (w.w.inicial > 0n) {
      caja.dataset.fase = 'guardado';
      const f = el('form', {}, el('p', { class: 'suceso' }, `${usd(w.reserva)} hidden. Look at the public record: nothing says how much, or when it pays.`),
        el('fieldset', { class: 'caidas' }, el('legend', {}, 'Now make NVIDIA fall'), ...[[8, 'A bad night'], [17, 'DeepSeek Monday'], [30, 'A crash']].map(([p, t]) => el('label', {}, el('input', { type: 'radio', name: 'caida', value: p, checked: p === 17 ? '' : null }), el('b', {}, `−${p}%`), t))),
        el('button', { class: 'boton', type: 'submit' }, 'Make it fall'));
      f.addEventListener('submit', (e) => { e.preventDefault(); caer(Number(new FormData(f).get('caida'))); });
      caja.replaceChildren(f);
      return;
    }
    if (caja.dataset.fase === 'guardar') return; // the visitor is choosing how much
    caja.dataset.fase = 'guardar';
    const tope = Math.max(20, Math.ceil(d.deuda / 2 / 10) * 10), sale = el('output', { class: 'n' }), r = el('input', { type: 'range', id: 'oculto', min: 0, max: tope, step: 5, value: Math.round((d.deuda * 0.2) / 5) * 5 || 5 });
    const mide = () => { sale.textContent = usd(Number(r.value)); r.style.setProperty('--lleno', `${(r.value / tope) * 100}%`); };
    r.addEventListener('input', mide);
    mide();
    const f = el('form', {}, el('label', { class: 'cifra', for: 'oculto' }, el('span', {}, 'Hide money behind it'), sale), r,
      el('p', { class: 'pista' }, "It comes from somewhere else, like a shielded ZEC balance, so nothing here points to it. It stays yours, and it can only pay your own debt."), el('button', { class: 'boton', type: 'submit' }, 'Hide it'));
    f.addEventListener('submit', async (e) => { e.preventDefault(); if (!Number(r.value)) return; await w.guardar(Number(r.value)); $('firmas').replaceChildren(); pintar(); });
    caja.replaceChildren(f);
  }
  async function caer(pct) {
    if (E.ocupado) return;
    E.ocupado = true;
    const w = E.cadena.mundo, caja = $('p-defender'), desde = w.w.precio, hasta = desde * (1 - pct / 100), limite = cuentas().limite;
    caja.dataset.fase = 'cae';
    const suceso = el('p', { class: 'suceso', 'aria-live': 'polite' }, 'It starts to fall.'), pista = el('p', { class: 'pista' });
    caja.replaceChildren(suceso, pista);
    $('firmas').replaceChildren();
    // on a phone the city is under the card: both have to be in sight
    if (innerWidth < 860) caja.scrollIntoView({ block: 'start', behavior: quieto ? 'auto' : 'smooth' });
    const c = { pct, desde, hasta, limite, pagado: 0, veces: 0, perdidas: 0 }, tras = [], N = 26;
    try {
      w.cerrar(true);
      for (let i = 1; i <= N; i++) {
        const p = desde + (hasta - desde) * (i / N) + (i < N ? desde * 0.006 * Math.sin(i * 2.7) : 0);
        await w.fijar(Math.round(p * 100) / 100);
        const r = await w.vigilar();
        if (r) { c.pagado += r.pagado; c.veces++; suceso.textContent = `At ${usd(p)}, Shield pays ${usd(r.pagado)}.`; pista.textContent = `Your loan broke below ${usd(r.antes.limite)}. Now it breaks below ${usd(r.despues.limite)}.`; }
        else if (p < limite && !c.avisado) { c.avisado = true; suceso.textContent = `Below ${usd(limite)}. Without Shield, it would be over.`; }
        const l = await w.liquidar('tu');
        if (l.ok) c.perdidas += l.perdidas;
        tras.push(p);
        await leer();
        ciudad({ tras: [...tras] });
        if (!quieto) await pausa(r ? 900 : 110);
        if (c.perdidas) break;
      }
      caida = c;
    } catch (e) { fallo(L.porque(e)); } finally {
      E.ocupado = false;
      caja.dataset.fase = '';
      pintar();
      ciudad({ tras: [...tras] });
    }
  }

  // ----- coming in and leaving
  /** The shares to choose from: the visitor's first. */
  function opciones(suyas) {
    const s = $('accion'), op = (m) => el('option', { value: m.symbol }, nombre(m));
    const mias = E.mercados.filter((m) => suyas.has(m.symbol)), resto = E.mercados.filter((m) => !suyas.has(m.symbol));
    const lugar = (m) => (PRIMERAS.indexOf(m.symbol) + 1 || 99);
    resto.sort((a, b) => lugar(a) - lugar(b) || nombre(a).localeCompare(nombre(b)));
    if (E.cadena.mira) s.replaceChildren(...(mias.length ? mias : resto.slice(0, 1)).map(op));
    else if (mias.length && resto.length) s.replaceChildren(el('optgroup', { label: 'Yours' }, mias.map(op)), el('optgroup', { label: 'All' }, resto.map(op)));
    else s.replaceChildren(...[...mias, ...resto].map(op));
    s.disabled = s.options.length < 2;
    return mias[0] || resto[0];
  }
  async function elegir(simbolo) {
    E.m = E.mercados.find((m) => m.symbol === simbolo);
    E.de = null;
    tocado = false;
    $('accion').value = simbolo;
    $('icono').replaceChildren(window.shieldAccion(simbolo));
    $('precio').textContent = '';
    $('firmas').replaceChildren();
    dibujar();
    await leer();
  }

  async function entrar(cadena, titulo) {
    cadena.quien = L.conMayusculas(cadena.quien);
    E.cadena = cadena;
    E.de = null;
    caida = null;
    $('p-defender').dataset.fase = '';
    $('entrar').hidden = true;
    $('usar').hidden = $('b-salir').hidden = false;
    $('de-quien').textContent = titulo;
    $('dir').textContent = corta(cadena.quien);
    $('donde').textContent = cadena.modo ? 'On BNB Chain mainnet, with our money' : cadena.real ? (cadena.mira ? 'Live on BNB Chain mainnet, with real money' : 'On BNB Chain mainnet, from your own wallet') : 'On a copy of BNB Chain, in your browser';
    $('donde').classList.toggle('ensayo', !cadena.real);
    $('pestanas').hidden = !!cadena.mira;
    $('mia').hidden = !cadena.propia;
    $('plazo').hidden = !cadena.modo;
    $('t-cerrar').textContent = cadena.modo ? 'Give back' : 'Pay back';
    mia = '';
    fallo('');
    try {
      let suyas = new Set();
      if (cadena.modo) {
        await cargado;
        E.mercados = [cadena.modo.mercado];
      } else if (cadena.real) {
        await cargado;
        if (!E.radar) throw new Error("Lista's list of shares did not load. Try again in a minute.");
        E.mercados = L.mercados(E.radar);
        // of a share with several markets, the one that the agent can stand behind
        if (cadena.propia && window.shieldPrivado && window.shieldPrivado.hay()) E.mercados = window.shieldPrivado.mercados(E.mercados, E.radar);
        const [prestamos, saldos] = await Promise.all([
          P.leer({ quien: cadena.quien, mercados: E.radar.markets, pedir: (params) => rpc('eth_call', params) }),
          cadena.mira ? [] : cadena.varias(E.mercados.map((m) => L.saldo(m.collateral, cadena.quien))),
        ]);
        if (E.cadena !== cadena) return;
        // a loan counts in the market where it is, and the largest one of each share
        const usdDe = (x) => num(x.deuda) * (x.estado.usdPrestado || 1);
        for (const x of prestamos.sort((a, b) => usdDe(a) - usdDe(b))) { suyas.add(x.m.symbol); E.mercados = [x.m, ...E.mercados.filter((m) => m.symbol !== x.m.symbol)]; }
        saldos.forEach((x, i) => { if (x.ok && A.palabras(x.data)[0] > 0n) suyas.add(L.mercados(E.radar)[i].symbol); });
        if (cadena.mira && !prestamos.length) throw new Error(`${corta(cadena.quien)} has no loan against a share on Lista.`);
      } else {
        E.mercados = [cadena.mercado];
      }
      const m = opciones(suyas);
      abrir(cadena.mira ? 'defender' : 'comprar');
      await elegir(m.symbol);
      if (E.cadena !== cadena || cadena.mira) return;
      if (cadena.modo) $('pago').value = abajo(Math.max(0, num(E.de.dinero.USDC - cadena.modo.queda)), 2);
      if (E.de.deuda) abrir('defender');
      else if (E.de.acciones || E.de.colateral) abrir(E.de.acciones ? 'pedir' : 'cerrar');
      else pintar();
    } catch (e) {
      if (E.cadena !== cadena) return;
      const t = L.porque(e);
      if (!E.de) salir();
      fallo(t);
    }
  }
  function salir() {
    const modo = E.cadena && E.cadena.modo;
    E.cadena = E.de = null;
    if (modo) modo.fuera();
    if (window.shieldPrivado) window.shieldPrivado.cerrar();
    $('plazo').hidden = true;
    $('usar').hidden = $('b-salir').hidden = true;
    $('entrar').hidden = false;
    $('mia').hidden = $('clave').hidden = true;
    $('clave').textContent = '';
    $('dir').textContent = '';
    $('de-quien').textContent = 'Your wallet';
    $('donde').textContent = 'On BNB Chain mainnet, from your own wallet';
    $('donde').classList.remove('ensayo');
    fallo('');
    inicial();
  }
  /** Before anybody comes in: a share's week, and a public record with nothing in it. */
  function semana(simbolo) {
    const de = [simbolo, 'TSLAB', 'NVDAB'].find((x) => E.series.has(x)), s = E.series.get(de);
    if (s) { ciudad({ precios: s, ahora: null, limite: null, tras: null }); $('t-precio').textContent = `${de} ${dos(s[s.length - 1][1])}`; }
  }
  function inicial() {
    semana(E.elegida);
    $('v-donde').textContent = 'BNB Chain';
    $('v-prestamo').textContent = 'None yet';
    $('v-limite').textContent = 'Nothing to take';
    $('v-detras').textContent = 'Nothing';
    $('f-cuando').hidden = $('moraleja').hidden = true;
  }
  $('b-salir').addEventListener('click', () => { guardar(null); history.replaceState(null, '', location.pathname); salir(); });

  async function ensayar() {
    const b = $('b-ensayo');
    b.disabled = true;
    fallo('');
    try {
      await cargado;
      const s = E.series.get('NVDAB');
      ciudad({ tras: null });
      await entrar(await deEnsayo(s ? Math.round(s[s.length - 1][1] * 100) / 100 : 140), 'Practice wallet');
      $('pago').value = '1000';
      if (E.de) pintar();
    } catch (e) { fallo(L.porque(e)); } finally { b.disabled = false; }
  }
  $('b-ensayo').addEventListener('click', ensayar);

  function mirar(a) {
    if (!P.esDireccion(a)) { fallo("That isn't an address of BNB Chain. It is 0x and 40 more letters and numbers."); return; }
    history.replaceState(null, '', '#a=' + a); // what goes after the # is never sent to a server
    entrar({ ...enBnb(a), mira: true }, 'You are looking at');
  }
  $('f-mirar').addEventListener('submit', (e) => { e.preventDefault(); mirar($('direccion').value.trim()); });
  $('b-nuestro').addEventListener('click', () => mirar(NUESTRO));

  // ----- wallets: every one that announces itself (EIP-6963), or the one that is there
  const carteras = new Map();
  const movil = /iPhone|iPad|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform || ''));
  function pintarCarteras() {
    const hay = [...carteras.values()];
    const aqui = `${location.host}${location.pathname}`;
    $('carteras').replaceChildren(...(hay.length ? hay.map((w) => {
      const b = el('button', { class: 'boton', type: 'button' }, w.icono ? el('img', { src: w.icono, alt: '', width: 24, height: 24 }) : null, `Connect ${w.nombre}`);
      b.addEventListener('click', () => conectar(w));
      return b;
    }) : movil ? [
      el('a', { class: 'boton', href: `https://link.metamask.io/dapp/${aqui}` }, 'Open in MetaMask'),
      /Android/i.test(navigator.userAgent) ? el('a', { class: 'boton secundario', href: `https://link.trustwallet.com/open_url?coin_id=20000714&url=${encodeURIComponent(`https://${aqui}`)}` }, 'Open in Trust Wallet') : '',
    ] : []));
    $('entrar-t').textContent = hay.length || (!movil && hayPasaporte) ? '' : movil ? "A phone's wallet has its own browser: this page opens in it, and there you connect." : "There is no wallet in this browser. If you have MetaMask or another one, open this page where it's installed.";
    for (const b of $('carteras').querySelectorAll('a')) b.classList.toggle('secundario', hayPasaporte);
    pintarNueva();
  }
  async function conectar(w, callado = false) {
    fallo('');
    try {
      const [quien] = (await w.p.request({ method: callado ? 'eth_accounts' : 'eth_requestAccounts' })) || [];
      if (!quien) return;
      if ((await w.p.request({ method: 'eth_chainId' })) !== BSC) { if (callado) return; await irABnb(w.p); }
      guardar(w.id);
      history.replaceState(null, '', location.pathname);
      if (!w.oye && w.p.on) {
        w.oye = true;
        w.p.on('accountsChanged', (c) => { if (E.cadena && E.cadena.cartera === w) c.length ? entrar({ ...enBnb(c[0], w), cartera: w }, 'Your wallet') : salir(); });
      }
      await entrar({ ...enBnb(quien, w), cartera: w }, 'Your wallet');
    } catch (e) { if (!callado) fallo(L.porque(e)); }
  }
  const vuelve = (w) => { if (!E.cadena && !location.hash && guardada() === w.id) conectar(w, true); };
  window.addEventListener('eip6963:announceProvider', (e) => {
    const { info, provider } = e.detail || {};
    if (!info || !provider || carteras.has(info.rdns)) return;
    carteras.delete('ethereum');
    const w = { id: info.rdns, nombre: String(info.name).slice(0, 40), icono: /^data:image\//.test(info.icon) ? info.icon : null, p: provider };
    carteras.set(info.rdns, w);
    pintarCarteras();
    vuelve(w);
  });

  // ----- a wallet made here, with a passkey (cartera.js)
  const W = window.shieldCartera;
  const CON = /iPhone/.test(navigator.userAgent) ? 'Face ID' : /Android/i.test(navigator.userAgent) ? 'your fingerprint' : /Mac/.test(navigator.platform || '') ? 'Touch ID' : /Win/.test(navigator.platform || '') ? 'Windows Hello' : 'a passkey';
  let hayPasaporte = false;
  function pintarNueva() {
    const g = W.guardada();
    $('nueva').hidden = !hayPasaporte;
    $('b-nueva').textContent = g ? `Open your wallet ${corta(g.direccion)}` : `Create a wallet with ${CON}`;
    $('b-nueva').classList.toggle('secundario', (!g && carteras.size > 0) || !$('prestado').hidden);
    $('nueva-t').textContent = g ? `With ${CON}. Its key is made again each time, and kept nowhere.` : 'A real one, in five seconds. Nothing to install and no words to write down: only your device can open it.';
  }
  const direccionDe = (clave) => L.conMayusculas(window.shieldEvm.direccion(clave));
  /** Opens the wallet of this device, or makes it. With `otra`, a new one, and this device forgets which it had. */
  async function nueva(otra = false) {
    const b = $('b-nueva'), V = window.shieldPrivado;
    b.disabled = true;
    fallo('');
    try {
      await Promise.all([guion('evm.js'), guion('qr.js')]);
      const g = !otra && W.guardada();
      // with an agent of its own, the same look at the phone opens both
      const x = !g ? await W.crear(direccionDe) : g.agente && V ? await V.abrir() : await W.abrir(direccionDe);
      guardar(null);
      history.replaceState(null, '', location.pathname);
      await entrar({ ...enBnb(x.direccion, { clave: x.clave }), propia: true }, 'Your wallet');
    } catch (e) {
      fallo(e.name === 'NotAllowedError' ? 'It was cancelled, or it took too long. Nothing happened.' : L.porque(e));
    } finally { b.disabled = false; pintarNueva(); }
  }
  $('b-nueva').addEventListener('click', () => nueva());

  /** An address as a QR code. */
  function qr(texto) {
    const f = window.shieldQr(texto), n = f.length, s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    for (const [a, v] of Object.entries({ class: 'qr', viewBox: `0 0 ${n} ${n}`, role: 'img', 'aria-label': 'QR code with the address', 'shape-rendering': 'crispEdges' })) s.setAttribute(a, v);
    p.setAttribute('d', f.flatMap((fila, y) => fila.map((negro, x) => (negro ? `M${x} ${y}h1v1h-1z` : ''))).join(''));
    p.setAttribute('fill', 'currentColor');
    s.append(p);
    return s;
  }
  function copiar(b, texto) {
    const dice = (t) => { b.textContent = t; setTimeout(() => { b.textContent = 'Copy the address'; }, 1600); };
    navigator.clipboard.writeText(texto).then(() => dice('Copied'), () => dice('Select it and copy it'));
  }
  const vacia = () => E.de && !E.de.acciones && !E.de.colateral && !Object.values(E.de.dinero).some((x) => x > 0n);
  let mia = '';
  function pintarMia() {
    const k = E.cadena, d = E.de;
    if (mia !== k.quien) {
      mia = k.quien;
      $('mi-dir').textContent = k.quien;
      $('qr').replaceChildren(qr(k.quien));
      $('mia').open = vacia();
    }
    $('mia-t').textContent = vacia() ? 'First, put some money in' : privado() ? 'Your private balance' : `Put money in, or take it out (${cto(num(d.dinero.BNB))} BNB for the gas)`;
    const hay = [['BNB', d.dinero.BNB], ['USDT', d.dinero.USDT], ['USDC', d.dinero.USDC], [E.m.symbol, d.accionesRaw]].filter(([, x]) => x > 0n).map(([t]) => t);
    if (window.shieldPrivado) window.shieldPrivado.pintar();
    $('f-enviar').hidden = !hay.length;
    if ([...$('envio-que').options].map((o) => o.value).join() !== hay.join()) $('envio-que').replaceChildren(...hay.map((t) => el('option', { value: t }, t)));
  }
  $('b-copiar').addEventListener('click', () => copiar($('b-copiar'), E.cadena.quien));
  $('f-enviar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const que = $('envio-que').value, a = $('envio-a').value.trim(), n = campo('envio');
    if (E.ocupado) return;
    if (!n) return fallo('Write how much to send.');
    if (!P.esDireccion(a) || /^0x0{40}$/.test(a)) return fallo("Where to? That isn't an address of BNB Chain. It is 0x and 40 more letters and numbers.");
    const tengo = que === E.m.symbol ? E.de.accionesRaw : E.de.dinero[que];
    if (n > tengo) return fallo(`There is less than that: ${cto(num(tengo))} ${que}.`);
    const token = que === E.m.symbol ? E.m.collateral : L.DINERO[que].token;
    await firmar([{ t: `Send ${cto(num(n))} ${que} to ${corta(a)}`, tx: () => (que === 'BNB' ? { to: a, data: '0x', value: n } : { to: token, data: A.llamada('transfer(address,uint256)', a, n) }) }], () => { $('envio').value = $('envio-a').value = ''; });
  });
  $('b-clave').addEventListener('click', async () => {
    fallo('');
    if (!$('clave').hidden) { $('clave').hidden = true; $('clave').textContent = ''; return; }
    try {
      const x = await W.abrir(direccionDe); // it asks the passkey again, whoever holds the phone
      if (x.direccion.toLowerCase() !== E.cadena.quien.toLowerCase()) throw new Error('That passkey opens another wallet.');
      $('clave').textContent = `${x.clave} is its private key. Whoever has it has the wallet: paste it only into another wallet of yours.`;
      $('clave').hidden = false;
    } catch (e) { fallo(e.name === 'NotAllowedError' ? 'It was cancelled, or it took too long.' : L.porque(e)); }
  });

  // ----- the page
  for (const p of Object.keys(PANELES)) $('t-' + p).addEventListener('click', () => { tocado = false; abrir(p); });
  $('pestanas').addEventListener('keydown', (e) => {
    const t = Object.keys(PANELES).filter((x) => !$('t-' + x).disabled), i = t.indexOf(E.pestana), va = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (va) abrir(t[(i + va + t.length) % t.length], true);
  });
  $('accion').addEventListener('change', () => elegir($('accion').value).catch((e) => fallo(L.porque(e))));
  $('pago').addEventListener('input', () => alEscribir(preciar));
  $('moneda').addEventListener('change', () => { E.pagaCon = true; alEscribir(preciar); });
  $('dejo').addEventListener('input', () => { tocado = true; limites(true); });
  $('b-todas').addEventListener('click', () => { tocado = true; $('dejo').value = abajo(E.de.acciones, 6); limites(true); });
  $('pido').addEventListener('input', () => { tocado = true; limites(); });
  $('pido-r').addEventListener('input', () => { tocado = true; $('pido').value = Number($('pido-r').value).toFixed(2); limites(); });
  $('devuelvo').addEventListener('input', () => { tocado = true; pintarCierre(); });
  $('b-todo').addEventListener('click', () => { tocado = true; $('devuelvo').value = arriba(E.de.deuda); pintarCierre(); });
  $('vendo').addEventListener('input', () => { tocado = true; alEscribir(tasar); });
  $('b-vendo').addEventListener('click', () => { tocado = true; $('vendo').value = abajo(E.de.acciones, 6); alEscribir(tasar); });

  const reloj = () => {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const de = (t) => f.find((x) => x.type === t).value;
    $('t-hora').textContent = `${de('weekday').toUpperCase()} ${de('hour')}:${de('minute')} NY`;
  };
  const json = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const cargado = Promise.all([json('datos/radar.json'), json('datos/shield.json'), json('datos/app.json')]).then(([r, s, a]) => {
    E.radar = r && r.markets && r.markets.length ? r : null;
    for (const x of (s && s.stocks) || []) {
      const p = (x.series || []).filter((y) => y[1] != null);
      if (p.length > 1) E.series.set(x.symbol, p);
    }
    if (a && a.comprar === false) E.comprar = false;
    if (!E.cadena) inicial();
  });
  reloj();
  setInterval(reloj, 10_000);
  // the chain moves on: the wallet's side is read again, but not while something is being signed or played
  let vueltas = 0;
  setInterval(() => { if (E.cadena && E.cadena.real && E.de && !E.ocupado && !document.hidden && (++vueltas % 4 === 0 || (E.cadena.propia && vacia()))) leer().catch(() => {}); }, 5_000);
  pintarCarteras();
  const conPasaporte = W.puede().then((si) => { hayPasaporte = si; pintarCarteras(); return si; });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  setTimeout(() => {
    if (carteras.size || !window.ethereum) return;
    const w = { id: 'ethereum', nombre: window.ethereum.isMetaMask ? 'MetaMask' : 'your wallet', icono: null, p: window.ethereum };
    carteras.set('ethereum', w);
    pintarCarteras();
    vuelve(w);
  }, 400);
  const a = (/[#&]a=(0x[0-9a-fA-F]{40})/.exec(location.hash) || [])[1];
  if (a) { $('direccion').value = a; mirar(a); }
  if (location.hash === '#practice') ensayar();

  window.shieldUsar = { porOtroCamino: (f) => { via = f; }, E, el, $, num, dos, usd, cto, corta, enlace, pausa, quieto, rpc, enBnb, irABnb, entrar, salir, leer, pintar, abrir, firmar, fallo, cuentas, guion, carteras, conPasaporte, direccionDe, CON, nueva, qr, copiar, nombre, enFrase, respaldo, semana };
})();
