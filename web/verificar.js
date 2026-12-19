// A rescue's verification page: everything is checked in this browser, with the code in
// comprobar.js and keccak.js, reading BNB Chain straight from a public RPC (not from Shield).
(function () {
  'use strict';
  const C = window.shieldComprobar;
  const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
  const $ = (id) => document.getElementById(id);
  function el(tag, attrs, ...hijos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else e.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) {
      if (h == null || h === false) continue;
      e.append(h instanceof Node ? h : String(h));
    }
    return e;
  }
  const corta = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const enlaceTx = (h, t) => el('a', { href: 'https://bscscan.com/tx/' + h, target: '_blank', rel: 'noopener' }, t);
  const enlaceDir = (a, t) => el('a', { href: 'https://bscscan.com/address/' + a, target: '_blank', rel: 'noopener' }, t);

  async function rpc(metodo, params) {
    let ultimo = null;
    for (const url of RPCS) {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: metodo, params }) });
        const j = await r.json();
        if (j.error) throw new Error(j.error.message);
        if (j.result == null) throw new Error('not found');
        return { resultado: j.result, url };
      } catch (e) {
        ultimo = e;
      }
    }
    throw ultimo || new Error('no RPC');
  }

  function fila(lista, ok, titulo, detalle) {
    lista.append(el('li', { class: ok === null ? 'info' : ok ? 'si' : 'no' }, el('strong', {}, titulo), el('span', {}, detalle)));
  }

  async function comprobar(L, vault, destino) {
    const lista = el('ol', { class: 'comprobaciones' });
    destino.replaceChildren(el('h3', {}, L.pair, ' · vault ', enlaceDir(L.vault, corta(L.vault))), lista);
    const s = C.sello(L.nonce, L.strategy);
    fila(lista, s === L.seal.toLowerCase(), 'The seal commits to the rules', ['keccak256(nonce, keccak256(', el('code', {}, L.strategy), ')) = ', el('code', {}, corta(s))]);
    const d = C.direccionVault({ fabrica: L.factory, moolah: vault.moolah, mercado: L.market, prestatario: L.borrower, dueno: L.owner, sello: L.seal, bytecode: vault.bytecode });
    fila(lista, d === L.vault.toLowerCase(), 'The vault address comes from that seal', ['CREATE2 of the factory with market, borrower, owner and seal = ', el('code', {}, corta(d))]);
    const espera = el('li', { class: 'info' }, el('strong', {}, 'Reading the rescue from BNB Chain…'));
    lista.append(espera);
    try {
      const { resultado: r, url } = await rpc('eth_getTransactionReceipt', [L.revealTx]);
      espera.remove();
      const x = C.leerRecibo(r, { fabrica: L.factory, vault: L.vault });
      const c = x.creada;
      const creada = x.ok && c && c.vault === L.vault.toLowerCase() && c.sello === L.seal.toLowerCase() && c.mercado === L.market.toLowerCase() && c.prestatario === L.borrower.toLowerCase() && c.dueno === L.owner.toLowerCase();
      fila(lista, creada, 'The vault was created in the rescue transaction', [enlaceTx(L.revealTx, corta(L.revealTx)), ` · block ${x.bloque} · VaultCreated with this seal, market, borrower and owner · read from ${new URL(url).host}`]);
      const asset = (L.lastRescue && L.lastRescue.asset) || '';
      fila(lista, x.ok && Boolean(x.defendida), 'The same transaction repaid the loan', x.defendida ? `${C.resumida(C.unidades(x.defendida.repagado))} ${asset} repaid · debt ${C.resumida(C.unidades(x.defendida.deudaAntes))} → ${C.resumida(C.unidades(x.defendida.deudaDespues))}` : 'no Defended event from the vault');
    } catch (e) {
      espera.remove();
      fila(lista, false, 'Read the rescue from BNB Chain', [`no public RPC answered (${e.message}); open it on BscScan: `, enlaceTx(L.revealTx, corta(L.revealTx))]);
    }
    const ad = L.lastRescue && L.lastRescue.prefunded;
    if (ad && ad.nearOperation) {
      fila(lista, null, 'Set aside ahead of time from the NEAR Intents confidential balance', [`${ad.amount} ${(L.lastRescue && L.lastRescue.asset) || ''} on ${String(ad.at).slice(0, 16).replace('T', ' ')} UTC, not right before the rescue · operation `, el('code', {}, ad.nearOperation), ad.paymentTx ? [' · ', enlaceTx(ad.paymentTx, 'payment on BNB Chain')] : '']);
    }
    if (L.lastRescue && L.lastRescue.nearOperation) {
      fila(lista, null, 'Paid from the NEAR Intents confidential balance', ['operation ', el('code', {}, L.lastRescue.nearOperation), L.lastRescue.paymentTx ? [' · ', enlaceTx(L.lastRescue.paymentTx, 'payment on BNB Chain')] : '', ' · its inclusion proof in the Agent API transparency log is checked with ', el('code', {}, 'shield-agente proof')]);
    }
  }

  async function main() {
    const [d, v] = await Promise.all([
      fetch('datos/defensa.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('shieldvault.json').then((r) => r.json()),
    ]);
    const loans = (d && d.loans) || [];
    if (!loans.length) {
      $('rescates').replaceChildren(el('p', { class: 'nota' }, 'No rescues yet. When Shield rescues a loan, its seal is published and appears here.'));
      return;
    }
    const pedido = (location.hash.match(/vault=(0x[0-9a-fA-F]{40})/) || [])[1];
    const L = loans.find((x) => pedido && x.vault.toLowerCase() === pedido.toLowerCase()) || loans[0];
    $('rescates').replaceChildren(...loans.map((x) => el('a', { href: '#vault=' + x.vault, class: x === L ? 'pill ok' : 'pill tenue' }, x.pair + ' · ' + corta(x.vault))));
    await comprobar(L, v, $('resultado'));
  }
  window.addEventListener('hashchange', main);
  main();
})();
