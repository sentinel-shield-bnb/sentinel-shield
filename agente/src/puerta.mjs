// The agent's only way out when it has no network of its own: the door (puerta/, shield-door), which
// sends what it asks for through the Nym mixnet. Set SHIELD_PUERTA to the folder with the door's
// sockets and nothing else changes: every program here already speaks to a proxy when the environment
// names one, and their TLS goes through it untouched, up to its destination.
import http from "node:http";
import net from "node:net";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rpcBsc } from "./config.mjs";

export const carpetaPuerta = () => process.env.SHIELD_PUERTA || null;

/** Where the agent may go, and why: the list the door enforces. Next to the code, in the repository
 * and in the image. */
export const FLUJOS = JSON.parse(readFileSync([fileURLToPath(new URL("../flujos.json", import.meta.url)), fileURLToPath(new URL("../../puerta/flujos.json", import.meta.url))].find(existsSync), "utf8"));

/** Public BNB Chain nodes, asked without an account. A node of the owner's own knows who asks by the
 * key in its address, whatever road the question takes. */
export const NODOS_PUBLICOS = FLUJOS.find((f) => f.id === "bnb").hosts.map((h) => `https://${h}`);

const rutaNodo = (datos) => join(datos, "nodo");

/** The public node in use: the one that last answered. `cambiarNodo` moves on to the next. */
export function nodoPublico(datos) {
  let i = 0;
  try {
    i = Number(readFileSync(rutaNodo(datos), "utf8").trim()) || 0;
  } catch {
    // the first one, until it fails
  }
  return NODOS_PUBLICOS[Math.abs(Math.trunc(i)) % NODOS_PUBLICOS.length];
}

export function cambiarNodo(datos) {
  const i = (NODOS_PUBLICOS.indexOf(nodoPublico(datos)) + 1) % NODOS_PUBLICOS.length;
  writeFileSync(rutaNodo(datos), `${i}\n`, { mode: 0o600 });
  return NODOS_PUBLICOS[i];
}

let puente = null;
let prisa = false;

/**
 * While this is on, this process and its children ask by the door's socket for hurries: there, what
 * saves a loan goes straight to its destination instead of through the mixnet, if the owner's compose
 * allows it. The door decides what that is, counts it and publishes it.
 */
export function conPrisa(si) {
  prisa = Boolean(si);
}

/**
 * From here on, everything this process and its children ask for goes through the door. A proxy
 * address has to be a port, so this opens one on the loopback of the agent's own network namespace
 * (it has nothing else) and joins it to the door's socket. Returns the address, or null without a door.
 */
export function porLaPuerta(dir = carpetaPuerta()) {
  if (!dir) return Promise.resolve(null);
  puente ??= new Promise((ok, mal) => {
    const s = net.createServer((c) => {
      const p = net.connect(join(dir, prisa ? "urgent.sock" : "out.sock"));
      let unidos = false;
      const fin = () => {
        c.destroy();
        p.destroy();
      };
      c.on("error", fin);
      p.once("connect", () => {
        unidos = true;
        c.pipe(p);
        p.pipe(c);
      });
      // with no door there, whoever asked hears why, instead of a connection that just drops
      p.on("error", () => (unidos ? fin() : c.end("HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")));
    });
    s.once("error", mal);
    s.listen(0, "127.0.0.1", () => {
      s.unref();
      const url = `http://127.0.0.1:${s.address().port}`;
      for (const k of ["HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy", "https_proxy"]) delete process.env[k];
      process.env.HTTPS_PROXY = url;
      // the watcher takes its node from here before its own file
      process.env.BSC_RPC_URL = rpcBsc();
      http.setGlobalProxyFromEnv({ HTTPS_PROXY: url });
      ok(url);
    });
  });
  return puente;
}

const CERRADA = new Set(["ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "EADDRNOTAVAIL", "EACCES", "EPERM", "EAFNOSUPPORT"]);

/**
 * Tries to leave without the door, to an address and with no name to look up. Behind the door it
 * must fail, and it is the system that says no: {propia: false, dijo: "ENETUNREACH"}. If it gets out,
 * this process has a network of its own and something could go round the mixnet: {propia: true}.
 */
export function redPropia({ a = ["1.1.1.1", "9.9.9.9"], puerto = 443, ms = 4000 } = {}) {
  const una = (host) => new Promise((ok) => {
    const s = net.connect({ host, port: puerto });
    const fin = (propia, dijo) => {
      clearTimeout(reloj);
      s.destroy();
      ok({ propia, dijo });
    };
    const reloj = setTimeout(() => fin(null, "no answer"), ms);
    s.once("connect", () => fin(true, "connected"));
    // refused or reset: something out there answered, so there is a road to it
    s.once("error", (e) => fin(CERRADA.has(e.code) ? false : e.code === "ETIMEDOUT" ? null : true, e.code ?? e.message));
  });
  return Promise.all(a.map(una)).then((r) => r.find((x) => x.propia === true) ?? r.find((x) => x.propia === null) ?? r[0]);
}

/** The door's own book (door.json), or null. */
export function libroPuerta(dir = carpetaPuerta()) {
  try {
    return dir ? JSON.parse(readFileSync(join(dir, "door.json"), "utf8")) : null;
  } catch {
    return null;
  }
}

const dia = (ms) => new Date(ms).toISOString().slice(0, 10);

export function mediana(v) {
  const o = v.filter(Number.isFinite).sort((a, b) => a - b);
  return o.length ? o[Math.floor(o.length / 2)] : null;
}

/** Two significant digits: enough to see how much goes out, too coarse to see one payment in it. */
export function redondo(n) {
  const paso = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, n))) - 1);
  return Math.round(n / paso) * paso;
}

/**
 * What the website shows of the door: whole days, never today, rounded, and never the exit in use. A
 * clock here would say when the agent pays, and with that which address on BNB Chain is a loan's
 * vault; the exit in use would pick its questions out of a node's log. For the same reason, what is
 * only asked around a payment or a top-up (not `steady` in flujos.json) goes without a count.
 */
export function salidaPublica(libro, { red = null, ahora = Date.now() } = {}) {
  if (!libro) return null;
  const hoy = dia(ahora);
  const cerrados = Object.entries(libro.days ?? {}).filter(([d]) => d < hoy).slice(-14);
  const total = (k) => cerrados.reduce((n, [, x]) => n + (x[k] ?? 0), 0);
  const suma = (dias, k, id = null) => dias.reduce((n, [, x]) => n + Object.entries(x.flows ?? {}).reduce((m, [f, c]) => m + (id === null || f === id ? (c[k] ?? 0) : 0), 0), 0);
  return {
    version: libro.version,
    since: dia(libro.since * 1000),
    route: "nym-mixnet",
    fallback: libro.fallback ? "rescue" : "never",
    // the agent's own try to leave without the door
    ownNetwork: red ? { open: red.propia, system: red.dijo } : null,
    echo: libro.echo ? { service: libro.echo.service, differs: libro.echo.differs, day: dia(libro.echo.t * 1000) } : null,
    setupMs: mediana(cerrados.flatMap(([, x]) => x.setups_ms ?? [])),
    // there and back, and how much of what comes back gets lost in the mixnet (TCP asks for it again)
    roundTripMs: mediana(cerrados.map(([, x]) => x.round_trip_ms)),
    lostPct: total("replies") >= 1000 ? Math.round((1000 * total("replies_lost")) / total("replies")) / 10 : null,
    pastExits: (libro.past_exits ?? []).filter((x) => x.day < hoy).map((x) => x.ip).slice(-24),
    flows: FLUJOS.map((f) => ({ ...f, ...(f.steady ? { mixnet: redondo(suma(cerrados, "mixnet", f.id)) } : {}), direct: suma(cerrados, "direct", f.id), medianMs: mediana(cerrados.map(([, x]) => x.flows?.[f.id]?.median_ms)) })),
    days: cerrados.map((d) => ({ day: d[0], mixnet: redondo(suma([d], "mixnet")), direct: suma([d], "direct"), failed: redondo(suma([d], "failed")), tunnels: d[1].tunnels, downMinutes: Math.round(d[1].down_s / 60), refused: d[1].refused })),
    straight: (libro.direct ?? []).filter((x) => dia(x.t * 1000) < hoy).map((x) => ({ day: dia(x.t * 1000), flow: x.flow, why: x.why })).slice(-50),
  };
}
