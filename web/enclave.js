// The enclave's public page: asks the enclave published with this website for an attestation, with a
// random number made in this browser, and checks it here (tee.js, with dcap.js for Intel's signature).
(function () {
  'use strict';
  const T = window.shieldTee;
  const $ = (id) => document.getElementById(id);
  const REPO = 'https://github.com/sentinel-shield-bnb/sentinel-shield';

  function linea(clase, texto) {
    const li = document.createElement('li');
    li.className = clase;
    li.textContent = texto;
    return li;
  }

  function veredicto(clase, texto) {
    $('veredicto').className = `veredicto ${clase}`;
    $('veredicto').textContent = texto;
  }

  /** A row of the values: a name, the value, and a link to look at it somewhere else. */
  function valor(nombre, texto, enlace, decir) {
    if (!texto) return;
    const dt = document.createElement('dt');
    dt.textContent = nombre;
    const dd = document.createElement('dd');
    const v = document.createElement('span');
    v.className = 'mono';
    v.textContent = texto;
    dd.append(v);
    if (enlace) {
      const a = document.createElement('a');
      a.href = enlace;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = decir;
      dd.append(' ', a);
    }
    $('valores').append(dt, dd);
  }

  function valores({ app, origen, atestacion }, r) {
    $('valores').textContent = '';
    valor('Address', origen, `${origen}/attestation?nonce=${T.nonceNuevo()}`, 'its raw answer');
    valor('Compose hash', r.compose, `${REPO}/blob/main/deploy/enclave/app-compose.json`, 'the compose');
    valor('Image', r.imagen, r.imagen ? `${REPO}/attestations` : null, 'who built it, signed by GitHub');
    valor('Operating system', r.os, `${REPO}/blob/main/deploy/enclave/medidas.json`, 'how its measurements were computed');
    for (const [k, v] of Object.entries(r.medidas || {})) valor(k.toUpperCase(), v);
    valor("Intel's verdict", r.estado);
    valor('Owner', atestacion.dueno && `SHA-256 ${atestacion.dueno}`);
    valor("The agent's key", atestacion.jwk && `Ed25519 ${atestacion.jwk.x}`);
    valor('App', r.appId, r.appId && `https://trust.phala.com/app/${r.appId}`, "Phala's own report");
    if (r.puerta) valor('Its way out', 'the Nym mixnet, and no other network', 'nym.html', 'where its traffic goes');
    if (app.kms_onchain) valor('Contract on Base', app.kms_onchain.app, `https://basescan.org/address/${app.kms_onchain.app}`, 'who may change the code');
    $('values').hidden = false;
  }

  /** What the defense in there says of itself. It isn't part of the proof, so it is shown apart. */
  async function ahora(origen) {
    try {
      const r = await fetch(`${origen}/datos/defensa.json`, { cache: 'no-store' });
      const d = r.ok ? await r.json() : null;
      const s = d ? Math.max(0, Math.round((Date.now() - Date.parse(d.generatedAt)) / 1000)) : Infinity;
      if (s > 300) return 'The defense is not running in there yet.';
      return `The defense in there made its last pass ${s} seconds ago${d.mode === 'live' ? ', and it pays when a loan needs it.' : ', in simulation: it works out every rescue and pays none.'}`;
    } catch {
      return null;
    }
  }

  const REGISTRO = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
  const NODOS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
  /** Who holds this ID in BNB Chain's registry of agents (ERC-8004), asked to a public node. */
  async function quienTiene(id) {
    const data = '0x6352211e' + BigInt(id).toString(16).padStart(64, '0'); // ownerOf(uint256)
    for (const n of NODOS) {
      try {
        const r = await (await fetch(n, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: REGISTRO, data }, 'latest'] }) })).json();
        if (/^0x[0-9a-f]{64}$/i.test(r.result || '')) return '0x' + r.result.slice(-40).toLowerCase();
      } catch { /* the next one */ }
    }
    return null;
  }

  /**
   * The agent's ID on BNB Chain, both ways: the file the ID leads to is signed by the key this attestation
   * has just committed to, and the wallet that key names is the one the registry gives the ID to.
   */
  async function identidad(origen, jwk) {
    try {
      const f = await (await fetch(`${origen}/datos/agente.json`, { cache: 'no-store' })).json();
      const r = (f.registrations || [])[0] || {};
      const wallet = String(f.wallet || '').split(':').pop();
      if (!Number.isInteger(r.agentId) || r.agentRegistry !== `eip155:56:${REGISTRO}` || !/^0x[0-9a-fA-F]{40}$/.test(wallet)) return null;
      const enlace = `https://bscscan.com/nft/${REGISTRO}/${r.agentId}`;
      const p = f.proof || {};
      if (!jwk || !p.jwk || p.jwk.x !== jwk.x) return ['info', `Agent #${r.agentId} of BNB Chain's registry (ERC-8004) says it is this machine, but its file is not signed with the key in here.`, enlace, r.agentId];
      const b = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const clave = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: p.jwk.x }, 'Ed25519', false, ['verify']);
      const dicho = new TextEncoder().encode(['shield-agent-id-v1', r.agentRegistry, r.agentId, wallet].join('|'));
      if (!(await crypto.subtle.verify('Ed25519', clave, b(p.signature), dicho))) return ['no', `The file of agent #${r.agentId} is not signed by the key in here.`, enlace, r.agentId];
      const dueno = await quienTiene(r.agentId);
      if (dueno === null) return ['info', `The key in here signs for agent #${r.agentId} of BNB Chain's registry (ERC-8004). No public node answers now to say who holds it.`, enlace, r.agentId];
      return dueno === wallet.toLowerCase()
        ? ['si', `It is agent #${r.agentId} in BNB Chain's registry of agents (ERC-8004): the wallet that holds that ID is in here, and the attested key signs for both.`, enlace, r.agentId]
        : ['no', `Agent #${r.agentId} belongs to another wallet on BNB Chain.`, enlace, r.agentId];
    } catch {
      return null; // it has no ID yet, or this browser can't check the signature
    }
  }

  /** The count our server keeps, a look a minute (agente/src/estado.mjs). */
  async function despierto() {
    try {
      const r = await fetch('datos/estado.json', { cache: 'no-store' });
      if (!r.ok) return;
      const e = await r.json();
      const dias = (e.days || []).filter((d) => d.looks > 0);
      const n = dias.reduce((x, d) => x + d.looks, 0);
      const si = dias.reduce((x, d) => x + d.awake, 0);
      if (!n) return;
      // rounded down: 100 % only if it never missed one
      const pct = (a, b) => (a === b ? '100' : (Math.floor((a / b) * 10000) / 100).toFixed(2)) + ' %';
      const fecha = (t, o) => new Date(t).toLocaleString('en-GB', { timeZone: 'UTC', ...o });
      $('despierto').textContent = `${pct(si, n)} of the ${n.toLocaleString('en-US')} minutes counted since ${fecha(e.since, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} UTC.`;
      $('dias').replaceChildren(...dias.slice(-31).map((d) => {
        const li = document.createElement('li');
        const q = d.awake / d.looks;
        li.className = q >= 0.995 ? 'bien' : q >= 0.95 ? 'regular' : 'mal';
        li.textContent = String(Number(d.day.slice(8)));
        li.title = `${fecha(d.day, { day: 'numeric', month: 'long' })}: awake ${d.awake} of ${d.looks} minutes`;
        li.setAttribute('aria-label', li.title);
        return li;
      }));
      const paradas = (e.stops || []).slice(-6).reverse().map((s) => {
        const min = Math.round((Date.parse(s.to) - Date.parse(s.from)) / 60000);
        return linea(s.update ? 'info' : 'no', `${fecha(s.from, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} UTC, ${min} minutes: ${s.update ? `it stopped to update to ${s.update}` : 'it did not answer, or could not read its loans'}.`);
      });
      if (e.stopped) paradas.unshift(linea('no', `Stopped since ${fecha(e.stopped.from, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} UTC.`));
      $('paradas').replaceChildren(...paradas);
      $('awake').hidden = false;
    } catch { /* there is no count yet */ }
  }

  async function comprobar() {
    $('otra').disabled = true;
    veredicto('', 'Asking the enclave…');
    $('hechos').textContent = '';
    try {
      const x = await T.comprobarPublicado();
      if (!x.app) {
        veredicto('', 'There is no enclave to check yet');
        $('hechos').append(linea('info', "Shield's agent still runs on our own server, where we could read its rules. When it moves into the enclave, this page checks it."));
        return;
      }
      const r = x.resultado;
      veredicto(r.ok ? 'si' : 'no', r.ok ? `It is the published code, checked at ${new Date(x.cuando).toLocaleTimeString()}` : 'Something does not match: do not trust this machine');
      $('hechos').append(...r.fallos.map((t) => linea('no', t)), ...r.hechos.map((t) => linea('si', t)));
      valores(x, r);
      const dice = r.ok ? await ahora(x.origen) : null;
      if (dice) $('hechos').append(linea('info', dice));
      const id = r.ok ? await identidad(x.origen, x.atestacion.jwk) : null;
      if (id) {
        $('hechos').append(linea(id[0], id[1]));
        valor('ID on BNB Chain', `ERC-8004, agent #${id[3]}`, id[2], 'the registry');
      }
    } catch (e) {
      veredicto('no', 'The enclave cannot be checked right now');
      $('hechos').append(linea('no', `${e.message.charAt(0).toUpperCase()}${e.message.slice(1)}.`));
    } finally {
      $('otra').hidden = false;
      $('otra').disabled = false;
    }
  }

  $('otra').addEventListener('click', comprobar);
  comprobar();
  despierto();
})();
