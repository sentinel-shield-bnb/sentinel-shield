// Shield inside a TEE (Phala Cloud / dstack, Intel TDX). When the agent runs in a dstack CVM its keys
// are created there and its data lives on the CVM's encrypted disk, which only this exact app (its
// compose hash) can open. This module lets anyone, and above all the owner's phone, check that before
// trusting a key or typing a secret:
//   GET /attestation?nonce=<64 hex>  ->  an Intel TDX quote whose report_data commits to the agent's
//   key, the key of the owner's channel (canal.mjs), the owner it obeys and that nonce; its event log
//   (with the compose hash in RTMR3), the compose itself and Intel's collateral, so a browser can
//   verify it all without trusting this server or Phala (web/tee.js).
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";

export const ETIQUETA_TEE = "shield-tee-v2";
export const SOCKET_DSTACK = "/var/run/dstack.sock";

/** Sorted-key JSON of a public JWK (the same as web/tee.js). */
export function jwkCanonico(jwk) {
  const campos = jwk.kty === "OKP" ? { crv: jwk.crv, kty: jwk.kty, x: jwk.x } : { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y };
  return JSON.stringify(Object.fromEntries(Object.keys(campos).sort().map((k) => [k, campos[k]])));
}

/**
 * report_data (64 bytes, hex): SHA-512 of the label, the nonce, the agent's key (empty while there is
 * none), the public key of the owner's channel and the SHA-256 of the owner's passkey.
 */
export function datosInforme({ nonce, jwk = null, canal, dueno }) {
  const texto = [ETIQUETA_TEE, String(nonce).toLowerCase(), jwk ? jwkCanonico(jwk) : "", canal, String(dueno).toLowerCase()].join("|");
  return createHash("sha512").update(texto, "utf8").digest("hex");
}

/**
 * dstack's guest API: over its Unix socket inside a CVM, or over HTTP to the dstack simulator
 * (DSTACK_SIMULATOR_ENDPOINT) for local tests.
 */
export class Dstack {
  constructor({ socket = process.env.SHIELD_DSTACK_SOCKET ?? SOCKET_DSTACK, url = process.env.DSTACK_SIMULATOR_ENDPOINT ?? null } = {}) {
    this.socket = socket;
    this.url = url;
  }

  static disponible() {
    return Boolean(process.env.DSTACK_SIMULATOR_ENDPOINT) || existsSync(process.env.SHIELD_DSTACK_SOCKET ?? SOCKET_DSTACK);
  }

  pedir(ruta, cuerpo) {
    const datos = JSON.stringify(cuerpo ?? {});
    const destino = this.url ? new URL(ruta, this.url) : null;
    const opciones = destino
      ? { hostname: destino.hostname, port: destino.port, path: destino.pathname, method: "POST" }
      : { socketPath: this.socket, path: ruta, method: "POST" };
    return new Promise((ok, mal) => {
      const r = request({ ...opciones, headers: { host: "dstack", "content-type": "application/json", "content-length": Buffer.byteLength(datos) }, timeout: 15_000 }, (res) => {
        let t = "";
        res.on("data", (c) => (t += c));
        res.on("end", () => {
          if (res.statusCode !== 200) return mal(new Error(`dstack ${ruta}: HTTP ${res.statusCode} ${t.slice(0, 200)}`));
          try {
            ok(JSON.parse(t));
          } catch {
            mal(new Error(`dstack ${ruta}: not JSON`));
          }
        });
      });
      r.on("timeout", () => r.destroy(new Error(`dstack ${ruta}: no answer`)));
      r.on("error", mal);
      r.end(datos);
    });
  }

  /** An Intel TDX quote with these 64 bytes of report_data: {quote, event_log, vm_config}. */
  quote(reportDataHex) {
    if (!/^[0-9a-f]{128}$/.test(reportDataHex)) throw new Error("report_data must be 64 bytes in hex");
    return this.pedir("/GetQuote", { report_data: reportDataHex });
  }

  info() {
    return this.pedir("/Info", {});
  }

  /** The text of app-compose.json as the machine measured it (its SHA-256 is the compose hash). */
  async compose() {
    const i = await this.info();
    const t = typeof i.tcb_info === "string" ? JSON.parse(i.tcb_info) : i.tcb_info;
    return typeof t?.app_compose === "string" ? t.app_compose : null;
  }
}

/** Intel's collateral for a quote, from Phala's copy or from Intel itself (Intel signs it: whoever
 * relays it cannot change it). */
export async function colateralDe(quoteHex, dcap = createRequire(import.meta.url)("@phala/dcap-qvl")) {
  const cita = Buffer.from(quoteHex, "hex");
  return dcap.getCollateral(dcap.PHALA_PCCS_URL, cita).catch(() => dcap.getCollateral(dcap.INTEL_PCS_URL, cita));
}

/** The agent's public key: the one waiting for the owner's signature, the granted one, or null. */
export function claveDelAgente(datos) {
  const ruta = ["clave-grant.pendiente.json", "clave-grant.json"].map((n) => join(datos, n)).find((r) => existsSync(r));
  return ruta ? JSON.parse(readFileSync(ruta, "utf8")).publicJwk : null;
}

/**
 * The attestation a browser checks: the agent's public key (null before «key-grant»), the owner's
 * channel key and the owner's hash, and a quote over all of it and the nonce. Nothing private: the
 * keeper's address, for one, only travels inside the owner's channel.
 */
export async function atestar({ dstack, datos, canal, dueno, nonce, colateral = colateralDe, compose = null }) {
  if (!/^[0-9a-f]{64}$/.test(String(nonce))) throw new Error("the nonce must be 32 bytes in hex");
  const jwk = claveDelAgente(datos);
  const q = await dstack.quote(datosInforme({ nonce, jwk, canal, dueno }));
  // without Intel's collateral nobody can check the quote; saying why beats saying nothing
  let c = null, sin = null;
  try {
    c = await colateral(q.quote);
  } catch (e) {
    sin = `Intel's collateral could not be read: ${e.message}`;
  }
  return { v: 2, etiqueta: ETIQUETA_TEE, nonce, jwk, canal, dueno, quote: q.quote, event_log: q.event_log, vm_config: q.vm_config ?? null, compose, collateral: c, ...(sin ? { error: sin } : {}) };
}

/** A random nonce, for the CLI's own check. */
export const nonceNuevo = () => randomBytes(32).toString("hex");

const DSTACK_EVENT_TYPE = 134217729;

/**
 * One dstack event's digest, as web/tee.js. Version 1: SHA-384(event_type as u32 LE ‖ ":" ‖ event ‖
 * ":" ‖ payload). Version 2: SHA-384 of {"name":…,"payload":"<hex>","type":134217729} as canonical JSON.
 */
export function digestEvento(e) {
  if (e.version === 2) return createHash("sha384").update(JSON.stringify({ name: e.event, payload: String(e.event_payload).toLowerCase(), type: DSTACK_EVENT_TYPE }), "utf8").digest("hex");
  // a ":" in the name would let the same digest be read as another event
  if (String(e.event).includes(":")) throw new Error(`event «${e.event}» in RTMR3 has a name that can be read two ways`);
  const tipo = Buffer.alloc(4);
  tipo.writeUInt32LE(e.event_type);
  return createHash("sha384").update(Buffer.concat([tipo, Buffer.from(":"), Buffer.from(e.event, "utf8"), Buffer.from(":"), Buffer.from(String(e.event_payload), "hex")])).digest("hex");
}

/** RTMR3 replayed from the event log, as web/tee.js does on the phone. */
export function reproducirRtmr3(eventos) {
  let mr = Buffer.alloc(48);
  for (const e of eventos.filter((x) => x.imr === 3)) {
    if (e.event_type !== DSTACK_EVENT_TYPE) throw new Error(`event «${e.event}» in RTMR3 has type ${e.event_type}, not dstack's`);
    const d = digestEvento(e);
    if (d !== String(e.digest).toLowerCase()) throw new Error(`event «${e.event}»: its digest does not match its content`);
    mr = createHash("sha384").update(Buffer.concat([mr, Buffer.from(d, "hex")])).digest();
  }
  return mr.toString("hex");
}

/** The events the machine logged by itself while booting: those before «system-ready». */
export function deArranque(eventos) {
  const e3 = eventos.filter((x) => x.imr === 3);
  const fin = e3.findIndex((e) => e.event === "system-ready");
  return fin < 0 ? e3 : e3.slice(0, fin);
}

/** An Intel TDX quote verified with dcap-qvl (production policy: debug TDs refused), with every measurement. */
export function verificarCitaNode(quoteHex, collateral, ahora = Math.floor(Date.now() / 1000)) {
  const { verify } = createRequire(import.meta.url)("@phala/dcap-qvl");
  const r = verify(Buffer.from(quoteHex, "hex"), collateral, ahora);
  const td = r.report.asTd10?.() ?? r.report.asTd15?.()?.base ?? null;
  if (!td) throw new Error("not an Intel TDX quote");
  const h = (b) => Buffer.from(b).toString("hex");
  return { status: r.status, advisory_ids: r.advisory_ids ?? [], reportData: h(td.reportData), mrTd: h(td.mrTd), rtMr0: h(td.rtMr0), rtMr1: h(td.rtMr1), rtMr2: h(td.rtMr2), rtMr3: h(td.rtMr3), tdAttributes: h(td.tdAttributes) };
}

/** The container images a docker-compose.yml runs, in order. */
export const imagenesDe = (yaml) => [...String(yaml ?? "").matchAll(/^\s*(?:-\s+)?image:\s*["']?([^\s"'#]+)["']?\s*(?:#.*)?$/gm)].map((m) => m[1]);

/**
 * Reads a deployed enclave's attestation and drafts the tee-app.json the owner's phone pins: its
 * origin, compose hash, app id, key provider, owner, image, Intel's TCB status and the measurements
 * of the OS it booted (MRTD, RTMR0-2). The quote is checked first (Intel's signature, this nonce, RTMR3).
 *
 * `esperadas` are the measurements computed from dstack's published OS image (deploy/enclave/medidas.json):
 * with them, the draft says whether the machine booted exactly that image. Without them the
 * measurements are trust on first use: those of whatever that machine booted.
 */
export async function medirEnclave({ url, fetch: pedir = fetch, verificar = verificarCitaNode, nonce = nonceNuevo(), ahora = Date.now(), esperadas = [] }) {
  const origen = String(url ?? "").replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(origen)) throw new Error(`not a Phala Cloud address: ${url}`);
  const a = await (await pedir(`${origen}/attestation?nonce=${nonce}`, { cache: "no-store" })).json();
  if (!a?.quote || !a?.event_log || !a?.canal || !a?.dueno) throw new Error(`the enclave sent no attestation${a?.error ? `: ${a.error}` : ""}`);
  if (!a.collateral) throw new Error(a.error ?? "the enclave sent no collateral from Intel");
  const v = await verificar(a.quote, a.collateral);
  if (String(v.reportData).toLowerCase() !== datosInforme({ nonce, jwk: a.jwk, canal: a.canal, dueno: a.dueno })) throw new Error("the quote does not commit to the key, the channel, the owner and this nonce");
  const eventos = typeof a.event_log === "string" ? JSON.parse(a.event_log) : a.event_log;
  if (reproducirRtmr3(eventos) !== String(v.rtMr3).toLowerCase()) throw new Error("the event log does not replay to the quote's RTMR3");
  const uno = (nombre, obligatorio = true) => {
    const x = deArranque(eventos).filter((e) => e.event === nombre);
    if (x.length === 1) return String(x[0].event_payload).toLowerCase();
    if (obligatorio || x.length > 1) throw new Error(`${x.length ? "more than one" : "no"} «${nombre}» event in RTMR3`);
    return null;
  };
  let proveedor;
  try {
    const o = JSON.parse(Buffer.from(uno("key-provider"), "hex").toString("utf8"));
    proveedor = { name: String(o.name ?? ""), ...(o.id ? { id: String(o.id).toLowerCase().replace(/^0x/, "") } : {}) };
  } catch (e) {
    throw new Error(`the key-provider event cannot be read: ${e.message}`);
  }
  const medidas = { mrtd: v.mrTd, rtmr0: v.rtMr0, rtmr1: v.rtMr1, rtmr2: v.rtMr2 };
  for (const [k, x] of Object.entries(medidas)) if (!/^[0-9a-f]{96}$/i.test(String(x ?? ""))) throw new Error(`the verifier gives no ${k}`);
  for (const k of Object.keys(medidas)) medidas[k] = String(medidas[k]).toLowerCase();
  const compose = uno("compose-hash");
  // the compose the enclave shows must be the one it was measured with; then its image can be read
  let imagen = null;
  if (a.compose) {
    if (createHash("sha256").update(a.compose, "utf8").digest("hex") !== compose) throw new Error("the compose the enclave shows is not the one in its boot log");
    // the agent and its door are two services of one image
    const imagenes = [...new Set(imagenesDe(JSON.parse(a.compose).docker_compose_file))];
    if (!imagenes.length || imagenes.some((x) => !/@sha256:[0-9a-f]{64}$/.test(x))) throw new Error(`the compose runs images that are not pinned by digest: ${imagenes.join(", ") || "none"}`);
    imagen = imagenes.length === 1 ? imagenes[0] : imagenes;
  }
  const publicada = esperadas.find((m) => Object.keys(medidas).every((k) => String(m[k]).toLowerCase() === medidas[k]));
  return {
    app: {
      v: 2,
      origen,
      compose_hash: compose,
      app_id: uno("app-id", false),
      key_provider: proveedor,
      dueno: a.dueno,
      imagen,
      medidas: [{ ...(publicada ? { os: publicada.os } : {}), ...medidas, medidas_el: new Date(ahora).toISOString() }],
      tcb: [v.status],
      avisos: v.advisory_ids ?? [],
    },
    // what the machine says it is: with it, dstack-mr computes the measurements it should have
    vm_config: a.vm_config ?? null,
    compose: a.compose ?? null,
    publicada: publicada?.os ?? null,
  };
}
