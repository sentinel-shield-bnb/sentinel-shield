// «My loan»: the whole way in one page, with the visitor's own wallet or with a practice one. Buy a tokenized
// share where it is cheapest, borrow against it on Lista, put Shield behind the loan, and all the way back. Or the same with
// BNB, bitcoin or ether, on Venus (venus.js).
// Each transaction is written here (lista.js), tried on the chain first and signed in the visitor's wallet:
// this site's server takes no part in it, and never learns the address.
//
// With money of ours (prestado.js), the account that borrows is a contract's, and the visitor's wallet only drives it:
// `E.cadena.modo` says then what changes in each part.
(function () {
  'use strict';
  const A = window.shieldAbi, L = window.shieldLista, P = window.shieldPrestamos, VN = window.shieldVenus;
  const $ = (id) => document.getElementById(id);
  const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
  const NUESTRO = '0xFcC4343f766Af57a157BCe775631eaC1736a3b38';
  const BSC = '0x38';
  const PARAMS = '(address,address,address,address,uint256)';
  const PRIMERAS = ['TSLAB', 'NVDAB', 'AAPLB', 'GOOGLB', 'QQQB', 'SPYB', 'WBNB', 'BTCB', 'ETH'];
  /** Shield's usual rules: a 10 % fall assumed, trigger 5 and target 10 points below the limit. */
  const REGLAS = { caida: 0.1, disparo: 0.05, objetivo: 0.1 };
  /** And on Venus: these coins trade day and night, and fall faster (agente/src/venus.mjs). */
  const REGLAS_VENUS = { caida: 0, disparo: 0.08, objetivo: 0.15 };
  /** How much of the shares' worth is suggested to borrow: with practice money, closer to the edge. */
  const PROPONE = { true: 0.5, false: 0.65 };
  /** BNB that a wallet should keep for the gas of what comes after. */
  const GAS = 5n * 10n ** 14n;
  const ESPERA = 180_000;
  /** Dollars to spend that are suggested to whoever has more than enough. */
  const SUELTO = 25;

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

  /** The agent that stands behind the loans of this wallet, if whoever is here has opened it (privado.js). */
  const privado = () => (E.cadena && E.cadena.real && !E.cadena.modo && window.shieldPrivado && window.shieldPrivado.hay() ? window.shieldPrivado : null);
  /** The same, of a wallet made here: that one has no past, so what comes to it from its agent doesn't say whose it is. */
  const secreto = () => (E.cadena && E.cadena.propia ? privado() : null);
  const E = { cadena: null, m: null, de: null, mercados: [], prestamos: [], radar: null, quedan: new Map(), series: new Map(), pestana: '', ocupado: false, comprar: true };
  const ciudad = window.shieldCiudad({ lienzo: $('ciudad'), raya: $('r-limite'), quieta: true });
  const nombre = (m = E.m) => window.shieldNombre(m.symbol);
  /** The same inside a sentence: «if NVIDIA falls», «if the S&P 500 falls». */
  const enFrase = (m) => (m && m.casa ? nombre(m).replace(/^(Bitcoin|Ether)$/, (x) => x.toLowerCase()) : nombre(m).replace(/^(?=Nasdaq|S&P|Gold)/, 'the '));
  /** The token as it is called on the chain, but for what everybody calls in another way. */
  const letrasDe = (m) => (m.casa ? window.shieldLetras(m.symbol) : m.symbol);
  /** Where that loan is, and what backs it, in words: so many shares, or so much BNB. */
  const lugar = (m = E.m) => (m && m.casa) || 'Lista';
  const cosas = (n, m = E.m) => `${n} ${m && m.casa ? window.shieldLetras(m.symbol) : 'shares'}`;
  const suyo = (m = E.m) => (m && m.casa ? enFrase(m) : 'shares');
  /** BNB itself counts with its token: one becomes the other whenever it is needed, and some stays for the gas. */
  const esBnb = (m = E.m) => !!m && !!m.casa && m.collateral === VN.WBNB;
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
    async enviar({ to, data = '0x', value = 0n }, para = '') {
      if (w.clave || w.movil) return firmarAqui(quien, w, { to, data, value }, para);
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
  /** With a wallet that a passkey opened, the page itself signs, and sends it through a public node. In the app for phones it
   * is the phone that signs, once its owner has seen what it is (puente.js); `para` is what the page says that it is for. */
  async function firmarAqui(quien, { clave, movil: enMovil }, { to, data, value }, para) {
    const [nonce, precio, gas, bnb] = await Promise.all([rpc('eth_getTransactionCount', [quien, 'pending']), rpc('eth_gasPrice', []), rpc('eth_estimateGas', [{ from: quien, to, data, value: hex(value) }]), rpc('eth_call', [{ to: P.MULTICALL, data: A.llamada('getEthBalance(address)', quien) }, 'latest'])]);
    const cabe = L.gasQueCabe({ precio: BigInt(precio), gas: BigInt(gas), hay: BigInt(bnb) - BigInt(value) }), t0 = Date.now();
    const { cruda, hash } = enMovil ? await window.shieldMovil.pedir('firmar', { nota: para, tx: { a: L.conMayusculas(to), datos: data, valor: hex(value), nonce: hex(nonce), precioGas: hex(cabe.precioGas), gas: hex(cabe.gas) } })
      : window.shieldEvm.firmar({ clave, cadena: 56, nonce: BigInt(nonce), ...cabe, a: to, valor: value, datos: data });
    // whoever reads slowly before signing may find that the price has moved: it is tried again before it is sent
    if (Date.now() - t0 > 8000) await rpc('eth_call', [{ from: quien, to, data, value: hex(value) }, 'latest']);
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
    // a loan that has an address of its own (sinnombre.js) is asked about by another road: no node sees who wants to know
    const aparte = E.aparte && k.propia ? E.aparte(m) : null, q = aparte ? aparte.quien : k.quien, varias = aparte ? aparte.varias : k.varias, c = m.casa ? VN.contratos(k.contratos) : k.contratos, p = L.params(m);
    const todo = await varias([
      L.saldo(m.collateral, q), L.saldo(L.DINERO.USDC.token, q), L.saldo(L.DINERO.USDT.token, q), { to: P.MULTICALL, data: A.llamada('getEthBalance(address)', q) },
      { to: c.moolah, data: A.llamada('position(bytes32,address)', m.id, q) }, { to: c.moolah, data: A.llamada('market(bytes32)', m.id) },
      { to: c.moolah, data: A.llamada(`getPrice(${PARAMS})`, p) }, { to: c.moolah, data: A.llamada(`minLoan(${PARAMS})`, p) },
      { to: c.marketSwitch, data: A.llamada('isEnabled(address)', m.collateral) }, { to: c.priceOracle, data: A.llamada('peek(address)', m.loan) },
      ...(m.casa ? VN.preguntas(m, q) : []),
    ]), r = todo.slice(0, 10).map((x) => (x.ok && x.data.length > 2 ? A.palabras(x.data) : null));
    const [acciones, usdc, usdt, bnb, pos, mk, gp, ml, on, pl] = r;
    if (!pos || !mk || !gp) throw new Error(m.casa ? 'Loans on Venus are not open here yet: the contract that Shield pays them with is not on BNB Chain. Try again in a while.' : "Lista's contract does not answer about this share right now.");
    const i = m.casa ? [{ ok: false }] : await varias([{ to: m.irm, data: A.llamada(`borrowRateView(${PARAMS},(uint128,uint128,uint128,uint128,uint128,uint128))`, p, mk) }]);
    if (E.cadena !== k || E.m !== m || (E.aparte && k.propia ? (E.aparte(m) || {}).quien : undefined) !== (aparte || {}).quien) return; // the visitor has moved on
    const tasa = i[0].ok && i[0].data.length > 2 ? num(A.palabras(i[0].data)[0]) : null;
    // on Venus what is owed is of the whole account: it is this one's only if there is something of this behind it
    const suya = !m.casa || pos[2] > 0n, todaDeuda = pos[1] ? A.deudaDe(pos[1], mk[2], mk[3]) : 0n, deudaRaw = suya ? todaDeuda : 0n;
    const enPrestado = Number(gp[0]) / 1e36, prestado = pl ? Number(pl[0]) / 1e8 : 1;
    // on Venus an account is judged as a whole, and how much it may owe can change some day
    const suVenus = m.casa ? VN.respuestas(todo.slice(10), { colateral: pos[2], deuda: deudaRaw, precio: enPrestado * prestado, prestado }) : null;
    if (suVenus) m.lltv = suVenus.lltv.toString();
    // what it has of BNB itself, but for the gas
    const suelto = esBnb(m) && !aparte && bnb && bnb[0] > GAS ? bnb[0] - GAS : 0n, enToken = acciones ? acciones[0] : 0n;
    E.de = {
      quien: q,
      dinero: { USDC: usdc ? usdc[0] : 0n, USDT: usdt ? usdt[0] : 0n, BNB: bnb ? bnb[0] : 0n },
      accionesRaw: enToken + suelto, acciones: num(enToken + suelto), enToken,
      partes: suya ? pos[1] : 0n, colateralRaw: pos[2], colateral: num(pos[2]), deudaRaw, deuda: num(deudaRaw),
      // the price in what is borrowed, that Lista goes by, and in dollars
      enPrestado, precio: enPrestado * prestado, prestado, minimo: m.casa ? VN.PISO : num(ml ? ml[0] : 0n), hay: num(mk[0] > mk[2] ? mk[0] - mk[2] : 0n),
      abierta: on ? on[0] !== 0n : true, anual: suVenus ? suVenus.anual : tasa == null ? null : (Math.exp(tasa * 31_536_000) - 1) * 100,
      ...(suVenus ? { cf: suVenus.cf, resto: suVenus.resto, vales: suVenus.vales, dentro: suVenus.dentro } : {}),
    };
    if (!aparte && E.vivos) E.vivos[pos[1] > 0n ? 'add' : 'delete'](m.id.toLowerCase());
    pintar();
  }
  /** The loan as it stands, or with some shares and some debt more. */
  const cuentas = (acciones = 0, deuda = 0) => L.cuentas({ colateral: E.de.colateral + acciones, deuda: (E.de.deuda + deuda) * E.de.prestado, precio: E.de.precio, lltv: E.m.lltv, cf: E.de.cf, resto: E.de.resto });

  // ----- the card
  const usables = () => E.cadena && !E.cadena.mira;
  function pintar() {
    const d = E.de, m = E.m, c = cuentas(), k = E.cadena;
    $('app').classList.remove('leyendo');
    $('precio').textContent = usd(d.precio);
    for (const [id, t] of [['d-acciones', m.casa ? window.shieldLetras(m.symbol) : 'Shares'], ['dejo-l', m.casa ? `${window.shieldLetras(m.symbol)} to lock` : 'Shares to lock'], ['b-retirar', m.casa ? `Take the ${window.shieldLetras(m.symbol)} out` : 'Take the shares out'], ['nada-casa', lugar(m)], ['fuera-casa', lugar(m)]]) $(id).textContent = t;
    pintarCasas();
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
    $('t-cerrar').disabled = !(d.deuda || d.colateral || d.acciones || k.modo) && E.pestana !== 'cerrar';
    $('c-dinero').classList.toggle('hecha', !!(oculto || d.deuda || d.colateral || d.acciones || num(d.dinero.USDT) + num(d.dinero.USDC) >= 1));
    $('c-prestamo').classList.toggle('hecha', d.deuda > 0);
    $('c-escudo').classList.toggle('hecha', !!defendida && d.deuda > 0);
    pintarRegla(c, V && V.defendida() ? V.limite() : k.mundo && oculto ? cuentas(0, -window.shieldAguanta(oculto, E.de)).limite : null);
    if (k.propia) pintarMia();
    else if (window.shieldPrivado) window.shieldPrivado.pintar();
    // the public record
    $('v-donde').replaceChildren(...(k.real ? ['BNB Chain, ', enlace(`https://bscscan.com/address/${d.quien}#tokentxns`, corta(L.conMayusculas(d.quien)))] : [`The copy in this page, ${corta(k.quien)}`]));
    // a wallet that only NEAR Intents has paid has no past to look at
    $('f-quien').hidden = !(k.propia && V && (d.quien !== k.quien || V.anonima()));
    if (!$('f-quien').hidden && !$('v-quien').hasChildNodes()) $('v-quien').append(tachado('NEAR Intents paid it'));
    $('v-prestamo').textContent = d.deuda ? `${dos(d.deuda)} ${m.loanSymbol} on ${cto(d.colateral)} ${letrasDe(m)}${m.casa ? ', on Venus' : ''}` : d.colateral ? `Nothing owed, ${cto(d.colateral)} ${letrasDe(m)} locked` : 'None yet';
    $('v-limite').textContent = d.deuda ? `Below ${usd(c.limite)}, now ${usd(d.precio)}` : 'Nothing to take';
    if (defendida && d.deuda) $('v-detras').replaceChildren(tachado('a reserve in NEAR Intents'));
    else $('v-detras').textContent = 'Nothing';
    $('f-cuando').hidden = $('moraleja').hidden = !(defendida && d.deuda);
    if (!$('f-cuando').hidden && !$('v-cuando').hasChildNodes()) $('v-cuando').append(tachado('some points under it'));
    pintarPanel();
    dibujar();
    if (E.alPintar) E.alPintar();
  }
  /** The loan on one line (regla.js). While the price falls the line stays as it was, and what moves are the marks. */
  function pintarRegla(c, real) {
    E.linea = window.shieldRegla($('regla'), { precio: E.de.precio, limite: E.de.deuda ? c.limite : 0, real, escala: E.escala });
  }
  const tachado = (t) => el('span', { class: 'tachado', role: 'img', 'aria-label': 'Hidden' }, t);
  function dibujar() {
    if (!E.m) return;
    const d = E.de, s = E.series.get(E.m.symbol);
    const mas = E.pestana === 'pedir' && usables() && d ? pedido() : null;
    const c = d && (mas ? cuentas(mas.acciones, mas.deuda) : cuentas());
    ciudad({ precios: s || [], ahora: d ? d.precio : null, limite: c && c.limite ? c.limite : null });
    $('t-precio').textContent = `${letrasDe(E.m)} ${d ? dos(d.precio) : ''}`;
  }

  const PANELES = { dinero: pintarDinero, comprar: pintarCompra, pedir: pintarPedido, cerrar: pintarCierre, defender: pintarDefensa };
  /** The three rooms, and what is done in each: the loan's has three steps. */
  const CUARTOS = { dinero: ['dinero'], prestamo: ['comprar', 'pedir', 'cerrar'], escudo: ['defender'] };
  const cuartoDe = (p) => Object.keys(CUARTOS).find((c) => CUARTOS[c].includes(p));
  const marca = (b, si) => { b.setAttribute('aria-selected', si); b.tabIndex = si ? 0 : -1; };
  function abrir(p, foco = false) {
    const cuarto = cuartoDe(p);
    E.pestana = p;
    if (cuarto === 'prestamo') E.paso = p;
    for (const c of Object.keys(CUARTOS)) { $('cuarto-' + c).hidden = c !== cuarto; marca($('c-' + c), c === cuarto); }
    for (const x of CUARTOS.prestamo) { $('p-' + x).hidden = x !== p; marca($('t-' + x), x === (E.paso || 'comprar')); }
    $('app').dataset.cuarto = cuarto;
    if (foco) $(cuarto === 'prestamo' ? 't-' + p : 'c-' + cuarto).focus();
    fallo('');
    if (E.de) { pintarPanel(); dibujar(); }
    if (E.alAbrir) E.alAbrir(cuarto);
  }
  /** What comes next with a loan, for whoever goes into its room without saying what for. */
  const queToca = () => { const d = E.de; return !d ? 'comprar' : d.deuda || (d.colateral && !d.acciones) ? 'cerrar' : d.acciones ? 'pedir' : 'comprar'; };
  const pintarPanel = () => E.de && PANELES[E.pestana] && PANELES[E.pestana]();
  /** What went wrong, close to what was being done: at the door, right under its card. */
  function fallo(t) {
    const f = $('fallo');
    if (E.alAbrir) { /* the app for phones has a place of its own for it (movil.js) */ } else if (t && !E.cadena) $('puerta').after(f); else if (t) $('cartera').append(f);
    f.textContent = t;
    f.hidden = !t;
    if (t) f.scrollIntoView({ block: 'nearest', behavior: quieto ? 'auto' : 'smooth' });
  }
  /** What a field says, in atomic units; null if it isn't an amount. */
  const campo = (id) => { const x = L.atomico($(id).value.replace(/,(?=\d{3}\b)/g, '')); return x && x > 0n ? x : null; };

  // ----- the money
  function pintarDinero() {
    const k = E.cadena, d = E.de, V = privado(), hay = [['USDC', dos(num(d.dinero.USDC))], ['USDT', dos(num(d.dinero.USDT))], ['BNB for gas', cto(num(d.dinero.BNB))]];
    const haciendo = !!window.shieldPrivado && window.shieldPrivado.haciendo();
    $('mia').hidden = !(k.propia || V || haciendo);
    $('mia').classList.toggle('solo-agente', !k.propia); // the rest of it is for a wallet made here
    $('cuarto-dinero').classList.toggle('con-agente', !!V);
    $('en-wallet-que').replaceChildren(...(k.real && !k.modo ? hay : hay.slice(0, 1)).map(([t, n]) => el('div', {}, el('dt', {}, t), el('dd', {}, n))));
    // with nothing in it, what matters is how to put some in
    $('en-wallet').hidden = k.propia ? vacia() : !!k.mira || haciendo;
    $('en-wallet-t').textContent = k.modo ? 'Ours, for half an hour' : !k.real ? "In this wallet, and it isn't real" : k.mira ? 'In that wallet, in sight of everybody' : V ? 'In the wallet, in sight of everybody' : 'In this wallet, in sight of everybody';
    $('mia-t').hidden = !k.propia || !!V || !vacia();
    $('mia-t').textContent = 'First, put some money in';
    $('sin-dinero').hidden = !(k.propia && vacia() && !(V && V.oculto() > 0));
    // with dollars in it and nothing else, what comes next is one button away
    const con = masDolares(d.dinero), listo = num(d.dinero[con]);
    $('b-sigue').hidden = !!(V || k.modo || k.mira) || listo < 1 || !!(d.acciones || d.colateral || d.deuda);
    $('b-sigue').textContent = k.propia || !k.real ? `Buy ${E.m.casa ? enFrase(E.m) : 'a share'} with your ${dos(listo)} ${con}` : `Buy ${E.m.casa ? enFrase(E.m) : 'a share'}`;
    $('ajena-t').hidden = !!(k.propia || k.mira);
    $('b-propia').hidden = !(k.real && !k.propia && !k.modo && !k.mira && hayPasaporte && window.shieldPrivado && window.shieldPrivado.abierto());
    if (!k.propia) {
      $('ajena-t').textContent = k.modo ? 'You decide what it does: buy, borrow, pay back. It can only come back to us, and it does by itself when the time is up.'
        : !k.real ? 'Buy with it, borrow, hide some of it behind the loan, and then make the price fall.'
          : `It is your own wallet that holds it, and you put money in or take it out there. ${$('b-propia').hidden ? '' : 'Everybody can see where it came from. A wallet made here can be filled in private, and then nobody knows whose the loan is.'}`;
    }
  }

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
  /** Whether it is paid with what nobody can see: their agent brings it to the wallet first (privado.js). */
  const conLoOculto = () => !!secreto() && $('de-donde').querySelector(':checked').value === 'oculto';
  const moneda = () => (E.cadena.real && !E.cadena.modo && !conLoOculto() ? $('moneda').querySelector(':checked').value : 'USDC');
  /** The dollars there are most of. */
  const masDolares = (d) => (d.USDC > d.USDT ? 'USDC' : 'USDT');
  /** Pays with what there is, until the visitor says otherwise. A wallet made here has been filled to buy with it, so all
   * of it; another one may have a lot more. */
  function conLoQueHay() {
    const k = E.cadena, d = E.de.dinero, V = secreto();
    if (!k.real || k.modo || E.ocupado) return;
    if (V && !E.deDonde) $('de-donde').querySelector(`[value=${num(d[masDolares(d)]) < 1 && V.propuesta() && !V.viene() ? 'oculto' : 'aqui'}]`).checked = true;
    if (E.escrito) return;
    if (conLoOculto()) { $('pago').value = V.propuesta() || ''; return; }
    if (!E.pagaCon && num(d[masDolares(d)]) >= 1) $('moneda').querySelector(`[value=${masDolares(d)}]`).checked = true;
    const con = moneda(), hay = num(con !== 'BNB' ? d[con] : d.BNB > GAS ? d.BNB - GAS : 0n);
    if (con === 'BNB') $('pago').value = k.propia && hay ? abajo(hay, 4) : '';
    else $('pago').value = hay < 1 ? SUELTO : abajo(k.propia ? hay : Math.min(hay, SUELTO), 2);
  }
  let turno = 0;
  /** Asks again a moment after the last key, and forgets the answers that come late. */
  function alEscribir(que) {
    const t = ++turno;
    setTimeout(() => { if (t === turno) que(() => t === turno).catch((e) => t === turno && fallo(L.porque(e))); }, 350);
  }

  function pintarCompra() {
    const k = E.cadena, V = secreto(), d = E.de.dinero;
    $('de-donde').hidden = !V;
    if (V) { $('de-oculto').textContent = usd(V.oculto()); $('de-aqui').textContent = usd(num(d.USDC) + num(d.USDT)); }
    if (!E.comprar && k.real && !k.modo) {
      for (const h of $('p-comprar').children) h.hidden = h.id !== 'comprar-aviso';
      $('comprar-aviso').replaceChildren(`Buying from here is closed right now. Get ${E.m.symbol} on Uniswap or PancakeSwap, on BNB Chain, and come back to borrow against it.`);
      return;
    }
    conLoQueHay();
    const oculto = conLoOculto();
    $('moneda').hidden = !k.real || !!k.modo || oculto;
    // BNB isn't bought with BNB
    $('moneda').querySelector('[value=BNB]').parentNode.hidden = esBnb();
    if (esBnb() && $('moneda').querySelector(':checked').value === 'BNB') $('moneda').querySelector(`[value=${masDolares(d)}]`).checked = true;
    $('pago-u').hidden = $('comprar-oculto').hidden = !oculto;
    $('comprar-aviso').replaceChildren(...(k.modo ? k.modo.aviso() : k.real
      ? E.m.casa ? [`${esBnb() ? 'It comes as the token of BNB, one for one, which is what Venus takes.' : `It is ${E.m.symbol}, the token that stands for ${enFrase(E.m)} on BNB Chain.`} You buy it from Uniswap or PancakeSwap, not from us.`]
        : [`${E.m.symbol} is a bStock, a token backed by real ${respaldo()}. You buy it from Uniswap or PancakeSwap, not from us. `, `Its issuer doesn't offer it in some countries, among them the United States, the European Union, the United Kingdom, Australia and Japan, and it can freeze the tokens. `, enlace('https://www.binance.com/en/learn/bstocks', 'Read its terms'), ' before you buy.']
      : ["The copy has no exchange, so this page plays it, at NVIDIA's last price on Lista. The rest is real code."]));
    alEscribir(preciar);
  }
  async function preciar(sigue) {
    const k = E.cadena, con = moneda(), n = campo('pago'), tengo = E.de.dinero[con] - (k.modo ? k.modo.queda : 0n), t = $('comprar-t'), b = $('b-comprar'), V = conLoOculto() ? secreto() : null;
    b.textContent = `Buy ${nombre()}`;
    b.disabled = true;
    if (V && E.ocupado) return; // what it said when it was pressed is what is being done
    const pega = V && V.pega(n ? num(n) : 0);
    if (pega) { t.textContent = pega; return; }
    if (!n) { t.textContent = `Write how much to spend. You have ${con === 'BNB' ? cto(num(tengo)) : dos(num(tengo))} ${con}.`; return; }
    if (k.modo && (n > tengo || E.de.deuda)) { t.textContent = E.de.deuda ? 'What you borrow stays there, to pay it back. Shares are bought before borrowing.' : `There are ${dos(num(tengo))} USDC to spend.`; return; }
    const c = await (k.modo ? k.modo.cotizar(n) : cotizar({ con, n }));
    if (!sigue()) return;
    if (!c) { t.textContent = `Nobody sells ${E.m.symbol} for that much on Uniswap or PancakeSwap right now.`; return; }
    const sale = num(c.sale), gastado = con === 'BNB' ? null : num(n);
    const cada = gastado ? ` at ${usd(gastado / sale)} each` : '';
    const caro = gastado && gastado / sale / E.de.precio - 1 > 0.02;
    t.replaceChildren('About ', el('b', {}, cosas(cto(sale))), `${cada}${c.casa ? `, from ${c.casa.nombre}` : ''}. `, caro ? el('span', { class: 'alta' }, `That is ${((gastado / sale / E.de.precio - 1) * 100).toFixed(1)}% over ${lugar()}'s price. `) : '', ...(V ? V.antes(num(n)) : [`You have ${con === 'BNB' ? cto(num(tengo)) : dos(num(tengo))} ${con}.`]));
    if (V) { b.disabled = E.ocupado; return; }
    const viene = secreto() && secreto().viene();
    if (viene) t.append(` ${viene}`);
    else if (k.propia && vacia()) t.append(' ', el('button', { class: 'enlace', type: 'button' }, 'Put some money in'), '.');
    const deje = k.real && !k.modo && n <= tengo && E.de.dinero.BNB - (con === 'BNB' ? n : 0n) < GAS;
    if (deje) t.append(el('span', { class: 'alta' }, ' Keep a little BNB in the wallet for the gas. A few cents are enough.'));
    b.disabled = E.ocupado || n > tengo;
  }
  const permitir = async (token, casa, n, texto) => {
    const [r] = await E.cadena.varias([L.permiso(token, E.cadena.quien, casa)]);
    return r.ok && A.palabras(r.data)[0] >= n ? [] : [{ t: texto, tx: () => L.aprobar(token, casa, n) }];
  };
  /** What is missing of BNB's token to have `n` of it, out of the BNB that there is: a step of its own. */
  const envolver = (n) => (esBnb() && n > E.de.enToken ? [{ t: `Turn ${cto(num(n - E.de.enToken))} BNB into its token`, tx: ((falta) => () => VN.envolver(falta))(n - E.de.enToken) }] : []);
  /** The steps of a swap: letting the exchange take the money, and the swap at a price asked again just before. */
  async function pasosDeCambio({ con, n, vender }) {
    const c = await cotizar({ con, n, vender }), m = E.m, k = E.cadena;
    if (!c) throw new Error('Nobody swaps that much right now.');
    const D = L.DINERO[con], entra = vender ? m.collateral : D.token, sale = vender ? D.token : m.collateral;
    const que = vender ? cosas(cto(num(n)), m) : `${con === 'BNB' ? cto(num(n)) : dos(num(n))} ${con}`;
    if (!c.casa) return [{ t: `Swap ${que}`, propio: async () => (await k.mundo.cambiar({ vende: entra, compra: sale, n, sale: c.sale })).hash }];
    const antes = entra === D.token && D.nativo ? [] : [...(vender ? envolver(n) : []), ...await permitir(entra, c.casa.router, n, `Let ${c.casa.nombre} take ${que}`)];
    return [...antes, {
      t: vender ? `Sell ${cto(num(n))} ${nombre()} for ${con}` : `Buy ${nombre()} with ${que}`,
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
    $('dejo').parentNode.hidden = !d.acciones && d.colateral > 0; // all of them are at Lista already
    $('pido-u').textContent = E.m.loanSymbol;
    limites(!tocado);
  }
  /** How much can be borrowed with those shares, and what would come of it. */
  function limites(propon = false) {
    const d = E.de, t = $('pedir-t'), b = $('b-pedir'), r = $('pido-r');
    const { acciones } = pedido();
    // with money of ours, a little under Lista's limit: any closer and the shares could be sold before Shield paid
    const con = cuentas(acciones), hasta = E.cadena.modo ? con.valor * E.cadena.modo.hasta : con.maximo * 0.995, tope = Math.min(hasta / d.prestado - d.deuda, d.hay), min = d.deuda ? 0 : d.minimo;
    const cabe = tope >= min && tope > 0;
    r.disabled = $('pido').disabled = !cabe;
    r.min = min.toFixed(2); r.max = Math.max(min, tope).toFixed(2); r.step = '0.01';
    if (propon) $('pido').value = cabe && !(d.deuda && !acciones) ? abajo(Math.max(min + 0.01, Math.min(tope, (con.valor * (E.cadena.modo ? E.cadena.modo.propone : privado() ? privado().propone(E.m) : PROPONE[E.cadena.real])) / d.prestado - d.deuda)), 2) : '';
    const { deuda } = pedido(), nuevo = cuentas(acciones, deuda);
    r.value = deuda;
    r.style.setProperty('--lleno', `${Math.max(0, Math.min(100, ((deuda - min) / Math.max(0.01, tope - min)) * 100))}%`);
    b.textContent = deuda ? `Borrow ${dos(deuda)} ${E.m.loanSymbol}${d.deuda ? ' more' : ''}` : acciones && d.deuda ? `Lock ${cosas(cto(acciones))} more` : d.deuda ? 'Borrow more' : 'Borrow';
    b.disabled = E.ocupado || !(deuda || (acciones && d.deuda)) || !d.abierta || (!!deuda && (deuda > tope + 0.005 || d.deuda + deuda < d.minimo)) || acciones > d.acciones + 1e-9;
    if (!d.abierta) t.textContent = `Lista has ${enFrase()} switched off right now, so nobody can borrow against it.`;
    else if (!d.colateral && d.hay < d.minimo) t.textContent = `Nobody lends against ${enFrase()} on ${lugar()} right now. Today they do against ${E.mercados.filter(presta).map(nombre).join(', ').replace(/, ([^,]*)$/, ' and $1')}.`;
    else if (!d.acciones && !d.colateral) t.textContent = `You have no ${E.m.casa ? enFrase(E.m) : `${nombre()} shares`} yet. Buy some first.`;
    else if (acciones > d.acciones + 1e-9) t.textContent = `You have ${cosas(cto(d.acciones))}.`;
    else if (!cabe) t.textContent = d.hay < Math.max(d.minimo, 1) ? `${lugar()} has nothing left to lend against ${enFrase()} right now.` : d.deuda ? `That's all ${E.m.casa ? `this ${enFrase(E.m)}` : 'these shares'} can take.` : `${E.m.casa ? 'A loan here is of at least' : 'Lista lends from'} ${dos(d.minimo)} ${E.m.loanSymbol}, and ${lugar()} lets you borrow up to ${con.lltv.toFixed(0)}% of what ${E.m.casa ? `your ${suyo()} is` : 'the shares are'} worth. You need about ${usd((d.minimo * d.prestado) / (con.lltv / 100))} of them, and these are ${usd(con.valor)}.`;
    else if (deuda && d.deuda + deuda < d.minimo) t.textContent = `${E.m.casa ? 'A loan here is of at least' : 'Lista lends from'} ${dos(d.minimo)} ${E.m.loanSymbol}.`;
    else if (deuda > tope + 0.005) t.textContent = `Up to ${dos(tope)} ${E.m.loanSymbol}.${E.cadena.modo ? ` Any closer to Lista's limit, and it could sell the shares before Shield has time to pay.` : ''}`;
    else if (!nuevo.limite) t.textContent = `Up to ${dos(tope)} ${E.m.loanSymbol}.`;
    else if (!deuda && !acciones && d.deuda) t.textContent = `You owe ${dos(d.deuda)} ${E.m.loanSymbol}. You could borrow up to ${dos(tope)} more, and your loan would break sooner.`;
    else t.replaceChildren(`They can take your ${suyo()} if `, enFrase(), ' falls ', el('b', { class: nuevo.caida < 10 ? 'alta' : null }, `${nuevo.caida.toFixed(1)}%`), `, to ${usd(nuevo.limite)}. Everyone will see that price.${d.anual == null || d.anual < 0.05 ? '' : ` ${lugar()} charges ${d.anual.toFixed(1)}% a year today.`}`);
    dibujar();
  }

  // ----- paying back and leaving
  function pintarCierre() {
    const d = E.de, m = E.m, u = m.loanSymbol, tengo = num(d.dinero[u] || 0n), modo = E.cadena.modo;
    $('f-acabar').hidden = !modo;
    // with an agent, the way back is as quiet as the way in
    $('c-fuera').hidden = !(secreto() && !d.deuda && !d.colateral && !d.acciones && num(d.dinero.USDC) + num(d.dinero.USDT) >= 1);
    if (modo) { $('f-devolver').hidden = $('f-retirar').hidden = $('f-vender').hidden = $('c-nada').hidden = true; return modo.cierre(); }
    $('f-devolver').hidden = !d.deuda;
    $('f-retirar').hidden = !d.colateral || !!d.deuda;
    $('f-vender').hidden = !d.acciones || !(E.comprar || !E.cadena.real);
    $('c-nada').hidden = !!(d.deuda || d.colateral || d.acciones) || !$('c-fuera').hidden;
    if (d.deuda) {
      if (!tocado) $('devuelvo').value = arriba(d.deuda);
      const n = campo('devuelvo'), todo = n && num(n) >= d.deuda - 0.005, queda = d.deuda - (n ? num(n) : 0);
      const mal = !n ? 'Write how much.' : !todo && !m.casa && queda < d.minimo ? `Lista doesn't keep loans under ${dos(d.minimo)} ${u}: pay all of it back, or at most ${dos(Math.max(0, d.deuda - d.minimo))}.` : (todo ? d.deuda : num(n)) > tengo ? `You have ${dos(tengo)} ${u}, so ${dos((todo ? d.deuda : num(n)) - tengo)} are missing.` : '';
      $('devolver-t').textContent = mal || (todo ? `All of it, with the interest up to that moment. Then you can take your ${suyo()} out.` : `You would still owe ${dos(queda)} ${u}.`);
      $('b-devolver').textContent = n ? `Pay back ${dos(todo ? d.deuda : num(n))} ${u}` : 'Pay back';
      $('b-devolver').disabled = E.ocupado || !!mal;
    }
    $('retirar-t').textContent = `You owe nothing. ${cto(d.colateral)} ${letrasDe(m)} ${m.casa ? 'is' : 'are'} waiting at ${lugar(m)}.`;
    $('b-retirar').disabled = E.ocupado;
    if (!$('f-vender').hidden) {
      // the BNB that somebody has isn't put up for sale for them
      if (!tocado) $('vendo').value = esBnb(m) ? (num(d.enToken) >= 1e-6 ? abajo(num(d.enToken), 6) : '') : abajo(d.acciones, 6);
      alEscribir(tasar);
    }
  }
  const arriba = (x) => (Math.ceil(x * 100 - 1e-9) / 100).toFixed(2);
  const enVenta = () => { const n = campo('vendo'); return n && num(n) >= E.de.acciones - 1e-6 ? E.de.accionesRaw : n; };
  /** Shares are always sold for USDC, which is what these loans are in. */
  const porVender = () => 'USDC';
  async function tasar(sigue) {
    const n = enVenta(), t = $('vender-t'), b = $('b-vender');
    b.disabled = true;
    if (!n) { t.textContent = E.m.casa ? 'Write how much.' : 'Write how many shares.'; return; }
    const c = await cotizar({ con: porVender(), n, vender: true });
    if (!sigue()) return;
    t.textContent = c ? `About ${dos(num(c.sale))} ${porVender()}${c.casa ? `, from ${c.casa.nombre}` : ''}.` : 'Nobody buys them on Uniswap or PancakeSwap right now.';
    b.disabled = E.ocupado || !c || n > E.de.accionesRaw;
  }

  // ----- signing
  /** Some transactions, one after another, and how each goes. Each one is tried on the chain before it is signed. */
  async function firmar(pasos, despues) {
    if (E.ocupado) return;
    const k = E.cadena, s = $('accion'), fija = s.disabled;
    E.ocupado = s.disabled = true; // what is being bought isn't changed halfway
    fallo('');
    const li = pasos.map(({ t }) => el('li', {}, el('strong', {}, t), el('span')));
    $('firmas').replaceChildren(...li);
    pintarPanel();
    $('firmas').scrollIntoView({ block: 'nearest', behavior: quieto ? 'auto' : 'smooth' }); // under a long form, they are out of sight
    let i = 0;
    try {
      for (; i < pasos.length; i++) {
        const p = pasos[i], dice = (...x) => li[i].lastChild.replaceChildren(...x);
        li[i].className = 'ahora';
        let hash;
        if (p.propio) hash = await p.propio(dice);
        else {
          dice('Trying it on the chain');
          const tx = await probada(p.tx, i > 0);
          dice(E.cadena.real && !E.cadena.propia ? 'Sign it in your wallet' : '');
          hash = await E.cadena.enviar(tx, p.t);
          dice('Waiting for BNB Chain');
          await E.cadena.esperar(hash);
        }
        if (E.cadena !== k) return; // they have closed it meanwhile
        li[i].className = 'si';
        dice(E.cadena.real && hash ? enlace(`https://bscscan.com/tx/${hash}`, 'Done') : 'Done');
        if (E.alFirmar && hash && k.propia) E.alFirmar({ t: p.t, hash });
      }
      tocado = false;
      await leer();
      if (despues) despues();
    } catch (e) {
      if (E.cadena !== k && !e.avisa) return; // nobody is there to read it
      if (li[i]) { li[i].className = ''; li[i].lastChild.replaceChildren(); }
      fallo(L.porque(e));
    } finally {
      E.ocupado = false;
      if (E.cadena === k) s.disabled = fija;
      pintarPanel();
    }
  }
  /** The node that answers may not have seen the step before yet: it is asked again for a few seconds. */
  async function probada(hacer, hayAntes) {
    for (let v = 0; ; v++) {
      const tx = await hacer();
      try { const x = await E.cadena.probar(tx); if (tx.venus && VN.niega(x)) throw Object.assign(new Error(`Venus says no to that (code ${VN.niega(x)})`), { suyo: true }); return tx; } catch (e) { if (!hayAntes || v >= 5) throw e; await pausa(1500); }
    }
  }

  const q = () => L.casa(E.m, E.cadena.contratos.moolah);
  $('p-comprar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = campo('pago');
    if (!n || E.ocupado) return;
    const trae = conLoOculto() ? [secreto().traer(num(n))] : [];
    try { await firmar(E.cadena.modo ? E.cadena.modo.comprar(n) : [...trae, ...await pasosDeCambio({ con: moneda(), n, vender: false })], () => { E.escrito = false; abrir('pedir'); }); } catch (x) { fallo(L.porque(x)); }
  });
  $('p-pedir').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (E.ocupado) return;
    const m = E.m, yo = E.cadena.quien, x = pedido();
    const n = x.acciones >= E.de.acciones - 1e-6 ? E.de.accionesRaw : x.accionesRaw;
    try {
      if (E.cadena.modo) return await firmar(E.cadena.modo.pedir(n, x.deudaRaw), () => abrir('defender'));
      const pasos = [];
      if (n) pasos.push(...envolver(n), ...await permitir(m.collateral, q().toma, n, `Let ${lugar(m)} take ${cosas(cto(num(n)), m)}`), { t: `Lock ${cto(num(n))} ${nombre()} at ${lugar(m)}`, tx: () => q().dejar(m, n, yo) });
      // what is kept at Venus backs nothing until it is said that it does
      if (q().entrar && !E.de.dentro) pasos.push({ t: `Use the ${letrasDe(m)} to borrow`, tx: () => q().entrar() });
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
      await firmar([...await permitir(m.loan, q().cobra, deja, `Let ${lugar(m)} take ${dos(num(deja))} ${m.loanSymbol}`),
        { t: todo ? 'Pay all of it back' : `Pay back ${dos(num(n))} ${m.loanSymbol}`, tx: () => q().devolver(m, todo ? { partes: d.partes } : { n }, E.cadena.quien) }]);
    } catch (x) { fallo(L.porque(x)); }
  });
  $('f-retirar').addEventListener('submit', (e) => { e.preventDefault(); const n = E.de.colateralRaw, v = E.de.vales; firmar([{ t: `Take ${cto(num(n))} ${nombre()} out of ${lugar()}`, tx: () => q().retirar(E.m, n, E.cadena.quien, v) }, ...(esBnb() ? [{ t: 'Turn its token back into BNB', tx: () => VN.desenvolver(n + E.de.enToken) }] : [])]); });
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
    if (!d.deuda) { caja.replaceChildren(el('p', { class: 'pista' }, k.mira ? `${corta(k.quien)} owes nothing against ${enFrase()} on ${lugar()}.` : 'There is nothing to defend yet. Borrow first.')); return; }
    const c = cuentas(), l = Number(m.lltv) / 1e18;
    if (k.quien.toLowerCase() === NUESTRO.toLowerCase() && m.symbol === 'NVDAB') {
      caja.replaceChildren(el('p', { class: 'suceso' }, 'This one is ours, and Shield is behind it.'), el('p', { class: 'pista' }, `Everyone can see that it breaks at ${usd(c.limite)}. How much is hidden behind it, and when it pays, only its owner knows.`), el('a', { class: 'boton', href: 'verificar.html' }, 'See what it has paid'));
      return;
    }
    // where Shield would step in with its usual rules, and how much it would pay
    const reglas = m.casa ? REGLAS_VENUS : REGLAS, disparo = l - reglas.disparo, objetivo = l - reglas.objetivo;
    const actua = c.limite * (l / (disparo * (1 - reglas.caida)));
    const ya = actua >= d.precio;
    let paga = ya ? d.deuda - (c.valor * (1 - reglas.caida) * objetivo) / d.prestado : d.deuda * (1 - objetivo / disparo);
    if (d.deuda - paga < d.minimo) paga = d.deuda;
    caja.replaceChildren(
      el('p', { class: 'suceso' }, `Everyone can see that ${k.mira ? 'this loan' : 'your loan'} breaks at ${usd(c.limite)}.`),
      el('p', { class: 'pista' }, ya ? `That is only ${c.caida.toFixed(1)}% away. With its usual rules, Shield would pay ` : `With its usual rules, Shield would pay about `, el('b', {}, `${dos(paga)} ${m.loanSymbol}`), paga === d.deuda ? `, which is all of it because ${m.casa ? 'what would be left is too little' : `Lista doesn't keep loans under ${dos(d.minimo)}`}, ${ya ? 'right now' : `if ${enFrase()} fell to ${usd(actua)}`}, from money nobody can see.` : ya ? ' of it right now, from money nobody can see.' : ` of it if ${enFrase()} fell to ${usd(actua)}, from money nobody can see. Nothing would be sold.`),
      ...deLosDemas(k).filter(Boolean));
  }
  /** Who else than us has Shield behind a loan: whoever makes an agent of their own, while there is room. It needs no
   * leave to pay somebody's debt, so any loan can have one, and the wallet that borrowed signs nothing. */
  function deLosDemas(k) {
    const V = window.shieldPrivado, copia = k.mira ? null : el('a', { class: 'boton secundario', href: 'crash.html' }, 'See it work on a copy');
    return (V && V.oferta()) || [el('p', { class: 'pista' }, 'Today it defends our own loan, and those of a few people with an agent of their own. There is no room for more right now.'), copia, V && !k.propia ? V.yaTengo() : null];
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
    if (E.linea) E.escala = { desde: Math.min(E.linea.desde, hasta * 0.98), hasta: E.linea.hasta };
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
  /** Whether somebody lends against that share today: of a hundred that Lista takes, a handful. While it isn't known how much
   * is left in each, the ones that usually have it. */
  const presta = (m) => !E.cadena || !E.cadena.real || !!E.cadena.modo || (L.defiende(m) && !(E.quedan.get(m.id) < L.POCO) && !(m.casa && !E.venus));
  /** Everything that somebody has on loan: on Lista and, once its contract is there, on Venus. `mas`: how it is asked on Lista. */
  const losPrestamos = async (quien, mas = {}) => {
    const pedir = (params) => rpc('eth_call', params), [l, v] = await Promise.all([P.leer({ quien, mercados: E.radar.markets, pedir, ...mas }), E.venus ? P.leer({ quien, mercados: VN.MERCADOS, contratos: VN.contratos(P.LISTA), pedir }).catch(() => []) : []]);
    // what is owed there is of the whole account: it goes with what backs the most of it
    const suyas = v.filter((x) => x.colateral > 0n), vale = (x) => num(x.colateral) * (Number(x.estado.precio) / 1e36), mayor = suyas.reduce((a, x) => (!a || vale(x) > vale(a) ? x : a), null);
    return [...l, ...suyas.map((x) => (x === mayor ? x : { ...x, deuda: 0n }))];
  };
  /** Whether loans on Venus can be had from here: once its contract is on the chain, it is for ever. */
  const mirarVenus = async () => {
    // the app of before can't read what is signed there, nor keeps an address for it
    if (window.shieldMovil && !(((window.shieldMovil.cartera || {}).suyas || []).length >= L.numeroDe(VN.MERCADOS[2].id))) return false;
    try { E.venus = E.venus || localStorage.getItem('shield.venus') === 'si'; } catch (e) { /* private browsing */ }
    if (E.venus) return true;
    const c = await rpc('eth_getCode', [VN.ADAPTADOR, 'latest']).catch(() => '0x');
    if (!c || c.length < 10) return false;
    try { localStorage.setItem('shield.venus', 'si'); } catch (e) { /* asked again the next time */ }
    return (E.venus = true);
  };
  const mirarQuedan = async (k) => {
    const l = L.mercados(E.radar).filter((m) => L.defiende(m) && !(m.casa && !E.venus)), r = await k.varias(L.loQueQueda(P.LISTA.moolah, l)).catch(() => []);
    l.forEach((m, i) => { const x = L.queda(r[i]); if (x !== null) E.quedan.set(m.id, x); });
  };
  /** The shares to choose from: the visitor's first, and then those that one can borrow against. */
  function opciones(suyas) {
    const s = $('accion'), op = (m) => el('option', { value: m.symbol }, nombre(m));
    const mias = E.mercados.filter((m) => suyas.has(m.symbol)), otras = E.mercados.filter((m) => !suyas.has(m.symbol)), hay = otras.filter(presta), resto = hay.length || mias.length ? hay : otras;
    const lugar = (m) => (PRIMERAS.indexOf(m.symbol) + 1 || 99);
    resto.sort((a, b) => lugar(a) - lugar(b) || nombre(a).localeCompare(nombre(b)));
    const grupos = [['Shares, on Lista', resto.filter((m) => !m.casa)], ['Crypto, on Venus', resto.filter((m) => m.casa)]].filter(([, l]) => l.length).map(([t, l]) => el('optgroup', { label: t }, l.map(op)));
    if (E.cadena.mira) s.replaceChildren(...(mias.length ? mias : resto.slice(0, 1)).map(op));
    else if (mias.length || grupos.length > 1) s.replaceChildren(...(mias.length ? [el('optgroup', { label: 'Yours' }, mias.map(op))] : []), ...grupos);
    else s.replaceChildren(...[...mias, ...resto].map(op));
    s.disabled = s.options.length < 2;
    return mias[0] || resto[0];
  }
  /** The two houses, to go from one to the other: shares on Lista, and the rest on Venus. */
  function pintarCasas() {
    const k = E.cadena, hay = !!(k && k.real && !k.modo && !k.mira && E.venus && E.mercados.some((m) => m.casa && presta(m)));
    $('casas').hidden = !hay;
    for (const b of $('casas').children) b.setAttribute('aria-pressed', (b.value || 'Lista') === lugar());
  }
  const ultimaDe = {};
  for (const b of $('casas').children) b.addEventListener('click', () => {
    const casa = b.value || 'Lista';
    if (E.ocupado || casa === lugar()) return;
    const l = [...$('accion').options].map((o) => E.mercados.find((m) => m.symbol === o.value)).filter((m) => m && lugar(m) === casa), a = l.find((m) => m.symbol === ultimaDe[casa]) || l[0];
    if (a) elegir(a.symbol).then(() => { if (E.de && E.pestana !== 'dinero') abrir(E.pestana === 'defender' && E.de.deuda ? 'defender' : queToca()); }).catch((e) => fallo(L.porque(e)));
  });
  async function elegir(simbolo) {
    E.m = E.mercados.find((m) => m.symbol === simbolo);
    ultimaDe[lugar()] = simbolo;
    E.de = null;
    tocado = false;
    $('app').classList.add('leyendo'); // until BNB Chain says how this one is, nothing of the last one is in sight
    $('accion').value = simbolo;
    $('icono').replaceChildren(window.shieldAccion(simbolo));
    $('precio').textContent = '';
    $('firmas').replaceChildren();
    dibujar();
    await leer();
  }

  /** Opens a wallet. `cuarto`: the room it is opened in; without it, the one that what it has asks for. `simbolo`: the loan that
   * is wanted, if it has it. One that is opened again stays at the loan that was on the screen. */
  async function entrar(cadena, titulo, cuarto = '', simbolo = null) {
    cadena.quien = L.conMayusculas(cadena.quien);
    const quiere = E.cadena && E.m && E.cadena.quien === cadena.quien ? E.m.symbol : simbolo;
    // whoever was further down, looking for their wallet, sees what it has
    if (!$('entrar').hidden) scrollTo(0, 0);
    cadena.titulo = titulo;
    if (window.shieldPrivado) window.shieldPrivado.soloDe(cadena.quien);
    E.cadena = cadena;
    E.de = E.escala = null;
    E.vivos = new Set();
    E.escrito = E.pagaCon = E.deDonde = false; // what was written for another wallet
    $('pago').value = SUELTO;
    caida = null;
    $('p-defender').dataset.fase = '';
    $('entrar').hidden = $('b-arriba').hidden = true;
    $('usar').hidden = $('menu').hidden = false;
    $('menu').open = false;
    $('dir').textContent = cadena.real ? corta(cadena.quien) : 'Practice';
    $('menu-dir').textContent = `${titulo}: ${cadena.quien}`;
    $('menu-ver').hidden = $('b-copiar-menu').hidden = !cadena.real;
    $('f-renombrar').hidden = !cadena.propia;
    $('b-nombre').hidden = true;
    if (cadena.propia) $('menu-nombre').value = (W.guardada() || {}).nombre || 'Shield wallet';
    $('menu-ver').href = `https://bscscan.com/address/${cadena.quien}#tokentxns`;
    // with one's own wallet there is nothing to explain: it is real, and the header says which
    $('donde').hidden = !(cadena.modo || cadena.mira || !cadena.real);
    $('donde').textContent = cadena.modo ? 'Real money of ours, on BNB Chain' : cadena.mira ? `You are looking at the loan of ${corta(cadena.quien)}` : "Practice: a copy of BNB Chain, in your browser. Nothing here is real";
    // a loan that is only looked at has nothing to sign, and can have an agent behind it all the same
    $('cuartos').hidden = !!cadena.mira && !privado();
    $('c-prestamo').hidden = !!cadena.mira;
    $('mia').hidden = !cadena.propia;
    E.paso = '';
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
        if (privado()) E.mercados = privado().mercados(E.mercados, E.radar);
        await mirarVenus();
        const [prestamos, saldos] = await Promise.all([
          losPrestamos(cadena.quien),
          cadena.mira ? [] : cadena.varias(E.mercados.map((m) => L.saldo(m.collateral, cadena.quien))),
          cadena.mira ? null : mirarQuedan(cadena),
        ]);
        if (E.venus) semanaDeVenus().then((si) => { if (si) dibujar(); });
        if (E.cadena !== cadena) return;
        for (const x of prestamos) if (x.deuda > 0n) E.vivos.add(x.m.id.toLowerCase());
        // a loan counts in the market where it is, and the largest one of each share
        const usdDe = (x) => num(x.deuda) * (x.estado.usdPrestado || 1);
        for (const x of prestamos.sort((a, b) => usdDe(a) - usdDe(b))) { suyas.add(x.m.symbol); E.mercados = [x.m, ...E.mercados.filter((m) => m.symbol !== x.m.symbol)]; }
        saldos.forEach((x, i) => { if (x.ok && A.palabras(x.data)[0] > 0n) suyas.add(L.mercados(E.radar)[i].symbol); });
        if (cadena.mira && !prestamos.length) throw new Error(`${corta(cadena.quien)} has no loan against a share on Lista${E.venus ? ', nor one of these on Venus' : ''}.`);
      } else {
        E.mercados = [cadena.mercado];
      }
      const primera = opciones(suyas), m = (quiere && E.mercados.find((x) => x.symbol === quiere && (suyas.has(quiere) || !cadena.mira))) || primera;
      // the room is chosen once it is known what there is: nothing changes under the visitor's finger
      E.pestana = '';
      for (const c of Object.keys(CUARTOS)) { $('cuarto-' + c).hidden = true; marca($('c-' + c), false); }
      $('c-dinero').tabIndex = 0;
      await elegir(m.symbol);
      if (E.cadena !== cadena) return;
      if (cadena.modo) $('pago').value = abajo(Math.max(0, num(E.de.dinero.USDC - cadena.modo.queda)), 2);
      const pobre = num(E.de.dinero.USDC) + num(E.de.dinero.USDT) < 1;
      // whoever has gone into one meanwhile stays there
      if (!E.pestana) abrir(cuarto || (E.de.deuda || cadena.mira ? 'defender' : E.de.acciones ? 'pedir' : E.de.colateral ? 'cerrar' : cadena.propia && pobre ? 'dinero' : 'comprar'));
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
    $('usar').hidden = $('menu').hidden = true;
    $('entrar').hidden = false;
    $('mia').hidden = $('clave').hidden = true;
    $('clave').textContent = '';
    $('dir').textContent = '';
    delete $('app').dataset.cuarto;
    pintarNueva();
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

  function mirar(a, simbolo = null) {
    if (!P.esDireccion(a)) { fallo("That isn't an address of BNB Chain. It is 0x and 40 more letters and numbers."); return; }
    history.replaceState(null, '', `#a=${a}${simbolo ? `&m=${simbolo}` : ''}`); // what goes after the # is never sent to a server
    entrar({ ...enBnb(a), mira: true }, 'You are looking at', '', simbolo);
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
    $('entrar-t').textContent = `${hay.length ? '' : movil ? 'MetaMask has its own browser, and this page opens in it. ' : "There is no wallet in this browser. If you have MetaMask or another one, open this page where it's installed. "}To practise, you get $1,000 that isn't real, on a copy of BNB Chain.`;
    for (const b of $('carteras').children) b.classList.toggle('secundario', b.tagName === 'A' || !!W.guardada());
    // on a phone, a page that finds a wallet is inside that wallet's own browser: that is what its owner has come with
    const dentro = movil && hay.length > 0;
    $('entrar').classList.toggle('en-cartera', dentro);
    if (dentro && !$('suya').hidden) $('suya').open = true;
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
  /** Whether this browser can make one: null until it says. */
  let hayPasaporte = null;
  /** Another of the wallets that this browser knows: its name and its address, and a way to take it off the list. */
  function otra(x) {
    const suyo = x.nombre || 'Shield wallet', abre = el('button', { type: 'button' }, el('b', {}, suyo), el('span', {}, corta(x.direccion)));
    const quita = el('button', { type: 'button', class: 'quitar', title: 'Take it off this list', 'aria-label': `Take ${suyo} ${corta(x.direccion)} off this list` }, '×');
    abre.addEventListener('click', () => { if ($('b-nueva').disabled) return; W.elegir(x.id); pintarNueva(); nueva(); });
    quita.addEventListener('click', () => { W.olvidar(x.id); pintarNueva(); });
    return el('li', {}, abre, quita);
  }
  /** The wallets that this browser has made. New ones are made in the app for phones; here too, on a phone that can, for
   * whoever would rather not install anything. */
  function pintarNueva() {
    const l = W.todas(), g = l[0];
    pintarArriba();
    $('nueva').hidden = !g;
    if (g) {
      $('b-nueva').textContent = `Open ${g.nombre && g.nombre !== 'Shield wallet' ? g.nombre : 'your wallet'} ${corta(g.direccion)}`;
      $('b-nueva').classList.toggle('secundario', !$('prestado').hidden);
      $('nueva-t').textContent = `With ${CON}. It was made in this browser, and its key is kept nowhere.`;
    }
    $('otras').hidden = l.length < 2;
    $('otras').replaceChildren(...l.slice(1).map(otra));
    $('aqui').hidden = !hayPasaporte;
    $('b-hacer').hidden = !movil; // on a computer, what makes wallets is the app that its code leads to
    $('b-hacer').textContent = `Make ${g ? 'another' : 'one'} in this browser, with ${CON}`;
  }
  const direccionDe = (clave) => L.conMayusculas(window.shieldEvm.direccion(clave));
  /** The button at the top: the wallet that this browser has, or the way to the app, where they are made. */
  function pintarArriba() {
    const b = $('b-arriba'), tiene = !!W.guardada();
    b.hidden = !!E.cadena || !!E.viene; // while the money of a trial is on its way, there is no other wallet to open
    b.textContent = tiene ? 'Open wallet' : 'Get the app';
    E.arriba = tiene ? () => nueva() : alApp;
  }
  /** To the app for phones: its card, on this same page. */
  const alApp = () => { $('get').scrollIntoView({ block: 'center', behavior: quieto ? 'auto' : 'smooth' }); $('get').focus({ preventScroll: true }); };
  /** What a wallet that has just been opened here is, to go in with it: its key is in this page, or in the phone. */
  const suya = (x) => ({ ...enBnb(x.direccion, { clave: x.clave, movil: x.movil }), propia: true });
  /** Opens the wallet of this device, or makes it. With `otra`, a new one. With `mia`, one that its owner has and this browser
   * doesn't know: they choose its passkey. With `agente`, its agent too, though nothing here says that it has one. */
  async function nueva({ mia = false, agente = false, otra: mas = false } = {}) {
    const b = $('b-nueva'), V = window.shieldPrivado;
    b.disabled = $('b-arriba').disabled = true;
    fallo('');
    try {
      await Promise.all([window.shieldMovil ? null : guion('evm.js'), guion('qr.js')]);
      const g = mas ? null : W.guardada();
      // with an agent of its own, the same look at the phone opens both
      const x = mia ? await W.abrir(direccionDe, { cualquiera: true }) : !g ? await W.crear(direccionDe, '') : (g.agente || agente) && V ? await V.abrir() : await W.abrir(direccionDe);
      if (mia && V) V.puedeTener();
      guardar(null);
      history.replaceState(null, '', location.pathname);
      await entrar(suya(x), 'Your wallet');
    } catch (e) {
      fallo(e.name === 'NotAllowedError' ? 'It was cancelled, or it took too long. Nothing happened.' : L.porque(e));
    } finally { b.disabled = $('b-arriba').disabled = false; pintarNueva(); }
  }
  $('b-nueva').addEventListener('click', () => nueva());
  // the name of the wallet that is open, in the menu under its address: the device's list of passkeys gets it too
  $('menu-nombre').addEventListener('input', () => { $('b-nombre').hidden = false; $('b-nombre').textContent = 'Save'; });
  $('f-renombrar').addEventListener('submit', (e) => {
    e.preventDefault();
    W.nombrar($('menu-nombre').value);
    $('menu-nombre').value = (W.guardada() || {}).nombre || 'Shield wallet';
    $('menu-nombre').blur();
    $('b-nombre').textContent = 'Saved';
    setTimeout(() => { $('b-nombre').hidden = true; }, 1600);
  });
  $('b-ya-tengo').addEventListener('click', () => nueva({ mia: true }));
  $('b-hacer').addEventListener('click', () => nueva({ otra: true }));
  $('b-arriba').addEventListener('click', () => E.arriba && E.arriba());
  $('b-propia').addEventListener('click', () => nueva());
  $('b-sigue').addEventListener('click', () => abrir('comprar', true));
  $('b-practica').addEventListener('click', () => { salir(); ensayar(); });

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
    if (window.shieldMovil) { window.shieldMovil.pedir('copiar', { texto }).then(() => dice('Copied'), () => dice('Select it and copy it')); return; }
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
    }
    const hay = [['BNB', d.dinero.BNB], ['USDT', d.dinero.USDT], ['USDC', d.dinero.USDC], [E.m.symbol, d.accionesRaw]].filter(([, x]) => x > 0n).map(([t]) => t);
    if (window.shieldPrivado) window.shieldPrivado.pintar();
    $('f-enviar').hidden = !hay.length;
    if ([...$('envio-que').options].map((o) => o.value).join() !== hay.join()) $('envio-que').replaceChildren(...hay.map((t) => el('option', { value: t }, t)));
  }
  $('b-copiar').addEventListener('click', () => copiar($('b-copiar'), E.cadena.quien));
  $('b-copiar-menu').addEventListener('click', () => copiar($('b-copiar-menu'), E.cadena.quien));
  // on the device of Shield's owner, the way to the owner's side (console.js)
  try { $('quien').hidden = !localStorage.getItem('shield.dueno'); } catch (e) { /* private browsing */ }
  // the menu under the address closes with a tap anywhere else, or with Escape
  document.addEventListener('click', (e) => { if ($('menu').open && !$('menu').contains(e.target)) $('menu').open = false; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('menu').open) { $('menu').open = false; $('dir').focus(); } });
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
  for (const p of CUARTOS.prestamo) $('t-' + p).addEventListener('click', () => { tocado = false; abrir(p); });
  const alCuarto = (c) => (c === 'prestamo' ? (E.paso && !$('t-' + E.paso).disabled ? E.paso : queToca()) : CUARTOS[c][0]);
  for (const c of Object.keys(CUARTOS)) $('c-' + c).addEventListener('click', () => { tocado = false; abrir(alCuarto(c)); });
  const conFlechas = (e, l, i, ir) => { const va = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (va) ir(l[(i + va + l.length) % l.length]); };
  $('pestanas').addEventListener('keydown', (e) => { const l = CUARTOS.prestamo.filter((x) => !$('t-' + x).disabled); conFlechas(e, l, l.indexOf(E.pestana), (p) => abrir(p, true)); });
  $('cuartos').addEventListener('keydown', (e) => { const l = Object.keys(CUARTOS).filter((c) => !$('c-' + c).hidden); conFlechas(e, l, l.indexOf(cuartoDe(E.pestana)), (c) => { abrir(alCuarto(c)); $('c-' + c).focus(); }); });
  $('accion').addEventListener('change', () => elegir($('accion').value).catch((e) => fallo(L.porque(e))));
  $('pago').addEventListener('input', () => { E.escrito = true; alEscribir(preciar); });
  $('moneda').addEventListener('change', () => {
    const con = moneda();
    if (con === 'BNB' || E.pagaCon === 'BNB') E.escrito = false; // the same number is another amount
    E.pagaCon = con;
    if (E.de) conLoQueHay();
    alEscribir(preciar);
  });
  $('de-donde').addEventListener('change', () => { E.deDonde = true; E.escrito = false; if (E.de) pintarCompra(); });
  $('b-antes').addEventListener('click', () => secreto().ir('manda', 'luego'));
  $('comprar-t').addEventListener('click', (e) => { if (e.target.closest('button')) abrir('dinero', true); });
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
  /** Whether it can make a passkey that opens no wallet: on a computer, somebody's phone or a security key will do too. */
  const puedeLlave = () => (movil ? hayPasaporte : !!window.PublicKeyCredential);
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
  if (a) { $('direccion').value = a; mirar(a, (/[#&]m=([A-Z]{2,12})(?:&|$)/.exec(location.hash) || [])[1] || null); }
  if (location.hash === '#practice') ensayar();

  /** The week of BNB, bitcoin and ether, which the site's own record of shares doesn't have: it is on the chain. */
  let semanas = null;
  const semanaDeVenus = () => (semanas = semanas || VN.semana((ll) => P.agregado(ll, (params) => rpc('eth_call', params))).then((m) => { for (const [k, l] of m) E.series.set(k, l); return m.size > 0; }).catch(() => { semanas = null; return false; }));
  window.shieldUsar = { porOtroCamino: (f) => { via = f; }, cargado, presta, elegir, permitir, alEscribir, suya, GAS, E, el, $, num, dos, usd, cto, corta, enlace, pausa, quieto, rpc, enBnb, irABnb, entrar, salir, leer, pintar, abrir, firmar, fallo, cuentas, guion, carteras, conPasaporte, alApp, direccionDe, CON, puedeLlave, nueva, pintarNueva, qr, copiar, nombre, enFrase, respaldo, semana, semanaDeVenus, losPrestamos, mirarVenus, lugar, cosas, suyo, letrasDe };
})();
