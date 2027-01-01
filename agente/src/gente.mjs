// The people who have an agent of their own in here, as the enclave's two processes read them: the server, which makes
// the agents and moves the money (personas.mjs), and the defense, which stands behind the loans (guardia.mjs). Each of
// them has a folder with the name of their passkey, and each file in it is written by one process only.
import { closeSync, existsSync, openSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Agente, Aviso } from "./agente.mjs";
import { datosFirma } from "./dueno.mjs";
import { ACCIONES_MESA } from "./mesa.mjs";
import { MERCADOS_VENUS, REGLAS_VENUS, esVenus } from "./venus.mjs";

const MINUTO = 60_000;
/** What an agent can stand behind: loans of USDC against a share, on Lista, and against BNB, bitcoin or ether, on Venus. */
export const MERCADOS = [...ACCIONES_MESA.map(({ simbolo, nombre, mercado, token }) => ({ simbolo, nombre, mercado, token })), ...MERCADOS_VENUS];
/** The rules a loan is defended with, the usual ones: points under Lista's limit, and % of fall outside New York's hours. */
export const REGLAS_PRESTAMO = { caida: 10, disparo: 5, objetivo: 10 };
export const reglasPara = (mercado) => (esVenus(mercado) ? REGLAS_VENUS : REGLAS_PRESTAMO);
/** How many people, if the owner says nothing. A small number: this is new, and it is real money. */
const CUANTAS = 25;
/** Money that is moving holds the other half back, for this long at most. */
const CERROJO_MS = 5 * MINUTO;
const HUELLA = /^[0-9a-f]{64}$/;

export const leer = (ruta, porDefecto) => (existsSync(ruta) ? JSON.parse(readFileSync(ruta, "utf8")) : porDefecto);
export function guardar(ruta, valor) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${ruta}.tmp`, ruta);
}

const raiz = (datos) => join(datos, "personas");
export const carpetaDe = (datos, h) => join(raiz(datos), h);
/** Who somebody is, by their passkey: {huella, wallet, suyas, agente, creada, estado}, or null. `suyas`: the address of each
 * of their loans, by its market; agents of before 0.28 have none, and borrow from the wallet. */
export const fichaDe = (datos, h) => (HUELLA.test(String(h)) ? leer(join(carpetaDe(datos, h), "persona.json"), null) : null);
const todas = (datos) => (existsSync(raiz(datos)) ? readdirSync(raiz(datos)) : []).filter((h) => HUELLA.test(h));
/** Everybody who has an agent here. */
export const personas = (datos) => todas(datos).filter((h) => fichaDe(datos, h)?.estado === "activa");
/** Those whose agent was never finished. */
export const enObras = (datos) => todas(datos).filter((h) => fichaDe(datos, h)?.estado !== "activa");
/** Whether more can come in, as the owner left it. */
export const leerGente = (datos) => ({ abierto: false, max: CUANTAS, ...leer(join(datos, "gente.json"), {}) });
export const guardarGente = (datos, x) => guardar(join(datos, "gente.json"), x);
export const quedanSitios = (datos) => { const g = leerGente(datos); return g.abierto ? Math.max(0, g.max - personas(datos).length) : 0; };
/** The loans that somebody has asked their agent to stand behind. */
export const vigilados = (datos, h) => {
  const si = new Set(leer(join(carpetaDe(datos, h), "vigila.json"), []));
  return leer(join(carpetaDe(datos, h), "prestamos.json"), []).filter((x) => si.has(x.mercado) && x.estado === "armado");
};
/** The same of everybody, as the reads that hide them take them: [market, borrower]. */
export const paresVigilados = (datos) => personas(datos).flatMap((h) => vigilados(datos, h).map((x) => [x.mercado, x.prestatario]));

/** One thing at a time with somebody's money, whichever process it comes from: `f`, with nobody else in between. */
export async function aSolas(carpeta, f, { esperaMs = MINUTO, cadaMs = 500 } = {}) {
  const ruta = join(carpeta, "dinero.lock");
  for (const fin = Date.now() + esperaMs; ;) {
    try {
      closeSync(openSync(ruta, "wx", 0o600));
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    try {
      if (Date.now() - statSync(ruta).mtimeMs > CERROJO_MS) { unlinkSync(ruta); continue; }
    } catch { /* it has just been let go */ }
    if (Date.now() > fin) throw new Error("something else is moving with this money. Try again in a minute");
    await new Promise((ok) => setTimeout(ok, cadaMs));
  }
  try {
    return await f();
  } finally {
    try { unlinkSync(ruta); } catch { /* somebody took it for lost */ }
  }
}

/** Somebody's agent. What needs its owner goes to the page they are on, and what it says goes nowhere: the enclave's log
 * is the owner of Shield's to read. */
export class AgenteDe extends Agente {
  constructor({ tarea = null, ...o }) {
    super({ tee: true, io: { decir: () => {}, preguntar: async (t) => (tarea ? tarea.pedir({ pregunta: String(t).trim() }) : "no") }, ...o });
    this.tarea = tarea;
    /** What is being signed now and isn't written down yet: {suyas: [address], prestamos}. */
    this.nuevas = null;
  }

  pedirFirma(generado, lineas, extra) {
    if (!this.tarea) throw new Aviso("nobody is there to sign it");
    return this.tarea.pedir({ firma: datosFirma(generado, lineas, extra) });
  }

  /**
   * Whatever is being changed in its rules, they never let it pay anybody but its owner's wallet, the addresses of their
   * loans, the vaults of those and, if they are leaving, the address that they are leaving to. The page works out each vault
   * again.
   */
  async firmarPolitica(politica, extra = [], vaults = [], enlace = {}) {
    const { wallet, suyas: direcciones = {} } = leer(this.ruta("persona.json"), {}), prestamos = [...leer(this.ruta("prestamos.json"), []), ...(this.nuevas?.prestamos ?? [])];
    const suyas = prestamos.flatMap((x) => [x, ...(x.reserva ?? []), ...(x.gastados ?? [])].map((v) => ({ v: v.vault, mercado: x.mercado, prestatario: x.prestatario, dueno: x.dueno, nonce: v.nonce, reglas: v.estrategia, fabrica: v.fabrica })));
    const si = new Set([wallet, ...Object.values(direcciones), ...(this.nuevas?.suyas ?? []), ...suyas.map((x) => x.v)].map((a) => String(a).toLowerCase())), { sal } = enlace;
    const list = politica.destinations.list.filter((d) => si.has(d.address.toLowerCase()) || (sal && d.chain === sal.chain && d.address === sal.address)), hay = new Set(list.map((d) => d.address.toLowerCase()));
    return super.firmarPolitica({ ...politica, destinations: { mode: "only", list } }, extra, suyas.filter((x) => hay.has(x.v.toLowerCase())), enlace);
  }

  /** NEAR leaves some minutes between two changes of rules: nobody waits here for them. */
  async esperarTurno(hasta = null) {
    const falta = Date.parse(hasta ?? (await this.politicaActual()).cooldowns?.policy_change_available_at ?? "") - Date.now();
    if (falta > 0) throw new Aviso(`NEAR leaves some minutes between two changes of your agent's rules. Try again in ${Math.ceil(falta / MINUTO)} min`);
    return false;
  }
}
