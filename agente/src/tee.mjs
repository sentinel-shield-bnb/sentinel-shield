// Shield inside a TEE (Phala Cloud / dstack, Intel TDX). When the defense service runs in a dstack
// CVM, its keys are created there and its data lives on the CVM's encrypted disk, which only this
// exact app (its compose hash) can open. This module lets anyone, and above all the owner's phone,
// check that before trusting a key:
//   GET /attestation?nonce=<64 hex>  ->  an Intel TDX quote whose report_data commits to the agent's
//   key, the keeper and that nonce, its event log (with the compose hash in RTMR3) and Intel's
//   collateral, so the phone can verify it all without trusting this server or Phala.
// It also serves what the website shows from the enclave: the encrypted panels and the public JSON.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";

export const ETIQUETA_TEE = "shield-tee-v1";
export const SOCKET_DSTACK = "/var/run/dstack.sock";
export const ORIGEN_WEB = "https://shield.h10xindex.xyz";

/** Sorted-key JSON of a public JWK (the same as web/tee.js). */
export function jwkCanonico(jwk) {
  const campos = jwk.kty === "OKP" ? { crv: jwk.crv, kty: jwk.kty, x: jwk.x } : { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y };
  return JSON.stringify(Object.fromEntries(Object.keys(campos).sort().map((k) => [k, campos[k]])));
}

/** report_data: SHA-512 of the label, the nonce, the key and the keeper (64 bytes, hex). */
export function datosInforme({ nonce, jwk, keeper }) {
  const texto = [ETIQUETA_TEE, String(nonce).toLowerCase(), jwkCanonico(jwk), String(keeper || "").toLowerCase()].join("|");
  return createHash("sha512").update(texto, "utf8").digest("hex");
}

/**
 * dstack's guest API: over its Unix socket inside a CVM, or over HTTP to the dstack simulator
 * (DSTACK_SIMULATOR_ENDPOINT) for local tests.
 */
export class Dstack {
  constructor({ socket = SOCKET_DSTACK, url = process.env.DSTACK_SIMULATOR_ENDPOINT ?? null } = {}) {
    this.socket = socket;
    this.url = url;
  }

  static disponible() {
    return Boolean(process.env.DSTACK_SIMULATOR_ENDPOINT) || existsSync(SOCKET_DSTACK);
  }

  pedir(ruta, cuerpo) {
    const datos = JSON.stringify(cuerpo ?? {});
    const destino = this.url ? new URL(ruta, this.url) : null;
    const opciones = destino
      ? { hostname: destino.hostname, port: destino.port, path: destino.pathname, method: "POST" }
      : { socketPath: this.socket, path: ruta, method: "POST" };
    return new Promise((ok, mal) => {
      const r = request({ ...opciones, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(datos) }, timeout: 15_000 }, (res) => {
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

  /** An Intel TDX quote with these 64 bytes of report_data: {quote, event_log}. */
  quote(reportDataHex) {
    if (!/^[0-9a-f]{128}$/.test(reportDataHex)) throw new Error("report_data must be 64 bytes in hex");
    return this.pedir("/GetQuote", { report_data: reportDataHex });
  }

  info() {
    return this.pedir("/Info", {});
  }
}

/** Intel's collateral for a quote (signed by Intel: whoever relays it cannot change it). */
export async function colateralDe(quoteHex) {
  const { getCollateral, PHALA_PCCS_URL } = createRequire(import.meta.url)("@phala/dcap-qvl");
  return getCollateral(PHALA_PCCS_URL, Buffer.from(quoteHex, "hex"));
}

/**
 * The attestation the owner's phone checks: the agent's public key (the granted one or the one
 * waiting for the owner's signature), the keeper's address, and a quote over both and the nonce.
 */
export async function atestar({ dstack, datos, keeper, nonce, colateral = colateralDe }) {
  if (!/^[0-9a-f]{64}$/.test(String(nonce))) throw new Error("the nonce must be 32 bytes in hex");
  const ruta = ["clave-grant.pendiente.json", "clave-grant.json"].map((n) => join(datos, n)).find((r) => existsSync(r));
  if (!ruta) throw new Error("the agent has no key yet: «key-grant» creates it inside the enclave");
  const jwk = JSON.parse(readFileSync(ruta, "utf8")).publicJwk;
  const q = await dstack.quote(datosInforme({ nonce, jwk, keeper }));
  return { v: 1, etiqueta: ETIQUETA_TEE, nonce, jwk, keeper: keeper ?? null, quote: q.quote, event_log: q.event_log, collateral: await colateral(q.quote) };
}

const PUBLICOS = new Set(["panel.enc", "auditor.enc", "defensa.json"]);

/**
 * The enclave's small HTTPS-facing server (Phala's gateway terminates TLS): /attestation and the
 * website files the defense service writes. Nothing else, no write method.
 */
export function servidorEnclave({ dstack, datos, web, keeper = () => null, origen = ORIGEN_WEB, colateral = colateralDe }) {
  let ultimas = [];
  return createServer(async (req, res) => {
    const enviar = (codigo, cuerpo, tipo = "application/json") => {
      res.writeHead(codigo, { "content-type": tipo, "cache-control": "no-store", "access-control-allow-origin": origen, "x-content-type-options": "nosniff" });
      res.end(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo));
    };
    try {
      if (req.method !== "GET") return enviar(405, { error: "only GET" });
      const u = new URL(req.url, "http://enclave");
      if (u.pathname === "/attestation") {
        // a quote costs the CPU a little: at most 30 a minute
        const ahora = Date.now();
        ultimas = ultimas.filter((t) => ahora - t < 60_000);
        if (ultimas.length >= 30) return enviar(429, { error: "too many attestations, try again in a minute" });
        ultimas.push(ahora);
        const nonce = String(u.searchParams.get("nonce") ?? "").toLowerCase();
        return enviar(200, await atestar({ dstack, datos, keeper: await keeper(), nonce, colateral }));
      }
      const m = u.pathname.match(/^\/datos\/([a-z]+\.(?:enc|json))$/);
      if (m && PUBLICOS.has(m[1]) && web && existsSync(join(web, m[1]))) return enviar(200, readFileSync(join(web, m[1]), "utf8"));
      return enviar(404, { error: "not found" });
    } catch (e) {
      return enviar(400, { error: e.message });
    }
  });
}

/** A random nonce, for the CLI's own check. */
export const nonceNuevo = () => randomBytes(32).toString("hex");

const DSTACK_EVENT_TYPE = 134217729;

/** One dstack event's digest: SHA-384(event_type as u32 LE ‖ ":" ‖ event ‖ ":" ‖ payload), as web/tee.js. */
export function digestEvento(e) {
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

/** An Intel TDX quote verified with dcap-qvl (production policy: debug TDs refused), with every measurement. */
export function verificarCitaNode(quoteHex, collateral, ahora = Math.floor(Date.now() / 1000)) {
  const { verify } = createRequire(import.meta.url)("@phala/dcap-qvl");
  const r = verify(Buffer.from(quoteHex, "hex"), collateral, ahora);
  const td = r.report.asTd10?.() ?? r.report.asTd15?.()?.base ?? null;
  if (!td) throw new Error("not an Intel TDX quote");
  const h = (b) => Buffer.from(b).toString("hex");
  return { status: r.status, advisory_ids: r.advisory_ids ?? [], reportData: h(td.reportData), mrTd: h(td.mrTd), rtMr0: h(td.rtMr0), rtMr1: h(td.rtMr1), rtMr2: h(td.rtMr2), rtMr3: h(td.rtMr3), tdAttributes: h(td.tdAttributes) };
}

/**
 * Reads a deployed enclave's attestation and drafts the tee-app.json the owner's phone pins: its
 * origin, compose hash, app id, key provider, Intel's TCB status and the measurements of the OS it
 * booted (MRTD, RTMR0-2). The quote is checked first (Intel's signature, this nonce, RTMR3).
 *
 * This is trust on first use: the measurements are those of whatever that machine booted. Compare
 * them with Phala's own verification of the same app (its OS image) before publishing them.
 */
export async function medirEnclave({ url, fetch: pedir = fetch, verificar = verificarCitaNode, nonce = nonceNuevo(), ahora = Date.now() }) {
  const origen = String(url ?? "").replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(origen)) throw new Error(`not a Phala Cloud address: ${url}`);
  const a = await (await pedir(`${origen}/attestation?nonce=${nonce}`, { cache: "no-store" })).json();
  if (!a?.quote || !a?.event_log || !a?.jwk) throw new Error("the enclave sent no attestation");
  const v = await verificar(a.quote, a.collateral);
  if (String(v.reportData).toLowerCase() !== datosInforme({ nonce, jwk: a.jwk, keeper: a.keeper })) throw new Error("the quote does not commit to the key, the keeper and this nonce");
  const eventos = typeof a.event_log === "string" ? JSON.parse(a.event_log) : a.event_log;
  if (reproducirRtmr3(eventos) !== String(v.rtMr3).toLowerCase()) throw new Error("the event log does not replay to the quote's RTMR3");
  const uno = (nombre, obligatorio = true) => {
    const x = eventos.filter((e) => e.imr === 3 && e.event === nombre);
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
  const imagen = uno("os-image-hash", false);
  return {
    v: 1,
    origen,
    compose_hash: uno("compose-hash"),
    app_id: uno("app-id", false),
    key_provider: proveedor,
    medidas: [{ ...Object.fromEntries(Object.entries(medidas).map(([k, x]) => [k, String(x).toLowerCase()])), ...(imagen ? { os_image_hash: imagen } : {}), medidas_el: new Date(ahora).toISOString() }],
    tcb: [v.status],
    avisos: v.advisory_ids ?? [],
  };
}
