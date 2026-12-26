// The Nym page. Its form reads a loan on BNB Chain through the mixnet, from this browser: the site's
// policy for this page (deploy/shield.caddy) lets it connect to this site, to Nym's directory and to
// its gateways, and to no BNB Chain node, so there is no other road for the question to take. Below,
// the account that the agent's door publishes (datos/salida.json).
(function () {
  'use strict';
  const A = window.shieldAbi;
  const C = window.shieldComprobar;
  const P = window.shieldPrestamos;
  const $ = (id) => document.getElementById(id);
  // Nym's own client for browsers, as published on npm; deploy/instalar_web.sh brings it, checked by its hash
  const CLIENTE = './nym/mix-tunnel-0.3.7.js';
  const NODOS = ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org'];
  const ECO = `${location.origin}/ip`;
  // An exit gateway forgets whoever is silent for a minute. While somebody may ask again, this page asks
  // for a few bytes now and then; after that it closes the tunnel, whose cover traffic never stops.
  const LATIDO = 25_000, OLVIDO = 50_000, ABIERTO = 180_000, ESPERA = 40_000;

  function el(tag, attrs, ...hijos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) k === 'class' ? (e.className = v) : e.setAttribute(k, v);
    e.append(...hijos.flat(Infinity).filter((h) => h != null && h !== false));
    return e;
  }
  const seg = (ms) => (ms < 950 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const unos = (n, palabra) => `${num(n)} ${palabra}${Number(n) === 1 ? '' : 's'}`;
  const corta = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const usd = (x) => `$${x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  // what the client throws comes out of WebAssembly: a string or an object, not always an Error
  const dicho = (e) => String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 200);
  const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

  // ----- the question, through the mixnet
  /** One step of the list: it starts as «info» and ends as «si» or «no». */
  function paso(titulo, detalle) {
    const s = el('span', {}, detalle || '');
    const b = el('strong', {}, titulo);
    const li = el('li', { class: 'info' }, b, s);
    $('pasos').append(li);
    return (clase, t, d) => {
      li.className = clase;
      b.textContent = t;
      s.textContent = d || '';
    };
  }

  let tunel = null, lib = null, abiertos = 0;
  // the last time the tunnel brought something, and the last question of whoever is looking
  let visto = 0, preguntado = 0, ocupado = false;

  async function pedir(url, init) {
    const t = tunel;
    const r = await Promise.race([t.mixFetch(url, { method: 'GET', headers: {}, ...init }), pausa(ESPERA).then(() => { throw Object.assign(new Error(`nothing in ${ESPERA / 1000} seconds`), { mudo: true }); })]);
    if (t === tunel) visto = Date.now();
    if (r.status !== 200) throw new Error(`${new URL(url).host} answered HTTP ${r.status}`);
    return new TextDecoder().decode(r.body);
  }

  /** Leaves the tunnel. Nym's client can't open another one, so the next is a new copy of it. */
  function dejarTunel() {
    const vieja = lib;
    tunel = lib = null;
    if (vieja && vieja.disconnectMixTunnel) vieja.disconnectMixTunnel().catch(() => {});
  }

  function cuidarTunel() {
    if (!tunel || ocupado) return;
    const ahora = Date.now();
    if (ahora - preguntado > ABIERTO) {
      dejarTunel();
      $('preguntar').textContent = 'Ask again';
      $('aviso').textContent = 'The tunnel was closed after three minutes without questions, because its cover traffic uses some 14 MB a minute. The next question opens another.';
    } else if (document.visibilityState === 'visible' && ahora - visto > LATIDO) {
      pedir(ECO).catch(() => {});
    }
  }

  /** Nym's client keeps its keys in the browser. This page wants a new identity each time: the ones it
   * left before are deleted, and the next gets a name of its own. */
  async function identidadNueva() {
    try {
      for (const { name } of await indexedDB.databases()) if (/^wasm-client-storage/.test(name || '')) indexedDB.deleteDatabase(name);
    } catch {
      // a browser that does not list them keeps them; the new one is new all the same
    }
    return `shield-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  }

  /** Whether this page may go round the mixnet: it asks the node directly, and the browser must refuse. */
  async function sinRodeo() {
    let bloqueada = null;
    const oir = (e) => { if (String(e.blockedURI).startsWith(NODOS[0])) bloqueada = e.blockedURI; };
    document.addEventListener('securitypolicyviolation', oir);
    try {
      await fetch(NODOS[0], { method: 'POST', body: '{}', signal: AbortSignal.timeout(5000) });
      return false;
    } catch {
      // the browser says that it was its policy, and not the network, in an event that may come later
      for (let i = 0; i < 20 && !bloqueada; i++) await pausa(50);
      return Boolean(bloqueada);
    } finally {
      document.removeEventListener('securitypolicyviolation', oir);
    }
  }

  async function abrirTunel() {
    let dice = paso('Downloading Nym\'s client', '6.5 MB, only the first time');
    const t0 = performance.now();
    try {
      // the fragment makes it another copy of the module, without downloading it again
      lib = await import(abiertos ? `${CLIENTE}#${abiertos}` : CLIENTE);
      abiertos += 1;
    } catch (e) {
      dice('no', 'Nym\'s client could not be loaded', dicho(e));
      throw e;
    }
    dice('info', 'Opening a tunnel through the mixnet', 'A new identity, a gateway to get in and another to come out');
    const t1 = performance.now();
    try {
      const clientId = await identidadNueva();
      await Promise.race([lib.setupMixTunnel({ clientId }), pausa(90_000).then(() => { throw new Error('nothing in 90 seconds'); })]);
      tunel = await lib.getMixTunnel();
      visto = Date.now();
    } catch (e) {
      dejarTunel();
      dice('no', 'The mixnet did not answer', `${abiertos > 1 ? 'Reload the page and try again' : 'Try again'}: each time it goes in by another gateway. What it said: ${dicho(e)}`);
      throw e;
    }
    dice('si', `Tunnel open in ${seg(performance.now() - t1)}`, `Your network sees one connection, to a Nym gateway, and nothing of what goes in it. The client took ${seg(t1 - t0)} to load.`);

    dice = paso('Who does the other end see?', 'Asking this site for your address by both roads');
    let fuera, dentro;
    try {
      // the first question through a new tunnel is the one that gets lost: it is asked twice before giving up
      const eco = () => pedir(ECO).then((x) => x.trim());
      [fuera, dentro] = await Promise.all([eco().catch(() => pausa(1500).then(eco)), fetch('/ip', { cache: 'no-store' }).then((r) => r.text()).then((x) => x.trim())]);
    } catch (e) {
      dice('no', 'This tunnel brings nothing back', `Try again: the next one goes out by another gateway. What it said: ${dicho(e)}`);
      dejarTunel();
      throw e;
    }
    if (!/^[0-9a-f.:]{3,45}$/i.test(fuera) || !/^[0-9a-f.:]{3,45}$/i.test(dentro)) dice('info', 'The echo gave no address', 'The question below still travels through the tunnel.');
    else if (fuera === dentro) dice('no', 'Both roads show the same address', 'The tunnel is not hiding you. Reload the page.');
    else dice('si', `The other end sees ${fuera}`, `That's an exit gateway of the mixnet. Without it, this site sees ${dentro}, and so would the node.`);

    dice = paso('Could the question go round it?', 'Trying to ask the node directly');
    if (await sinRodeo()) dice('si', 'Your browser refuses to go round it', 'This page may only connect to this site, Nym\'s directory and its gateways. It tried the node directly just now, and its security policy stopped it.');
    else dice('no', 'This browser would let the question go straight', 'The page\'s security policy did not stop a direct request, so nothing guarantees which road a question takes.');
  }

  async function preguntar(quien) {
    const boton = $('preguntar');
    const res = $('prestamos');
    res.replaceChildren();
    if (!P.esDireccion(quien)) {
      res.append(el('p', { class: 'error' }, 'That is not a BNB Chain address (0x and 40 hex characters).'));
      return;
    }
    boton.disabled = true;
    ocupado = true;
    preguntado = Date.now();
    try {
      // away for longer than an exit remembers (a phone that was locked): that tunnel is no more
      if (tunel && Date.now() - visto > OLVIDO) dejarTunel();
      if (!tunel) {
        $('pasos').replaceChildren();
        await abrirTunel();
      }
      const datos = (n) => fetch(`datos/${n}?t=${Date.now()}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const [radar, shield] = await Promise.all([datos('radar.json'), datos('shield.json')]);
      const mercados = (radar && radar.markets) || [];
      if (!mercados.length) throw new Error("the list of Lista's stock markets did not load; try again in a minute");
      const contratos = { ...P.LISTA, ...((shield && shield.contracts) || {}) };
      for (let otra = true; ; otra = false) {
        const dice = paso(`Asking about ${corta(quien)}`, `Its loans in ${mercados.length} stock markets on Lista, from a BNB Chain node`);
        const t = performance.now();
        let ultimo;
        // a connection that the node had closed fails once: reading is safe to repeat
        for (const nodo of [NODOS[0], NODOS[1], NODOS[0]]) {
          try {
            const loans = await P.leer({
              quien, mercados, contratos, ligero: true,
              pedir: async (params) => {
                const j = JSON.parse(await pedir(nodo, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params }) }));
                if (j.error) throw Object.assign(new Error(j.error.message), { rpc: true });
                return j.result;
              },
            });
            dice('si', `${new URL(nodo).host} answered in ${seg(performance.now() - t)}`, 'It knows that someone asked about that address. It can\'t tell who.');
            pintar(res, quien, loans);
            return;
          } catch (e) {
            ultimo = e;
            if (e.mudo) break;
          }
        }
        dejarTunel();
        if (!ultimo.mudo || !otra) {
          dice('no', 'No node answered through this tunnel', `Try again: the next one goes out by another gateway. What it said: ${dicho(ultimo)}`);
          return;
        }
        dice('info', 'This tunnel has gone quiet', 'It happens in a network of volunteers. Opening another, through other gateways.');
        await abrirTunel();
      }
    } catch (e) {
      // the step that failed already says why; anything else is said here
      if (tunel) res.append(el('p', { class: 'error' }, dicho(e)));
    } finally {
      ocupado = false;
      preguntado = Date.now();
      boton.disabled = false;
      boton.textContent = tunel ? 'Ask again' : 'Try again';
      if (tunel) $('aviso').textContent = 'The tunnel stays open for three minutes more. Try another borrower.';
    }
  }

  function pintar(res, quien, loans) {
    if (!loans.length) {
      res.replaceChildren(el('p', { class: 'nota' }, `${corta(quien)} has no loan against stocks on Lista.`));
      return;
    }
    const cifras = (n, d) => Number(C.resumida(C.unidades(n, d), 6));
    res.replaceChildren(...loans.map(({ m, colateral, deuda, estado: e }) => {
      const p = A.plan({ colateral, deuda, precio: e.precio, lltv: BigInt(m.lltv), minimo: e.minimo });
      const cifra = (que, valor, clase) => el('li', {}, el('span', {}, que), el('b', { class: clase }, valor));
      return el('div', { class: 'tarjeta' },
        el('div', { class: 'cab' }, el('h2', {}, `${m.symbol}/${m.loanSymbol}`)),
        el('ul', { class: 'cifras-p' },
          cifra('Loan-to-value now', p.ltv == null ? '-' : `${A.aPct(p.ltv).toFixed(1)}%`),
          cifra('Liquidated at', `${A.aPct(BigInt(m.lltv)).toFixed(1)}%`),
          cifra('Owes', usd(cifras(deuda, m.decLoan) * (e.usdPrestado || 1))),
          cifra('A fall that liquidates it', p.caidaLiquidacion == null ? '-' : `−${p.caidaLiquidacion.toFixed(1)}%`)));
    }), el('p', { class: 'nota' }, el('a', { href: `radar.html#a=${quien}` }, 'What Shield would do for it'), '. That page asks a public node straight from your browser.'));
  }

  // ----- the door's account
  function cuenta(s) {
    const dias = s.days || [];
    const suma = (k) => dias.reduce((n, d) => n + (d[k] || 0), 0);
    $('account').hidden = false;
    $('resumen').textContent = dias.length
      ? `About ${unos(suma('mixnet'), 'connection')} through the mixnet in ${dias.length === 1 ? 'its first whole day' : `the last ${dias.length} days`}, ${suma('direct') ? `and ${num(suma('direct'))} straight, to save a loan while it was down` : 'and none by any other road'}.`
      : 'The agent asks through its door since today. Its first whole day shows here tomorrow.';
    const v = [];
    const punto = (clase, titulo, detalle) => v.push(el('li', { class: clase }, el('strong', {}, titulo), el('span', {}, detalle)));
    const red = s.ownNetwork;
    if (red && red.open === false) punto('si', 'The agent has no network of its own', `It tries to connect without the door every hour, and the system refuses: ${red.system}.`);
    else if (red && red.open) punto('no', 'The agent could get out by itself', 'Its last try to connect without the door worked, so something could go round the mixnet.');
    else if (red) punto('info', 'The agent\'s own try to get out had no answer', `It ended with «${red.system}».`);
    const idas = s.pastExits || [];
    if (s.echo && s.echo.differs) punto('si', 'The Internet sees another address', `${s.echo.service}, asked by both roads, saw two different ones on ${s.echo.day}. ${idas.length ? `The door has used and left ${unos(idas.length, 'exit gateway')}, the last one ${idas[idas.length - 1]}.` : ''}`);
    else if (s.echo) punto('no', 'The Internet saw the agent\'s own address', `${s.echo.service} saw the same one by both roads on ${s.echo.day}. The door leaves a tunnel that does that.`);
    if (dias.length && s.setupMs) punto('info', `A tunnel opens in ${seg(s.setupMs)}`, `The door changes to another, with a new identity and another exit, every few hours: ${num(suma('tunnels'))} so far. Without one for ${unos(suma('downMinutes'), 'minute')} in all.`);
    if (dias.length && s.roundTripMs) punto('info', `There and back in ${seg(s.roundTripMs)}`, `Half of the time, through five nodes each way.${s.lostPct == null ? '' : ` Of what comes back, ${s.lostPct}% gets lost in the mixnet, and is asked for again.`}`);
    $('vigilancia').replaceChildren(...v);
    $('flujos').replaceChildren(el('table', { class: 'vista' },
      el('thead', {}, el('tr', {}, ['What it asks for', 'Where', 'Connections', 'Median time to connect'].map((t) => el('th', { scope: 'col' }, t)))),
      el('tbody', {}, s.flows.map((f) => el('tr', {},
        el('th', { scope: 'row' }, f.name),
        el('td', { 'data-l': 'Where' }, el('span', {}, f.hosts.join(', '), el('span', { class: 'bajo' }, `${f.why}.`))),
        el('td', { 'data-l': 'Connections', class: f.direct ? '' : 'priv' }, el('span', {}, !dias.length ? 'Through the mixnet' : f.mixnet == null ? 'Through the mixnet, without a count' : `About ${num(f.mixnet)} through the mixnet`, f.direct ? `, ${num(f.direct)} straight` : '')),
        el('td', { 'data-l': 'Median to connect' }, f.medianMs ? seg(f.medianMs) : '-'))))));
    const d = s.straight || [];
    $('directas').replaceChildren(...(d.length ? [el('h3', { class: 'sub-h' }, 'What went straight, and why'), el('ul', { class: 'lineas' }, d.slice(-10).reverse().map((x) => el('li', {}, `${x.day}: ${((s.flows.find((f) => f.id === x.flow) || {}).name) || x.flow}, because ${x.why}.`)))] : []));
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('formulario').addEventListener('submit', (ev) => {
      ev.preventDefault();
      preguntar($('direccion').value.trim());
    });
    setInterval(cuidarTunel, 5000);
    fetch('datos/salida.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((s) => s && cuenta(s)).catch(() => {});
  });
})();
