// A rescue's verification page: everything is checked in this browser, with the code in comprobar.js
// and keccak.js, reading BNB Chain straight from a public RPC (not from Shield). NEAR's receipt of the
// payment is checked by near.js, NEAR's own SDK bundled, from what Shield published next to it.
(function () {
  'use strict';
  const C = window.shieldComprobar;
  // the first two keep the receipts of months ago. The third only has the latest, for whoever has just been saved
  const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-dataseed1.defibit.io', 'https://bsc-rpc.publicnode.com'];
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

  // ok: true or false for a check, null for what is only said, undefined for a check that could not be made
  function fila(lista, ok, titulo, detalle) {
    lista.append(el('li', { class: ok === undefined ? 'info sin' : ok === null ? 'info' : ok ? 'si' : 'no' }, el('strong', {}, titulo), el('span', {}, detalle)));
  }

  // the sealed text keeps its Spanish keys: this says it in words
  function enPalabras(texto, venus = false) {
    try {
      const x = JSON.parse(texto);
      return ` The rules: assume ${x.caida ? `a ${x.caida}% drop ${venus ? 'at any hour, since coins never close' : 'off-hours'}` : 'no drop'}, act ${x.disparo} points under the limit and repay down to ${x.objetivo} under it.`;
    } catch (e) {
      return '';
    }
  }
  const dia = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) + ' UTC';

  // whoever hides their network address in the app (privado.js) is asked before this page tells a node about their loan
  let callado = false;
  const seEsconde = () => { try { return localStorage.getItem('shield.nym') === 'si'; } catch (e) { return false; } };
  /** Reads a transaction's receipt from BNB Chain, showing a row while it waits. */
  async function reciboBnb(lista, tx, titulo) {
    if (callado) {
      fila(lista, undefined, titulo, 'Not asked: a node would see your network address next to your rescue.');
      return null;
    }
    const espera = el('li', { class: 'info' }, el('strong', {}, titulo));
    lista.append(espera);
    try {
      const { resultado, url } = await rpc('eth_getTransactionReceipt', [tx]);
      return { r: resultado, nodo: new URL(url).host };
    } catch (e) {
      fila(lista, undefined, titulo, [`No public node answered (${e.message}). Reload the page, or open it on BscScan: `, enlaceTx(tx, corta(tx)), '.']);
      return null;
    } finally {
      espera.remove();
    }
  }

  // the rescue of a loan of whoever is looking, from their own agent (privado.js). It isn't published anywhere: it is in
  // this browser, and the checks are the same
  const mia = () => { try { return /[#&]mine\b/.test(location.hash) ? JSON.parse(localStorage.getItem('shield.mio')) : null; } catch (e) { return null; } };
  // NEAR's receipt of a payment, with the log's tiles and the witness's signature to check it here
  async function leerPrueba(nombre) {
    if (nombre === 'mine') return (mia() || {}).receipt || null;
    if (!/^recibo-[A-Za-z0-9_-]+\.json$/.test(nombre || '')) return null;
    const r = await fetch('datos/' + nombre, { cache: 'no-store' }).catch(() => null);
    return r && r.ok ? r.json() : null;
  }

  /** Returns the payment's receipt once checked, with its decision, for what depends on it. */
  async function comprobarPago(lista, L, pago) {
    let detalle = null, comprobado = null;
    const prueba = await leerPrueba(pago.proof);
    if (!prueba) {
      fila(lista, null, 'Paid from the NEAR Intents confidential balance', ['Operation ', el('code', {}, pago.nearOperation), ". Its receipt from NEAR's log is not published yet."]);
    } else {
      const N = window.shieldNear;
      try {
        const v = await N.comprobarPrueba(prueba);
        comprobado = { v, decision: prueba.decision };
        for (const p of C.revisarPago(L, pago, v, prueba.decision, { referenciaDe: N.referenciaDe, plan: window.shieldAbi.plan, aPct: window.shieldAbi.aPct, dia })) fila(lista, p.ok, p.titulo, p.detalle);
        const textos = [JSON.stringify(v.terminos, null, 2), prueba.decision && JSON.stringify(JSON.parse(prueba.decision), null, 2)].filter(Boolean);
        detalle = el('li', { class: 'mas' }, el('details', {}, el('summary', {}, textos.length > 1 ? 'What NEAR logged, and the decision' : 'What NEAR logged'), textos.map((t) => el('pre', {}, t))));
      } catch (e) {
        fila(lista, false, "NEAR's log holds the payment", `The published receipt does not prove it: ${e.message}.`);
      }
    }
    const x = pago.paymentTx && (await reciboBnb(lista, pago.paymentTx, 'BNB Chain shows the payment'));
    if (x) {
      const simbolo = (L.lastRescue && L.lastRescue.asset) || 'USDC';
      const m = C.MONEDAS[simbolo];
      const llego = m ? C.recibido(x.r, { token: m.token, destino: L.vault }) : 0n;
      const debia = pago.amount ? C.resumida(pago.amount) : null;
      fila(lista, llego > 0n && (!debia || C.resumida(C.unidades(llego)) === debia), 'BNB Chain shows the payment', [`${C.resumida(C.unidades(llego))} ${simbolo} reached the vault's address in `, enlaceTx(pago.paymentTx, corta(pago.paymentTx)), `, in block ${parseInt(x.r.blockNumber, 16).toLocaleString('en-US')}. Read from ${x.nodo}, not from Shield.`]);
    }
    if (detalle) lista.append(detalle);
    return comprobado;
  }

  // the ZEC that was sold for a rescue: its invisible collateral, until then
  async function comprobarVenta(lista, u, pago) {
    const c = u.collateral;
    const prueba = await leerPrueba(c.proof);
    if (!prueba || !pago) {
      fila(lista, null, 'ZEC nobody had seen was sold for it', [`${C.resumida(c.sold, 8)} ZEC for ${C.resumida(c.bought)} ${u.asset}, operation `, el('code', {}, c.nearOperation), ". Its receipt from NEAR's log is not published yet."]);
      return;
    }
    try {
      const v = await window.shieldNear.comprobarPrueba(prueba);
      for (const p of C.revisarVenta(u, v, pago.v, pago.decision)) fila(lista, p.ok, p.titulo, p.detalle);
      lista.append(el('li', { class: 'mas' }, el('details', {}, el('summary', {}, 'What NEAR logged'), el('pre', {}, JSON.stringify(v.terminos, null, 2)))));
    } catch (e) {
      fila(lista, false, "NEAR's log holds the sale", `The published receipt does not prove it: ${e.message}.`);
    }
  }

  async function comprobar(L, vault, destino) {
    const veredicto = el('p', { class: 'veredicto', role: 'status' }, 'Checking in this browser');
    const cuerpo = el('div', {});
    callado = Boolean(L.own) && !preguntado && seEsconde();
    destino.replaceChildren(el('h2', {}, `${L.pair} loan, vault `, enlaceDir(L.vault, corta(L.vault))), veredicto, cuerpo);
    const grupo = (titulo) => {
      const lista = el('ol', { class: 'comprobaciones' });
      cuerpo.append(el('h3', {}, titulo), lista);
      return lista;
    };

    const antes = grupo('Sealed beforehand');
    const s = C.sello(L.nonce, L.strategy);
    fila(antes, s === L.seal.toLowerCase(), 'The seal commits to the rules', ['keccak256(nonce, keccak256(', el('code', {}, L.strategy), ')) is ', el('code', {}, corta(s)), ', the seal Shield published.', enPalabras(L.strategy, C.casaDe(vault, L.factory) !== vault.moolah)]);
    const d = C.direccionVault({ fabrica: L.factory, moolah: C.casaDe(vault, L.factory), mercado: L.market, prestatario: L.borrower, dueno: L.owner, sello: L.seal, bytecode: vault.bytecode });
    fila(antes, d === L.vault.toLowerCase(), "The vault's address comes from that seal", ['CREATE2 of the factory with the market, the borrower, the owner and the seal gives ', el('code', {}, corta(d)), '.']);

    const u = L.lastRescue || {};
    const ad = u.prefunded;
    if (ad && ad.nearOperation) await comprobarPago(grupo(`Money set aside, on ${dia(ad.at)}`), L, ad);
    const pago = u.nearOperation ? await comprobarPago(grupo('The payment'), L, { nearOperation: u.nearOperation, paymentTx: u.paymentTx, amount: u.paid, proof: u.proof }) : null;
    if (u.collateral) await comprobarVenta(grupo('The invisible collateral'), u, pago);

    const rescate = grupo('The rescue');
    const y = await reciboBnb(rescate, L.revealTx, 'The rescue on BNB Chain');
    if (y) {
      const x = C.leerRecibo(y.r, { fabrica: L.factory, vault: L.vault });
      const c = x.creada;
      const creada = x.ok && c && c.vault === L.vault.toLowerCase() && c.sello === L.seal.toLowerCase() && c.mercado === L.market.toLowerCase() && c.prestatario === L.borrower.toLowerCase() && c.dueno === L.owner.toLowerCase();
      fila(rescate, creada, 'The vault was created in the rescue transaction', [enlaceTx(L.revealTx, corta(L.revealTx)), `, in block ${x.bloque.toLocaleString('en-US')}: its VaultCreated event carries this seal, market, borrower and owner. Read from ${y.nodo}, not from Shield.`]);
      fila(rescate, x.ok && Boolean(x.defendida), 'The same transaction repaid the loan', x.defendida ? `${C.resumida(C.unidades(x.defendida.repagado))} ${u.asset || ''} repaid. The debt went from ${C.resumida(C.unidades(x.defendida.deudaAntes))} to ${C.resumida(C.unidades(x.defendida.deudaDespues))}.` : 'There is no Defended event from the vault.');
    }
    const [bien, mal, sin] = ['li.si', 'li.no', 'li.sin'].map((q) => cuerpo.querySelectorAll(q).length);
    if (callado) {
      const b = el('button', { class: 'boton secundario', type: 'button' }, 'Ask BNB Chain too');
      b.addEventListener('click', () => { preguntado = true; comprobar(L, vault, destino); });
      veredicto.after(el('p', { class: 'pista' }, 'You hide your network address, so nothing about your loan has been asked from here. The rest needs a public node, and it would see your address.'), b);
    }
    veredicto.textContent = mal ? `Not verified: ${mal} of ${bien + mal} checks failed.`
      : callado ? `${bien} checks passed in this browser. ${sin} more would ask BNB Chain.`
      : sin ? `${bien} checks passed, and ${sin} could not be made: no public node answered. Reload the page to try again.`
      : `Verified. All ${bien} checks passed in this browser.`;
    veredicto.className = 'veredicto ' + (mal ? 'no' : sin ? '' : 'si');
    if (!mal && !sin && window.shieldApp) window.shieldApp.hecho('check');
    return { bien, mal, sin };
  }

  const usd = (x) => Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const deDia = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(new Date(iso));

  // the first one was started by hand, before the public file told who sets a rescue off
  const PRIMERO = '0x3a2bddfddc03d4340d93d636412b90d53b611a70';

  /** One line per rescue: what it paid, when, and who set it off. */
  function deLista(x, puesta) {
    const r = x.lastRescue;
    const quien = !r ? '' : x.own ? 'from your own agent. Only you see it here' : x.trial !== undefined ? 'for a visitor' : r.orderedBy === 'guest' ? 'launched by a guest' : r.orderedBy || x.vault.toLowerCase() === PRIMERO ? 'by hand' : 'on its own';
    return el('li', {}, el('a', { href: '#vault=' + x.vault, 'aria-current': puesta ? 'true' : null },
      el('strong', {}, r ? `${usd(r.repaid)} ${r.asset || ''} paid` : corta(x.vault)),
      el('span', {}, r ? `${deDia(r.at)}, ${quien}${r.collateral ? `, with ${C.resumida(r.collateral.sold, 4)} ZEC nobody had seen` : ''}. Debt from ${usd(r.debtBefore)} to ${usd(r.debtAfter)}` : `Seal opened on ${deDia(x.revealedAt)}`),
      el('b', {}, puesta ? 'Checked below' : 'Check it')));
  }

  let primera = true, esperando = 0, preguntado = false;
  async function main() {
    clearTimeout(esperando);
    const datos = (n) => fetch(`datos/${n}?t=${Date.now()}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    // our own loan's rescues, and those of the loans that visitors make with our money (mesa.js)
    const [d, t, v] = await Promise.all([datos('defensa.json'), datos('trials.json'), fetch('shieldvault.json').then((r) => r.json())]);
    const loans = ((d && d.loans) || []).slice().reverse(); // the latest rescue first
    const suyo = mia();
    if (suyo) loans.unshift({ ...suyo, own: true, lastRescue: { ...suyo.lastRescue, proof: suyo.receipt ? 'mine' : null } });
    const visitas = ((t && t.loans) || []).slice().reverse();
    if (d) {
      $('modo-defensa').hidden = false;
      $('modo-defensa').replaceChildren(d.mode === 'live' ? 'The defense is live: it pays on its own when a loan needs it. How many loans it protects, and which, is never published.' : 'The defense is in simulation right now: it works out every rescue and pays none.');
    }
    if (!loans.length && !visitas.length) {
      $('rescates').replaceChildren(el('li', { class: 'nota' }, 'No rescues yet. When Shield rescues a loan, its seal is published and appears here.'));
      return;
    }
    const pedido = (location.hash.match(/vault=(0x[0-9a-fA-F]{40})/) || [])[1];
    const suya = pedido && [...loans, ...visitas].find((x) => x.vault.toLowerCase() === pedido.toLowerCase());
    const L = suya || loans[0] || visitas[0];
    const dev = L.trial === undefined;
    $('rescates').replaceChildren(...(dev ? [] : [deLista(L, true)]), ...loans.map((x) => deLista(x, x === L)));
    const otras = visitas.filter((x) => x !== L);
    $('de-visitas').hidden = !otras.length;
    if (otras.length) $('de-visitas').replaceChildren(el('summary', {}, `And ${otras.length} of visitors' loans, made with our money`), el('ul', { class: 'rescates-l' }, otras.map((x) => deLista(x, false))));
    // whoever comes from a rescue that has just been may be here before its proof
    if (pedido && !suya) {
      $('resultado').replaceChildren(el('p', { class: 'nota' }, 'The proof of that rescue is on its way. The site copies it from the enclave every minute, and this page looks again by itself.'));
      esperando = setTimeout(main, 6000);
      return;
    }
    // whoever asks for one wants its checks, not the list
    if (pedido || !primera) $('checks').scrollIntoView({ behavior: primera ? 'auto' : 'smooth' });
    primera = false;
    try {
      await comprobar(L, v, $('resultado'));
    } catch (e) {
      $('resultado').replaceChildren(el('p', { class: 'error' }, `This rescue's data is not complete, so it cannot be checked (${e.message}).`));
    }
  }
  // the visit has a place of its own for it (visita.js)
  window.shieldVerificar = { comprobar };
  if (!$('rescates')) return;
  window.addEventListener('hashchange', main);
  main();
})();
