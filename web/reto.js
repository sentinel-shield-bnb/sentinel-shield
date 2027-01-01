// What the owner's passkey is about to sign, checked on the owner's own phone before the button
// is enabled. A passkey signs only a 32-byte challenge, so a hacked Shield server could show one
// thing and ask for a signature over another. With each request the server sends the message the
// challenge hashes (NEAR's wallet request or off-chain message), the policy and the seals of any
// new vaults. This file recomputes, here:
//   - the challenge, from the message;
//   - the policy hash inside the message, from the policy;
//   - each new vault's address, from its seal and rules;
// and words the policy itself. If anything does not match, signing stays off.
// No libraries and no network (tested in Node against NEAR's own SDK).
(function (global) {
  'use strict';
  const { sha3_256 } = global.shieldKeccak;

  const te = new TextEncoder();
  function concat(...partes) {
    const out = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of partes) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
  function u32(v) {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error('integer out of range');
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    return b;
  }
  /** Little-endian unsigned integer of `n` bytes. */
  function entero(v, n) {
    const x = BigInt(v);
    if (x < 0n || x >= 1n << BigInt(n * 8)) throw new Error('integer out of range');
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i++) b[i] = Number((x >> BigInt(8 * i)) & 0xffn);
    return b;
  }
  const conLargo = (b) => concat(u32(b.length), b);
  const texto = (t) => conLargo(te.encode(t));
  /** A UTC timestamp in nanoseconds; NEP-641 takes whole seconds plus an optional fraction. */
  function nanos(ts, segundosEnteros) {
    const m = /^(.*?)(?:\.(\d{1,9}))?Z$/.exec(ts);
    const ms = m ? Date.parse(`${m[1]}Z`) : NaN;
    if (!m || !Number.isFinite(ms) || ms < 0 || (segundosEnteros && ms % 1000 !== 0)) throw new Error('not a UTC timestamp');
    return BigInt(ms) * 1000000n + BigInt((m[2] || '').padEnd(9, '0') || '0');
  }
  const deBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const aBase64url = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  // --- NEP-616 wallet request (a step the wallet contract runs) ---------------------------------
  function accion(a) {
    if (a.action === 'transfer') return concat(Uint8Array.of(3), entero(a.payload.amount, 16));
    const p = a.payload;
    return concat(
      Uint8Array.of(2), texto(p.function_name), conLargo(p.args ? deBase64(p.args) : new Uint8Array()),
      entero(p.deposit ?? '0', 16), entero(p.gas ?? '0', 8), entero(p.gas_weight ?? '1', 8),
    );
  }
  function serializarPeticion(m) {
    const promesas = m.request.external.map((x) => concat(
      texto(x.receiver_id), x.refund_to ? concat(Uint8Array.of(1), texto(x.refund_to)) : Uint8Array.of(0),
      u32(x.actions.length), ...x.actions.map(accion),
    ));
    return concat(
      Uint8Array.of(0), texto(m.chain_id), texto(m.signer_id), u32(m.nonce), entero(nanos(m.created_at, false), 8),
      u32(m.timeout_secs), u32(0), u32(promesas.length), ...promesas,
    );
  }
  const retoPeticion = (m) => aBase64url(sha3_256(concat(te.encode('NEAR_WALLET_CONTRACT/V1'), serializarPeticion(m))));

  // --- NEP-641 off-chain message (a consent step) -----------------------------------------------
  function serializarMensaje(m) {
    const ruta = m.path ?? [];
    return concat(texto(m.chain_id), texto(m.signer_id), u32(ruta.length), ...ruta.map(texto), entero(nanos(m.timestamp, true), 8), texto(m.payload));
  }
  const retoMensaje = (m) => aBase64url(sha3_256(concat(te.encode('NEAR_NEP641_OFFCHAIN_MESSAGE/V1'), serializarMensaje(m))));

  // --- the policy commitment the wallet stores --------------------------------------------------
  /** Sorted-key JSON, the Agent API's canonical form. */
  function canonico(v) {
    if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
    if (v !== null && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(',')}}`;
    const r = JSON.stringify(v);
    if (r === undefined) throw new Error('a value that is not JSON');
    return r;
  }
  async function sha256Hex(v) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(canonico(v))));
    return Array.from(h, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  /** agent_policy_hash of a policy revision (the plain commitment). */
  const compromisoPolitica = ({ tenantId, agentId, revision, policy }) =>
    sha256Hex({ domain: 'near-intents-agent-api.policy.v1', tenantId, agentId, revision, policy });
  /** agent_policy_hash of a new agent: its first revision wrapped with its first grant. */
  async function compromisoCreacion({ tenantId, agentId, policy, grant }) {
    const policy_commitment = await compromisoPolitica({ tenantId, agentId, revision: 1, policy });
    return sha256Hex({ domain: 'near-intents-agent-api.agent-create.v1', policy_commitment, grant });
  }
  const limpio = (h) => String(h ?? '').toLowerCase().replace(/^0x/, '');
  /** The domain of NEAR's owner messages (seen on mainnet, December 2026). */
  const DOMINIO_DUENO = 'near-intents-agent-api.owner-admin.v2';
  const DOMINIO_GRANT = 'near-intents-agent-api.agent-grant.v6';

  /** RFC 7638 thumbprint of a public JWK (Ed25519 or P-256), base64url: what the server prints. */
  async function huella(jwk) {
    const campos = jwk.kty === 'OKP' ? { crv: jwk.crv, kty: jwk.kty, x: jwk.x } : { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y };
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(canonico(campos))));
    return aBase64url(h);
  }

  /** NEAR's owner message (the JSON text of an off-chain message), or null. */
  function leerMensaje(texto) {
    try {
      const o = JSON.parse(texto);
      return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
    } catch {
      return null;
    }
  }
  const breve = (v) => {
    const t = typeof v === 'string' ? v : canonico(v);
    return t.length > 80 ? `${t.slice(0, 77)}…` : t;
  };

  // --- reading it out ---------------------------------------------------------------------------
  const ACTIVOS = {
    'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near': { simbolo: 'USDT', decimales: 18 },
    'nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near': { simbolo: 'USDC', decimales: 18 },
    'nep141:zec.omft.near': { simbolo: 'ZEC', decimales: 8, red: 'Zcash' },
    'nep141:bnb.omdep.near': { simbolo: 'BNB', decimales: 18 },
  };
  const REDES = { bsc: 'BNB Chain', zec: 'Zcash' };
  function cantidad(v, decimales) {
    const x = BigInt(v);
    const base = 10n ** BigInt(decimales);
    const frac = (x % base).toString().padStart(decimales, '0').replace(/0+$/, '');
    return frac ? `${x / base}.${frac}` : `${x / base}`;
  }
  const corta = (a) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
  const nombreActivo = (a) => (ACTIVOS[a] ? `${ACTIVOS[a].simbolo} (${ACTIVOS[a].red ?? 'BNB Chain'})` : a);

  function leerArgs(b64) {
    try {
      return JSON.parse(new TextDecoder().decode(deBase64(b64)));
    } catch {
      return null;
    }
  }
  function llamadas(peticion) {
    return peticion.request.external.flatMap((x) => x.actions.map((a) => ({
      receptor: x.receiver_id,
      tipo: a.action,
      metodo: a.action === 'transfer' ? null : a.payload.function_name,
      args: a.action !== 'transfer' && a.payload.args ? leerArgs(a.payload.args) : null,
      deposito: a.action === 'transfer' ? a.payload.amount : (a.payload.deposit ?? '0'),
    })));
  }

  const CONOCIDAS = new Set(['frozen', 'actions', 'confidential', 'owner_approval', 'assets', 'limits', 'max_actions_per_hour', 'destinations', 'budget', 'timelock_ms']);
  /** The policy in plain words, worded here from the policy itself. */
  function enClaro(p) {
    const l = [];
    const activos = Array.isArray(p.assets) ? p.assets : [];
    l.push(`Allowed actions: ${(p.actions ?? []).join(', ') || 'none'}${p.confidential ? ', from the confidential balance' : ', NOT from the confidential balance'}`);
    l.push(`Assets: ${activos.length ? activos.map(nombreActivo).join(', ') : 'any'}`);
    for (const a of activos) {
      const max = p.limits?.per_transaction?.[a];
      if (max != null) l.push(`At most ${ACTIVOS[a] ? `${cantidad(max, ACTIVOS[a].decimales)} ${ACTIVOS[a].simbolo}` : `${max} units of ${a}`} ${(p.actions ?? []).includes('swap') ? 'at once' : 'per payment'}`);
    }
    // the invisible collateral (garantia.mjs), or a way out of the reserve on its way to Zcash
    if ((p.actions ?? []).includes('swap')) l.push('It may change money inside the confidential balance, from one currency to another. NEAR\'s rules limit how much of it, below and above, not what it buys, nor at what price. A change takes nothing out: only what the destinations say can leave.');
    const b = p.budget ?? {};
    const tope = [['day', b.daily_usd], ['week', b.weekly_usd], ['month', b.monthly_usd]].filter(([, v]) => v != null).map(([n, v]) => `${v} USD per ${n}`);
    l.push(`Budget: ${tope.length ? tope.join(', ') : 'no limit'}`);
    l.push(`At most ${p.max_actions_per_hour ?? 'unlimited'} actions per hour`);
    l.push(`Delay before each payment: ${(p.timelock_ms ?? 0) / 1000} s · your approval per payment: ${p.owner_approval ? 'yes' : 'no'} · frozen: ${p.frozen ? 'YES' : 'no'}`);
    const d = p.destinations ?? {};
    l.push(d.mode === 'only' ? `Payments only to the ${(d.list ?? []).length} destinations below` : `Destinations: ${d.mode ?? 'not set'}${d.mode === 'any' ? ' (ANY address)' : ''}`);
    for (const k of Object.keys(p).filter((x) => !CONOCIDAS.has(x))) l.push(`Other setting ${k}: ${canonico(p[k])}`);
    return l;
  }

  /** Re-derives each new vault's address from its seal; `contrato` = {bytecode, moolah} (web/shieldvault.json). */
  function vaults(vs, contrato) {
    const C = global.shieldComprobar;
    return vs.map((x) => {
      let reglas = null;
      try {
        reglas = JSON.parse(x.reglas);
      } catch { /* the address check below fails anyway */ }
      const sello = C.sello(x.nonce, x.reglas);
      const calc = C.direccionVault({
        fabrica: x.fabrica, moolah: C.casaDe(contrato, x.fabrica), mercado: x.mercado, prestatario: x.prestatario, dueno: x.dueno, sello, bytecode: contrato.bytecode,
      });
      return { ...x, reglas, sello, ok: calc === String(x.v).toLowerCase() };
    });
  }

  const nombreTipo = {
    agent_create: 'Create the agent', policy_update: 'Change the agent\'s rules',
    agent_freeze: 'Freeze the agent', agent_unfreeze: 'Unfreeze the agent', grant_issue: 'Give the agent its own key',
  };

  /**
   * Everything checked for one signing request (`datos` from the link). Returns
   * {ok, fallos, hechos, politica, destinos, llamadas}: sign only if ok. `escritas`: the addresses this
   * phone has seen its owner type in the console a moment ago, or null if the request did not come from it.
   */
  async function comprobar(datos, contrato, escritas = null) {
    const fallos = [];
    const hechos = [];
    const r = { ok: false, fallos, hechos, politica: null, destinos: [], llamadas: [] };
    const reto = datos.o?.challenge;
    // 1. the challenge must hash the message shown
    let calculado = null;
    try {
      if (datos.w) calculado = retoPeticion(datos.w);
      else if (datos.m) calculado = retoMensaje(datos.m);
    } catch (e) {
      fallos.push(`The signed message cannot be read: ${e.message}.`);
      return r;
    }
    if (!calculado) {
      fallos.push('The request does not include the message the passkey signs, so it cannot be checked here.');
      return r;
    }
    if (calculado !== reto) {
      fallos.push('The passkey challenge does not hash the message shown: this is not what you would be signing.');
      return r;
    }
    hechos.push(datos.w
      ? `The challenge is the hash of NEAR wallet request #${datos.w.nonce} for ${datos.w.signer_id} on ${datos.w.chain_id}: recomputed here.`
      : `The challenge is the hash of the NEAR message for ${datos.m.signer_id}: recomputed here.`);

    // 2. what the message does
    const mensaje = datos.m ? leerMensaje(datos.m.payload) : null;
    if (datos.m && mensaje) for (const [k, v] of Object.entries(mensaje)) r.llamadas.push(`${k}: ${breve(v)}`);
    else if (datos.m) r.llamadas.push(`Message: ${datos.m.payload}`);
    if (datos.m) {
      if (!mensaje) {
        fallos.push('The signed message is not the NEAR owner message Shield expects.');
        return r;
      }
      if (mensaje.agent_id !== datos.ag) {
        fallos.push('The signed message is for another agent.');
        return r;
      }
    }
    const ll = datos.w ? llamadas(datos.w) : [];
    for (const c of ll) {
      if (c.tipo === 'transfer') r.llamadas.push(`Transfer ${c.deposito} yoctoNEAR to ${c.receptor}`);
      else r.llamadas.push(`${c.metodo} on ${c.receptor}${c.args ? ` · ${canonico(c.args)}` : ''}${c.deposito !== '0' ? ` · deposit ${c.deposito}` : ''}`);
    }
    const guardar = ll.filter((c) => c.metodo === 'store_wallet_policy');
    const conPolitica = datos.t === 'policy_update' || datos.t === 'agent_create';
    if (conPolitica && datos.w && guardar.length !== 1) {
      fallos.push('A change of rules must store exactly one policy hash, and this request does not.');
      return r;
    }
    if (!conPolitica && guardar.length) {
      fallos.push(`This request says "${datos.t}" but stores a policy.`);
      return r;
    }
    if (datos.t === 'agent_freeze' || datos.t === 'agent_unfreeze') {
      const metodo = datos.t === 'agent_freeze' ? 'freeze' : 'unfreeze';
      const es = (a) => typeof a === 'string' && (metodo === 'freeze' ? /freeze/i.test(a) && !/unfreeze/i.test(a) : /unfreeze/i.test(a)) && !/polic|grant|payout|delete|withdraw/i.test(a);
      const bien = datos.w ? ll.length === 1 && ll[0].metodo === metodo : es(mensaje.action);
      if (!bien) {
        fallos.push(`This request says "${datos.t}" but the signed message does something else.`);
        return r;
      }
      hechos.push(datos.w ? `The signed message only calls ${metodo}.` : `The signed message only asks to ${mensaje.action} agent ${corta(datos.ag)}.`);
    }

    // 3. the policy hash must commit to the policy worded here
    if (conPolitica) {
      // the policy: the one inside NEAR's owner message, or (agent creation) the one in the link
      const politica = datos.p ?? (datos.m ? mensaje.policy : undefined);
      if (!politica || !datos.ten || !datos.ag) {
        fallos.push('The request does not include the policy, so its hash cannot be checked here.');
        return r;
      }
      let esperado;
      try {
        esperado = datos.t === 'agent_create'
          ? await compromisoCreacion({ tenantId: datos.ten, agentId: datos.ag, policy: politica, grant: datos.g })
          : await compromisoPolitica({ tenantId: datos.ten, agentId: datos.ag, revision: datos.rev, policy: politica });
      } catch (e) {
        fallos.push(`The policy hash cannot be computed: ${e.message}.`);
        return r;
      }
      if (datos.w) {
        // a step the wallet contract runs: its one store_wallet_policy call stores the hash
        if (limpio(guardar[0].args?.agent_policy_hash) !== esperado) {
          fallos.push('The policy hash you would sign does not match the policy shown: this is not what you would be signing.');
          return r;
        }
        hechos.push(`The policy hash the wallet would store (${esperado.slice(0, 10)}…) is the hash of the rules below, revision ${datos.t === 'agent_create' ? 1 : datos.rev}, agent ${corta(datos.ag)}: recomputed here.`);
      } else {
        // NEAR's owner message: every field that matters is checked by name
        const f = [];
        if (mensaje.domain !== DOMINIO_DUENO) f.push(`NEAR's message has a format this page does not know (${mensaje.domain ?? 'no domain'}): update Shield before signing.`);
        else {
          if (mensaje.action !== 'update_policy') f.push(`This request says "policy_update" but the signed message asks to ${mensaje.action ?? 'do something else'}.`);
          if (mensaje.tenant_id !== datos.ten) f.push('The signed message is for another API account (tenant).');
          if (mensaje.expected_revision !== datos.rev - 1) f.push(`The signed message changes revision ${mensaje.expected_revision}, not ${datos.rev - 1}.`);
          if (mensaje.network !== 'mainnet') f.push(`The signed message is for ${mensaje.network}, not mainnet.`);
          let igual = false;
          try {
            igual = canonico(mensaje.policy) === canonico(politica);
          } catch { /* no policy in the message */ }
          if (!igual) f.push('The policy inside the signed message is not the one shown: this is not what you would be signing.');
          if (limpio(mensaje.target_id) !== esperado) f.push('The policy hash you would sign does not match the policy shown: this is not what you would be signing.');
        }
        if (f.length) {
          fallos.push(...f);
          return r;
        }
        hechos.push(`The signed message carries exactly the rules below, and its target_id (${esperado.slice(0, 10)}…) is their hash for revision ${datos.rev}, agent ${corta(datos.ag)}: recomputed here.`);
      }
      r.politica = enClaro(politica);

      // 4. each destination: a new vault re-derived here, or one you must recognise
      const lista = (politica.destinations?.list ?? []);
      let vs = [];
      if (Array.isArray(datos.vs) && datos.vs.length) {
        if (!contrato) {
          fallos.push('The vault contract could not be loaded, so the new vault cannot be checked here.');
          return r;
        }
        vs = vaults(datos.vs, contrato);
        for (const x of vs) {
          if (!x.ok) {
            fallos.push(`The new vault ${x.v} does not come from its seal and rules: do not sign.`);
            return r;
          }
          if (!lista.some((d) => String(d.address).toLowerCase() === String(x.v).toLowerCase())) {
            fallos.push(`The new vault ${x.v} is not among the policy's destinations.`);
            return r;
          }
        }
        hechos.push(`${vs.length === 1 ? 'The new vault\'s address was' : `The ${vs.length} new vault addresses were`} recomputed here from the seal and the rules.`);
        // who can take back what a vault doesn't use is part of what its address comes from
        const vuelve = [...new Set(vs.map((x) => String(x.dueno).toLowerCase()))].map((a) => vs.find((x) => String(x.dueno).toLowerCase() === a).dueno);
        hechos.push(`What is paid to ${vs.length === 1 ? 'it can only repay its loan' : 'each of them can only repay its loan'}, or go back to ${vuelve.join(' or ')}.`);
      }
      // 4b. a way out of the reserve (cash-out): the address must be in the rules, and be the one typed here
      const sal = datos.sal;
      if (sal) {
        const esta = lista.filter((d) => d.action === 'withdraw' && d.chain === sal.chain && String(d.address) === String(sal.address));
        if (esta.length !== 1) {
          fallos.push('The way out this request talks about is not in the rules you would be signing.');
          return r;
        }
        if (escritas && !escritas.includes(String(sal.address).toLowerCase())) {
          fallos.push(`This opens a way out to ${sal.address}, and that is not an address you have typed here: do not sign.`);
          return r;
        }
        if (escritas) hechos.push('The way out goes to the address you typed in the console on this phone, letter by letter.');
      }
      for (const d of lista) {
        const a = String(d.address).toLowerCase();
        if (sal && d.chain === sal.chain && String(d.address) === String(sal.address)) {
          r.destinos.push({ address: d.address, nuevo: true, salida: true, etiqueta: `The way out: money can leave your reserve to this ${REDES[d.chain] ?? d.chain} address, until you sign again to close it. ${escritas ? 'It is the one you typed.' : 'Compare it with the one in your wallet.'}` });
          continue;
        }
        const v = vs.find((x) => String(x.v).toLowerCase() === a);
        r.destinos.push(v
          ? {
            address: d.address, nuevo: true,
            etiqueta: `New invisible vault for the loan of ${corta(v.prestatario)} (market ${corta(v.mercado)})` +
              (v.reglas ? `: repays when the forecast LTV is ${v.reglas.disparo} points below the LLTV, back to ${v.reglas.objetivo} points below, assuming a ${v.reglas.caida} % drop off-hours` : ''),
          }
          : { address: d.address, nuevo: false, etiqueta: d.chain && d.chain !== 'bsc'
            ? `${d.action} on ${REDES[d.chain] ?? d.chain}: a way out of your reserve. Sign only if the address is yours`
            : `${d.action} on ${d.chain ?? 'NEAR Intents'}: check it is your own wallet or a vault you protected before` });
      }
    }
    // 5. a grant for a key: exactly this key, for this agent and account
    if (datos.t === 'grant_issue') {
      if (!datos.m || !datos.jwk) {
        fallos.push('A grant must come as NEAR\'s grant message, with the key it binds.');
        return r;
      }
      const f = [];
      if (mensaje.domain !== DOMINIO_GRANT) f.push(`NEAR's message has a format this page does not know (${mensaje.domain ?? 'no domain'}): update Shield before signing.`);
      else {
        if (mensaje.tenant_id !== datos.ten) f.push('The signed message is for another API account (tenant).');
        if (mensaje.network !== 'mainnet') f.push(`The signed message is for ${mensaje.network}, not mainnet.`);
        let igual = false;
        try {
          igual = canonico(mensaje.credential) === canonico({ type: 'public_key', jwk: datos.jwk });
        } catch { /* no credential */ }
        if (!igual) f.push('The signed message binds another key: this is not what you would be signing.');
        if (!(mensaje.expires_at_ms > Date.now())) f.push('The grant in the signed message has already expired.');
      }
      if (f.length) {
        fallos.push(...f);
        return r;
      }
      const hu = await huella(datos.jwk);
      const hasta = new Date(mensaje.expires_at_ms).toISOString().slice(0, 10);
      hechos.push(`The signed message gives agent ${corta(datos.ag)} a credential bound to exactly this key (fingerprint ${hu.slice(0, 16)}…), until ${hasta}: recomputed here.`);
      r.politica = [
        `Key-bound credential: ${datos.jwk.kty === 'OKP' ? datos.jwk.crv : 'P-256'} key, fingerprint ${hu}`,
        `Compare it with the fingerprint the Shield server printed: they must be the same`,
        `Label: ${mensaje.label ?? '-'} · valid until ${hasta}`,
        'The agent will sign each of its requests with this key; it cannot change the rules you signed.',
      ];
    }
    r.ok = true;
    return r;
  }

  global.shieldReto = { huella, leerMensaje, retoPeticion, retoMensaje, serializarPeticion, serializarMensaje, canonico, compromisoPolitica, compromisoCreacion, enClaro, comprobar, nombreTipo };
})(typeof window !== 'undefined' ? window : globalThis);
