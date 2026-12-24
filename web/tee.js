// Checks Shield's enclave (Intel TDX, on Phala Cloud's dstack) in the browser: on the owner's phone,
// before the passkey signs anything for a key that claims to live inside it or a secret is typed for
// it, and in anyone's browser on enclave.html. No server is trusted for the verdict:
//   1. The Intel TDX quote is signed by Intel (dcap-qvl, with collateral that is itself signed by
//      Intel, so whoever hands it over cannot forge it). dcap-qvl also refuses debug TDs.
//   2. Intel's TCB status is one the app allows (UpToDate by default), with no advisory it does not
//      list.
//   3. Its report_data commits to a nonce made on this page, the agent's key, the key of the owner's
//      channel (canal.js) and the owner's passkey: they come from inside that TEE, right now.
//   4. MRTD and RTMR0-2, the firmware, kernel and boot measurements, are one of the sets pinned for
//      the app: they say which OS booted. Without them a host could boot another image and still
//      log the same compose hash.
//   5. Its RTMR3 replays from the event log, and that log names the app's compose hash, its key
//      provider (a KMS) and, if pinned, its app id.
//   6. The compose the enclave shows hashes to that compose hash, and runs one image, pinned by its
//      digest, with no public logs, no script before it and no variable a host could set.
//   7. Optionally, with Phala's Onchain KMS, a public RPC confirms that the app's contract allows
//      that compose hash: then the expected app does not depend on this website alone.
// The checks of NEAR's shade-attestation crate (MRTD, RTMR0-2, key provider, compose hash, TCB),
// and of Phala's and NEAR Intents' verification guides.
(function (global) {
  'use strict';
  const DSTACK_EVENT_TYPE = 134217729;
  const ETIQUETA = 'shield-tee-v2';
  /** Intel TCB statuses accepted when the app does not list its own: only UpToDate. */
  const ESTADOS_OK = ['UpToDate'];
  /** Statuses an app may list on purpose (with the advisories it accepts); anything else is refused. */
  const ESTADOS_POSIBLES = ['UpToDate', 'SWHardeningNeeded', 'ConfigurationNeeded', 'ConfigurationAndSWHardeningNeeded'];
  /** The static measurements: TD firmware and the boot chain (kernel, command line, initrd). */
  const MEDIDAS = ['mrtd', 'rtmr0', 'rtmr1', 'rtmr2'];
  /** allowedComposeHashes(bytes32), the DstackApp contract of Phala's Onchain KMS. */
  const SELECTOR_COMPOSE = '0x2f6622e5';

  const sutil = () => (global.crypto || globalThis.crypto).subtle;
  const utf8 = (t) => new TextEncoder().encode(t);
  function hexABytes(h) {
    const s = String(h || '').replace(/^0x/i, '');
    if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error('invalid hex');
    const b = new Uint8Array(s.length / 2);
    for (let i = 0; i < b.length; i++) b[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
    return b;
  }
  const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
  function concat(...partes) {
    const out = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of partes) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
  const sha = async (alg, b) => new Uint8Array(await sutil().digest(alg, b));

  /** Sorted-key JSON of a public JWK: the same bytes on the server and here. */
  function jwkCanonico(jwk) {
    const campos = jwk.kty === 'OKP' ? { crv: jwk.crv, kty: jwk.kty, x: jwk.x } : { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y };
    return JSON.stringify(Object.fromEntries(Object.keys(campos).sort().map((k) => [k, campos[k]])));
  }

  /**
   * The 64 bytes the enclave puts in report_data: SHA-512 of the label, the nonce, the agent's key
   * (empty before it has one), the channel's key and the hash of the owner's passkey.
   */
  async function datosInforme({ nonce, jwk, canal, dueno }) {
    const texto = [ETIQUETA, String(nonce).toLowerCase(), jwk ? jwkCanonico(jwk) : '', String(canal), String(dueno).toLowerCase()].join('|');
    return hex(await sha('SHA-512', utf8(texto)));
  }

  /**
   * One dstack event's digest. Version 1: SHA-384(event_type as u32 little-endian ‖ ":" ‖ event ‖ ":" ‖
   * payload). Version 2: SHA-384 of {"name":…,"payload":"<hex>","type":134217729}, as canonical JSON.
   */
  async function digestEvento(e) {
    if (e.version === 2) return hex(await sha('SHA-384', utf8(JSON.stringify({ name: e.event, payload: String(e.event_payload).toLowerCase(), type: DSTACK_EVENT_TYPE }))));
    // a ":" in the name would let the same digest be read as another event
    if (String(e.event).includes(':')) throw new Error(`event «${e.event}» in RTMR3 has a name that can be read two ways`);
    const tipo = new Uint8Array(4);
    new DataView(tipo.buffer).setUint32(0, e.event_type, true);
    return hex(await sha('SHA-384', concat(tipo, utf8(':'), utf8(e.event), utf8(':'), hexABytes(e.event_payload))));
  }

  /** RTMR3 from the event log: each event's digest recomputed, then RTMR = SHA-384(RTMR ‖ digest), from 48 zero bytes. */
  async function reproducirRtmr3(eventos) {
    let mr = new Uint8Array(48);
    for (const e of eventos.filter((x) => x.imr === 3)) {
      if (e.event_type !== DSTACK_EVENT_TYPE) throw new Error(`event «${e.event}» in RTMR3 has type ${e.event_type}, not dstack's`);
      const d = await digestEvento(e);
      if (d !== String(e.digest).toLowerCase()) throw new Error(`event «${e.event}»: its digest does not match its content`);
      mr = await sha('SHA-384', concat(mr, hexABytes(d)));
    }
    return hex(mr);
  }

  /** The events the machine logged by itself while booting: those before «system-ready». */
  function deArranque(eventos) {
    const e3 = eventos.filter((e) => e.imr === 3);
    const fin = e3.findIndex((e) => e.event === 'system-ready');
    return fin < 0 ? e3 : e3.slice(0, fin);
  }

  /** The payload of the one boot event with this name (hex, lower case). */
  function eventoUnico(eventos, nombre) {
    const v = deArranque(eventos).filter((e) => e.event === nombre);
    if (v.length !== 1) throw new Error(`${v.length ? 'more than one' : 'no'} «${nombre}» event in RTMR3`);
    return String(v[0].event_payload).toLowerCase();
  }

  /** The key provider dstack logged: {name, id}, from the JSON in its payload. */
  function proveedorClaves(eventos) {
    const hexa = eventoUnico(eventos, 'key-provider');
    let o;
    try {
      o = JSON.parse(new TextDecoder().decode(hexABytes(hexa)));
    } catch {
      throw new Error('the key-provider event is not JSON');
    }
    return { name: String(o?.name ?? ''), id: o?.id == null ? null : String(o.id).toLowerCase().replace(/^0x/, '') };
  }

  const limpio = (h) => String(h ?? '').toLowerCase().replace(/^0x/, '');

  /** The measurements in the verifier's report, or null if this verifier does not give them. */
  function medidasDe(v) {
    const m = { mrtd: v.mrTd, rtmr0: v.rtMr0, rtmr1: v.rtMr1, rtmr2: v.rtMr2 };
    return MEDIDAS.every((k) => /^[0-9a-f]{96}$/i.test(String(m[k] ?? ''))) ? Object.fromEntries(MEDIDAS.map((k) => [k, limpio(m[k])])) : null;
  }

  /**
   * With Phala's Onchain KMS: asks a public RPC whether the app's contract (its address is the app
   * id) allows this compose hash. `leerCadena(url, {to, data})` returns the eth_call result.
   */
  async function permitidoEnCadena({ kms, appId, compose, leerCadena }) {
    const app = limpio(kms.app);
    if (!/^[0-9a-f]{40}$/.test(app)) throw new Error('the Onchain KMS app contract is not an address');
    if (appId && limpio(appId) !== app) throw new Error(`the enclave's app id (${appId}) is not the pinned Onchain KMS app (0x${app})`);
    const r = await leerCadena(kms.rpc, { to: '0x' + app, data: SELECTOR_COMPOSE + limpio(compose).padStart(64, '0') });
    return /^0x0{63}1$/i.test(String(r));
  }

  /** eth_call against a public RPC, for the Onchain KMS check. */
  async function leerCadenaRpc(url, llamada) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [llamada, 'latest'] }),
    });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || 'RPC error');
    return j.result;
  }

  /** The container images a docker-compose.yml runs, in order (the same as agente/src/tee.mjs). */
  const imagenesDe = (yaml) => [...String(yaml ?? '').matchAll(/^\s*(?:-\s+)?image:\s*["']?([^\s"'#]+)["']?\s*(?:#.*)?$/gm)].map((m) => m[1]);

  /** The lines of one service of a docker-compose.yml written like ours (two spaces a level), or null. */
  function servicioDe(yaml, nombre) {
    const lineas = String(yaml ?? '').split('\n');
    const i = lineas.findIndex((l) => l.trimEnd() === `  ${nombre}:`);
    if (i < 0) return null;
    const fin = lineas.findIndex((l, j) => j > i && /^ {0,2}[^\s#]/.test(l));
    return lineas.slice(i + 1, fin < 0 ? undefined : fin);
  }

  /**
   * Whether the agent's container has no network and leaves only through the door (puerta/): what the
   * compose says of it, not what we say. False for a compose without a door.
   */
  function tienePuerta(yaml) {
    const agente = servicioDe(yaml, 'shield');
    const puerta = servicioDe(yaml, 'door');
    return Boolean(agente && puerta && agente.some((l) => /^ {4}network_mode: ["']?none["']?\s*$/.test(l)) && !agente.some((l) => /^ {4}(ports|networks|links|extra_hosts|privileged|cap_add|devices|pid|ipc):/.test(l)));
  }

  /**
   * What the measured compose lets run, read from its own text (the caller has checked its hash).
   * Returns {imagen, puerta, fallos}: one image pinned by digest, and nothing a host or an account
   * could add; `puerta`, whether the agent has no network of its own.
   */
  function revisarCompose(texto, app) {
    const fallos = [];
    let c;
    try {
      c = JSON.parse(texto);
    } catch {
      return { imagen: null, puerta: false, fallos: ['The compose the enclave shows is not JSON.'] };
    }
    // the agent and its door are two services of one image
    const imagenes = [...new Set(imagenesDe(c.docker_compose_file))];
    const imagen = imagenes.length === 1 ? imagenes[0] : null;
    if (!imagen) fallos.push(`The compose runs ${imagenes.length || 'no'} images, not Shield's alone.`);
    else if (!/@sha256:[0-9a-f]{64}$/.test(imagen)) fallos.push(`The compose does not pin its image by digest: ${imagen}.`);
    else if (app?.imagen && app.imagen !== imagen) fallos.push(`The compose runs another image (${imagen}).`);
    if (c.public_logs !== false) fallos.push("The compose publishes the enclave's logs.");
    if (String(c.pre_launch_script ?? '').trim() || (c.init_scripts ?? []).length) fallos.push('The compose runs a script of its own before Shield.');
    if ((c.allowed_envs ?? []).length) fallos.push(`The compose lets its host set variables: ${c.allowed_envs.join(', ')}.`);
    return { imagen, puerta: tienePuerta(c.docker_compose_file), fallos };
  }

  /**
   * Checks an attestation against the app pinned for it (`app`, tee-app.json):
   *   {compose_hash, medidas: [{mrtd, rtmr0, rtmr1, rtmr2, os?}], dueno?, imagen?, key_provider?: {name,
   *    id?}, app_id?, tcb?: [statuses], avisos?: [advisory ids], kms_onchain?: {rpc, app}}
   * With `jwk`, the enclave must hold exactly that key (the one about to be granted). Without it, any
   * key, or none yet: what counts then is the channel and what runs inside.
   * `verificarCita(quoteHex, collateral)` must return {status, advisory_ids, reportData, rtMr3, mrTd,
   * rtMr0, rtMr1, rtMr2} from an Intel-rooted verifier (dcap-qvl). Returns
   * {ok, hechos, fallos, compose, appId, estado, medidas, proveedor, imagen, puerta, os}.
   */
  async function comprobarAtestacion({ atestacion: a, jwk = null, nonce, app = null, verificarCita, leerCadena = leerCadenaRpc }) {
    const hechos = [];
    const fallos = [];
    const r = { ok: false, hechos, fallos, compose: null, appId: null, estado: null, medidas: null, proveedor: null, imagen: null, puerta: false, os: null };
    if (!a || !a.quote || !a.event_log) {
      fallos.push('The enclave sent no attestation.');
      return r;
    }
    if (!app) {
      fallos.push('This page has no published app (tee-app.json) to compare with.');
      return r;
    }
    if (jwk && (!a.jwk || jwkCanonico(a.jwk) !== jwkCanonico(jwk))) fallos.push('The enclave reports another key than the one you would grant.');
    if (!a.collateral) {
      fallos.push(`${a.error || "The enclave sent no collateral from Intel"}. Try again in a minute.`);
      return r;
    }
    let v;
    try {
      v = await verificarCita(a.quote, a.collateral);
    } catch (e) {
      fallos.push(`The Intel TDX quote does not verify: ${e.message}`);
      return r;
    }
    // 2. Intel's verdict on the machine
    r.estado = v.status;
    const estados = Array.isArray(app.tcb) && app.tcb.length ? app.tcb.filter((x) => ESTADOS_POSIBLES.includes(x)) : ESTADOS_OK;
    const avisos = (v.advisory_ids || []).filter((x) => !(app.avisos || []).includes(x));
    if (!estados.includes(v.status)) fallos.push(`Intel rates this machine's TCB «${v.status}»; the app accepts ${estados.join(', ')}.`);
    else if (avisos.length) fallos.push(`Intel lists advisories the app does not accept: ${avisos.join(', ')}.`);
    else hechos.push(`Intel signed this machine's quote. Its security level is ${v.status}${(v.advisory_ids || []).length ? ` (accepted advisories: ${v.advisory_ids.join(', ')})` : ''}, and it is not a debug machine.`);
    // 3. the nonce, the agent's key, the channel and the owner
    const informe = await datosInforme({ nonce, jwk: a.jwk, canal: a.canal, dueno: a.dueno });
    if (String(v.reportData).toLowerCase() !== informe) fallos.push("The quote does not commit to this page's nonce, the agent's key, the channel and the owner.");
    else {
      hechos.push(`The quote answers a random number this page made just now${a.jwk ? ", and commits to the agent's key: it was created inside and is still there" : '. The agent has no key yet'}.`);
      if (app.dueno && limpio(a.dueno) !== limpio(app.dueno)) fallos.push('The enclave obeys another owner than the published one.');
      else hechos.push(`It takes orders from one passkey only (${String(a.dueno).slice(0, 12)}…), over a channel whose key the quote also commits to.`);
    }
    // 4. which OS booted: MRTD and RTMR0-2 against the pinned sets
    const m = medidasDe(v);
    r.medidas = m;
    const fijadas = (Array.isArray(app.medidas) ? app.medidas : []).filter((x) => MEDIDAS.every((k) => /^[0-9a-f]{96}$/i.test(limpio(x?.[k]))));
    if (!m) fallos.push("This page's quote verifier does not report MRTD and RTMR0-2: rebuild dcap.js (deploy/construir_web.sh).");
    else if (!fijadas.length) fallos.push("This page has no pinned measurements (MRTD, RTMR0-2) for the enclave's OS.");
    else {
      const igual = fijadas.find((x) => MEDIDAS.every((k) => limpio(x[k]) === m[k]));
      if (!igual) fallos.push(`The enclave booted another OS or boot chain: its MRTD ${m.mrtd.slice(0, 16)}… and RTMR0-2 match none of the ${fijadas.length} pinned set${fijadas.length === 1 ? '' : 's'}.`);
      else {
        r.os = igual.os ?? null;
        hechos.push(igual.os
          ? `It booted ${igual.os} exactly as dstack publishes it: its firmware, kernel and disk measure what that image should.`
          : 'Its firmware and boot chain (MRTD, RTMR0-2) are the pinned ones.');
      }
    }
    // 5. the runtime log: RTMR3, compose hash, key provider, app id
    let eventos;
    try {
      eventos = typeof a.event_log === 'string' ? JSON.parse(a.event_log) : a.event_log;
      const mr = await reproducirRtmr3(eventos);
      if (mr !== String(v.rtMr3).toLowerCase()) fallos.push("The event log does not replay to the quote's RTMR3.");
      r.compose = eventoUnico(eventos, 'compose-hash');
      try {
        r.appId = eventoUnico(eventos, 'app-id');
      } catch {
        r.appId = null;
      }
      r.proveedor = proveedorClaves(eventos);
    } catch (e) {
      fallos.push(`The event log does not check out: ${e.message}`);
      return r;
    }
    const compose = limpio(app.compose_hash);
    if (!compose) fallos.push('This page has no published compose hash to compare with.');
    else if (r.compose !== compose) fallos.push(`The enclave runs another app (compose hash ${r.compose.slice(0, 16)}…), not the one published in Shield's repository (${compose.slice(0, 16)}…).`);
    else {
      // 6. the compose itself, if the enclave shows it: what that hash lets run
      if (a.compose && hex(await sha('SHA-256', utf8(a.compose))) === r.compose) {
        const c = revisarCompose(a.compose, app);
        r.imagen = c.imagen;
        r.puerta = c.puerta;
        fallos.push(...c.fallos);
        if (!c.fallos.length) hechos.push(`It runs one program, Shield's published image ${c.imagen.split('@sha256:')[1].slice(0, 12)}…, with its logs closed and nothing its host can change.`);
        if (c.puerta) hechos.push('The agent in there has no network. It leaves only through its door, a second container of the same image that sends what it asks for through the Nym mixnet.');
      } else if (a.compose) fallos.push('The compose the enclave shows is not the one it was measured with.');
      else hechos.push(`It runs exactly the app published in Shield's repository: compose hash ${r.compose.slice(0, 16)}….`);
    }
    const kp = app.key_provider || { name: 'kms' };
    if (r.proveedor.name !== kp.name) fallos.push(`Its keys come from «${r.proveedor.name || 'no'}» key provider, not «${kp.name}».`);
    else if (kp.id && limpio(kp.id) !== r.proveedor.id) fallos.push(`Its keys come from another ${kp.name} (${String(r.proveedor.id).slice(0, 16)}…) than the pinned one.`);
    else hechos.push('Its disk is encrypted with a key that only this app is given.');
    if (app.app_id && limpio(app.app_id) !== limpio(r.appId)) fallos.push(`The enclave is another app (app id ${r.appId || 'none'}).`);
    // 7. Phala's Onchain KMS: the app's own contract must allow this compose hash
    if (app.kms_onchain && r.compose) {
      try {
        if (await permitidoEnCadena({ kms: app.kms_onchain, appId: r.appId, compose: r.compose, leerCadena })) hechos.push(`A contract on Base (0x${limpio(app.kms_onchain.app).slice(0, 8)}…) allows exactly this app to have that key: read just now from a public node.`);
        else fallos.push("The app's Onchain KMS contract does not allow this compose hash.");
      } catch (e) {
        fallos.push(`The Onchain KMS contract cannot be checked: ${e.message}`);
      }
    }
    r.ok = fallos.length === 0;
    return r;
  }

  /**
   * Asks the enclave published with this website (tee-app.json) for an attestation, with a nonce made
   * here, and checks it. Returns {app: null} if no enclave is published; otherwise {app, origen, nonce,
   * atestacion, resultado, cuando}. The address comes from the pinned app, never from a link.
   */
  async function comprobarPublicado({ jwk = null } = {}) {
    const p = await fetch('tee-app.json', { cache: 'no-store' });
    if (!p.ok) return { app: null };
    const app = await p.json();
    const origen = String(app.origen).replace(/\/+$/, '');
    if (!/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(origen)) throw new Error(`the enclave's address is not a Phala Cloud one: ${origen}`);
    const nonce = nonceNuevo();
    let atestacion;
    try {
      atestacion = await (await fetch(`${origen}/attestation?nonce=${nonce}`, { cache: 'no-store' })).json();
    } catch {
      throw new Error('the enclave does not answer. It may be restarting: try again in a minute');
    }
    const resultado = await comprobarAtestacion({ atestacion, jwk, nonce, app, verificarCita: async (q, c) => global.shieldDcap.verificarCita(q, c) });
    return { app, origen, nonce, atestacion, resultado, cuando: Date.now() };
  }

  /** A fresh 32-byte nonce from this device. */
  function nonceNuevo() {
    const b = new Uint8Array(32);
    (global.crypto || globalThis.crypto).getRandomValues(b);
    return hex(b);
  }

  global.shieldTee = { DSTACK_EVENT_TYPE, ETIQUETA, ESTADOS_OK, ESTADOS_POSIBLES, MEDIDAS, SELECTOR_COMPOSE, jwkCanonico, datosInforme, digestEvento, reproducirRtmr3, deArranque, eventoUnico, proveedorClaves, medidasDe, imagenesDe, tienePuerta, revisarCompose, permitidoEnCadena, comprobarAtestacion, comprobarPublicado, nonceNuevo };
})(typeof window !== 'undefined' ? window : globalThis);
