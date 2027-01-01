// Loans with no name on them, in the app for phones. Each share's loan, or that of BNB, bitcoin or ether, lives at an address of its own, that comes out of
// the same words as the wallet and that nothing on the chain ties to it (movil/src/nucleo/llaves.ts). Its money comes from
// the confidential balance and goes back to it: Lista, or Venus, shows a loan, how much it is and where it breaks, and nobody can tell
// whose it is, which others are theirs, or what defends it.
//
// Everything that is done there is one transaction with all its steps (lista.js, `enUna`). It is written here, tried on the
// chain as if the money were there already, and signed by the phone, which reads it by itself. Shield's enclave pays that
// address and then sends it, now or at a random hour (agente/src/planes.mjs). And what this page asks BNB Chain about those
// addresses goes through the enclave too, one address at a time: no node learns who asks, and none is told which ones go
// together.
(function () {
  'use strict';
  const M = window.shieldMovil, U = window.shieldUsar, L = window.shieldLista, A = window.shieldAbi, P = window.shieldPrestamos, VN = window.shieldVenus;
  if (!M || !U) return;
  const { E, el, num, dos, usd, cto, enlace } = U;
  const V = () => window.shieldPrivado;
  const E18 = 10n ** 18n, USDC = L.DINERO.USDC.token, hex = (x) => '0x' + BigInt(x).toString(16);
  /** Money comes and goes in round amounts, which look like anybody's. And what NEAR may take of one on the way. */
  const PASO = 5, MAXIMO = 95, PELLIZCO = 10n ** 16n;
  /** These pools are small, and one can stay away from Lista's price for a while: over this, in %, nothing is bought there. */
  const CARO = 4.5;
  /** BNB Chain's gas price, at least: what the nodes say is sometimes less than what is taken. */
  const GWEI_MINIMO = 50_000_000n;
  const ESPERA = { ya: 40 * 60_000, luego: 7 * 3600_000 };

  // ----- which ones
  /** Whether what is on the screen is done with no name on it. Its owner can choose their wallet instead, in sight. */
  let sin = true;
  const puede = () => !!(M.cartera && M.cartera.suyas && V() && V().hay());
  const igual = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const suya = (m) => (m && L.defiende(m) && M.cartera && M.cartera.suyas ? M.cartera.suyas[L.numeroDe(m.id) - 1] : null) || null;
  /** What the agent knows of that loan. */
  const ficha = (m) => { const y = V() && V().yo(); return (y && m && y.prestamos.find((x) => igual(x.mercado, m.id))) || null; };
  /** How things are for that share: «lista», or what is missing. The apps of before have no address for the loans on Venus, and nothing of it is shown there. */
  function falta(m) {
    if (!M.cartera || !M.cartera.suyas || (L.defiende(m) && !suya(m))) return 'app';
    if (!L.defiende(m)) return 'accion';
    if (!V() || !V().hay()) return 'agente';
    const f = ficha(m);
    return f && f.de && igual(f.de, suya(m)) ? null : f && f.vigilado ? 'vigilado' : 'separar';
  }
  const preguntar = async (metodo, params) => { const r = await V().camino(metodo, params); if (r.error) throw Object.assign(new Error(r.error.message), { data: r.error.data }); return r.result; };
  const varias = (ll) => P.agregado(ll, (params) => preguntar('eth_call', params));
  /** usar.js reads that address, and by this road, while `sin`. */
  E.aparte = (m) => (sin && !falta(m) ? { quien: suya(m), varias } : null);

  // ----- what there is at each
  const pos = new Map();
  let leyendo = null;
  const uno = (x) => (x && x.ok && x.data.length > 2 ? A.palabras(x.data)[0] : 0n);
  async function leerUna(m) {
    const yo = suya(m), c = m.casa ? VN.ADAPTADOR : P.LISTA.moolah, p = L.params(m);
    const r = await varias([L.saldo(m.collateral, yo), L.saldo(USDC, yo), { to: P.MULTICALL, data: A.llamada('getEthBalance(address)', yo) }, { to: c, data: A.llamada('position(bytes32,address)', m.id, yo) },
      { to: c, data: A.llamada('market(bytes32)', m.id) }, { to: c, data: A.llamada('getPrice((address,address,address,address,uint256))', p) }]);
    const w = (i) => (r[i].ok && r[i].data.length > 2 ? A.palabras(r[i].data) : null), q = w(3), mk = w(4), pr = w(5);
    if (!q || !mk || !pr) return;
    const precio = Number(pr[0]) / 1e36, libres = num(uno(r[0])), colateral = num(q[2]), deuda = q[1] ? num(A.deudaDe(q[1], mk[2], mk[3])) : 0;
    pos.set(m.id, { m, precio, libres, colateral, deuda, usdc: num(uno(r[1])), bnb: num(uno(r[2])), ...L.cuentas({ colateral, deuda, precio, lltv: m.lltv }), vale: (libres + colateral) * precio + num(uno(r[1])) - deuda });
  }
  /** Those that have ever been used, one by one and in no order. */
  function leerTodas() {
    if (leyendo) return leyendo;
    leyendo = (async () => {
      if (!puede() || !E.radar) { pos.clear(); return; }
      const l = L.mercados(E.radar).filter((m) => !falta(m) && ficha(m).usada), primera = !pos.size;
      for (const k of pos.keys()) if (!l.some((m) => m.id === k)) pos.delete(k);
      for (const m of l.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1])) { if (!primera) await U.pausa(Math.random() * 1500); await leerUna(m).catch(() => {}); }
    })().finally(() => { leyendo = null; });
    return leyendo;
  }
  /** Those where there is something: what is owed first, the closest to its limit before the rest. */
  const conAlgo = () => [...pos.values()].filter((x) => x.deuda > 0 || x.vale >= 0.5).sort((a, b) => (b.deuda > 0) - (a.deuda > 0) || (a.deuda ? a.caida - b.caida : b.vale - a.vale));

  // ----- what is under way
  /** The last thing signed for that share. */
  const plan = (m) => { const y = V() && V().yo(); return (y && y.planes && y.planes.filter((x) => igual(x.mercado, m.id) && x.estado !== 'quitado').at(-1)) || null; };
  const vivo = (x) => !!x && (x.estado === 'espera' || x.estado === 'enviando');
  /** Those that ended badly stay on the screen until somebody has read them. */
  const LEIDOS = 'shield.planes.leidos', leidos = () => { try { return JSON.parse(localStorage.getItem(LEIDOS)) || []; } catch (e) { return []; } };
  const leido = (id) => { try { localStorage.setItem(LEIDOS, JSON.stringify([...leidos(), id].slice(-40))); } catch (e) { /* it is shown again, and that is all */ } };

  // ----- writing it, trying it and having it signed
  const hay = () => { const d = E.de; return { usdc: d.dinero.USDC, acciones: d.accionesRaw, colateral: d.colateralRaw, partes: d.partes, deuda: d.deudaRaw, vales: d.vales }; };
  async function cotizar(m, n, vender = false) {
    const l = L.caminos({ accion: m.collateral, con: 'USDC', n, vender });
    return L.mejor(l, await varias(l));
  }
  /** What a transaction of several steps answers when one of them is refused. */
  function porque(e) {
    const d = String((e && e.data) || '').replace(/^0x/, ''), leer = (x) => { if (!x.startsWith('08c379a0')) return ''; const n = parseInt(x.slice(72, 136), 16); return decodeURIComponent(x.slice(136, 136 + 2 * n).replace(/../g, '%$&')); };
    const dentro = d.slice(0, 8) === A.selector('ExecuteError(uint256,bytes)').replace(/^0x/, '') ? leer(d.slice(8 + 192)) : leer(d);
    return L.porque(new Error(dentro || (e && e.message) || ''));
  }
  /** Tries it on the chain as it will be once the agent's money is there. */
  async function tantear(m, que, data, usdc) {
    const yo = suya(m), sitio = '0x' + Array.from(window.shieldKeccak.keccak256(Uint8Array.from((A.palabra(yo) + A.palabra(1n)).match(/../g), (x) => parseInt(x, 16))), (x) => x.toString(16).padStart(2, '0')).join('');
    const como = { [yo]: { code: '0xef0100' + L.DELEGADO.slice(2).toLowerCase(), balance: hex(10n ** 17n) }, [USDC]: { stateDiff: { [sitio]: '0x' + A.palabra(usdc) } } };
    const r = await V().camino('eth_call', [{ from: yo, to: yo, data, gas: hex(L.gasDe(m, que)) }, 'latest', como]);
    if (r.error && (/revert/i.test(r.error.message) || r.error.data)) throw new Error(porque(r.error));
  }
  /** What has to come from the balance to be rid of the debt: round, and a little more than what is owed. */
  const paraPagar = (d) => { const f = num(L.conIntereses(d.deudaRaw) + 2n * PELLIZCO) - num(d.dinero.USDC); return f > 0 ? Math.ceil(f / PASO) * PASO : 0; };
  const NOTAS = { open: (m, x) => `Borrow ${dos(x.pide)} USDC against ${U.nombre(m)}, with no name on it`, buy: (m) => `Buy ${U.nombre(m)}, with no name on it`, borrow: (m, x) => `Borrow ${dos(x.pide)} USDC against ${U.nombre(m)}, with no name on it`, sell: (m) => `Sell ${U.nombre(m)}, and hide the money`, repay: (m, x) => `Pay back ${x.trae} USDC`, close: (m) => `Close the loan on ${U.nombre(m)}, and hide the money`, free: (m) => `Pay the loan on ${U.nombre(m)} back, and keep the shares`, back: () => 'Hide what is left at that address' };
  const VUELVEN = new Set(['open', 'borrow', 'sell', 'close', 'free', 'back']);
  /**
   * Does `que` with the share on the screen: `trae` dollars from the balance, `pide` to borrow. `dice`: what is being done, as
   * it goes. It ends when the agent has it signed: what comes after doesn't need the phone.
   */
  async function hacer(que, { trae = 0, pide = 0, luego = false, dice = () => {} } = {}) {
    const { m } = E, yo = suya(m), numero = L.numeroDe(m.id);
    if (!m || falta(m)) throw new Error('That one has no address of its own yet.');
    if (vivo(plan(m))) throw new Error('There is something under way with this loan. It ends first.');
    E.ocupado = true;
    try {
      dice('Looking at how things are');
      await U.leer();
      const [nonce, precio, codigo] = await Promise.all([preguntar('eth_getTransactionCount', [yo, 'latest']), preguntar('eth_gasPrice', []), preguntar('eth_getCode', [yo, 'latest'])]);
      const node = BigInt(precio), precioGas = ((node > GWEI_MINIMO ? node : GWEI_MINIMO) * (luego ? 15n : 11n)) / 10n, gas = L.gasDe(m, que);
      const sinGas = E.de.dinero.BNB < gas * precioGas;
      // BNB only travels with some dollars: what isn't used of them comes back with the rest, or waits there to be hidden
      if (sinGas && !trae) trae = PASO;
      const tengo = V().libre(), cuesta = trae ? V().cuesta(trae) + (sinGas ? 1.5 : 0) : 0;
      if (cuesta > tengo + 1e-9) throw new Error(`It takes ${usd(cuesta)} of your hidden balance, and there are ${usd(tengo)}.`);
      let vuelve = null, alMenos = 0;
      if (VUELVEN.has(que)) {
        dice('Asking NEAR Intents for a way back');
        const pide1 = { op: 'ingreso', de: 'usdc', para: m.id.toLowerCase() };
        await V().pedir(pide1).catch((e) => { if (!e.corte) throw e; return V().pedir(pide1); });
        const d = V().yo().ingresos.filter((x) => x.para && igual(x.para, m.id) && x.estado === 'PENDING_DEPOSIT' && !x.visto).at(-1);
        if (!d) throw new Error('NEAR Intents gave no address to bring the money back. Try again in a minute.');
        vuelve = d.direccion;
        // less than that would be sent back, and not to this address
        alMenos = Math.max(0.5, Number(d.minimo) || 0);
      }
      dice('Asking both exchanges, and trying it on the chain');
      const h = hay(), con = { ...h, usdc: h.usdc + (trae ? BigInt(trae) * E18 - PELLIZCO : 0n) }, hasta = Date.now() + (luego ? ESPERA.luego : ESPERA.ya), q = L.enUna(P.LISTA.moolah), x = { m, yo, vuelve, hay: con, hasta: Math.floor(hasta / 1000) };
      const pido = L.atomico(pide.toFixed(2));
      /** What it will give, and the least that is taken: the price moves while the money travels, and more if it is for later. */
      const c = async (n, vender) => { const y = await cotizar(m, n, vender); if (!y) throw new Error(`Nobody ${vender ? 'buys' : 'sells'} that much of ${U.enFrase(m)} on Uniswap or PancakeSwap right now.`); const mas = vender ? 0 : (num(n) / num(y.sale) / E.de.enPrestado - 1) * 100; if (mas > CARO) throw new Error(`Both exchanges ask ${mas.toFixed(0)}% more for ${U.enFrase(m)} right now than what ${U.lugar(m)} says it is worth. It would be money lost: try again in some hours.`); return { casa: y.casa, r: y.r, minimo: (y.sale * (luego ? 970n : 990n)) / 1000n }; };
      const sobra = con.usdc - (h.partes ? L.conIntereses(h.deuda) : 0n), vuelveSobra = que === 'free' && num(sobra) >= alMenos;
      if ((que === 'close' || que === 'free') && sobra < 0n) throw new Error('That is less than what is owed.');
      let venta = null;
      const pasos = que === 'open' ? q.abrir({ ...x, n: con.usdc, c: await c(con.usdc), pido })
        : que === 'buy' ? q.comprar({ ...x, n: con.usdc, c: await c(con.usdc) })
          : que === 'borrow' ? q.pedir({ ...x, dejo: h.acciones, pido })
            : que === 'repay' ? q.devolver({ ...x, n: con.usdc })
              : que === 'free' ? [...q.librar(x), ...(vuelveSobra ? [L.enviar(USDC, vuelve, sobra)] : [])]
                : que === 'back' ? q.guardar(x) : q.cerrar({ ...x, c: (venta = await c(h.colateral + h.acciones, true)) });
      const regresa = que === 'open' || que === 'borrow' ? pide : que === 'back' ? num(con.usdc) : venta ? num(venta.minimo + sobra) : Infinity;
      if (regresa < alMenos) throw new Error(`NEAR Intents takes no less than ${usd(alMenos)} at once, and this is ${usd(regresa)}.`);
      const datos = L.lote(pasos);
      await tantear(m, que, datos, con.usdc);
      dice('');
      const delega = igual(codigo || '', '0xef0100' + L.DELEGADO.slice(2)) ? {} : { delega: L.DELEGADO };
      const { cruda } = await M.pedir('firmar', { nota: NOTAS[que](m, { trae, pide }), cuenta: numero, tx: { a: yo, datos, valor: '0x0', nonce: hex(nonce), precioGas: hex(precioGas), gas: hex(gas), ...delega } });
      dice('Giving it to your agent');
      const antes = (plan(m) || {}).id;
      await V().pedir({ op: 'plan', que, mercado: m.id.toLowerCase(), cantidad: trae, gas: sinGas, cuando: luego ? 'luego' : 'ya', hasta: new Date(hasta).toISOString(), ...(vuelve && (que !== 'free' || vuelveSobra) ? { vuelve } : {}), cruda })
        .catch((e) => V().insiste(e, () => (plan(m) || {}).id !== antes));
      V().seguir(); // how it goes is asked from now on, and not when the last wait ends
    } finally { E.ocupado = false; }
  }
  const dejar = (x) => V().pedir({ op: 'plan', sin: x.id });

  window.shieldSinNombre = { puede, falta, suya, ficha, plan, vivo, leidos, leido, leerTodas, pos, conAlgo, hacer, dejar, cotizar, paraPagar, porque, PASO, MAXIMO, modo: (x) => { if (x !== undefined) sin = x; return sin; } };
})();
