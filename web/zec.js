// A ZEC top-up of the reserve. With a link's id (#t=…) the page shows that top-up: the one-time address
// Shield's server got from NEAR Intents, its QR code and how far the money has come, from a file only
// that link names. Without one it explains the way and checks, in this browser, NEAR's receipt for the
// top-up the owner chose to show. It asks nothing to anyone but this site.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const C = window.shieldComprobar;
  const EXPLORADOR = 'https://mainnet.zcashexplorer.app/transactions/';
  const ZEC = 'nep141:zec.omft.near';

  function el(tag, attrs, ...hijos) {
    const e = tag === 'svg' || tag === 'path' ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      e.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) {
      if (h == null || h === false) continue;
      e.append(h instanceof Node ? h : String(h));
    }
    return e;
  }
  const enlace = (href, t) => el('a', { href, target: '_blank', rel: 'noopener' }, t);
  const zec = (x) => C.resumida(x, 8) + ' ZEC';
  // ZEC that stays in ZEC is the loan's invisible collateral: nothing is changed on the way in
  const seQueda = (d) => d.lands === 'ZEC';
  const llegado = (d) => (seQueda(d) ? zec(d.credited) : `${C.resumida(d.credited, 2)} ${d.lands}`);
  const usd = (x) => '$' + Number(x).toLocaleString('en-US', { maximumFractionDigits: x < 100 ? 2 : 0, minimumFractionDigits: x < 100 ? 2 : 0 });
  const enZat = (t) => {
    if (!/^\d{1,8}(\.\d{1,8})?$/.test(t)) return null;
    const [e, f = ''] = t.split('.');
    return BigInt(e + f.padEnd(8, '0'));
  };

  /** ZIP 321: what a Zcash wallet reads in the QR code. A transparent address takes no memo. */
  const uri = (direccion, cantidad) => `zcash:${direccion}?amount=${cantidad}`;

  function codigoQr(texto) {
    const filas = window.shieldQr(texto);
    const n = filas.length;
    let d = '';
    filas.forEach((f, y) => f.forEach((negro, x) => { if (negro) d += `M${x} ${y}h1v1h-1z`; }));
    return el('svg', { class: 'qr', viewBox: `0 0 ${n} ${n}`, role: 'img', 'aria-label': 'QR code with the address and the amount', 'shape-rendering': 'crispEdges' }, el('path', { d, fill: 'currentColor' }));
  }

  // ----- NoirWallet, a browser extension: the same two requests as its own adapter makes (which has no
  // licence yet, so it is not bundled here)
  function noir() {
    const w = window.noirwallet;
    return w && w.isNoirWallet && w.zcash ? w.zcash : null;
  }
  async function pagarConNoir(direccion, cantidad) {
    const p = noir();
    await p.request({ method: 'zcash_requestAccounts' });
    return p.request({ method: 'zcash_sendTransaction', params: [{ to: direccion, amount: cantidad, fundingSource: 'shielded' }] });
  }
  function porQueNo(e) {
    // the extension answers a cancelled payment with one code or another, and always with that word
    if (e && (e.code === 4001 || e.code === 5000 || /reject|cancel/i.test(e.message || ''))) return 'You cancelled it in NoirWallet: nothing was sent.';
    if (e && e.code === -32002) return 'NoirWallet already has a request open: finish it there.';
    return `NoirWallet did not send it: ${(e && e.message) || 'unknown error'}.`;
  }

  function copiar(boton, texto) {
    const antes = boton.textContent;
    const listo = (t) => { boton.textContent = t; setTimeout(() => { boton.textContent = antes; }, 1600); };
    navigator.clipboard.writeText(texto).then(() => listo('Copied'), () => listo('Select it and copy it'));
  }

  // what this browser sent, so a reload does not offer to pay twice
  const guardado = (id, txid) => {
    try {
      if (txid) localStorage.setItem('shield.zec.' + id, txid);
      return localStorage.getItem('shield.zec.' + id);
    } catch (e) {
      return txid || null;
    }
  };

  function plazo(iso) {
    const s = Math.round((Date.parse(iso) - Date.now()) / 1000);
    if (s <= 0) return null;
    const falta = s < 5400 ? `${Math.max(1, Math.round(s / 60))} minutes` : s < 172800 ? `${Math.round(s / 3600)} hours` : `${Math.round(s / 86400)} days`;
    return `Open until ${new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}, ${falta} from now`;
  }

  // ----- one top-up, from its link
  let pintada = '';
  let cantidad = null;

  function pintarPago(d, id) {
    const minimo = d.amount || d.minimum || '0';
    cantidad ??= minimo;
    const caja = $('papeleta');
    const abierta = plazo(d.expiresAt);
    if (!abierta) {
      caja.replaceChildren(el('p', { class: 'titulo' }, 'This address has closed'), el('p', {}, "Don't send anything to it. Ask for a new one with ", el('code', {}, 'shield-agente deposit --from zec'), '.'));
      return;
    }
    const lienzo = el('div', { class: 'lienzo' });
    const aviso = el('p', { class: 'letra', role: 'status' });
    const vale = () => { const [x, m] = [enZat(cantidad), enZat(minimo)]; return x !== null && x >= m; };
    const enDolares = () => (d.usdPrice && vale() ? ` About ${usd(Number(cantidad) * d.usdPrice)}.` : '');
    const refrescar = () => {
      const bien = vale();
      lienzo.replaceChildren(codigoQr(uri(d.address, bien ? cantidad : minimo)));
      aviso.textContent = bien ? (d.amount ? `Exactly this amount.${enDolares()}` : `At least ${zec(minimo)}, or NEAR Intents won't ${seQueda(d) ? 'take it' : `turn it into ${d.lands}`}.${enDolares()}`) : `Write at least ${minimo}, with up to 8 decimals.`;
      copiaCantidad.disabled = !bien;
      if (boton) boton.disabled = !bien;
    };
    const entrada = el('input', { id: 'cantidad', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: cantidad, 'aria-describedby': 'aviso-cantidad' });
    if (d.amount) entrada.readOnly = true;
    aviso.id = 'aviso-cantidad';
    entrada.addEventListener('input', () => { cantidad = entrada.value.trim().replace(',', '.'); refrescar(); });
    const copiaDireccion = el('button', { class: 'boton', type: 'button' }, 'Copy the address');
    copiaDireccion.addEventListener('click', () => copiar(copiaDireccion, d.address));
    const copiaCantidad = el('button', { class: 'boton secundario', type: 'button' }, 'Copy the amount');
    copiaCantidad.addEventListener('click', () => copiar(copiaCantidad, cantidad));

    let boton = null;
    const resultado = el('p', { class: 'letra', role: 'status' });
    const enviado = guardado(id);
    if (enviado) resultado.replaceChildren('Sent from NoirWallet: ', enlace(EXPLORADOR + enviado, enviado.slice(0, 10) + '…'));
    else if (noir()) {
      boton = el('button', { class: 'boton', type: 'button' }, 'Pay with NoirWallet');
      boton.addEventListener('click', async () => {
        boton.disabled = true;
        resultado.textContent = 'Approve it in NoirWallet. It pays from your shielded balance. If it only offers Retry, it is still catching up with the network: open it, wait a minute and press Pay again.';
        try {
          const txid = String(await pagarConNoir(d.address, cantidad));
          guardado(id, txid);
          boton.remove();
          resultado.replaceChildren('Sent from NoirWallet: ', enlace(EXPLORADOR + txid, txid.slice(0, 10) + '…'));
        } catch (e) {
          boton.disabled = false;
          resultado.textContent = porQueNo(e);
        }
      });
    }
    caja.replaceChildren(
      el('p', { class: 'titulo' }, 'ZEC top-up ', el('span', {}, abierta)),
      el('div', { class: 'cuerpo' }, el('div', { class: 'escanear' }, lienzo, el('p', { class: 'letra' }, 'From another screen, scan it with your wallet.')), el('div', {},
        el('label', { for: 'cantidad' }, 'Amount in ZEC'), entrada, aviso,
        el('p', { class: 'letra' }, 'To this one-time address'),
        el('p', { class: 'direccion-z' }, d.address),
        el('div', { class: 'botones' }, boton, copiaDireccion, copiaCantidad), resultado,
        el('p', { class: 'letra' }, 'In Zodl: choose Send, paste the address and type the amount.'))));
    refrescar();
  }

  function pintarPasos(d) {
    const n = { waiting: 0, seen: 1, credited: 3 }[d.step] ?? -1;
    const pasos = [
      ['The ZEC reaches the one-time address', n > 0 ? (d.received ? `${zec(d.received)} arrived.` : 'It arrived.') : 'Not yet. Zcash has to confirm it first, which takes a minute or two.'],
      [seQueda(d) ? 'NEAR Intents takes it in, as ZEC' : `NEAR Intents turns it into ${d.lands}`, n > 1 ? 'Done.' : n === 1 ? 'On it.' : ''],
      [seQueda(d) ? 'It waits in the confidential reserve' : 'It is in the confidential reserve', n > 2 ? `${d.credited ? `${llegado(d)} more. ` : ''}Nothing on BNB Chain shows it.${seQueda(d) ? ' It is sold only if the loan needs it.' : ''}` : ''],
    ];
    $('pasos').replaceChildren(...(n < 0 ? [] : pasos.map(([t, q], i) => el('li', { class: i < n ? 'si' : i === n ? 'ahora' : null }, el('strong', {}, t), q ? el('span', {}, q) : null))));
  }

  function pintarFinal(d) {
    const caja = $('papeleta');
    if (d.step === 'credited') {
      caja.replaceChildren(el('p', { class: 'titulo' }, 'The reserve has it ', el('span', {}, d.received ? `${zec(d.received)} sent` : '')),
        el('p', { class: 'grande' }, d.credited ? llegado(d) : `In ${d.lands}`),
        el('p', { class: 'letra' }, (seQueda(d) ? 'It stays in ZEC, as collateral that nobody can see. Only what a rescue takes will be sold.' : 'It waits in the confidential balance until a rescue needs it.') + '  This address is used up: for another top-up, ask for a new one.'));
      return;
    }
    const que = { expired: ['This address has closed', 'Nothing arrived in time, so nothing was lost.'], returned: ['It went back', "NEAR Intents could not turn it into " + d.lands + ". The ZEC is in the agent's own balance, not in your wallet: «shield-agente status» says why."], failed: ['It did not arrive', '«shield-agente status» says why.'] }[d.step] || ['Ended', ''];
    caja.replaceChildren(el('p', { class: 'titulo' }, que[0]), el('p', {}, que[1]), el('p', { class: 'letra' }, "Don't send anything to that address. For a new one: ", el('code', {}, 'shield-agente deposit --from zec'), '.'));
  }

  function seguir(id) {
    $('publica').hidden = true;
    $('recarga').hidden = false;
    const entrada = $('entrada');
    const inicio = Date.now();
    $('papeleta').replaceChildren(el('p', { class: 'titulo' }, 'Getting the address ready'), el('p', {}, "Shield's server writes it here within a minute."));
    let ultima = null;
    const leer = async () => {
      let d = null;
      try {
        const r = await fetch(`datos/recarga-${id}.json?t=${Date.now()}`, { cache: 'no-store' });
        if (r.ok) d = await r.json();
      } catch (e) { /* offline: what was read stays */ }
      if (!d) {
        if (!ultima && Date.now() - inicio > 120_000) $('papeleta').replaceChildren(el('p', { class: 'titulo' }, 'No top-up under this link'), el('p', {}, 'Either the link is not whole, or the top-up ended more than a week ago. Ask for a new one with ', el('code', {}, 'shield-agente deposit --from zec'), '.'));
        return;
      }
      ultima = d;
      if (seQueda(d)) entrada.textContent = 'Send ZEC from a shielded balance. It stays in ZEC, in a reserve that nobody can see, and is sold only if the loan needs it.';
      const pagando = d.step === 'waiting';
      // the slip is drawn again only when it changes, so what the visitor is typing stays
      const clave = [d.step, d.address, Boolean(noir()), Boolean(plazo(d.expiresAt)), !pagando && d.received, !pagando && d.credited].join();
      if (clave !== pintada) {
        pintada = clave;
        if (pagando) pintarPago(d, id);
        else if (d.step === 'seen') $('papeleta').replaceChildren(el('p', { class: 'titulo' }, 'The ZEC is here'), el('p', { class: 'grande' }, d.received ? zec(d.received) : 'Arrived'), el('p', { class: 'letra' }, "Nothing left for you to do. Don't send more to that address."));
        else pintarFinal(d);
      }
      pintarPasos(d);
      // NEAR's receipt may bring the exact amounts a moment after the status says it is done
      if ((d.step === 'credited' && d.received && d.credited) || ['returned', 'expired', 'failed'].includes(d.step)) clearInterval(reloj);
    };
    const reloj = setInterval(leer, 10_000);
    window.addEventListener('noirwallet#initialized', leer);
    leer();
  }

  // ----- the example the owner chose to show, with NEAR's receipt checked here
  async function ejemplo() {
    const d = await fetch('datos/zec.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!d) return;
    const lista = el('ol', { class: 'comprobaciones' });
    const fila = (ok, titulo, detalle) => lista.append(el('li', { class: ok === null ? 'info' : ok ? 'si' : 'no' }, el('strong', {}, titulo), el('span', {}, detalle)));
    const cuando = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'long' }).format(new Date(d.at));
    $('muestra').replaceChildren(
      el('div', { class: 'papel' },
        el('p', { class: 'titulo' }, 'Top-up confirmation ', el('span', {}, cuando)),
        el('dl', {},
          [['Sent', d.received ? `${zec(d.received)} to a one-time address` : 'ZEC to a one-time address'], ['Sender', 'Not shown anywhere: it left a shielded balance'], ['In the reserve', d.credited ? `${llegado(d)}, in a confidential balance` : d.lands]].map(([a, b]) => el('div', {}, el('dt', {}, a), el('dd', {}, b)))),
        el('p', { class: 'enlaces' }, d.zcashTx ? enlace(EXPLORADOR + d.zcashTx, 'See it on Zcash') : null, el('a', { href: 'verificar.html' }, 'See the rescues'))),
      lista);
    $('ejemplo').hidden = false;
    if (!d.proof) {
      fila(null, "NEAR's receipt", 'Not published yet.');
      return;
    }
    try {
      const v = await window.shieldNear.comprobarPrueba(d.proof);
      const t = v.terminos;
      const m = C.MONEDAS[d.lands];
      const igual = (raw, texto, dec) => raw === undefined || texto === null || C.unidades(BigInt(raw), dec) === texto;
      const bien = t.type === 'deposit' && t.origin_asset === ZEC && (!t.destination_asset || (m && t.destination_asset === m.asset)) && v.id === d.nearOperation && igual(t.deposited_amount, d.received, 8) && igual(t.amount_out, d.credited, seQueda(d) ? 8 : 18);
      fila(bien, "NEAR's log holds the top-up", bien ? `${seQueda(d) ? 'ZEC in, and it stayed in ZEC' : `ZEC in, ${d.lands} out`}, settled on ${cuando}. It is leaf ${v.hoja.toLocaleString('en-US')} of NEAR's public log, under a head signed by the log's witness. NEAR's own code checks the receipt here, without asking anyone.` : 'The receipt is genuine, but it is of another operation.');
      fila(t.confidential === true, 'It went into a confidential balance', t.confidential === true ? 'The receipt says so. It names neither the account nor who sent the ZEC.' : 'The receipt says it went into a public balance.');
    } catch (e) {
      fila(false, "NEAR's log holds the top-up", `The published receipt does not prove it: ${e.message}.`);
    }
    fila(null, 'From here to a rescue', "Nothing public ties this top-up to a rescue. That is the point: receipts can't be linked to each other.");
  }

  const id = (location.hash.match(/^#t=([0-9a-f]{32})$/) || [])[1];
  if (id) seguir(id);
  else ejemplo();
  window.addEventListener('hashchange', () => location.reload());
})();
