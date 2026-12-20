// Checks a dstack (Phala) TEE attestation on the owner's phone, before the passkey signs anything
// for a key that claims to live inside it. No server is trusted for the verdict:
//   1. The Intel TDX quote is signed by Intel (dcap-qvl, with collateral that is itself signed by
//      Intel, so whoever hands it over cannot forge it). dcap-qvl also refuses debug TDs.
//   2. Intel's TCB status is one the app allows (UpToDate by default), with no advisory it does not
//      list.
//   3. Its report_data commits to exactly the key being granted, the keeper and this page's nonce.
//   4. MRTD and RTMR0-2, the firmware, kernel and boot measurements, are one of the sets pinned for
//      the app: they say which OS booted. Without them a host could boot another image and still
//      log the same compose hash.
//   5. Its RTMR3 replays from the event log, and that log names the app's compose hash (the exact
//      docker-compose, images pinned by digest), its key provider (a KMS) and, if pinned, its app id.
//   6. Optionally, with Phala's Onchain KMS, a public RPC confirms that the app's contract allows
//      that compose hash: then the expected app does not depend on this website alone.
// The checks of NEAR's shade-attestation crate (MRTD, RTMR0-2, key provider, compose hash, TCB),
// and of Phala's and NEAR Intents' verification guides.
(function (global) {
  'use strict';
  const DSTACK_EVENT_TYPE = 134217729;
  const ETIQUETA = 'shield-tee-v1';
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

  /** The 64 bytes the enclave puts in report_data: SHA-512 of the label, the nonce, the key and the keeper. */
  async function datosInforme({ nonce, jwk, keeper }) {
    const texto = [ETIQUETA, String(nonce).toLowerCase(), jwkCanonico(jwk), String(keeper || '').toLowerCase()].join('|');
    return hex(await sha('SHA-512', utf8(texto)));
  }

  /** One dstack event's digest: SHA-384(event_type as u32 little-endian ‖ ":" ‖ event ‖ ":" ‖ payload). */
  async function digestEvento(e) {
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

  /** The payload of the one RTMR3 event with this name (hex, lower case). */
  function eventoUnico(eventos, nombre) {
    const v = eventos.filter((e) => e.imr === 3 && e.event === nombre);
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

  /**
   * Checks an attestation for a key against the app pinned for it (`app`, tee-app.json):
   *   {compose_hash, medidas: [{mrtd, rtmr0, rtmr1, rtmr2, os?}], key_provider?: {name, id?},
   *    app_id?, tcb?: [statuses], avisos?: [advisory ids], kms_onchain?: {rpc, app}}
   * `verificarCita(quoteHex, collateral)` must return {status, advisory_ids, reportData, rtMr3, mrTd,
   * rtMr0, rtMr1, rtMr2} from an Intel-rooted verifier (dcap-qvl). Returns
   * {ok, hechos, fallos, compose, appId, estado, medidas, proveedor}.
   */
  async function comprobarAtestacion({ atestacion: a, jwk, keeper, nonce, app = null, composeEsperado = null, verificarCita, leerCadena = leerCadenaRpc }) {
    const hechos = [];
    const fallos = [];
    const r = { ok: false, hechos, fallos, compose: null, appId: null, estado: null, medidas: null, proveedor: null };
    // an older page passed only the compose hash: without pinned measurements the check fails below
    const esperado = app ?? (composeEsperado ? { compose_hash: composeEsperado } : null);
    if (!a || !a.quote || !a.event_log) {
      fallos.push('The enclave sent no attestation.');
      return r;
    }
    if (!esperado) {
      fallos.push('This page has no published app (tee-app.json) to compare with.');
      return r;
    }
    if (jwkCanonico(a.jwk || {}) !== jwkCanonico(jwk)) fallos.push('The enclave reports another key than the one you would grant.');
    let v;
    try {
      v = await verificarCita(a.quote, a.collateral);
    } catch (e) {
      fallos.push(`The Intel TDX quote does not verify: ${e.message}`);
      return r;
    }
    // 2. Intel's verdict on the machine
    r.estado = v.status;
    const estados = Array.isArray(esperado.tcb) && esperado.tcb.length ? esperado.tcb.filter((x) => ESTADOS_POSIBLES.includes(x)) : ESTADOS_OK;
    const avisos = (v.advisory_ids || []).filter((x) => !(esperado.avisos || []).includes(x));
    if (!estados.includes(v.status)) fallos.push(`Intel rates this machine's TCB «${v.status}»; the app accepts ${estados.join(', ')}.`);
    else if (avisos.length) fallos.push(`Intel lists advisories the app does not accept: ${avisos.join(', ')}.`);
    else hechos.push(`Intel TDX quote signed by Intel; the machine's TCB is ${v.status}${(v.advisory_ids || []).length ? ` (accepted advisories: ${v.advisory_ids.join(', ')})` : ''}; not a debug TD.`);
    // 3. the key, the keeper and this page's nonce
    const informe = await datosInforme({ nonce, jwk, keeper });
    if (String(v.reportData).toLowerCase() !== informe) fallos.push('The quote does not commit to this key, this keeper and this page\'s nonce.');
    else hechos.push('The quote commits to exactly this key, the keeper and a nonce made on this phone just now: the key was created inside that TEE.');
    // 4. which OS booted: MRTD and RTMR0-2 against the pinned sets
    const m = medidasDe(v);
    r.medidas = m;
    const fijadas = (Array.isArray(esperado.medidas) ? esperado.medidas : []).filter((x) => MEDIDAS.every((k) => /^[0-9a-f]{96}$/i.test(limpio(x?.[k]))));
    if (!m) fallos.push('This page\'s quote verifier does not report MRTD and RTMR0-2: rebuild dcap.js (deploy/construir_dcap.sh).');
    else if (!fijadas.length) fallos.push('This page has no pinned measurements (MRTD, RTMR0-2) for the enclave\'s OS.');
    else {
      const igual = fijadas.find((x) => MEDIDAS.every((k) => limpio(x[k]) === m[k]));
      if (!igual) fallos.push(`The enclave booted another OS or boot chain: its MRTD ${m.mrtd.slice(0, 16)}… and RTMR0-2 match none of the ${fijadas.length} pinned set${fijadas.length === 1 ? '' : 's'}.`);
      else hechos.push(`Its firmware and boot chain (MRTD, RTMR0-2) are the pinned ones${igual.os ? ` for ${igual.os}` : ''}.`);
    }
    // 5. the runtime log: RTMR3, compose hash, key provider, app id
    let eventos;
    try {
      eventos = typeof a.event_log === 'string' ? JSON.parse(a.event_log) : a.event_log;
      const mr = await reproducirRtmr3(eventos);
      if (mr !== String(v.rtMr3).toLowerCase()) fallos.push('The event log does not replay to the quote\'s RTMR3.');
      else hechos.push('The boot event log replays to the quote\'s RTMR3.');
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
    const compose = limpio(esperado.compose_hash);
    if (!compose) fallos.push('This page has no published compose hash to compare with.');
    else if (r.compose !== compose) fallos.push(`The enclave runs another app (compose hash ${r.compose.slice(0, 16)}…), not the one published in Shield's repository (${compose.slice(0, 16)}…).`);
    else hechos.push(`It runs exactly the app published in Shield's repository: compose hash ${r.compose.slice(0, 16)}…, images pinned by digest.`);
    const kp = esperado.key_provider || { name: 'kms' };
    if (r.proveedor.name !== kp.name) fallos.push(`Its keys come from «${r.proveedor.name || 'no'}» key provider, not «${kp.name}».`);
    else if (kp.id && limpio(kp.id) !== r.proveedor.id) fallos.push(`Its keys come from another ${kp.name} (${String(r.proveedor.id).slice(0, 16)}…) than the pinned one.`);
    else hechos.push(`Its keys come from the ${kp.name}${kp.id ? ' pinned for the app' : ''}, so only this app can open its encrypted disk.`);
    if (esperado.app_id && limpio(esperado.app_id) !== limpio(r.appId)) fallos.push(`The enclave is another app (app id ${r.appId || 'none'}).`);
    // 6. Phala's Onchain KMS: the app's own contract must allow this compose hash
    if (esperado.kms_onchain && r.compose) {
      try {
        if (await permitidoEnCadena({ kms: esperado.kms_onchain, appId: r.appId, compose: r.compose, leerCadena })) hechos.push(`The app's Onchain KMS contract (0x${limpio(esperado.kms_onchain.app).slice(0, 8)}…) allows this compose hash, read from a public RPC.`);
        else fallos.push("The app's Onchain KMS contract does not allow this compose hash.");
      } catch (e) {
        fallos.push(`The Onchain KMS contract cannot be checked: ${e.message}`);
      }
    }
    r.ok = fallos.length === 0;
    return r;
  }

  /** A fresh 32-byte nonce from this device. */
  function nonceNuevo() {
    const b = new Uint8Array(32);
    (global.crypto || globalThis.crypto).getRandomValues(b);
    return hex(b);
  }

  global.shieldTee = { DSTACK_EVENT_TYPE, ETIQUETA, ESTADOS_OK, ESTADOS_POSIBLES, MEDIDAS, SELECTOR_COMPOSE, jwkCanonico, datosInforme, digestEvento, reproducirRtmr3, eventoUnico, proveedorClaves, medidasDe, permitidoEnCadena, comprobarAtestacion, nonceNuevo };
})(typeof window !== 'undefined' ? window : globalThis);
