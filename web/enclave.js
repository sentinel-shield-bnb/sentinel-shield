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
})();
