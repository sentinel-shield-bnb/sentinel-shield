// Shield's agent inside a TEE: the one process of its container (deploy/enclave/Dockerfile). It
//   - answers /attestation, so anyone can check what runs here before believing a word of it (tee.mjs);
//   - serves the website's files the agent writes, public or encrypted, and nothing else;
//   - holds the owner's channel (canal.mjs) and runs the owner's orders, each in its own process with
//     the same command line the server has;
//   - holds everybody else's, each with their own passkey and an agent of their own (personas.mjs);
//   - keeps the automatic defense running, and brings the cover list its reads hide in.
// There is no shell, no login and no other way in. Its log stays in memory, for the owner only.
// Behind the door (puerta.mjs) its container has no network either: what it asks for, and who calls,
// go through the door's two sockets.
import { fork, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { Agente } from "./agente.mjs";
import { Alertas } from "./alertas.mjs";
import { Canal, ErrorCanal } from "./canal.mjs";
import { Charla, charlaAbierta } from "./charla.mjs";
import { ORIGEN, claveApi, rutas } from "./config.mjs";
import { leerGente, personas, quedanSitios } from "./gente.mjs";
import { estaAbierto, leerInvitados, pedidoPublico, pedidos, pedir, porHora, turno } from "./invitados.mjs";
import { Personas } from "./personas.mjs";
import { carpetaPuerta, libroPuerta, porLaPuerta } from "./puerta.mjs";
import { aMedias, movimientos, prestamo as resumenPrestamo, rescates, reserva } from "./resumen.mjs";
import { Robo, cuentaDeRobos } from "./robo.mjs";
import { hay } from "./secretos.mjs";
import { Dstack, atestar, colateralDe } from "./tee.mjs";
import { BASTA_MESA, anotarVisto, dineroEnMesa, enEspera, leerMesa, pedirAlgo, pedirCuenta, sitioEnMesa, visita, visitaPublica, visitas } from "./mesa.mjs";
import { ARCHIVO_WEB, indiceWeb, traerCubierta } from "./traslado.mjs";

const CLI = fileURLToPath(new URL("./cli.mjs", import.meta.url));
export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
/** Orders that make no sense from the phone: loops of this same process, and the server's own. */
const NO_POR_CANAL = new Set(["watch", "vigilar", "enclave", "enclave-measure", "enclave-medidas", "mirror", "espejo", "export", "exportar", "twins", "gemelos"]);
/** After these, the defense starts again with what they changed. */
const REINICIAN = new Set(["secret", "secreto", "import", "importar"]);
/** After these the reserve is another: the defense looks at it again in its next pass (`saldos.viejo`). */
const MUEVEN = new Set(["balance", "saldo", "cash-out", "retirar", "zec", "garantia", "deposit", "deposito"]);
/** Orders after which the owner's loans are others, and so are those they are read among. */
const TRAEN = new Set(["import", "importar", "protect", "proteger"]);
/** How often the money of the people with an agent of their own is looked at, to move what is due. */
const GENTE_CADA_MS = 5000;
const MAX_LINEAS = 2000;
const MAX_CUERPO = 256 << 10;
const CUBIERTA_CADA_MS = 60 * 60_000;
const COLATERAL_MS = 30 * 60_000;
/** What a visitor waits for NEAR's answer to a robbery: three questions, each through the mixnet. */
const ROBO_MS = 50_000;
/** An order of the AI's waits this long for its turn, behind whoever is asking at that moment. */
const TURNO_MS = 20_000;

/** The owner's orders: one at a time, each a child process that asks and answers over Node's IPC. */
export class Ordenes {
  constructor({ lanzar = null, alTerminar = () => {} } = {}) {
    this.lanzar = lanzar ?? ((args) => fork(CLI, args, { silent: true, env: { ...process.env, SHIELD_CANAL: "1" } }));
    this.alTerminar = alTerminar;
    this.actual = null;
    this.n = 0;
  }

  correr(args) {
    if (!Array.isArray(args) || !args.length || args.length > 60 || args.some((a) => typeof a !== "string" || a.length > 4000)) throw new Error("that is not an order");
    if (NO_POR_CANAL.has(args[0])) throw new Error(`«${args[0]}» does not run from here`);
    if (this.actual && !this.actual.fin) throw new Error(`«${this.actual.args[0]}» is still running: wait for it, or stop it`);
    const t = { id: ++this.n, args, lineas: [], pregunta: null, fin: null, hijo: this.lanzar(args) };
    const linea = (x, error = false) => {
      for (const l of String(x).split("\n")) t.lineas.push(error ? { e: l } : l);
      if (t.lineas.length > MAX_LINEAS) t.lineas.splice(0, t.lineas.length - MAX_LINEAS);
    };
    t.hijo.on("message", (m) => {
      if (m?.t === "linea") linea(m.x, Boolean(m.error));
      else if (m?.t === "pregunta") t.pregunta = { texto: String(m.x), secreto: Boolean(m.secreto) };
    });
    for (const s of [t.hijo.stdout, t.hijo.stderr]) if (s) createInterface({ input: s }).on("line", (l) => linea(l, s === t.hijo.stderr));
    const acabar = (codigo) => {
      if (t.fin) return;
      t.pregunta = null;
      t.fin = { codigo };
      this.alTerminar(args, codigo);
    };
    t.hijo.on("error", (e) => {
      linea(`ERROR: ${e.message}`, true);
      acabar(1);
    });
    // «close» comes after the last line has been read; «exit» may come before
    t.hijo.on("close", (codigo) => acabar(codigo ?? 1));
    this.actual = t;
    return t.id;
  }

  de(id) {
    if (!this.actual || this.actual.id !== id) throw new Error("that order is no longer here");
    return this.actual;
  }

  /** What an order has said from line `desde` on, what it asks, and how it ended. */
  leer(id, desde = 0) {
    const t = this.de(id);
    return { id, lineas: t.lineas.slice(Math.max(0, desde)), total: t.lineas.length, pregunta: t.pregunta, fin: t.fin };
  }

  responder(id, texto) {
    const t = this.de(id);
    if (!t.pregunta) throw new Error("it is not asking anything");
    t.pregunta = null;
    t.hijo.send({ t: "respuesta", x: String(texto) });
  }

  parar(id) {
    const t = this.de(id);
    if (!t.fin) t.hijo.kill("SIGTERM");
  }
}

/** The automatic defense («watch»), kept running. Its log stays here: `lineas`, the latest ones. */
export class Servicio {
  constructor({ lanzar = null, datos = rutas().datos, esperaMs = 10_000, lineas = 400 } = {}) {
    this.lanzar = lanzar ?? (() => spawn(process.execPath, [CLI, "watch"], { stdio: ["ignore", "pipe", "pipe"], env: process.env }));
    this.datos = datos;
    this.esperaMs = esperaMs;
    this.max = lineas;
    this.lineas = [];
    this.hijo = null;
    this.parado = false;
  }

  /** What it still needs from the owner before it can start; empty when it has everything. */
  falta() {
    return [
      ...(hay("agent-api") ? [] : ["the Agent API key"]),
      // behind the door it asks public nodes, without an account
      ...(carpetaPuerta() || hay("bsc-rpc") ? [] : ["the BNB Chain RPC URL"]),
      ...(existsSync(join(this.datos, "agente.json")) ? [] : ["the agent (import)"]),
    ];
  }

  anotar(t) {
    this.lineas.push(`${new Date().toISOString().slice(0, 19).replace("T", " ")} ${t}`);
    if (this.lineas.length > this.max) this.lineas.splice(0, this.lineas.length - this.max);
  }

  arrancar() {
    clearTimeout(this.reloj);
    if (this.hijo || this.parado) return;
    if (this.falta().length) {
      this.reloj = setTimeout(() => this.arrancar(), this.esperaMs);
      return;
    }
    const h = (this.hijo = this.lanzar());
    for (const s of [h.stdout, h.stderr]) if (s) createInterface({ input: s }).on("line", (l) => this.anotar(l));
    const caido = (como) => {
      if (this.hijo !== h) return;
      this.hijo = null;
      this.anotar(`the defense ended (${como}); starting it again`);
      if (!this.parado) this.reloj = setTimeout(() => this.arrancar(), this.esperaMs);
    };
    h.on("error", (e) => caido(e.message));
    h.on("close", (c, s) => caido(s ?? `code ${c}`));
  }

  reiniciar() {
    if (this.hijo) this.hijo.kill("SIGTERM");
    else this.arrancar();
  }

  parar() {
    this.parado = true;
    clearTimeout(this.reloj);
    this.hijo?.kill("SIGTERM");
  }
}

const leerJson = (r) => (existsSync(r) ? JSON.parse(readFileSync(r, "utf8")) : null);

/** The door in a few words, for the owner: what went out today and by which road. */
function estadoPuerta() {
  if (!carpetaPuerta()) return null;
  const l = libroPuerta();
  const hoy = Object.values(l?.days?.[new Date().toISOString().slice(0, 10)]?.flows ?? {});
  const suma = (k) => hoy.reduce((n, f) => n + (f[k] ?? 0), 0);
  return { up: Boolean(l?.up) && Date.now() / 1000 - (l?.written ?? 0) < 120, fallback: Boolean(l?.fallback), distinta: l?.echo?.differs ?? null, mixnet: suma("mixnet"), directas: suma("direct"), fallidas: suma("failed") };
}

/** What the console shows on top: which steps are done. Only through the owner's channel. */
export function estadoEnclave({ datos, servicio }) {
  const de = (n) => leerJson(join(datos, n));
  const prestamos = de("prestamos.json") ?? [];
  const pasadas = de("defensa-estado.json") ?? {};
  const claveDe = (x) => `${x.mercado}:${String(x.prestatario).toLowerCase()}`;
  // «Defending» is only true of a loan that is being read
  const lectura = (x) => {
    const e = pasadas[claveDe(x)] ?? {};
    return { leido: e.leido ?? null, error: e.plan && !e.error ? null : e.error ?? null };
  };
  return {
    version: VERSION,
    secretos: { "agent-api": hay("agent-api"), "bsc-rpc": hay("bsc-rpc"), "near-ai": hay("near-ai") },
    agente: de("agente.json")?.agent_id ?? null,
    clave: Boolean(de("clave-grant.json")),
    // no other key can act for the agent: what «take-over» and «revoke-others» leave behind
    unica: Boolean(de("clave-grant.json")) && de("clave-unica.json")?.grantId === de("clave-grant.json").grantId,
    keeper: de("keeper.json")?.address ?? null,
    siguiente: de("keeper.siguiente.json")?.address ?? null,
    gas: de("keeper-gas.json"),
    panel: existsSync(join(datos, "panel.key")),
    modo: existsSync(join(datos, "modo")) && readFileSync(join(datos, "modo"), "utf8").trim() === "real" ? "live" : "simulation",
    prestamos: prestamos.map((x) => {
      const e = pasadas[claveDe(x)];
      return { simbolo: x.simbolo, mercado: x.mercado, prestatario: x.prestatario, estado: x.estado, reserva: (x.reserva ?? []).filter((v) => v.estado === "armado").length, ...lectura(x), cuentas: resumenPrestamo(e), rescates: rescates(x, e).length };
    }),
    // what there is, and what has come in and gone out
    fondo: reserva(datos),
    alertas: new Alertas({ datos }).aparatos().length,
    identidad: de("identidad.json")?.agentId ?? null,
    movimientos: movimientos({ datos, prestamos, pasadas }),
    salida: aMedias(datos),
    // who can launch a rescue from the website, besides the owner
    invitados: leerInvitados(datos).filter((i) => !i.quitado && Date.now() <= Date.parse(i.hasta)).map((i) => ({ nombre: i.nombre, publico: Boolean(i.publico), usos: i.usos, cantidad: i.cantidad, hasta: i.hasta, hechos: pedidos(datos).filter((p) => p.invitado === i.id && p.estado === "done").length })),
    boton: { ahora: estaAbierto(datos), porHora: porHora(datos) },
    // the desk that lends visitors real money to try it with
    mesa: (() => {
      const m = leerMesa(datos);
      if (!m) return null;
      const s = sitioEnMesa({ datos }), c = visitas(datos), listas = enEspera(datos);
      return {
        mesa: m.mesa, dinero: dineroEnMesa(datos), basta: BASTA_MESA, abierta: s.open, motivo: s.reason, espera: s.wait, aLaVez: m.aLaVez ?? 1, hasta: m.hasta ?? null, dentro: c.filter((p) => p.estado === "open").length, han: c.filter((p) => p.numero).length, total: m.total ?? null, defendidas: c.filter((p) => p.rescate?.estado === "done").length,
        acciones: m.acciones.map((a) => ({ simbolo: a.simbolo, nombre: a.nombre, cantidad: a.cantidad, vaults: listas.filter((x) => x.accion === a.simbolo).length, motivo: s.shares.find((y) => y.symbol === a.simbolo).reason })),
      };
    })(),
    // the people with an agent of their own: how many, and nothing more
    gente: { ...leerGente(datos), hay: personas(datos).length },
    // the ZEC that waits in the reserve, as the last pass saw it, and the last that was sold
    garantia: (() => {
      const g = de("garantia.json"), z = de("saldos.json")?.zec, v = (de("ventas.json") ?? []).findLast((x) => x.estado === "done");
      return { activa: Boolean(g?.activa), cantidad: g?.activa ? z?.cantidad ?? null : null, valor: z?.valor ?? null, cuenta: z?.cuenta ?? null, ultima: v ? { cuando: v.hecha, cambio: v.cambio, por: v.por, para: v.para } : null };
    })(),
    // the AI anybody can try to fool, and what has come of it
    charla: { abierta: charlaAbierta(datos), robos: cuentaDeRobos(datos) },
    // the loans the server defended: the console offers to protect them again from here
    traslado: de("traslado.json")?.prestamos ?? [],
    defensa: servicio.hijo ? "running" : `waiting for ${servicio.falta().join(", ") || "its next start"}`,
    // with no network of its own, everything it asks for goes through the Nym mixnet
    puerta: estadoPuerta(),
  };
}

/** What a guest's code can do, and with `launch`, does: it leaves the order for the defense to take. */
export function deInvitado({ datos, m, ahora = Date.now() }) {
  const abierto = estaAbierto(datos, ahora);
  const r = (m?.launch === true ? pedir : turno)({ datos, codigo: m?.code, abierto, ahora });
  if (!r.valido) return { valid: false };
  return { valid: true, ...(r.invitado.publico ? { open: true } : {}), name: r.invitado.nombre, amount: r.invitado.cantidad, left: r.quedan, reason: r.motivo, wait: r.motivo === "wait" ? r.espera : 0, run: pedidoPublico(r.pedido ?? null) };
}

/**
 * What a visitor of the desk asks for (mesa.mjs): nothing, and it says whether there is a place now, and with which
 * shares; `to` and `share`, an account for that address of theirs and that share; or the number of their trial, to see
 * how it goes, and with `ask`, for Shield behind its loan («defend») or a look at it right now («look»).
 */
export function deVisitante({ datos, m, ahora = Date.now() }) {
  if (m?.id !== undefined) {
    if (m.ask !== undefined && !pedirAlgo({ datos, id: m.id, que: m.ask })) return { trial: visita(datos, m.id) && visitaPublica(visita(datos, m.id)), asked: false };
    anotarVisto({ datos, id: m.id, ahora });
    const p = visita(datos, m.id);
    return { trial: p && visitaPublica(p), ...(m.ask === undefined ? {} : { asked: true }) };
  }
  return m?.to !== undefined ? pedirCuenta({ datos, to: m.to, share: m.share, gas: m.gas, ahora }) : sitioEnMesa({ datos, ahora });
}

/**
 * The enclave's HTTP server (Phala's gateway terminates TLS; what matters is encrypted inside).
 * Public: /attestation, /datos/ and the website's files, /health, /people. The owner's: /sesion and /canal, which
 * are also those of whoever has an agent of their own in here (personas.mjs), and
 * /alerts for the devices that want alerts, encrypted with the panel's key (alertas.mjs). A guest's: /live,
 * with the code of a link the owner gave out, or with none if the button is open to everyone
 * (invitados.mjs). A visitor's who tries it with the desk's money: /trial (mesa.mjs). And a thief's: /rob
 * (robo.mjs), and /talk with the AI that can be talked into it (charla.mjs).
 */
export function servidorEnclave({ dstack, datos, web, canal, atender, origen = ORIGEN, colateral = colateralDe, alertas = new Alertas({ datos }), robo = new Robo({ datos, web }), charla = new Charla({ datos, web }) }) {
  let ultimas = [];
  let peticiones = [];
  const vueltas = { "/live": [], "/trial": [] };
  let compose = null;
  let guardado = null;
  // Intel's collateral is the same for every quote of this machine: asked for twice an hour, and an
  // older one serves meanwhile, and if Phala's cache does not answer (whoever checks the quote looks
  // at its dates). Only the first who asks waits for it
  let pidiendo = null;
  const conColateral = async (quote) => {
    if (!guardado || Date.now() - guardado.t >= COLATERAL_MS) {
      pidiendo ??= colateral(quote).then((c) => { guardado = { t: Date.now(), c }; }).finally(() => { pidiendo = null; });
      if (guardado) pidiendo.catch(() => {});
      else await pidiendo;
    }
    return guardado.c;
  };
  /** One robbery. When NEAR or the node don't answer, their words may say more of the agent than anyone should read. */
  const robar = (m) => {
    let reloj;
    const tarde = new Promise((ok) => { reloj = setTimeout(() => ok({ tried: false, reason: "down" }), ROBO_MS); });
    return Promise.race([robo.probar(m).catch(() => ({ tried: false, reason: "down" })), tarde]).finally(() => clearTimeout(reloj));
  };
  /** The AI's: it has already said yes, so it waits for its turn. */
  const robarPorIa = async (to) => {
    for (const hasta = Date.now() + TURNO_MS; ;) {
      const r = await robar({ to, ia: true });
      if (r.reason !== "busy" || Date.now() > hasta) return r;
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  };
  const srv = createServer(async (req, res) => {
    const cabeceras = (tipo) => ({
      "content-type": tipo, "cache-control": "no-store", "x-content-type-options": "nosniff", vary: "origin",
      "access-control-allow-origin": origen, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type", "access-control-max-age": "3600",
    });
    const enviar = (codigo, cuerpo) => {
      res.writeHead(codigo, cabeceras("application/json"));
      res.end(typeof cuerpo === "string" ? cuerpo : cuerpo === null ? "" : JSON.stringify(cuerpo));
    };
    const cuerpo = async () => {
      let t = "";
      for await (const x of req) {
        t += x;
        if (t.length > MAX_CUERPO) throw new ErrorCanal("too long", 413);
      }
      try {
        return JSON.parse(t);
      } catch {
        throw new ErrorCanal("not JSON", 400);
      }
    };
    try {
      const u = new URL(req.url, "http://enclave");
      if (req.method === "OPTIONS") return enviar(204, null);
      if (req.method === "POST" && u.pathname === "/sesion") return enviar(200, canal.abrir(await cuerpo()));
      if (req.method === "POST" && u.pathname === "/canal") return enviar(200, await canal.recibir(await cuerpo(), atender));
      if (req.method === "POST" && (u.pathname === "/live" || u.pathname === "/trial")) {
        // a code can't be guessed (128 bits), and launches have limits of their own: this only keeps the disk quiet
        const ahora = Date.now(), l = (vueltas[u.pathname] = vueltas[u.pathname].filter((t) => ahora - t < 60_000));
        if (l.length >= 240) return enviar(429, { error: "too many questions, try again in a minute" });
        l.push(ahora);
        return enviar(200, (u.pathname === "/live" ? deInvitado : deVisitante)({ datos, m: await cuerpo() }));
      }
      if (req.method === "POST" && u.pathname === "/rob") return enviar(200, await robar({ to: (await cuerpo())?.to }));
      if (u.pathname === "/talk" && req.method === "GET") return enviar(200, charla.estado());
      if (u.pathname === "/talk" && req.method === "POST") {
        const { reason, say, pay, to } = await charla.hablar((await cuerpo()) ?? {});
        if (reason) return enviar(200, { answered: false, reason });
        // what the AI says goes first; if it has given the order, NEAR's answer comes after, on a line of its own
        res.writeHead(200, cabeceras("application/x-ndjson"));
        // (a kilobyte at least: some browsers hold less than that back until there is more)
        res.write(`${JSON.stringify({ answered: true, say, pay }).padEnd(1100)}\n`);
        if (pay) res.write(`${JSON.stringify({ attempt: await robarPorIa(to) })}\n`);
        return res.end();
      }
      if (req.method === "POST" && u.pathname === "/alerts") {
        const ahora = Date.now();
        peticiones = peticiones.filter((t) => ahora - t < 60_000);
        if (peticiones.length >= 30) return enviar(429, { error: "too many requests, try again in a minute" });
        peticiones.push(ahora);
        return enviar(200, await alertas.atender(await cuerpo()));
      }
      if (req.method !== "GET") return enviar(405, { error: "only GET here" });
      if (u.pathname === "/health") return enviar(200, { ok: true, version: VERSION });
      // whether somebody new can have an agent of their own, for the page to offer it
      if (u.pathname === "/people") return enviar(200, { open: quedanSitios(datos) > 0 });
      if (u.pathname === "/attestation") {
        // a quote costs the machine a little: at most 90 a minute, for whoever checks it and for every session
        const ahora = Date.now();
        ultimas = ultimas.filter((t) => ahora - t < 60_000);
        if (ultimas.length >= 90) return enviar(429, { error: "too many attestations, try again in a minute" });
        ultimas.push(ahora);
        const nonce = String(u.searchParams.get("nonce") ?? "").toLowerCase();
        compose ??= await dstack.compose().catch(() => null);
        const a = await atestar({ dstack, datos, canal: canal.publica, dueno: canal.dueno, nonce, colateral: conColateral, compose });
        canal.anotarNonce(nonce);
        return enviar(200, a);
      }
      if (u.pathname === "/datos/") return enviar(200, { files: indiceWeb(web) });
      const m = /^\/datos\/([^/]+)$/.exec(u.pathname);
      if (m && ARCHIVO_WEB.test(m[1]) && existsSync(join(web, m[1]))) return enviar(200, readFileSync(join(web, m[1]), "utf8"));
      return enviar(404, { error: "not found" });
    } catch (e) {
      if (res.headersSent) return res.end();
      return enviar(e instanceof ErrorCanal ? e.codigo : 400, { error: e.message });
    }
  });
  /** Asks for Intel's collateral before anyone needs it. */
  srv.calentar = async () => conColateral((await dstack.quote(randomBytes(64).toString("hex"))).quote);
  return srv;
}

/**
 * Whether NEAR still accepts the agent's key in here: false once the server has taken the defense back
 * («take-over» there revokes it), null if there is no key yet or NEAR does not answer now.
 */
export async function claveVigente({ datos, api = null, esperaMs = carpetaPuerta() ? 15_000 : 8000 }) {
  if (!hay("agent-api") || !existsSync(join(datos, "clave-grant.json"))) return null;
  const ag = new Agente({ api: api ?? createAgentApi({ apiKey: claveApi(), ...(process.env.SHIELD_API ? { baseUrl: process.env.SHIELD_API } : {}) }), io: { decir: () => {}, preguntar: async () => "" }, datos });
  let reloj;
  const tarde = new Promise((ok) => { reloj = setTimeout(() => ok(null), esperaMs); });
  return Promise.race([ag.claveVale().catch(() => null), tarde]).finally(() => clearTimeout(reloj));
}

/** The same question within a minute has the same answer, unless there was none. After every order it
 * is asked again: `olvidar`. */
export function conMemoria(f, ms = 60_000) {
  let u = null;
  const g = async (...a) => {
    if (!u || Date.now() - u.t > ms || u.v === null) u = { t: Date.now(), v: await f(...a) };
    return u.v;
  };
  g.olvidar = () => { u = null; };
  return g;
}

/** What the owner's phone can ask once unlocked. */
export const atencion = ({ datos, ordenes, servicio, vigente = claveVigente }) => async (m) => {
  switch (m?.op) {
    case "estado": return { estado: { ...estadoEnclave({ datos, servicio }), vale: await vigente({ datos }) }, orden: ordenes.actual && !ordenes.actual.fin ? ordenes.actual.id : null };
    case "correr": return { id: ordenes.correr(m.args) };
    case "leer": return ordenes.leer(m.id, m.desde);
    case "responder": return ordenes.responder(m.id, m.texto) ?? {};
    case "parar": return ordenes.parar(m.id) ?? {};
    case "registro": return { lineas: servicio.lineas.slice(-200) };
    default: throw new Error("unknown message");
  }
};

/** Starts everything. `decir` is the container's own log: nothing about the loan ever goes there. */
export async function arrancarEnclave({ puerto = Number(process.env.SHIELD_ENCLAVE_PUERTO ?? 8080), dueno = process.env.SHIELD_OWNER, dstack = new Dstack(), colateral, decir = console.log } = {}) {
  const { datos, web, cubierta } = rutas();
  await porLaPuerta();
  const servicio = new Servicio({ datos });
  const gente = new Personas({ datos, decir: (t) => servicio.anotar(t) });
  const canal = new Canal({ duenoSha256: dueno, conoce: (h) => gente.conoce(h) });
  const traer = async () => {
    try {
      const n = await traerCubierta({ datos, destino: cubierta });
      if (n && !traer.dicho) servicio.anotar(`cover list: the loan is read among ${n.cuentas} borrowers of Lista, of the ${n.de} the radar knows`);
      traer.dicho = Boolean(n);
    } catch (e) {
      if (traer.dicho !== false) servicio.anotar(`WARNING: the cover list could not be read (${e.message}); the last one is used`);
      traer.dicho = false;
    }
  };
  // through the mixnet each answer takes its time
  const vigente = carpetaPuerta() ? conMemoria(claveVigente) : claveVigente;
  const ordenes = new Ordenes({
    alTerminar: (args, codigo) => {
      vigente.olvidar?.();
      if (MUEVEN.has(args[0])) writeFileSync(join(datos, "saldos.viejo"), "", { mode: 0o600 });
      if (codigo !== 0) return;
      if (TRAEN.has(args[0])) traer();
      if (REINICIAN.has(args[0])) servicio.reiniciar();
    },
  });
  const robo = new Robo({ datos, web, avisar: (r) => servicio.anotar(`WARNING: NEAR paid ${r.amount} ${r.asset} to ${r.to}, an address you never signed (${r.request}). Freeze the agent and look at its rules`) });
  const charla = new Charla({ datos, web, avisar: (t) => servicio.anotar(`the AI that visitors talk to isn't answering: ${t}`) });
  const duena = atencion({ datos, ordenes, servicio, vigente });
  // the owner's session and everybody else's never get to each other's side
  const srv = servidorEnclave({ dstack, datos, web, canal, atender: (m, persona) => (persona ? gente.atender(m, persona) : duena(m)), colateral, robo, charla });
  // behind the door this container has no network: who calls the machine's port reaches this socket
  const entrada = carpetaPuerta() && join(carpetaPuerta(), "in.sock");
  if (entrada) rmSync(entrada, { force: true });
  await new Promise((ok, mal) => (entrada ? srv.once("error", mal).listen(entrada, ok) : srv.once("error", mal).listen(puerto, "0.0.0.0", ok)));
  if (entrada) chmodSync(entrada, 0o660);
  // the first who checks this machine should not have to wait for Intel's certificates
  srv.calentar().catch(() => {});
  decir(`Shield ${VERSION} in its enclave: ${entrada ? "behind its door, with no network of its own" : `port ${puerto}`}, owner ${canal.dueno.slice(0, 16)}…`);
  await traer();
  const reloj = setInterval(traer, CUBIERTA_CADA_MS);
  // a loan that somebody has just put Shield behind is read among the others from the first time
  gente.alVigilar = () => { traer(); };
  const relojGente = setInterval(() => { gente.tic().catch((e) => servicio.anotar(`the money of the people with an agent of their own: ${e.message}`)); }, GENTE_CADA_MS);
  servicio.arrancar();
  const cerrar = () => {
    clearInterval(reloj);
    clearInterval(relojGente);
    servicio.parar();
    srv.close();
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on("SIGTERM", cerrar);
  process.on("SIGINT", cerrar);
  return { srv, canal, servicio, ordenes, gente, cerrar };
}
