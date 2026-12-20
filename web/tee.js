// Checks a dstack (Phala) TEE attestation on the owner's phone, before the passkey signs anything
// for a key that claims to live inside it. No server is trusted for the verdict:
//   1. The Intel TDX quote is signed by Intel (dcap-qvl, with collateral that is itself signed by
//      Intel, so whoever hands it over cannot forge it).
//   2. Its report_data commits to exactly the key being granted, the keeper and this page's nonce.
//   3. Its RTMR3 replays from the event log, and that log names the app's compose hash: the exact
//      docker-compose (images pinned by digest) published in Shield's repository.
// The same algorithm as NEAR's shade-attestation crate and Phala's verification guide.
(function (global) {
  'use strict';
  const DSTACK_EVENT_TYPE = 134217729;
  const ETIQUETA = 'shield-tee-v1';
  const ESTADOS_OK = ['UpToDate', 'SWHardeningNeeded', 'ConfigurationAndSWHardeningNeeded'];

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

  /** The one compose-hash event of RTMR3, and the app id. */
  function eventoUnico(eventos, nombre) {
    const v = eventos.filter((e) => e.imr === 3 && e.event === nombre);
    if (v.length !== 1) throw new Error(`${v.length ? 'more than one' : 'no'} «${nombre}» event in RTMR3`);
    return String(v[0].event_payload).toLowerCase();
  }

  /**
   * Checks an attestation for a key. `verificarCita(quoteHex, collateral)` must return
   * {status, advisory_ids, reportData (hex), rtMr3 (hex)} from an Intel-rooted verifier (dcap-qvl).
   * Returns {ok, hechos, fallos, compose, appId, estado}.
   */
  async function comprobarAtestacion({ atestacion: a, jwk, keeper, nonce, composeEsperado, verificarCita }) {
    const hechos = [];
    const fallos = [];
    const r = { ok: false, hechos, fallos, compose: null, appId: null, estado: null };
    if (!a || !a.quote || !a.event_log) {
      fallos.push('The enclave sent no attestation.');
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
    r.estado = v.status;
    if (!ESTADOS_OK.includes(v.status)) fallos.push(`Intel rates this machine's TCB «${v.status}».`);
    else hechos.push(`Intel TDX quote signed by Intel; the machine's TCB is ${v.status}${(v.advisory_ids || []).length ? ` (advisories: ${v.advisory_ids.join(', ')})` : ''}.`);
    const esperado = await datosInforme({ nonce, jwk, keeper });
    if (String(v.reportData).toLowerCase() !== esperado) fallos.push('The quote does not commit to this key, this keeper and this page\'s nonce.');
    else hechos.push('The quote commits to exactly this key, the keeper and a nonce made on this phone just now: the key was created inside that TEE.');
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
    } catch (e) {
      fallos.push(`The event log does not check out: ${e.message}`);
      return r;
    }
    if (!composeEsperado) fallos.push('This page has no published compose hash to compare with.');
    else if (r.compose !== String(composeEsperado).toLowerCase()) fallos.push(`The enclave runs another app (compose hash ${r.compose.slice(0, 16)}…), not the one published in Shield's repository (${String(composeEsperado).slice(0, 16)}…).`);
    else hechos.push(`It runs exactly the app published in Shield's repository: compose hash ${r.compose.slice(0, 16)}…, images pinned by digest.`);
    r.ok = fallos.length === 0;
    return r;
  }

  /** A fresh 32-byte nonce from this device. */
  function nonceNuevo() {
    const b = new Uint8Array(32);
    (global.crypto || globalThis.crypto).getRandomValues(b);
    return hex(b);
  }

  global.shieldTee = { DSTACK_EVENT_TYPE, ETIQUETA, ESTADOS_OK, jwkCanonico, datosInforme, digestEvento, reproducirRtmr3, eventoUnico, comprobarAtestacion, nonceNuevo };
})(typeof window !== 'undefined' ? window : globalThis);
