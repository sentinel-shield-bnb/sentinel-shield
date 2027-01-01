// BNB Chain, for the pages that write transactions: «My loan» (usar.js) and the visit (visita.js). What is asked of its public
// nodes, and how a transaction is tried, signed and waited for, with the visitor's wallet or with a key of this page.
// This site's server takes no part in it, and never learns the address.
(function () {
  'use strict';
  const A = window.shieldAbi, L = window.shieldLista, P = window.shieldPrestamos;
  const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
  const BSC = '0x38';
  const ESPERA = 180_000;
  const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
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

  const cargadas = new Map();
  /** One of the site's scripts, when it is needed. */
  const guion = (src) => { if (!cargadas.has(src)) cargadas.set(src, traer(src).catch((e) => { cargadas.delete(src); throw e; })); return cargadas.get(src); };
  const traer = (src) => new Promise((ok, mal) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => mal(new Error('A part of this page did not load. Look at your connection and try again.')); document.head.append(s); });

  window.shieldBnb = { RPCS, BSC, rpc, hex, enBnb, irABnb, guion, pausa, porOtroCamino: (f) => { via = f; } };
})();
