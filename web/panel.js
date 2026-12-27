// The owner's private panel. With the key from the owner's link (#k=...), it downloads the encrypted
// panel the defense service writes every minute and decrypts it here, with WebCrypto: the key never
// leaves this device. With no key, it shows made-up demo data, moved by the live public prices.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const AAD = 'shield-panel-v1';
  const GUARDADA = 'shield.panel.k';
  const CADA_MS = 60_000;

  function el(tag, attrs, ...hijos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      // through CSSOM: the site's Content-Security-Policy blocks style attributes, not this
      else if (k === 'style') for (const [p, x] of Object.entries(v)) e.style.setProperty(p, x);
      else e.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) {
      if (h == null || h === false) continue;
      e.append(h instanceof Node ? h : String(h));
    }
    return e;
  }
  const corta = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '-');
  const enlaceTx = (h, t) => el('a', { href: 'https://bscscan.com/tx/' + h, target: '_blank', rel: 'noopener' }, t);
  const enlaceDir = (a, t) => el('a', { href: 'https://bscscan.com/address/' + a, target: '_blank', rel: 'noopener' }, t || corta(a));
  const pct = (x) => (x == null || Number.isNaN(Number(x)) ? '-' : Number(x).toFixed(1) + ' %');
  const cifra = (x, d = 2) => (x == null ? '-' : Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const importe = (x) => (x == null ? '-' : Number(x).toLocaleString('en-US', { maximumFractionDigits: 4 }));
  const fecha = (t) => (t ? String(t).slice(0, 16).replace('T', ' ') + ' UTC' : '-');
  function hace(t) {
    const s = Math.max(0, Math.round((Date.now() - Date.parse(t)) / 1000));
    if (s < 90) return s + ' s ago';
    if (s < 5400) return Math.round(s / 60) + ' min ago';
    if (s < 172800) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  }
  function dentro(t) {
    const s = Math.round((Date.parse(t) - Date.now()) / 1000);
    if (s <= 0) return 'at the next pass';
    if (s < 5400) return 'in ' + Math.round(s / 60) + ' min';
    return 'in ' + Math.round(s / 3600) + ' h';
  }

  // ----- the key: from the link, else from this device (a Home Screen app may open without the #)
  function claveDelEnlace() {
    const m = location.hash.match(/[#&]k=([A-Za-z0-9_-]{43})(?:&|$)/);
    return m ? m[1] : null;
  }
  function claveGuardada() {
    try { return localStorage.getItem(GUARDADA); } catch (e) { return null; }
  }
  function guardarClave(k) {
    try { localStorage.setItem(GUARDADA, k); } catch (e) { /* private browsing: the link still works */ }
  }
  async function olvidar() {
    try { localStorage.removeItem(GUARDADA); } catch (e) { /* nothing to forget */ }
    // and it stops getting alerts: whoever has it next should not see them
    await window.shieldAvisos.soltar().catch(() => null);
    location.replace(location.pathname);
  }
  const bytes = (b64u) => Uint8Array.from(atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4)), (c) => c.charCodeAt(0));

  async function descifrar(caja, k, aad = AAD) {
    if (!caja || caja.v !== 1 || caja.alg !== 'A256GCM') throw new Error('unknown panel format');
    const clave = await crypto.subtle.importKey('raw', bytes(k), 'AES-GCM', false, ['decrypt']);
    const claro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(caja.iv), additionalData: new TextEncoder().encode(aad) }, clave, bytes(caja.ct));
    return JSON.parse(new TextDecoder().decode(claro));
  }

  // ----- drawing
  function barra(p) {
    const lltv = Number(p.lltv || 75);
    const max = Math.max(lltv, Number(p.ltv_previsto || 0)) * 1.08;
    const x = (v) => Math.min(100, (Number(v) / max) * 100).toFixed(2) + '%';
    const previsto = Number(p.ltv_previsto);
    const ahora = Number(p.ltv);
    const marca = (v, clase, txt) => (v == null ? null : el('i', { class: 'marca-ltv ' + clase, style: { left: x(v) } }, el('b', {}, txt)));
    return el('div', { class: 'ltv', role: 'img', 'aria-label': `LTV ${pct(ahora)}, forecast ${pct(previsto)}, trigger ${pct(p.disparo)}, target ${pct(p.objetivo)}, liquidation at ${pct(lltv)}` },
      el('div', { class: 'pista' },
        previsto > ahora ? el('span', { class: 'previsto', style: { left: x(ahora), width: `calc(${x(previsto)} - ${x(ahora)})` } }) : null,
        el('span', { class: 'actual' + (ahora >= Number(p.disparo) ? ' alta' : ''), style: { width: x(ahora) } })),
      el('div', { class: 'marcas' }, marca(p.objetivo, 'objetivo', 'target'), marca(p.disparo, 'disparo', 'trigger'), marca(lltv, 'lltv', 'liquidation')));
  }

  const DECISION = { defender: 'Defend now', vigilar: 'Watching', esperar: 'Watching', sin_deuda: 'No debt', abierta: 'Watching' };

  function tarjetaPrestamo(x, demo) {
    const p = x.plan;
    const cab = el('div', { class: 'cab' },
      el('h2', {}, x.simbolo),
      el('span', { class: 'pill ' + (x.estado === 'armado' ? 'ok' : 'aviso') }, x.estado === 'armado' ? 'Armed' : 'Awaiting signature'),
      p ? el('span', { class: 'pill ' + (p.decision === 'defender' ? 'aviso' : 'tenue') }, DECISION[p.decision] || p.decision) : null);
    const cuerpo = [];
    if (p) {
      cuerpo.push(barra(p));
      cuerpo.push(el('ul', { class: 'cifras-p' },
        el('li', {}, el('span', {}, 'LTV now'), el('b', {}, pct(p.ltv))),
        el('li', {}, el('span', {}, p.fuera_de_horario || p.abierta === false ? 'Forecast, off-hours' : 'Forecast'), el('b', { class: Number(p.ltv_previsto) >= Number(p.disparo) ? 'alta' : '' }, pct(p.ltv_previsto))),
        el('li', {}, el('span', {}, 'Trigger → target'), el('b', {}, Number(p.disparo).toFixed(1) + ' → ' + pct(p.objetivo))),
        el('li', {}, el('span', {}, 'Debt'), el('b', {}, p.deuda != null ? cifra(p.deuda) + ' ' + (p.moneda || '') : '-'))));
      if (p.senal) {
        const d = Number(p.senal.diferencia);
        cuerpo.push(el('p', { class: 'det' }, `24/7 market ${p.senal.mercado}: ${cifra(p.senal.precio)} USD, ${d > 0 ? '+' : ''}${d.toFixed(2)} % against Lista · ${p.senal.usada ? 'lower off-hours: the forecast starts from it' : 'not used now'}`));
      }
      cuerpo.push(el('p', { class: 'det' }, `Assumed drop ${x.caida ?? p.caida} % · checked ${x.revisado ? hace(x.revisado) : '-'}${p.bloque ? ' · block ' + p.bloque : ''}`));
    } else {
      cuerpo.push(el('p', { class: 'det' }, 'Not checked yet: the service checks it on its next pass.'));
    }
    const filas = [];
    filas.push(['Vault', x.revelado ? ['deployed: ', enlaceDir(x.vault)] : demo ? 'invisible (its address stays hidden in the demo)' : ['invisible: ', el('code', {}, corta(x.vault)), ' · nothing on BNB Chain yet']]);
    filas.push(['Reserve vaults', `${x.reserva} sealed · ${x.gastados.length} spent`]);
    if (x.adelanto) {
      const a = x.adelanto;
      filas.push(['Prefund', a.pagado ? `${importe(a.pagado.cantidad)} ${a.pagado.moneda} set aside ${hace(a.pagado.cuando)}` : a.nota ? `skipped: ${a.nota}` : a.cuando ? `due ${dentro(a.cuando)}${a.simulado ? ' (simulation: not paid)' : ''}` : 'scheduled at the next pass']);
    }
    if (x.ultima) {
      filas.push(['Last rescue', [`${fecha(x.ultima.cuando)} · ${importe(x.ultima.repagado)} ${x.ultima.moneda || ''} repaid${x.ultima.adelantado ? ' (set aside ahead)' : ''}`, x.ultima.tx ? [' · ', enlaceTx(x.ultima.tx, 'transaction')] : '', x.ultima.vault ? [' · ', el('a', { href: 'verificar.html#vault=' + x.ultima.vault }, 'verify')] : '']]);
    }
    if (x.error) filas.push(['Last error', el('span', { class: 'mal' }, x.error)]);
    cuerpo.push(el('dl', { class: 'filas' }, filas.map(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])));
    return el('article', { class: 'tarjeta' }, cab, cuerpo);
  }

  function recarga(x) {
    const dia = String(x.cuando).slice(0, 10);
    if (x.estado === 'SUCCESS' && x.llega === x.moneda) return `${dia}: ${x.recibido ? importe(x.recibido) + ' ' : ''}${x.moneda} in, kept as it came.`;
    if (x.estado === 'SUCCESS') return `${dia}: ${x.recibido ? importe(x.recibido) + ' ' : ''}${x.moneda} in, ${x.abonado ? cifra(x.abonado) + ' ' : ''}${x.llega} in the reserve.`;
    if (x.estado === 'PENDING_DEPOSIT' && !x.visto) return `${dia}: waiting for ${x.minimo ? 'at least ' + importe(x.minimo) + ' ' : ''}${x.moneda}${x.caduca ? `, open until ${fecha(x.caduca)}` : ''}.`;
    if (x.estado === 'REFUNDED' || x.estado === 'FAILED') return `${dia}: ${x.moneda}, ended without money in the reserve.`;
    return `${dia}: ${x.recibido ? importe(x.recibido) + ' ' : ''}${x.moneda} arrived, on its way to the reserve.`;
  }

  function tarjetasResto(d, demo) {
    const out = [];
    const s = d.saldos;
    const disp = s && s.disponible ? Object.entries(s.disponible) : [];
    out.push(el('article', { class: 'tarjeta' }, el('h3', {}, 'Confidential reserve'),
      disp.length ? el('ul', { class: 'cifras-p' }, disp.map(([k, v]) => el('li', {}, el('span', {}, k.toUpperCase() + ' on BNB Chain'), el('b', {}, cifra(v)))),
        s.zec ? el('li', {}, el('span', {}, 'ZEC, invisible collateral'), el('b', {}, importe(s.zec.cantidad))) : null) : el('p', { class: 'det' }, 'Not read yet.'),
      s && s.zec && Number(s.zec.valor) > 0 ? el('p', { class: 'det' }, `That ZEC is some ${cifra(s.zec.valor)} USD, and Shield counts on half of it: ZEC can fall when your shares do. It is sold only if a loan needs it.`) : null,
      el('p', { class: 'det' }, s && s.consultado ? `NEAR Intents confidential balance, available · read ${hace(s.consultado)}${s.error ? ' · last read failed: ' + s.error : ''}` : '')));
    const g = d.gas;
    out.push(el('article', { class: 'tarjeta' }, el('h3', {}, 'Keeper'),
      g ? [el('ul', { class: 'cifras-p' },
        el('li', {}, el('span', {}, 'Gas'), el('b', { class: g.rescates != null && g.rescates < 5 ? 'alta' : '' }, `${Number(g.saldo_bnb).toFixed(5)} BNB`)),
        el('li', {}, el('span', {}, 'Rescues it pays for'), el('b', {}, g.rescates == null ? '-' : '≈ ' + g.rescates))),
        el('p', { class: 'det' }, demo ? 'Only pays gas; funded from another network through NEAR Intents.' : ['Only pays gas · ', enlaceDir(g.keeper), ` · checked ${hace(g.revisado)}`, g.siguiente ? ` · a new keeper is waiting for gas (${g.siguiente.saldo_bnb} BNB)` : ''])]
        : el('p', { class: 'det' }, 'Checked once an hour by the service; not yet.')));
    const r = d.recargas || [];
    if (r.length) {
      out.push(el('article', { class: 'tarjeta' }, el('h3', {}, 'Top-ups'),
        el('ul', { class: 'lineas' }, r.map((x) => el('li', {}, recarga(x), x.pagina ? [' ', el('a', { href: x.pagina }, 'Open its page')] : ''))),
        el('p', { class: 'det' }, 'Deposits asked for with «shield-agente deposit», the latest first.')));
    }
    const c = d.credencial;
    if (c) {
      out.push(el('article', { class: 'tarjeta' }, el('h3', {}, 'Agent credential'),
        el('p', {}, c.tipo === 'key' ? 'Its own Ed25519 key: every request signed, no bearer token on the server.' : c.tipo === 'token' ? 'A bearer grant token (key-grant binds it to a key).' : 'None.'),
        el('p', { class: 'det' }, [c.huella ? `Fingerprint ${c.huella.slice(0, 16)}…` : '', c.caduca ? ` · valid until ${String(c.caduca).slice(0, 10)}` : ''])));
    }
    return out;
  }

  function pintar(d, demo) {
    const viejo = Date.now() - Date.parse(d.generado) > 5 * 60_000;
    $('estado').replaceChildren(
      el('span', { class: 'pill ' + (viejo ? 'mal' : 'ok') }, viejo ? `Service silent since ${hace(d.generado)}` : `Updated ${hace(d.generado)}`),
      el('span', { class: 'pill ' + (d.modo === 'live' ? 'ok' : 'aviso') }, d.modo === 'live' ? 'Live mode: pays and rescues' : 'Simulation mode: logs only'),
      ...(d.version ? [el('span', { class: 'pill tenue' }, 'v' + d.version)] : []));
    const avisos = (d.avisos || []).filter((a) => a.nivel === 'aviso' || a.nivel === 'info');
    $('avisos').replaceChildren(...(avisos.length ? avisos.map((a) => el('li', { class: a.nivel }, a.texto)) : [el('li', { class: 'bien' }, 'Nothing needs your attention.')]));
    $('prestamos').replaceChildren(...(d.prestamos.length ? d.prestamos.map((x) => tarjetaPrestamo(x, demo)) : [el('p', { class: 'vacio' }, 'No protected loans. «protect» seals the first one.')]));
    $('resto').replaceChildren(...tarjetasResto(d, demo));
  }

  // ----- the demo: a made-up loan, moved by Lista's live prices from the public data
  async function demo() {
    $('tipo').textContent = 'Demo';
    $('titulo').textContent = "The owner's panel";
    const caja = $('demo');
    caja.hidden = false;
    caja.replaceChildren(el('p', { class: 'nota' }, "Demo data: a made-up loan priced with Lista's live TSLAB price. The real panel opens only from the owner's private link (", el('code', {}, 'shield-agente panel'), "), which carries the key to decrypt it. The server publishes it only encrypted."));
    let precio = 394;
    let abierta = false;
    let senal = null;
    try {
      const d = await fetch('datos/shield.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => r.json());
      const t = (d.stocks || []).find((s) => s.symbol === 'TSLAB');
      if (t && t.price) precio = Number(t.price);
      abierta = Boolean(d.wallStreet && d.wallStreet.open);
      if (t && t.signal) senal = { mercado: t.signal.market, precio: t.signal.price, diferencia: t.signal.vsListaPct, usada: !abierta && t.signal.forecastFactor != null, factor: t.signal.forecastFactor };
    } catch (e) { /* the made-up price stays */ }
    const colateral = 0.25;
    const deuda = 38;
    const ltv = (deuda / (colateral * precio)) * 100;
    const caida = 10;
    const base = senal && senal.usada ? precio * senal.factor : precio;
    const previsto = abierta ? ltv : (deuda / (colateral * base * (1 - caida / 100))) * 100;
    const ahora = Date.now();
    pintar({
      v: 1, generado: new Date(ahora - 20_000).toISOString(), modo: 'live',
      prestamos: [{
        simbolo: 'TSLAB/USDT', estado: 'armado', revelado: false, vault: null, caida, reserva: 2, gastados: [{}],
        revisado: new Date(ahora - 20_000).toISOString(),
        plan: { abierta, fuera_de_horario: !abierta, ltv, ltv_previsto: previsto, disparo: 45, objetivo: 42, lltv: 75, decision: previsto >= 45 ? 'defender' : 'vigilar', deuda, moneda: 'USDT', caida, senal },
        adelanto: { cuando: null, pagado: { cantidad: '1.84', moneda: 'USDT', cuando: new Date(ahora - 9 * 3600_000).toISOString() } },
        ultima: { cuando: new Date(ahora - 6 * 86400_000).toISOString(), repagado: '2.10', moneda: 'USDT', tx: null, vault: null, adelantado: true },
        error: null,
      }],
      saldos: { consultado: new Date(ahora - 3 * 60_000).toISOString(), disponible: { usdt: '25.00', usdc: '10.00' }, zec: { cantidad: '0.05', valor: 40.5, cuenta: 20.25 }, error: null },
      gas: { revisado: new Date(ahora - 40 * 60_000).toISOString(), keeper: null, saldo_bnb: '0.00417', rescates: 69, siguiente: null },
      credencial: { tipo: 'key', huella: 'demo-key-fingerprint', caduca: '2027-03-19T00:00:00Z' },
      recargas: [{ cuando: new Date(ahora - 4 * 86400_000).toISOString(), moneda: 'ZEC', red: 'zec', estado: 'SUCCESS', recibido: '0.05', abonado: '0.05', llega: 'ZEC' }],
      avisos: [{ nivel: 'info', texto: 'Demo: warnings appear here, such as low keeper gas, a reserve with no sealed vault left, or a key about to expire.' }],
    }, true);
    window.shieldAvisos.muestra({ caja: $('alertas'), el });
    $('pie').textContent = '';
    // opened from the Home Screen without the link: some phones drop what comes after the #
    if (window.shieldAvisos.enCasa()) $('demo').append(pegarEnlace());
  }

  /** The Home Screen app keeps its own data: it may need the link once. */
  function pegarEnlace() {
    const campo = el('input', { id: 'enlace', type: 'text', placeholder: 'https://…/panel.html#k=…', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
    const f = el('form', { class: 'pegar' }, el('label', { for: 'enlace' }, 'Is this your panel? Paste its link once and this app keeps it.'), campo, el('button', { class: 'boton', type: 'submit' }, 'Open my panel'));
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const m = campo.value.match(/#k=([A-Za-z0-9_-]{43})(?:&|\s|$)/);
      if (!m) {
        campo.setCustomValidity('That is not a panel link: «panel» prints it in the console.');
        campo.reportValidity();
        campo.setCustomValidity('');
        return;
      }
      guardarClave(m[1]);
      location.reload();
    });
    return f;
  }

  // ----- the real panel
  async function real(k) {
    $('tipo').textContent = 'Private';
    const leer = async () => {
      let r;
      try {
        r = await fetch('datos/panel.enc?t=' + Date.now(), { cache: 'no-store' });
      } catch (e) {
        $('estado').replaceChildren(el('span', { class: 'pill mal' }, 'Offline: showing the last data'));
        return;
      }
      if (r.status === 404) {
        $('estado').replaceChildren(el('span', { class: 'pill aviso' }, 'No panel yet: the defense service writes it on its next pass, within a minute'));
        return;
      }
      let d;
      try {
        d = await descifrar(await r.json(), k);
      } catch (e) {
        $('estado').replaceChildren(el('span', { class: 'pill mal' }, "This link's key does not open the panel"));
        $('avisos').replaceChildren(el('li', { class: 'aviso' }, 'If you have just moved the defense, wait for «activate»: until then the other side writes this panel, with its own key. If not, the key may have been replaced with «panel new»: open the new link, or forget this one on this device.'));
        $('prestamos').replaceChildren();
        $('resto').replaceChildren();
        return;
      }
      pintar(d, false);
    };
    await leer();
    window.shieldAvisos.montar({ k, caja: $('alertas'), el });
    setInterval(leer, CADA_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) leer(); });
    const boton = el('button', { class: 'boton secundario', type: 'button' }, 'Forget the key on this device');
    boton.addEventListener('click', olvidar);
    $('pie').replaceChildren(el('span', {}, 'This device keeps the key, so the Home Screen app opens without the link.'), boton);
  }

  // ----- the auditor's view: selective disclosure, under its own key (#a=...), never kept on the device
  function claveAuditor() {
    const m = location.hash.match(/[#&]a=([A-Za-z0-9_-]{43})(?:&|$)/);
    return m ? m[1] : null;
  }

  function pintarAuditor(d) {
    const caduca = d.acceso && d.acceso.caduca;
    const viejo = Date.now() - Date.parse(d.generado) > 5 * 60_000;
    $('estado').replaceChildren(
      el('span', { class: 'pill ' + (viejo ? 'mal' : 'ok') }, viejo ? `Service silent since ${hace(d.generado)}` : `Updated ${hace(d.generado)}`),
      el('span', { class: 'pill ' + (d.modo === 'live' ? 'ok' : 'aviso') }, d.modo === 'live' ? 'Live mode' : 'Simulation mode'),
      caduca ? el('span', { class: 'pill tenue' }, `Access valid until ${String(caduca).slice(0, 10)}`) : null,
      d.acceso && d.acceso.etiqueta ? el('span', { class: 'pill tenue' }, d.acceso.etiqueta) : null);
    $('avisos').replaceChildren(el('li', { class: 'info' }, 'Shown to you: which loans are protected, every rescue, the signed limits and the reserve as a range. Withheld by design: ', (d.oculto || []).join('; '), '.'));
    $('prestamos').replaceChildren(...(d.prestamos.length ? d.prestamos.map((x) => {
      const filas = [
        ['Loan', [`market `, el('code', {}, corta(x.mercado)), ' · borrower ', enlaceDir(x.prestatario)]],
        ['Protection', x.estado === 'armado' ? `armed · ${x.vaults_sellados} sealed vault${x.vaults_sellados === 1 ? '' : 's'} ready (addresses withheld)` : 'awaiting the owner\'s signature'],
        ['Watched', x.revisado ? `${hace(x.revisado)}${x.al_dia ? ' · up to date' : ' · not up to date'}` : 'not yet'],
      ];
      const rescates = x.rescates.length
        ? el('ul', { class: 'rescates' }, x.rescates.map((r) => el('li', {},
          `${fecha(r.cuando)} · ${importe(r.repagado)} ${r.moneda || ''} repaid${r.deuda_antes ? ` (debt ${importe(r.deuda_antes)} → ${importe(r.deuda_despues)})` : ''}${r.adelantado ? ' · set aside ahead' : ''}`,
          r.tx ? [' · ', enlaceTx(r.tx, 'transaction')] : '', r.vault ? [' · ', el('a', { href: 'verificar.html#vault=' + r.vault }, 'verify')] : '')))
        : el('p', { class: 'det' }, 'No rescue yet.');
      return el('article', { class: 'tarjeta' },
        el('div', { class: 'cab' }, el('h2', {}, x.simbolo), el('span', { class: 'pill ' + (x.estado === 'armado' ? 'ok' : 'aviso') }, x.estado === 'armado' ? 'Protected' : 'Pending')),
        el('dl', { class: 'filas' }, filas.map(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
        el('h3', {}, 'Rescues'), rescates);
    }) : [el('p', { class: 'vacio' }, 'No protected loans.')]));
    const out = [];
    const r = d.reserva;
    out.push(el('article', { class: 'tarjeta' }, el('h3', {}, 'Confidential reserve'),
      r && r.rango_usd ? el('ul', { class: 'cifras-p' },
        el('li', {}, el('span', {}, 'Range'), el('b', {}, r.rango_usd.hasta == null ? `over $${r.rango_usd.desde.toLocaleString('en-US')}` : `$${r.rango_usd.desde.toLocaleString('en-US')} – $${r.rango_usd.hasta.toLocaleString('en-US')}`)),
        el('li', {}, el('span', {}, 'Rescues like the last one it covers'), el('b', {}, r.cubre_rescates == null ? '-' : r.cubre_rescates >= 10 ? '10 or more' : String(r.cubre_rescates)))) : el('p', { class: 'det' }, 'Not read yet.'),
      el('p', { class: 'det' }, 'A range, not the balance: enough to judge whether the defense can pay, too coarse to plan an attack around.')));
    const p = d.politica;
    out.push(el('article', { class: 'tarjeta' }, el('h3', {}, 'Signed policy'),
      p ? [el('ul', { class: 'lineas' }, p.lineas.map((l) => el('li', {}, l))),
        el('p', { class: 'det' }, `Revision ${p.revision ?? '-'} · ${p.estado ?? '-'}${p.limite_diario_usd ? ` · today ${p.gastado_hoy_usd ?? 0} of ${p.limite_diario_usd} USD used` : ''} · only the owner's passkey can change it`)]
        : el('p', { class: 'det' }, 'Not read yet.')));
    const c = d.credencial;
    if (c) out.push(el('article', { class: 'tarjeta' }, el('h3', {}, 'Agent credential'), el('p', {}, c.tipo === 'key' ? 'Its own Ed25519 key: every request signed.' : c.tipo === 'token' ? 'A bearer grant token.' : 'None.'), el('p', { class: 'det' }, [c.huella ? `Fingerprint ${c.huella.slice(0, 16)}…` : '', c.caduca ? ` · valid until ${String(c.caduca).slice(0, 10)}` : ''])));
    $('resto').replaceChildren(...out);
  }

  async function auditor(k) {
    $('tipo').textContent = 'Auditor';
    const ceja = document.querySelector('.eyebrow');
    if (ceja) ceja.textContent = 'Shared with an auditor by the owner · read-only';
    $('titulo').textContent = 'Auditor\'s view';
    document.title = 'Shield · auditor\'s view';
    const leer = async () => {
      let r;
      try {
        r = await fetch('datos/auditor.enc?t=' + Date.now(), { cache: 'no-store' });
      } catch (e) {
        $('estado').replaceChildren(el('span', { class: 'pill mal' }, 'Offline: showing the last data'));
        return;
      }
      if (r.status === 404) {
        $('estado').replaceChildren(el('span', { class: 'pill aviso' }, 'Nothing published for auditors: the access was removed or expired, or the service has not written it yet'));
        $('prestamos').replaceChildren();
        $('resto').replaceChildren();
        return;
      }
      try {
        pintarAuditor(await descifrar(await r.json(), k, 'shield-auditor-v1'));
      } catch (e) {
        $('estado').replaceChildren(el('span', { class: 'pill mal' }, "This link's key does not open the auditor's view"));
        $('avisos').replaceChildren(el('li', { class: 'aviso' }, 'The owner may have replaced it («auditor new») or removed it.'));
      }
    };
    await leer();
    setInterval(leer, CADA_MS);
    $('pie').textContent = "This device does not keep the auditor's key: it opens only from the link.";
  }

  function main() {
    const aud = claveAuditor();
    if (aud && window.crypto && crypto.subtle) return auditor(aud);
    const delEnlace = claveDelEnlace();
    if (delEnlace) guardarClave(delEnlace);
    const k = delEnlace || claveGuardada();
    if (k && window.crypto && crypto.subtle) real(k);
    else demo();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', main);
  else main();
})();
