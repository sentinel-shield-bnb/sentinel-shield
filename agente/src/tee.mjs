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
