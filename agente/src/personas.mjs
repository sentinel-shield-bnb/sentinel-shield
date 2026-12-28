// An agent of their own for whoever wants one («people»). The passkey that makes somebody's wallet on the website
// (web/cartera.js) also owns an agent on NEAR Intents. They sign its rules with it, and the key the agent acts with is
// made in here and never leaves. With an agent of their own:
//
//   - their money comes into a confidential balance, and goes from there to their wallet when they say, in a round
//     amount and at another moment. So the wallet that borrows has no past: nothing on BNB Chain says whose it is.
//   - what stays in that balance stands behind their loans, as the owner's reserve does behind the owner's (guardia.mjs).
//
// By the rules each of them signs, the agent can pay that wallet, the sealed vaults of its loans, and nobody else. So
// whoever runs Shield can't touch that money, and can't see it either: this runs in the enclave, each person reaches it
// through the encrypted channel with that same passkey (canal.mjs), and all that the owner's orders say is how many
// people there are. NEAR Intents does see which balance pays which wallet. Everybody else doesn't.
//
// This half is the enclave's server's: it makes the agents and moves the money to and from the wallets.
import { createHash, generateKeyPairSync, randomBytes, randomInt } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentApiError, createAgentApi, createIdempotencyKey, createWorkloadKey, verifyAgentCreateIntent } from "@near-intents-agent-api/sdk";
import { getAddress } from "ethers";
import { Aviso, conHolgura, describirError } from "./agente.mjs";
import { BNB, CADENA, MONEDAS, ORIGEN, RP_ID, claveApi, moneda, rpcBsc } from "./config.mjs";
import { Defensa } from "./defensa.mjs";
import { actualizarDeposito, guardarDepositos, leerDepositos, terminado } from "./depositos.mjs";
import { empaquetar, leerRegistro } from "./dueno.mjs";
import { AgenteDe, MERCADOS, REGLAS_PRESTAMO, aSolas, carpetaDe, enObras, fichaDe, guardar, leer, leerGente, personas, quedanSitios } from "./gente.mjs";
import { Keeper } from "./keeper.mjs";
import { aAtomico, conGas, construirPolitica, deAtomico } from "./politica.mjs";
import { carpetaPuerta, nodoPublico } from "./puerta.mjs";
import { Recarga } from "./recarga.mjs";
import { Retirada, anotar as anotarSalida, leerSalida, salidaPendiente } from "./retirada.mjs";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** Sealed vaults for each of them, all signed with the first Face ID: one for each rescue. */
const POR_MERCADO = 2;
/** What the agent's rules let it do: in dollars at once and in a day, how often, and how much BNB at once. */
export const REGLAS = { alVez: "100", alDia: "300", porHora: 20, bnb: "0.05" };
/** Agents that somebody has begun to make: NEAR takes some hundred new ones a day. */
const INTENTOS_HORA = 12;
/** The wallet's payments: round, so that they look like anybody's, up to what the rules let through with NEAR's fee
 * inside, and at most this many waiting. */
export const PASO = 5;
const PAGO_MAXIMO = Number(REGLAS.alVez) - PASO;
const PAGOS_A_LA_VEZ = 3;
/** What has to be in the balance for one of `n` dollars: NEAR asks for a 1 % more, in case the price moves, and its fee.
 * It gives back what it doesn't use. */
const pide = (n) => n * 1.02 + 0.05;
/** One that is left for later goes out at a moment that nobody chose, in between. */
const LUEGO = { min: 30 * MINUTO, max: 6 * HORA };
/** What is changed into BNB for the wallet's gas, in dollars. Its whole way there and back takes some ten cents. */
const PARA_GAS = "1.5";
/** USDT is changed into USDC, which is what Lista lends here, from this much on. */
const POR_CUADRAR = 1;
/** An answer of NEAR's that is this old will do. */
const SALDO_MS = 10_000;
/** Whoever has been here a moment ago is waiting for their money: it is looked for more often. */
const ATENTA_MS = 15 * MINUTO;
const EN_CURSO = ["PROCESSING", "QUEUED"];
/** What somebody's wallet may ask BNB Chain from in here, so that its node sees an exit of the mixnet and not them. */
const DEL_NODO = new Set(["eth_call", "eth_estimateGas", "eth_gasPrice", "eth_getCode", "eth_getTransactionCount", "eth_getTransactionReceipt", "eth_sendRawTransaction"]);
/** How much of it: each person in a minute, everybody at the same time and in line, one answer, and all of them in a
 * minute. It leaves by the same door as the defense, which must find it free. */
const AL_MINUTO = 120;
const A_LA_VEZ = 8;
const EN_FILA = 64;
const RESPUESTA_MAX = 96_000;
const MINUTO_MAX = 2_000_000;
const DIRECCION = /^0x[0-9a-fA-F]{40}$/;

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const pega = (q) => (q.warnings ?? q.quote?.warnings ?? []).find((w) => w.code !== "high_fee");

/** Asks a node, and stops listening if the answer is longer than any that the page needs. */
export async function preguntarNodo(url, cuerpo, tope = RESPUESTA_MAX) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(40_000) }), partes = [];
  let n = 0;
  for await (const x of r.body) {
    if ((n += x.length) > tope) throw new Aviso("that answer is too long to bring from here");
    partes.push(x);
  }
  return JSON.parse(Buffer.concat(partes).toString("utf8"));
}

/** Something that needs the person's hand halfway: it stops there, and goes on with the answer. */
class Tarea {
  constructor(que) {
    Object.assign(this, { que, pide: null, fin: null, oyen: [] });
  }

  avisar() {
    for (const f of this.oyen.splice(0)) f();
  }

  /** What the agent's code calls: {firma} is a request to sign, {pregunta} something to say yes or no to. */
  pedir(pide) {
    return new Promise((ok, mal) => {
      Object.assign(this, { pide, ok, mal });
      this.avisar();
    });
  }

  contestar(x) {
    if (!this.pide) throw new Aviso("nothing was waiting for that");
    this.pide = null;
    this.ok(x);
  }

  dejar(porque) {
    if (this.pide) this.mal(new Aviso(porque));
  }

  acabar(fin) {
    Object.assign(this, { fin, pide: null });
    this.avisar();
  }

  /** Until it asks for something or ends, for `ms` at most. */
  async parada(ms) {
    if (this.pide || this.fin) return;
    let reloj;
    await Promise.race([new Promise((ok) => this.oyen.push(ok)), new Promise((ok) => { reloj = setTimeout(ok, ms); })]);
    clearTimeout(reloj);
  }

  publica() {
    return { que: this.que, ...(this.pide ?? {}), fin: this.fin };
  }
}

/** The way out of somebody's balance: the owner's (retirada.mjs), without the second signature that closes it. It leads
 * to that address of theirs and nowhere else. */
class SalidaDe extends Retirada {
  /** Once it is signed. Until then a rescue may need the same money, and nobody makes it wait for a Face ID. */
  async seguir(s) {
    return aSolas(this.datos, () => super.seguir(s));
  }

  async cerrar(s) {
    return anotarSalida(this.datos, s, { estado: "cerrada" });
  }
}

/** The first rules of an agent: to pay `wallet` and the sealed vaults, in dollars, with a little BNB for the gas. */
export const reglasDe = ({ wallet, vaults }) =>
  conGas(construirPolitica({ destinos: [wallet, ...vaults], presupuestoDiarioUsd: REGLAS.alDia, maximoPorPago: REGLAS.alVez, accionesPorHora: REGLAS.porHora, monedas: ["usdc", "usdt"] }), { tope: aAtomico(REGLAS.bnb, 18) });

/**
 * Whether NEAR would take an agent like these: it is asked for one, whose owner is a passkey made up on the spot that
 * signs nothing, so the request expires by itself. And what BNB would reach a wallet for the gas. {pide, gas} or it throws.
 */
export async function ensayarAgente({ api, recarga = new Recarga({ datos: "" }) }) {
  const alguien = () => `0x${randomBytes(20).toString("hex")}`;
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const owner = { type: "passkey", credential_id: randomBytes(16).toString("base64url"), public_key: publicKey.export({ format: "der", type: "spki" }).toString("base64url"), rp_id: RP_ID, origin: ORIGEN };
  const policy = reglasDe({ wallet: alguien(), vaults: Array.from({ length: MERCADOS.length * POR_MERCADO }, alguien) });
  const grant = { label: "shield-defensa", credential: { type: "public_key", jwk: createWorkloadKey("Ed25519").publicJwk }, expires_at: new Date(Date.now() + 90 * DIA).toISOString() };
  const pide = await api.generateIntent({ type: "agent_create", name: "Shield (a check, never signed)", owner, policy, grant });
  verifyAgentCreateIntent(pide, { grant });
  const gas = await recarga.tantear({ origen: MONEDAS.usdc.asset, destino: BNB.asset, cantidad: aAtomico(PARA_GAS, 18), recibe: alguien() }).then((n) => ({ entra: PARA_GAS, sale: deAtomico(n, 18) }), (e) => ({ entra: PARA_GAS, fallo: e.motivo ?? e.message }));
  return { pide, policy, gas };
}

export class Personas {
  /** `decir`: the enclave's log, which the owner reads: only how many there are goes there. */
  constructor({ datos, api = null, keeper = null, ahora = Date.now, decir = () => {}, pausaMs = 1500, azar = randomInt, pedirNodo = null }) {
    Object.assign(this, { datos, _api: api, _keeper: keeper, ahora, decir, pausaMs, azar });
    // a public node, always: one of the owner's own would tie each wallet to the account that asks
    this.pedirNodo = pedirNodo ?? ((cuerpo) => preguntarNodo(carpetaPuerta() ? nodoPublico(datos) : rpcBsc(), cuerpo));
    Object.assign(this, { enVuelo: 0, fila: [], traido: [] });
    this.vivas = new Map();
    this.haciendo = new Map();
    this.intentos = [];
    this.limpiar();
  }

  api() {
    this._api ??= createAgentApi({ apiKey: claveApi(), ...(process.env.SHIELD_API ? { baseUrl: process.env.SHIELD_API } : {}) });
    return this._api;
  }

  /** Only to work out the address of each vault: nothing is sent from this process. */
  keeper() {
    this._keeper ??= new Keeper({ rpc: rpcBsc(), datos: this.datos, cadena: process.env.SHIELD_CADENA ? BigInt(process.env.SHIELD_CADENA) : undefined, moolah: process.env.SHIELD_MOOLAH });
    return this._keeper;
  }

  conoce(h) {
    return fichaDe(this.datos, h)?.estado === "activa";
  }

  /** What was left halfway when the enclave stopped: an agent that nobody finished has no money. */
  limpiar() {
    for (const h of enObras(this.datos)) rmSync(carpetaDe(this.datos, h), { recursive: true, force: true });
  }

  /** Somebody, while the enclave runs: their folder, their agent and what is going on. */
  de(h) {
    if (!this.conoce(h)) return null;
    let p = this.vivas.get(h);
    if (!p) this.vivas.set(h, (p = { h, carpeta: carpetaDe(this.datos, h), tarea: null, saldo: null, visto: 0, depositos: 0, ocupada: null, fallo: null }));
    p.ag ??= new AgenteDe({ api: this.api(), datos: p.carpeta });
    return p;
  }

  leer(p, n, porDefecto) {
    return leer(join(p.carpeta, n), porDefecto);
  }

  /** Whoever comes through the channel: `sesion.huella`, the passkey that opened it, or null if nobody knows it yet. */
  async atender(m, sesion) {
    const p = sesion.huella ? this.de(sesion.huella) : null;
    if (sesion.huella && !p) sesion.huella = null; // they asked to be forgotten, from somewhere else
    if (p) p.visto = this.ahora();
    switch (m?.op) {
      case "estado": break;
      case "crear": await this.crear(m, sesion); break;
      case "firma": case "respuesta": {
        const t = p?.tarea ?? sesion.tarea;
        if (!t) throw new Aviso("nothing was waiting for that");
        t.contestar(m.op === "firma" ? String(m.bloque) : m.si === true ? "yes" : "no");
        await t.parada(50_000);
        break;
      }
      case "ingreso": await this.ingresar(this.quien(p), m); break;
      case "mandar": await this.mandar(this.quien(p), m); break;
      case "quitar": this.quitar(this.quien(p), m); break;
      case "vigilar": this.vigilar(this.quien(p), m); break;
      case "salir": await this.salir(this.quien(p), m); break;
      case "olvidar": await this.olvidar(this.quien(p), sesion); break;
      case "nodo": return this.nodo(this.quien(p), m);
      // one rescue with all that is needed to check it: NEAR's receipt is too long to go with every answer
      case "prueba": return { prueba: this.leer(this.quien(p), "rescates.json", []).find((y) => y.vault === m.vault) ?? null };
      default: throw new Aviso("unknown message");
    }
    return this.estado(sesion);
  }

  quien(p) {
    if (!p) throw new Aviso("first, an agent of your own");
    return p;
  }

  // ----- what the page shows
  async estado(sesion) {
    const p = sesion.huella ? this.de(sesion.huella) : null;
    const t = p?.tarea ?? sesion.tarea ?? null;
    const base = { quedan: quedanSitios(this.datos), tarea: t && t.publica() };
    // how something ended is told once
    if (t?.fin) { sesion.tarea = null; if (p) p.tarea = null; }
    if (!p) return { ...base, yo: null };
    // a rescue has paid from the balance since it was last read: it is asked again now
    const rescates = this.leer(p, "rescates.json", []), pagos = rescates.map((y) => y.lastRescue?.nearOperation).join();
    if (p.saldo && pagos !== p.rescates) p.saldo = { ...p.saldo, visto: 0 };
    p.rescates = pagos;
    await this.saldo(p).catch((e) => { p.fallo ??= describirError(e); });
    const f = fichaDe(this.datos, p.h), g = this.leer(p, "guardia.json", {}), si = new Set(this.leer(p, "vigila.json", []));
    const s = leerSalida(p.carpeta);
    return {
      ...base,
      yo: {
        agente: f.agente, wallet: f.wallet, desde: f.creada, hasta: this.leer(p, "clave-grant.json", {}).caduca ?? null, reglas: { alVez: Number(REGLAS.alVez), alDia: Number(REGLAS.alDia), ...REGLAS_PRESTAMO },
        saldo: p.saldo,
        ingresos: leerDepositos(join(p.carpeta, "depositos.json")).filter((d) => !(terminado(d) && this.ahora() - Date.parse(d.terminado) > DIA)).slice(-6)
          .map((d) => ({ de: d.moneda, red: d.red, direccion: d.direccion, minimo: d.minimo, caduca: d.caduca, estado: d.estado, visto: d.visto ?? null, llego: d.abonado ?? null, cuando: d.terminado ?? null })),
        pagos: this.leer(p, "pagos.json", []).slice(-6).map((x) => ({ id: x.id, cantidad: x.cantidad, estado: x.estado, antes: x.antes ?? null, tx: x.tx ?? null, fallo: x.fallo ?? null, cuando: x.hecho ?? null })),
        prestamos: this.leer(p, "prestamos.json", []).map((x) => {
          const e = g.prestamos?.[x.mercado] ?? {}, gastadas = (x.gastados ?? []).length + (x.revelado ? 1 : 0);
          return { simbolo: x.simbolo.split("/")[0], mercado: x.mercado, vigilado: si.has(x.mercado), mirado: e.mirado ?? null, ltv: e.ltv ?? null, estado: e.estado ?? null, fallo: e.error ?? null, rescates: gastadas, quedan: 1 + (x.reserva ?? []).length - (x.revelado ? 1 : 0) };
        }),
        rescates: rescates.map(({ receipt, ...y }) => ({ ...y, probado: Boolean(receipt) })),
        salida: s && s.estado !== "firmando" && !(s.estado === "cerrada" && this.ahora() - Date.parse(s.movida ?? s.creada) > DIA)
          ? { a: s.destino, red: s.red, cantidad: s.cantidad, moneda: s.simbolo, estado: s.estado === "cerrada" ? "hecha" : s.estado, llego: s.llego ?? null, tx: s.tx ?? null } : null,
        moviendo: Boolean(p.ocupada), fallo: p.fallo,
      },
    };
  }

  /** What there is in the balance. NEAR's last answer serves if this one takes long. */
  async saldo(p, { yaMismo = false } = {}) {
    if (!yaMismo && p.saldo && this.ahora() - p.saldo.visto < SALDO_MS) return p.saldo;
    p.preguntando ??= p.ag.balance().then((b) => {
      const bnb = b.filas.find((x) => (x.asset_id ?? x.asset) === BNB.asset);
      p.saldo = { usdc: b.dolares.usdc, usdt: b.dolares.usdt, bnb: deAtomico(BigInt(bnb?.available_raw ?? bnb?.balance_raw ?? "0"), 18), visto: this.ahora() };
    }).finally(() => { p.preguntando = null; });
    const llega = p.preguntando.then(() => true, (e) => { if (!p.saldo || yaMismo) throw e; });
    await (p.saldo && !yaMismo ? Promise.race([llega, dormir(4000)]) : llega);
    return p.saldo;
  }

  // ----- their agent
  /** Makes it: it seals the vaults of the loans to come and writes the rules, and one Face ID signs it all. */
  async crear(m, sesion) {
    if (sesion.huella) throw new Aviso("this passkey has its agent already");
    if (leerGente(this.datos).abierto && !quedanSitios(this.datos)) await this.hacerSitio();
    if (!quedanSitios(this.datos)) throw new Aviso(leerGente(this.datos).abierto ? "there is no place left for more people right now" : "new agents are not being made right now");
    const t0 = this.ahora();
    this.intentos = this.intentos.filter((x) => t0 - x < HORA);
    if (this.intentos.length >= INTENTOS_HORA) throw new Aviso("too many people at once. Try again in an hour");
    if (typeof m.wallet !== "string" || !DIRECCION.test(m.wallet) || /^0x0{40}$/.test(m.wallet)) throw new Aviso("that wallet has no address");
    const dueno = leerRegistro(empaquetar({ tipo: "registro", credential_id: m.credential_id, public_key: m.public_key, rp_id: RP_ID, origin: ORIGEN }));
    const h = createHash("sha256").update(Buffer.from(dueno.public_key, "base64url")).digest("hex");
    // whoever loaded the page again halfway starts again; and if it was signed already, it is waited for
    const otra = this.haciendo.get(h);
    if (otra) { otra.tarea.dejar("begun again"); await otra.fin; }
    if (this.conoce(h)) throw new Aviso("this passkey has its agent already: open your wallet again");
    this.intentos.push(t0);
    const carpeta = carpetaDe(this.datos, h), wallet = getAddress(m.wallet.toLowerCase()), creada = new Date(t0).toISOString();
    rmSync(carpeta, { recursive: true, force: true });
    mkdirSync(carpeta, { recursive: true, mode: 0o700 });
    guardar(join(carpeta, "persona.json"), { huella: h, wallet, creada, estado: "firmando" });
    guardar(join(carpeta, "dueno.json"), dueno);
    sesion.tarea?.dejar("begun again");
    const tarea = (sesion.tarea = new Tarea("crear"));
    const ag = new AgenteDe({ api: this.api(), datos: carpeta, tarea, esperaMaxMs: MINUTO });
    const fin = this.seguir(tarea, async () => {
      const d = new Defensa({ agente: ag, keeper: this.keeper(), datos: carpeta, web: null, ahora: this.ahora });
      const prestamos = [];
      for (const { simbolo, mercado } of MERCADOS) {
        // each with rules a step away from the usual ones, that anybody can read here
        const [primera, ...reserva] = await d.sellarVaults({ mercado, pr: wallet, du: wallet, base: REGLAS_PRESTAMO, n: POR_MERCADO });
        prestamos.push({ mercado, prestatario: wallet, dueno: wallet, ...primera, base: REGLAS_PRESTAMO, reserva: reserva.map((v) => ({ ...v, estado: "armado" })), gastados: [], moneda: "usdc", simbolo: `${simbolo}/USDC`, estado: "armado", desde: creada });
      }
      guardar(join(carpeta, "prestamos.json"), prestamos);
      const todas = prestamos.flatMap((x) => [x, ...x.reserva].map((v) => Defensa.paraFirmar(x, v)));
      const a = await ag.crear({ politica: reglasDe({ wallet, vaults: todas.map((v) => v.v) }), nombre: "Shield", conClave: true, vaults: todas });
      // until NEAR has them in force everywhere, it may refuse what comes next
      await ag.reglasEnVigor().catch(() => {});
      guardar(join(carpeta, "persona.json"), { huella: h, wallet, agente: a.agent_id, creada, estado: "activa" });
      sesion.huella = h;
      this.decir(`people with an agent of their own: ${personas(this.datos).length}`);
    }).finally(() => {
      this.haciendo.delete(h);
      if (!this.conoce(h)) rmSync(carpeta, { recursive: true, force: true });
    });
    this.haciendo.set(h, { tarea, fin });
    // whoever goes away halfway leaves nothing behind: NEAR's request is good for some minutes
    setTimeout(() => tarea.dejar("nobody signed it"), 10 * MINUTO).unref();
    await tarea.parada(50_000);
  }

  /** Full, and somebody new is at the door: an agent that never had any money, and whose addresses are no longer good for
   * sending it some, gives them its place. */
  async hacerSitio() {
    const t = this.ahora();
    for (const h of personas(this.datos)) {
      const p = this.de(h), l = leerDepositos(join(p.carpeta, "depositos.json"));
      if (p.ocupada || t - Date.parse(fichaDe(this.datos, h).creada) < DIA || l.some((d) => !["PENDING_DEPOSIT", "FAILED"].includes(d.estado) || d.visto || t - Date.parse(d.caduca) < DIA)) continue;
      const s = await this.saldo(p, { yaMismo: true }).catch(() => null);
      if (s && Number(s.usdc) + Number(s.usdt) + Number(s.bnb) === 0) return this.borrar(p);
    }
  }

  /** Runs something of a task's, and writes how it ended where the page looks. */
  async seguir(tarea, f) {
    try {
      tarea.acabar({ ok: true, ...(await f()) });
    } catch (e) {
      tarea.acabar({ ok: false, error: describirError(e) });
    }
  }

  // ----- money that comes in
  /** An address to send money to: USDC or USDT on BNB Chain, or ZEC, which arrives as USDC. The same one while it is good. */
  async ingresar(p, m) {
    const de = String(m.de ?? "usdc").toLowerCase(), t = this.ahora();
    if (!["usdc", "usdt", "zec"].includes(de)) throw new Aviso("USDC, USDT or ZEC");
    const ruta = join(p.carpeta, "depositos.json"), hechos = leerDepositos(ruta);
    if (hechos.some((d) => d.moneda.toLowerCase() === de && d.estado === "PENDING_DEPOSIT" && !d.visto && Date.parse(d.caduca) - t > 2 * HORA)) return;
    if (hechos.filter((d) => t - Date.parse(d.creado) < DIA).length >= 12) throw new Aviso("that is a lot of addresses for a day. Use one of those you have");
    // USDT comes in as it is, and is changed inside (cuadrar)
    await p.ag.deposito({ origen: de, destino: de === "usdt" ? "usdt" : "usdc" });
    p.depositos = 0;
  }

  /** What NEAR says of the money that is on its way. Returns whether some has arrived. */
  async seguirIngresos(p) {
    const ruta = join(p.carpeta, "depositos.json");
    let llego = false;
    for (const { id, op } of leerDepositos(ruta).filter((d) => !terminado(d))) {
      const s = await p.ag.api.getStatus(op), lista = leerDepositos(ruta), d = lista.find((x) => x.id === id);
      if (!actualizarDeposito(d, s, this.ahora())) continue;
      guardarDepositos(ruta, lista);
      if (terminado(d)) llego = true;
    }
    if (llego) p.saldo = null;
    return llego;
  }

  // ----- money that goes to their wallet
  async mandar(p, m) {
    const n = Number(m.cantidad), t = this.ahora();
    if (!Number.isInteger(n / PASO) || n < PASO) throw new Aviso(`a round amount: ${PASO}, ${2 * PASO}, ${3 * PASO}… dollars. Those are the ones that look like anybody's`);
    if (n > PAGO_MAXIMO) throw new Aviso(`at most ${PAGO_MAXIMO} dollars at once: the rules you signed let ${REGLAS.alVez} through, with NEAR's fee inside`);
    const pagos = this.leer(p, "pagos.json", []), vivos = pagos.filter((x) => !["hecho", "fallido", "quitado"].includes(x.estado));
    if (vivos.length >= PAGOS_A_LA_VEZ) throw new Aviso("there are three on their way already");
    const { usdc, usdt } = await this.saldo(p, { yaMismo: true }), hay = Number(usdc) + Number(usdt) - vivos.reduce((s, x) => s + pide(Number(x.cantidad)) + (x.gas ? Number(PARA_GAS) : 0), 0);
    if (pide(n) + (m.gas ? Number(PARA_GAS) : 0) > hay) throw new Aviso(`there is less than that in your private balance: ${Math.max(0, Math.floor(hay * 100) / 100)} dollars${m.gas ? `, and ${PARA_GAS} of them become BNB for the gas` : ""}`);
    const luego = m.cuando === "luego";
    guardar(join(p.carpeta, "pagos.json"), [...pagos, {
      id: randomBytes(9).toString("base64url"), cantidad: String(n), gas: m.gas === true, estado: "espera", pedido: new Date(t).toISOString(),
      cuando: new Date(luego ? t + LUEGO.min + this.azar(0, LUEGO.max - LUEGO.min) : t).toISOString(), ...(luego ? { antes: new Date(t + LUEGO.max).toISOString() } : {}),
    }].slice(-40));
    if (!luego) this.mover(p);
  }

  /** Takes back one that has not begun. */
  quitar(p, m) {
    const pagos = this.leer(p, "pagos.json", []), x = pagos.find((y) => y.id === m.id);
    if (x?.estado !== "espera" || x.ops) throw new Aviso("that one is on its way already");
    x.estado = "quitado";
    guardar(join(p.carpeta, "pagos.json"), pagos);
  }

  /**
   * One operation of NEAR's, asked for with a key that is written down first: asked twice, NEAR answers the same one and
   * does nothing again. Refused before it began, the next try is another one. It goes in `x.ops`, and `anota` saves it.
   */
  async operar(p, { x, anota }, nombre, que, pide) {
    const { agent_id } = p.ag.agente(), o = ((x.ops ??= {})[nombre] ??= { clave: createIdempotencyKey(), pide });
    if (o.hecha) return o.hecha;
    anota();
    try {
      if (!o.op) {
        o.op = (await p.ag.asistente()[que](agent_id, o.pide, { idempotencyKey: o.clave })).correlation_id;
        anota();
      }
    } catch (e) {
      if (e instanceof AgentApiError && e.status < 500 && e.status !== 429) { delete x.ops[nombre]; anota(); }
      throw e;
    }
    const s = await p.ag.esperar(o.op, 3 * MINUTO);
    if (EN_CURSO.includes(s.status)) throw new Error(`NEAR is still at it (${o.op})`);
    if (s.status !== "SUCCESS") { delete x.ops[nombre]; anota(); throw new Error(`it ended in ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`); }
    o.hecha = { entro: s.details?.amount_in ?? null, salio: s.details?.amount_out ?? s.details?.quote?.amount_out ?? null, tx: s.details?.destination_tx_hash ?? null };
    anota();
    return o.hecha;
  }

  /** The USDT, into USDC: it is what these loans are in, and what a rescue is paid with. Whether there was any. */
  async cuadrar(p) {
    const b = await p.ag.balance(), hay = aAtomico(b.dolares.usdt, 18);
    if (hay < aAtomico(String(POR_CUADRAR), 18)) return false;
    const tope = aAtomico(REGLAS.alVez, 18), amount = hay < tope ? hay : tope;
    const ruta = join(p.carpeta, "cambio.json"), x = leer(ruta, {});
    if (x.ops?.usdc?.hecha) x.ops = {};
    await this.operar(p, { x, anota: () => guardar(ruta, x) }, "usdc", "swap", { origin_asset: MONEDAS.usdt.asset, destination_asset: MONEDAS.usdc.asset, amount: amount.toString(), min_amount_out: ((amount * 98n) / 100n).toString(), note: "Shield: dollars into dollars" });
    p.saldo = null;
    return true;
  }

  /** The BNB for the wallet's first transactions, and then the money. */
  async pagar(p, x, anota) {
    const en = { x, anota }, { wallet } = fichaDe(this.datos, p.h), { agent_id } = p.ag.agente(), as = p.ag.asistente(), usdc = moneda("usdc");
    if (x.gas) {
      const amount = aAtomico(PARA_GAS, 18).toString();
      if (!x.ops?.cambio) {
        const q = await as.swap(agent_id, { origin_asset: usdc.asset, destination_asset: BNB.asset, amount, dry: true });
        if (pega(q)) throw new Aviso(`no BNB for the gas: ${pega(q).code}`);
        const sale = BigInt(q.quote?.min_amount_out ?? 0) || (BigInt(q.quote?.amount_out ?? 0) * 98n) / 100n;
        if (sale <= 0n) throw new Aviso("NEAR gives no price for BNB now");
        x.suelo = ((sale * 99n) / 100n).toString();
      }
      const { salio } = await this.operar(p, en, "cambio", "swap", { origin_asset: usdc.asset, destination_asset: BNB.asset, amount, min_amount_out: x.suelo, note: "Shield: gas for a wallet" });
      // the balance may show it some seconds after the change has ended
      let bnb = BigInt(salio ?? x.suelo);
      for (let i = 0; i < 10 && !x.ops.gas; i++) {
        const f = (await p.ag.balance()).filas.find((y) => (y.asset_id ?? y.asset) === BNB.asset), hay = BigInt(f?.available_raw ?? f?.balance_raw ?? "0");
        if (hay > 0n) { bnb = hay < bnb ? hay : bnb; break; }
        await dormir(this.pausaMs);
      }
      const { tx } = await this.operar(p, en, "gas", "withdraw", { asset: BNB.asset, amount: bnb.toString(), chain: CADENA, recipient: wallet.toLowerCase(), note: "Shield: gas for a wallet" });
      x.txGas = tx;
    }
    const n = aAtomico(x.cantidad, 18), limite = aAtomico(REGLAS.alVez, 18), holgura = conHolgura(n, 18);
    const { tx } = await this.operar(p, en, "dinero", "withdraw", { asset: usdc.asset, amount_out: n.toString(), max_amount_in: (holgura < limite ? holgura : limite).toString(), chain: CADENA, recipient: wallet.toLowerCase(), note: "Shield: to a wallet" });
    x.tx = tx;
  }

  /** Whatever is due now of somebody's: one thing after another, and never two at once. */
  mover(p) {
    p.ocupada ??= this.mueve(p).catch((e) => { p.fallo = describirError(e); }).finally(() => { p.ocupada = null; });
    return p.ocupada;
  }

  async mueve(p) {
    const ruta = join(p.carpeta, "pagos.json"), t = this.ahora();
    p.fallo = null;
    if (await this.seguirIngresos(p)) await this.saldo(p, { yaMismo: true });
    p.depositos = t;
    const lista = () => leer(ruta, []), toca = lista().filter((x) => (x.estado === "espera" || x.estado === "enviando") && Date.parse(x.cuando) <= t && !(x.tras > t));
    // USDT that has landed, before anything is paid with it
    if (Number(p.saldo?.usdt ?? 0) >= POR_CUADRAR || toca.length) await aSolas(p.carpeta, () => this.cuadrar(p));
    for (const { id } of toca) {
      const x = lista().find((y) => y.id === id);
      if (!x || !["espera", "enviando"].includes(x.estado)) continue;
      const anota = () => guardar(ruta, lista().map((z) => (z.id === id ? x : z)));
      x.estado = "enviando";
      anota();
      try {
        await aSolas(p.carpeta, () => this.pagar(p, x, anota));
        Object.assign(x, { estado: "hecho", hecho: new Date(this.ahora()).toISOString(), fallo: null });
      } catch (e) {
        x.fallos = (x.fallos ?? 0) + 1;
        const fin = e instanceof Aviso || x.fallos >= 5;
        Object.assign(x, { estado: fin ? "fallido" : "enviando", fallo: describirError(e), tras: this.ahora() + Math.min(5 * MINUTO, 20_000 * 2 ** (x.fallos - 1)) });
      }
      anota();
      p.saldo = null;
    }
  }

  /** Whether something of somebody's has to move now. */
  toca(p, t) {
    if (p.ocupada) return false;
    if (this.leer(p, "pagos.json", []).some((x) => ["espera", "enviando"].includes(x.estado) && Date.parse(x.cuando) <= t && !(x.tras > t))) return true;
    const llega = leerDepositos(join(p.carpeta, "depositos.json")).some((d) => !terminado(d)) || Number(p.saldo?.usdt ?? 0) >= POR_CUADRAR;
    return llega && t - p.depositos > (t - p.visto < ATENTA_MS ? 10_000 : 10 * MINUTO);
  }

  /** Every few seconds: the payments whose moment has come, and the money that is on its way. */
  async tic() {
    const t = this.ahora();
    await Promise.all(personas(this.datos).map((h) => this.de(h)).filter((p) => {
      try { return this.toca(p, t); } catch { return false; } // one that can't be read holds nobody else back
    }).map((p) => this.mover(p)));
  }

  /** One question to the node, when the door has room for it. */
  async enFila(cuerpo) {
    if (this.enVuelo >= A_LA_VEZ) {
      if (this.fila.length >= EN_FILA) throw new Aviso("too many questions from everybody. Try again in a minute");
      await new Promise((ok) => this.fila.push(ok));
    }
    this.enVuelo++;
    try {
      const j = await this.pedirNodo(cuerpo);
      this.traido.push([this.ahora(), JSON.stringify(j).length]);
      return j;
    } finally {
      this.enVuelo--;
      this.fila.shift()?.();
    }
  }

  /** What their wallet asks BNB Chain and what it sends, several at once: [[method, params]] -> [{result} or {error}]. */
  async nodo(p, m) {
    const l = Array.isArray(m.l) ? m.l : [], t = this.ahora();
    if (!l.length || l.length > 8 || l.some((x) => !Array.isArray(x) || !DEL_NODO.has(x[0]) || !Array.isArray(x[1]))) throw new Aviso("that isn't asked from here");
    p.preguntas = (p.preguntas ?? []).filter((x) => t - x < MINUTO);
    if (p.preguntas.length + l.length > AL_MINUTO) throw new Aviso("too many questions. Try again in a minute");
    p.preguntas.push(...l.map(() => t));
    this.traido = this.traido.filter(([x]) => t - x < MINUTO);
    // what sends money is never told to wait
    if (this.traido.reduce((s, [, n]) => s + n, 0) > MINUTO_MAX && !l.some(([x]) => x === "eth_sendRawTransaction")) throw new Aviso("too many questions from everybody. Try again in a minute");
    return {
      nodo: await Promise.all(l.map(async ([method, params]) => {
        const j = await this.enFila({ jsonrpc: "2.0", id: 1, method, params });
        return j.error ? { error: { message: String(j.error.message ?? "").slice(0, 400), data: j.error.data ?? null } } : { result: j.result ?? null };
      })),
    };
  }

  // ----- the loans, and leaving
  /** Whether the agent stands behind the loan of that share. The other half reads it (guardia.mjs). */
  vigilar(p, m) {
    const x = this.leer(p, "prestamos.json", []).find((y) => y.mercado === m.mercado);
    if (!x) throw new Aviso("your agent can't defend that share");
    const antes = this.leer(p, "vigila.json", []).filter((y) => y !== m.mercado);
    guardar(join(p.carpeta, "vigila.json"), m.si === true ? [...antes, m.mercado] : antes);
    // a look at it right now, instead of on the next pass
    if (m.si === true) writeFileSync(join(this.datos, "guardia.ya"), "", { mode: 0o600 });
    this.alVigilar?.();
  }

  /** All of it, or part, to an address of theirs on BNB Chain or Zcash. They sign it: it is not in the rules yet. One
   * that was cut halfway goes on by itself, to where it was going, unless they leave it (`dejar`). And one that nobody has
   * signed, because the phone closed it or the page was loaded again, gives way to what they ask for now. */
  async salir(p, m) {
    if (p.tarea && !p.tarea.fin) {
      if (!p.tarea.pide) throw new Aviso("your agent is still at the last thing you asked for: give it a moment");
      p.tarea.dejar("begun again");
      await p.tarea.hecha;
    }
    const tarea = (p.tarea = new Tarea("salir"));
    const ag = new AgenteDe({ api: this.api(), datos: p.carpeta, tarea });
    const r = new SalidaDe({ ag, datos: p.carpeta, decir: () => {} });
    tarea.hecha = this.seguir(tarea, async () => {
      if (!salidaPendiente(p.carpeta)) await aSolas(p.carpeta, async () => { while (await this.cuadrar(p)) await dormir(this.pausaMs); });
      const f = await r.retirar(m.dejar === true ? { cerrar: true } : { hacia: m.a, cantidad: m.cantidad ?? "all", moneda: "usdc" });
      p.saldo = null;
      return { llego: m.dejar === true ? null : f.llego ?? null };
    });
    setTimeout(() => tarea.dejar("nobody signed it"), 10 * MINUTO).unref();
    await tarea.parada(50_000);
  }

  /** Nothing is left of them here: the agent's key is revoked and everything about them is erased. Not while there is
   * money inside, or on its way in or out: without that key nobody could move it. */
  async olvidar(p, sesion) {
    await this.seguirIngresos(p);
    const s = await this.saldo(p, { yaMismo: true });
    if (Number(s.usdc) + Number(s.usdt) >= 1) throw new Aviso("there is money in your private balance: take it out first");
    if (p.ocupada || this.leer(p, "pagos.json", []).some((x) => ["espera", "enviando"].includes(x.estado)) || leerDepositos(join(p.carpeta, "depositos.json")).some((d) => !terminado(d) && (d.visto || d.estado !== "PENDING_DEPOSIT"))) throw new Aviso("some money is still on its way");
    await this.borrar(p);
    sesion.huella = null;
  }

  async borrar(p) {
    const { grantId } = this.leer(p, "clave-grant.json", {});
    // its key goes with the folder, so what it could do ends here even if NEAR doesn't answer now
    if (grantId) await this.api().revokeGrant(p.ag.agente().agent_id, grantId).catch(() => {});
    rmSync(p.carpeta, { recursive: true, force: true });
    this.vivas.delete(p.h);
    this.decir(`people with an agent of their own: ${personas(this.datos).length}`);
  }
}
