// Automatic defense with invisible vaults: every minute, for each protected loan, the watcher computes
// the plan and, when due, the agent pays from the confidential balance to the sealed address of the
// loan's vault and the keeper deploys it and repays in the same transaction.
//
// Private before, provable after:
//   - Protecting a loan leaves nothing on BNB Chain. Its vault's address depends on a secret seal
//     (sello.mjs), known only to this server and to the policy the owner signs.
//   - The public data (datos/defensa.json) does not say which loans are protected, nor how many.
//   - After a rescue the vault exists and its transaction reveals the seal. Then everything needed to
//     check it is published: seal, nonce, rules, transactions, NEAR's receipt of the payment and the
//     decision behind it, whose hash the payment carried (recibo.mjs, decision.mjs).
//   - With the invisible collateral on (garantia.mjs), the reserve can also hold ZEC, sold inside the
//     confidential balance only when a rescue needs it.
//   - Each loan can hold reserve vaults, sealed and signed together with the first. After a rescue the
//     loan moves to the next one, so the published vault and rules are spent: the next defense comes
//     from an address nobody knows, with rules that are not exactly the published ones.
//
// It starts in simulation mode: it computes and logs without paying. Going live is an explicit step
// («mode live»). In both modes the owner's signed policy rules: the Agent API, not this code, enforces
// the destinations, the per-payment limit and the daily budget.
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MaxUint256, formatEther, getAddress } from "ethers";
import { MONEDAS, monedaDeToken } from "./config.mjs";
import { Aviso, PASADO, conHolgura, describirError } from "./agente.mjs";
import { Alertas, alertasDe, resumen } from "./alertas.mjs";
import { escribirDecision } from "./decision.mjs";
import { Garantia, cuentaZec } from "./garantia.mjs";
import { RESTO_RESERVA, VAULTS_MINIMOS, anotarAbierto, guardarPedido, leerInvitados, pedidoPublico, pedidos } from "./invitados.mjs";
import { actualizarDeposito, archivoDePagina, completarDeposito, conPagina, guardarDepositos, leerDepositos, terminado, vistaDePagina } from "./depositos.mjs";
import { Mesa, guardarCuenta, leerCuentas, vaultsDeMesa } from "./mesa.mjs";
import { aAtomico, deAtomico, destinosDe, direccion } from "./politica.mjs";
import { cambiarNodo, carpetaPuerta, conPrisa, libroPuerta, redPropia, salidaPublica } from "./puerta.mjs";
import { estrategiaTexto, nuevoSello, reglasDeReserva } from "./sello.mjs";
import { publicarFicha } from "./identidad.mjs";
import { Guardia } from "./guardia.mjs";
import { AAD_AUDITOR, cifrarPanel, datosAuditor, datosPanel, leerAuditor, leerClavePanel } from "./panel.mjs";

const ENFRIAMIENTO_MS = 10 * 60_000;
/** After a rescue that failed with nothing on its way: the next pass, and twice as long each time. */
const REINTENTO_MS = 55_000;
/** How often the keeper's gas is checked, and below how many rescues' worth it warns. */
const GAS_CADA_MS = 60 * 60_000;
/** While gas is short, or a top-up is on its way, it looks again this often. */
const GAS_POCO_MS = 2 * 60_000;
const GAS_AVISO_RESCATES = 5;
/** Prefund: the vault is paid at a random moment between these two delays after it became the
 * loan's vault, so the payment says nothing about when a rescue will come. */
const ADELANTO_MIN_MS = 60 * 60_000;
const ADELANTO_MAX_MS = 24 * 3600_000;
/** A failed prefund is tried again this much later; it never holds back a rescue. */
const ADELANTO_REINTENTO_MS = 60 * 60_000;
/** The owner's panel asks NEAR Intents for the confidential balance at most this often. */
const SALDOS_CADA_MS = 5 * 60_000;
/** How long the next pass may wait, at the most, for a visitor of the desk who is being saved. */
const VISITA_MS = 150_000;
/** A receipt NEAR's log does not cover yet is asked for again on the next pass; after a failure, later. */
const RECIBO_REINTENTO_MS = 10 * 60_000;
/** Behind the door: failed reads in a row before another node is asked and what saves a loan stops
 * waiting for the mixnet, for how long, and how often the agent tries to get out without the door. */
const LECTURAS_FALLIDAS = 3;
const PRISA_MS = 10 * 60_000;
/** What a rescue takes beyond the plan at the trigger: prices don't stop there. */
const PROXIMO_DE_MAS = 1.3;
/** Dollars kept on top while guests can launch rescues, which are paid with dollars only. */
const PARA_INVITADOS = 2;
/** After a sale to have the next rescue ready that didn't happen, how long until another try. */
const REPONER_REINTENTO_MS = 60 * 60_000;
/** A loan nobody has read for this long is not being watched. */
const CIEGA_MS = 3 * 60_000;
const RED_CADA_MS = 60 * 60_000;
/** A NEAR Intents operation id, before it becomes part of a file's name. */
const OPERACION = /^[A-Za-z0-9_-]{4,100}$/;
/** Reserve vaults that one signature adds, at most: the phone recomputes each of them. */
const VAULTS_POR_FIRMA = 40;

/**
 * How much to set aside in the vault ahead of time, in the loan token's units. Unless the owner
 * fixed it: what a defense right at the trigger would repay, R = D × (1 − target / trigger), plus a
 * random 20 to 50 % so the amount does not repeat, at most what a partial repayment may take on
 * Lista (the debt must stay above the minimum loan), rounded down to cents.
 */
export function cantidadAdelanto(p, { cantidad = null } = {}, azar = 0.5, decimales = 18) {
  const deuda = BigInt(p.deuda_raw);
  const minimo = BigInt(p.prestamo_minimo_raw ?? 0);
  const centimo = 10n ** BigInt(Math.max(0, decimales - 2));
  if (cantidad) return aAtomico(cantidad, decimales);
  const disparo = Number(p.disparo_pct);
  const objetivo = Number(p.objetivo_pct);
  if (!(disparo > 0) || !(objetivo > 0) || objetivo >= disparo) return 0n;
  const base = (deuda * BigInt(Math.round((1 - objetivo / disparo) * 1e6))) / 1_000_000n;
  let x = (base * BigInt(Math.round((1.2 + 0.3 * azar) * 1000))) / 1000n;
  const tope = deuda > minimo + 2n ? deuda - minimo - 2n : 0n;
  if (x > tope) x = tope;
  return (x / centimo) * centimo;
}
const VERSION = "0.31.0";

/** What a debt may grow by until its payment gets there, at most: 0.002 %, ten minutes at 100 % a year. */
export const crece = (deuda, decimales) => deuda / 50_000n + 10n ** BigInt(Math.max(0, decimales - 6));

/**
 * What the next rescue of a loan may take, in the loan's currency: what brings it back from its trigger to its
 * target, R = D × (1 − target / trigger), and some more. If that left less than Lista's minimum loan, the whole
 * debt is paid back (plan.rs), so that is what it takes. From the plan that the last pass left (`e.plan`); null if
 * there is none.
 */
export function proximoRescate(plan) {
  const [d, disparo, objetivo, margen] = [plan?.deuda, plan?.disparo, plan?.objetivo, plan?.margen ?? NaN].map(Number);
  if (!(d > 0) || !(disparo > 0) || !(objetivo > 0) || objetivo >= disparo) return null;
  const r = d * (1 - objetivo / disparo);
  if (r > margen) return d;
  return margen > 0 ? Math.min(r * PROXIMO_DE_MAS, margen) : r * PROXIMO_DE_MAS;
}

function guardar(ruta, valor, modo = 0o600) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: modo });
  renameSync(`${ruta}.tmp`, ruta);
}
const leer = (ruta, porDefecto) => (existsSync(ruta) ? JSON.parse(readFileSync(ruta, "utf8")) : porDefecto);
const corta = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const claveDe = (x) => `${x.mercado}:${x.prestatario.toLowerCase()}`;
const mismo = (x, mercado, prestatario) => x.mercado.toLowerCase() === String(mercado).toLowerCase() && x.prestatario.toLowerCase() === String(prestatario).toLowerCase();

export class Defensa {
  /** @param {{agente: import("./agente.mjs").Agente, keeper: import("./keeper.mjs").Keeper|null, datos: string, web?: string|null, ahora?: () => number}} o */
  constructor(o) {
    this.agente = o.agente;
    this.keeper = o.keeper;
    this.datos = o.datos;
    this.web = o.web ?? null;
    this.ahora = o.ahora ?? Date.now;
    this.azar = o.azar ?? (() => randomInt(0, 1_000_000) / 1_000_000);
    // the 24/7 market the forecast looks at off-hours (Hyperliquid's xyz perpetuals); "off" turns it off
    this.senal = o.senal ?? process.env.SHIELD_SENAL ?? "xyz";
    // the folder of the door every question leaves by, if this agent has no network of its own
    this.puerta = o.puerta ?? carpetaPuerta();
    this.mirarRed = o.mirarRed ?? redPropia;
    this.apurar = o.apurar ?? conPrisa;
    this.alertas = o.alertas ?? new Alertas({ datos: o.datos, ahora: this.ahora, decir: (t) => this.agente.decir(t) });
    this.garantia = o.garantia ?? new Garantia({ ag: this.agente, datos: o.datos, ahora: this.ahora, decir: (...l) => l.forEach((t) => this.agente.decir(t)) });
    // the desk that lends visitors real money to try it with, and stands behind their loans (mesa.mjs)
    this.mesa = o.mesa ?? new Mesa({ defensa: this, datos: o.datos, ahora: this.ahora });
    // the loans of whoever has an agent of their own in here (guardia.mjs). Each of them has a defense like this one,
    // and those have nobody else's
    this.gente = o.gente === undefined ? new Guardia({ defensa: this, datos: o.datos, ahora: this.ahora }) : o.gente;
  }

  ruta(n) {
    return join(this.datos, n);
  }

  prestamos() {
    return leer(this.ruta("prestamos.json"), []);
  }

  buscar(mercado, prestatario) {
    return this.prestamos().find((x) => mismo(x, mercado, prestatario)) ?? null;
  }

  /** Saves a loan in place of any existing one. The old one, with its seal, moves to
   * prestamos-anteriores.json: if money reached its address, the seal is needed to deploy the vault
   * and return the money to the owner. */
  guardarPrestamo(nuevo, { mismo: mismoPrestamo = false } = {}) {
    const lista = this.prestamos();
    const anterior = lista.find((x) => mismo(x, nuevo.mercado, nuevo.prestatario));
    if (anterior && anterior.sello !== nuevo.sello && !mismoPrestamo) this.retirar(anterior);
    guardar(this.ruta("prestamos.json"), [...lista.filter((x) => !mismo(x, nuevo.mercado, nuevo.prestatario)), nuevo]);
  }

  retirar(x) {
    const viejos = leer(this.ruta("prestamos-anteriores.json"), []);
    // a deployed vault keeps its last rescue, so the website can keep showing and verifying it
    const ultima = x.revelado ? leer(this.ruta("defensa-estado.json"), {})[claveDe(x)]?.ultima ?? null : null;
    viejos.push({ ...x, retirado: new Date(this.ahora()).toISOString(), ultima_retirada: ultima });
    guardar(this.ruta("prestamos-anteriores.json"), viejos);
  }

  modo() {
    return existsSync(this.ruta("modo")) ? readFileSync(this.ruta("modo"), "utf8").trim() : "simulacion";
  }

  /** The mode as shown to people: live or simulation. */
  modoEn() {
    return this.modo() === "real" ? "live" : "simulation";
  }

  ponerModo(m) {
    if (!["real", "simulacion"].includes(m)) throw new Aviso("mode: live or simulation");
    writeFileSync(this.ruta("modo"), `${m}\n`, { mode: 0o600 });
    return m;
  }

  /** Seals `n` vault addresses for a loan: the first with the owner's rules, the rest (reserve) with
   * rules moved toward an earlier defense. Nothing is written to BNB Chain. */
  async sellarVaults({ mercado, pr, du, base, n }) {
    const fabrica = this.keeper.fabricaDe?.(mercado) ?? this.keeper.contratos().fabrica;
    // Nothing about a new vault goes to BNB Chain or its RPC: not even a check for code at its
    // address, which would show the RPC the address while the watcher reads the loan. A 32-byte
    // random nonce makes a clash impossible in practice; the vaults this server already knows are
    // checked here instead.
    const conocidos = this.vaultsConocidos();
    const { publicas, selladas } = this.reglasDe(mercado, pr);
    const usadas = [...publicas, ...selladas];
    const out = [];
    for (let i = 0; i < n; i++) {
      // the owner's exact rules open a loan's defense, unless a rescue has already published them
      const reglas = i === 0 && base.exactas && !publicas.includes(estrategiaTexto(base)) ? base : reglasDeReserva(base, { usadas });
      const s = nuevoSello(reglas);
      usadas.push(s.texto);
      const vault = await this.keeper.direccionSellada({ mercado, prestatario: pr, dueno: du, sello: s.sello });
      if (conocidos.has(vault.toLowerCase())) throw new Error("a sealed address repeats one this server already used: not protecting");
      conocidos.add(vault.toLowerCase());
      out.push({ vault, fabrica, sello: s.sello, nonce: s.nonce, estrategia: s.texto, caida: reglas.caida, disparo: reglas.disparo, objetivo: reglas.objetivo });
    }
    return out;
  }

  /** The rules a loan has had, as the text that was sealed and in order: `publicas`, published by its
   * rescues, and `selladas`, those of the vaults that still wait. */
  reglasDe(mercado, prestatario) {
    const publicas = [], selladas = [];
    for (const x of [...leer(this.ruta("prestamos-anteriores.json"), []), ...this.prestamos()]) {
      if (!mismo(x, mercado, prestatario)) continue;
      for (const v of x.gastados ?? []) publicas.push(v.estrategia);
      (x.revelado ? publicas : selladas).push(x.estrategia);
      for (const v of x.reserva ?? []) selladas.push(v.estrategia);
    }
    return { publicas: publicas.filter(Boolean), selladas: selladas.filter(Boolean) };
  }

  /** Every vault address this server has sealed: current, reserve, spent and retired. */
  vaultsConocidos() {
    const todos = new Set();
    for (const x of [...this.prestamos(), ...leer(this.ruta("prestamos-anteriores.json"), [])]) {
      for (const v of [x, ...(x.reserva ?? []), ...(x.gastados ?? [])]) if (v?.vault) todos.add(String(v.vault).toLowerCase());
    }
    for (const x of leerCuentas(this.datos)) todos.add(x.vault.toLowerCase());
    return todos;
  }

  /**
   * Puts the vaults sealed here back in the signed policy, those that are not in it: after coming back
   * from the enclave, which left only its own. One owner signature per loan that misses any.
   */
  async autorizarVaults() {
    const { agent_id } = this.agente.agente();
    for (const x of this.prestamos()) {
      if (x.estado !== "armado" || !x.sello) continue;
      const permitidos = new Set(destinosDe((await this.agente.api.getPolicy(agent_id)).policy));
      const suyos = [...(x.revelado ? [] : [x]), ...(x.reserva ?? []).filter((v) => v.estado === "armado")];
      const faltan = suyos.filter((v) => !permitidos.has(v.vault.toLowerCase()));
      if (!faltan.length) {
        this.agente.decir(`${x.simbolo} of ${corta(x.prestatario)}: its ${suyos.length} sealed vault${suyos.length === 1 ? " is" : "s are"} in the signed rules.`);
        continue;
      }
      await this.agente.agregarDestinos({
        destinos: faltan.map((v) => v.vault),
        moneda: x.moneda ?? "usdt",
        propios: this.destinosPropios(),
        vaults: faltan.map((v) => Defensa.paraFirmar(x, v)),
        lineas: [`Defend the ${x.simbolo} loan of ${x.prestatario} from here again, with the invisible vaults already sealed for it:`, ...faltan.map((v) => `  ${v.vault}`)],
      });
      this.agente.decir(`Signed: ${faltan.length} vault${faltan.length === 1 ? "" : "s"} of ${x.simbolo} are in the rules again.`);
    }
  }

  /** Inside the enclave, the only destinations its policy keeps: the sealed vaults made here and not
   * spent. On a server, null: the policy keeps whatever it had. */
  destinosPropios() {
    if (!this.agente.tee) return null;
    return new Set([...this.prestamos().flatMap((x) => [...(x.revelado ? [] : [x.vault]), ...(x.reserva ?? []).map((v) => v.vault)]), ...vaultsDeMesa(this.datos)].filter(Boolean).map((v) => v.toLowerCase()));
  }

  /** What was set aside ahead of time in the loan's current vault, as recorded when it was paid
   * (the vault's balance is not asked to the RPC before a rescue). */
  static apartado(x, e, decimales) {
    const p = e.adelanto?.vault === x.vault ? e.adelanto.pagado : null;
    return p?.cantidad ? aAtomico(p.cantidad, decimales) : 0n;
  }

  /** What travels to the owner's page so the phone recomputes each new vault. */
  static paraFirmar(x, v) {
    return { v: v.vault, mercado: x.mercado, prestatario: x.prestatario, dueno: x.dueno, nonce: v.nonce, reglas: v.estrategia, fabrica: v.fabrica };
  }

  /** Protects a loan with invisible vaults: seals the addresses of its vault and of `vaults - 1` reserve
   * vaults, saves them, and the owner signs them all as destinations at once. Nothing appears on BNB
   * Chain until a rescue; after each rescue the loan moves to the next vault. */
  async proteger({ mercado, prestatario, dueno, caida = 10, disparo = 5, objetivo = 10, vaults = 3 }) {
    if (!(caida >= 0 && caida < 90) || !(disparo > 0) || !(objetivo > disparo)) throw new Aviso("invalid rules: drop 0-90, target > trigger > 0 (points below the LLTV)");
    if (!Number.isInteger(vaults) || vaults < 1 || vaults > 10) throw new Aviso("vaults: from 1 to 10 per loan");
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(mercado))) throw new Aviso(`invalid market: ${mercado}`);
    const pr = getAddress(direccion(prestatario));
    const du = getAddress(direccion(dueno ?? prestatario));
    const p = await this.agente.plan({ mercado, prestatario: pr, callado: true });
    const m = monedaDeToken(p.prestado.token);
    if (!m) throw new Aviso(`the loan is in ${p.prestado.simbolo}; the agent pays USDT or USDC`);
    if (p.broker) throw new Aviso("the market has a broker: only the broker can repay, so a vault cannot help");
    if (p.decision === "sin_deuda") throw new Aviso("that borrower has no debt in that market");
    const base = { caida: Number(caida), disparo: Number(disparo), objetivo: Number(objetivo) };
    const [primera, ...reserva] = await this.sellarVaults({ mercado, pr, du, base: { ...base, exactas: true }, n: vaults });
    const simbolo = `${p.colateral.simbolo}/${p.prestado.simbolo}`;
    const nuevo = {
      mercado, prestatario: pr, dueno: du, ...primera, base,
      reserva: reserva.map((v) => ({ ...v, estado: "pendiente" })), gastados: [],
      moneda: m.clave, simbolo,
      estado: "pendiente", desde: new Date(this.ahora()).toISOString(),
    };
    // saved before asking for the signature, so the seals are not lost if something breaks
    this.guardarPrestamo(nuevo);
    this.agente.decir(
      `Invisible vault for ${simbolo} of ${corta(pr)}: ${primera.vault}`,
      ...reserva.map((v, i) => `  reserve ${i + 1}: ${v.vault} (trigger ${v.disparo}, target ${v.objetivo}, drop ${v.caida} %)`),
      "  None exists on BNB Chain and, without their seals, nothing links them to the loan. Now the owner signs them as destinations.",
    );
    const r = await this.agente.agregarDestinos({
      destinos: [primera.vault, ...reserva.map((v) => v.vault)],
      moneda: m.clave,
      propios: this.destinosPropios(),
      vaults: [primera, ...reserva].map((v) => Defensa.paraFirmar(nuevo, v)),
      lineas: [
        `Protect the ${simbolo} loan of ${pr} with ${vaults === 1 ? "an invisible vault" : `${vaults} invisible vaults: one now and ${vaults - 1} in reserve, one for after each rescue`}:`,
        ...[primera, ...reserva].map((v) => `  ${v.vault}`),
        "None will exist on BNB Chain until a rescue, and without its secret seal nothing links it to the loan.",
      ],
    });
    nuevo.estado = "armado";
    nuevo.armado = new Date(this.ahora()).toISOString();
    nuevo.firma = r?.correlation_id ?? null;
    for (const v of nuevo.reserva) v.estado = "armado";
    this.guardarPrestamo(nuevo);
    this.agente.decir(
      `Protected: ${simbolo} of ${corta(pr)} · owner ${corta(du)} · ${vaults} sealed vault${vaults === 1 ? "" : "s"}`,
      `  Trigger ${p.lltv_pct - nuevo.disparo} % · target ${p.lltv_pct - nuevo.objetivo} % · forecast drop ${nuevo.caida} % off-hours · LTV now ${p.ltv_pct ?? "-"} %`,
      `  Recovery codes (keep them: with them a vault can be deployed and withdrawn from if the server is lost): «seal»`,
      `  Mode: ${this.modoEn()}${this.modo() === "simulacion" ? " (computes and logs, does not pay: «mode live» to pay)" : ""}`,
    );
    return nuevo;
  }

  /** Seals `vaults` more reserve vaults for a protected loan (one owner signature, which can also change
   * how many payments fit in an hour). If its current vault is already spent, the loan moves to the first
   * new one right away. */
  async resellar({ mercado, prestatario, vaults = 2, porHora = null }) {
    const x = this.buscar(mercado, prestatario);
    if (!x?.sello) throw new Aviso("that loan is not protected: «protect»");
    if (x.estado !== "armado") throw new Aviso("the owner has not signed it yet: run «protect» again");
    if (!Number.isInteger(vaults) || vaults < 1 || vaults > VAULTS_POR_FIRMA) throw new Aviso(`vaults: from 1 to ${VAULTS_POR_FIRMA}`);
    const base = x.base ?? { caida: x.caida, disparo: x.disparo, objetivo: x.objetivo };
    const nuevas = await this.sellarVaults({ mercado: x.mercado, pr: x.prestatario, du: x.dueno, base, n: vaults });
    x.reserva = [...(x.reserva ?? []), ...nuevas.map((v) => ({ ...v, estado: "pendiente" }))];
    this.guardarPrestamo(x, { mismo: true });
    await this.agente.agregarDestinos({
      destinos: nuevas.map((v) => v.vault),
      moneda: x.moneda,
      propios: this.destinosPropios(),
      vaults: nuevas.map((v) => Defensa.paraFirmar(x, v)),
      porHora,
      lineas: [`${vaults} more invisible vault${vaults === 1 ? "" : "s"} in reserve for the ${x.simbolo} loan of ${x.prestatario}, one for after each rescue:`, ...nuevas.map((v) => `  ${v.vault}`)],
    });
    for (const v of x.reserva) if (v.estado === "pendiente") v.estado = "armado";
    this.guardarPrestamo(x, { mismo: true });
    this.agente.decir(`Sealed and signed: ${vaults} reserve vault${vaults === 1 ? "" : "s"} for ${x.simbolo} (now ${x.reserva.length} in reserve).`);
    // a spent vault keeps its last rescue, so the website still shows it in full
    if (x.revelado) this.rotar(x, leer(this.ruta("defensa-estado.json"), {})[claveDe(x)]?.ultima ?? null);
    return x;
  }

  /** After a rescue: the spent vault (public now) moves to the loan's history and the next sealed
   * vault takes over, so the next defense comes from an address nobody knows. */
  rotar(x, ultima) {
    if (!x.revelado) return false;
    const i = (x.reserva ?? []).findIndex((v) => v.estado === "armado");
    if (i < 0) {
      this.agente.decir(`[${x.simbolo}] no sealed vault left in reserve: the next rescue uses the same, already public vault. «reseal» signs new ones.`);
      return false;
    }
    const [sig] = x.reserva.splice(i, 1);
    const gastado = { vault: x.vault, fabrica: x.fabrica, sello: x.sello, nonce: x.nonce, estrategia: x.estrategia, caida: x.caida, disparo: x.disparo, objetivo: x.objetivo, revelado: x.revelado, ultima };
    x.gastados = [...(x.gastados ?? []), gastado];
    Object.assign(x, { vault: sig.vault, fabrica: sig.fabrica, sello: sig.sello, nonce: sig.nonce, estrategia: sig.estrategia, caida: sig.caida, disparo: sig.disparo, objetivo: sig.objetivo, revelado: null });
    this.guardarPrestamo(x, { mismo: true });
    this.agente.decir(`[${x.simbolo}] the spent vault is public now; the loan moves to a new sealed vault (${x.reserva.filter((v) => v.estado === "armado").length} left in reserve).`);
    return true;
  }

  desproteger({ mercado, prestatario }) {
    const antes = this.prestamos();
    const fuera = antes.filter((x) => mismo(x, mercado, prestatario));
    for (const x of fuera) this.retirar(x);
    guardar(this.ruta("prestamos.json"), antes.filter((x) => !mismo(x, mercado, prestatario)));
    return fuera.length;
  }

  /** Pays whatever the sealed address is missing, then deploys and repays in one transaction. Returns
   * the record. `p` is the plan it follows; `que`, "rescue", "manual" with an amount the owner gave, or
   * "guest" from a guest's link, who follows it step by step (`alPaso`). `soloDolares`: for somebody else, so
   * it is paid whole and with the dollars at hand, or not at all. */
  rescate(x, o) {
    return this.aSuTurno(() => this.pagarRescate(x, o));
  }

  /** One rescue at a time, whoever's the loan is: the visitors' are looked at while a pass is going on. */
  aSuTurno(f) {
    const r = (this._turno ?? Promise.resolve()).then(f);
    this._turno = r.then(() => {}, () => {});
    return r;
  }

  /** `sinPagar`: this vault has never been sent anything, so there is no need to ask what it holds. `politica`: the rules, if
   * somebody is reading them already. */
  async pagarRescate(x, { repago, token, m, motivo, p, que = "rescue", todo = false, adelanto = null, soloDolares = que === "guest", alPaso = () => {}, sinPagar = false, politica = null }) {
    // a rescue is due: the first time the vault's balance is asked, and to the private RPC first
    const saldo = sinPagar ? 0n : await this.keeper.saldoEn(x.vault, token, { privado: true });
    // a debt grows while its payment travels: to be rid of all of it takes a little more than what was read. Without that
    // the vault would be a millionth short, and could only pay down to the least that Lista lends (seen on mainnet, 1 January)
    const entera = repago > 0n && repago >= BigInt(p.suya_raw ?? p.deuda_raw ?? repago + 1n), lleva = entera ? repago + crece(repago, m.decimales) : repago;
    let falta = lleva > saldo ? lleva - saldo : 0n;
    let corto = 0n;
    let luego = 0n;
    let pago = null;
    let decision = null;
    let venta = soloDolares ? null : await this.garantia.sinContar();
    const pagar = () => {
      // written before the payment is requested, which carries its hash
      decision = escribirDecision({ que, x, p, paga: falta, repago, habia: saldo, venta, simbolo: m.simbolo, ahora: this.ahora() });
      return this.agente.defender({ destino: x.vault, cantidad: deAtomico(falta, m.decimales), moneda: m.clave, motivo, decision, politica });
    };
    // what a smaller payment may take, so that the debt stays over Lista's minimum loan. An amount that the owner gave
    // is paid whole or not at all, and so is somebody else's
    const tope = BigInt(p.deuda_raw ?? 0) - BigInt(p.prestamo_minimo_raw ?? 0) - 2n - saldo;
    const menos = (e, codigo) => { const cabe = que !== "rescue" || e.codigo !== codigo ? 0n : e.cabe < tope ? e.cabe : tope; return cabe >= 10n ** BigInt(m.decimales) && cabe < falta ? cabe : null; };
    if (falta > 0n) {
      alPaso("paying");
      try {
        pago = await pagar().catch((e) => {
          // more than the owner's rules let out at once: what fits goes now, and the rest a minute later if it is still due
          const cabe = menos(e, PASADO);
          if (cabe === null) throw e;
          this.agente.decir(`This rescue takes ${deAtomico(falta, m.decimales)} ${m.simbolo}, more than your rules let out in one payment: ${deAtomico(cabe, m.decimales)} go now, and the rest in a minute if the loan still needs it. «change» sets another limit.`);
          luego = falta - cabe;
          falta = cabe;
          return pagar();
        }).catch(async (e) => {
          // the dollars don't reach: the invisible collateral is sold for it, if there is any (garantia.mjs)
          if (soloDolares || e.codigo !== "insufficient_balance" || !this.agente.garantia?.()) throw e;
          const r = await this.garantia.vender({ necesita: conHolgura(falta, m.decimales), m });
          // a sale that is still on its way is worth another pass, a minute from now: its money pays the whole rescue
          if (r.enCurso) throw Object.assign(new Error(`the ZEC for this rescue is still being sold (${r.motivo})`), { vendiendo: true });
          if (r.motivo) this.agente.decir(`WARNING: the invisible collateral could not be sold for this rescue: ${r.motivo}`);
          // it is told with the rescue only if it paid for all of it: otherwise it would say what there was in dollars
          venta = r.venta?.entera ? r.venta : null;
          return pagar();
        });
      } catch (e) {
        // the reserve holds less than that: what is left still takes the loan away from its limit, if it is worth a vault
        const cabe = soloDolares ? null : menos(e, "insufficient_balance");
        if (cabe === null) throw e;
        this.agente.decir(`WARNING: the reserve holds less than this rescue needs: paying ${deAtomico(cabe, m.decimales)} of ${deAtomico(falta, m.decimales)} ${m.simbolo}. Top it up: «deposit».`);
        corto = falta - cabe;
        falta = cabe;
        venta = null;
        pago = await pagar();
      }
      if (pago?.status !== "SUCCESS") throw Object.assign(new Error(`the payment ended in ${pago?.status ?? "?"}${pago?.failure_code ? ` (${pago.failure_code})` : ""}`), { pagoDudoso: pago?.status !== "FAILED" });
      this.garantia.contada(venta);
      const llegado = await this.keeper.esperarSaldoEn(x.vault, token, saldo + falta);
      if (llegado < saldo + falta) this.agente.decir(`WARNING: the sealed address holds ${deAtomico(llegado, m.decimales)} ${m.simbolo}, less than expected; the rescue uses what is there.`);
    }
    alPaso("paid");
    // money set aside ahead of time is all used: left in a spent, public vault it would show that
    // the loan is still defended (the contract still keeps the debt above Lista's minimum loan)
    const maximo = entera ? MaxUint256 : todo && saldo > repago ? saldo : repago;
    const d = await this.keeper.crearYDefender({ mercado: x.mercado, prestatario: x.prestatario, dueno: x.dueno, sello: x.sello, maximo });
    this.agente.decir(
      `Rescue: ${d.creada ? "vault deployed and " : ""}${deAtomico(d.repagado, m.decimales)} ${m.simbolo} repaid on ${p.casa ?? "Lista"} in one transaction · debt ${deAtomico(d.deudaAntes, m.decimales)} -> ${deAtomico(d.deudaDespues, m.decimales)}`,
      `  BSC transaction: https://bscscan.com/tx/${d.tx} · ${d.ruta === "private" ? "sent privately, straight to block builders" : "sent through the public mempool"}`,
    );
    let resto = 0n;
    if (!entera && maximo > repago) {
      resto = await this.keeper.saldoEn(x.vault, token);
      if (resto > 0n) this.agente.decir(`WARNING: ${deAtomico(resto, m.decimales)} ${m.simbolo} set aside is left in the vault (Lista's minimum loan capped the repayment). It is the owner's: they can take it back with the vault's withdraw from their wallet.`);
    }
    // the vault now exists and its seal is public
    if (!x.revelado) {
      x.revelado = { cuando: new Date(this.ahora()).toISOString(), tx: d.tx, bloque: d.bloque };
      // a visitor's loan, made with the desk's money, is kept apart from the owner's
      if (x.n === undefined) this.guardarPrestamo(x);
      else guardarCuenta(this.datos, x);
    }
    return {
      cuando: new Date(this.ahora()).toISOString(),
      moneda: m.simbolo,
      pagado: deAtomico(falta, m.decimales),
      repagado: deAtomico(d.repagado, m.decimales),
      deuda_antes: deAtomico(d.deudaAntes, m.decimales),
      deuda_despues: deAtomico(d.deudaDespues, m.decimales),
      tx_rescate: d.tx,
      envio: d.ruta ?? null,
      vault_creada: d.creada,
      tx_pago: pago?.details?.destination_tx_hash ?? null,
      op: pago?.correlation_id ?? null,
      decision: decision?.texto ?? null,
      venta: venta ? { op: venta.op, cuando: venta.hecha, vendido: deAtomico(venta.sale, 8), comprado: deAtomico(venta.entra, m.decimales) } : null,
      adelanto: adelanto ?? null,
      resto: resto > 0n ? deAtomico(resto, m.decimales) : null,
      corto: corto > 0n ? deAtomico(corto, m.decimales) : null,
      luego: luego > 0n ? deAtomico(luego, m.decimales) : null,
      que,
    };
  }

  /** Turns prefund on (optionally with a fixed amount) or off for a protected loan. */
  ponerAdelanto({ mercado, prestatario, activo = true, cantidad = null }) {
    const x = this.buscar(mercado, prestatario);
    if (!x) throw new Aviso("that loan is not protected: «protect»");
    if (cantidad !== null && !(Number(cantidad) > 0)) throw new Aviso("--amount must be a positive number");
    x.adelanto = activo ? { activo: true, cantidad: cantidad === null ? null : String(cantidad) } : null;
    this.guardarPrestamo(x, { mismo: true });
    return x;
  }

  /**
   * Prefund: pays the loan's sealed vault ahead of time, at a random moment, so that on the day of a
   * rescue only the keeper's transaction appears and no NEAR Intents payment lands seconds before
   * it. Only for loans with prefund on, and only while the vault is still invisible. It never throws:
   * a failure is retried an hour later, and never holds back a rescue.
   */
  async adelantar(x, e, p, modo) {
    if (!x.adelanto?.activo || x.revelado || !this.keeper) return;
    const m = monedaDeToken(p.prestado.token);
    if (!m) return;
    if (e.adelanto?.vault !== x.vault) {
      const espera = ADELANTO_MIN_MS + Math.floor(this.azar() * (ADELANTO_MAX_MS - ADELANTO_MIN_MS));
      e.adelanto = { vault: x.vault, cuando: new Date(this.ahora() + espera).toISOString() };
    }
    const a = e.adelanto;
    if (a.pagado || this.ahora() < Date.parse(a.cuando)) return;
    try {
      const objetivo = cantidadAdelanto(p, x.adelanto, this.azar(), m.decimales);
      if (objetivo < 10n ** BigInt(m.decimales)) {
        if (!a.nota) this.agente.decir(`[${x.simbolo}] prefund skipped: the loan is too close to Lista's minimum loan for a useful amount (at most ${deAtomico(objetivo, m.decimales)} ${m.simbolo} could be repaid in part).`);
        a.nota = "too close to Lista's minimum loan";
        a.cuando = new Date(this.ahora() + ADELANTO_REINTENTO_MS).toISOString();
        return;
      }
      // the vault's balance is not asked: the RPC would see the sealed address while the watcher
      // reads the loan. Only this server pays this vault, and what it paid is recorded below.
      const cantidad = deAtomico(objetivo, m.decimales);
      if (modo !== "real") {
        if (!a.simulado) this.agente.decir(`[${x.simbolo}] SIMULATION: would set aside ${cantidad} ${m.simbolo} in the invisible vault now, ahead of any rescue.`);
        a.simulado = new Date(this.ahora()).toISOString();
        return;
      }
      const motivo = `Prefund of ${x.simbolo}: ${cantidad} ${m.simbolo} set aside in the invisible vault, ahead of any rescue`;
      this.agente.decir(`[${x.simbolo}] ${motivo}`);
      const decision = escribirDecision({ que: "prefund", x, p, paga: objetivo, simbolo: m.simbolo, ahora: this.ahora() });
      const pago = await this.agente.defender({ destino: x.vault, cantidad, moneda: m.clave, motivo, decision });
      if (pago?.status !== "SUCCESS") throw new Error(`the payment ended in ${pago?.status ?? "?"}${pago?.failure_code ? ` (${pago.failure_code})` : ""}`);
      a.pagado = { cuando: new Date(this.ahora()).toISOString(), cantidad, moneda: m.simbolo, op: pago?.correlation_id ?? null, tx: pago?.details?.destination_tx_hash ?? null, decision: decision.texto };
      a.error = null;
      this._saldos = null;
    } catch (err) {
      a.error = describirError(err);
      a.cuando = new Date(this.ahora() + ADELANTO_REINTENTO_MS).toISOString();
      this.agente.decir(`[${x.simbolo}] prefund failed, trying again in an hour: ${a.error}`);
    }
  }

  /**
   * Behind the door, after three reads in a row that fail: another node, since it is a public one, and
   * for ten minutes the socket for hurries, where what saves a loan goes straight. A mixnet that opens
   * connections but takes too long would leave the loan with nobody watching.
   */
  lecturaFallida() {
    this._sinLeer = (this._sinLeer ?? 0) + 1;
    if (!this.puerta || this._sinLeer < LECTURAS_FALLIDAS) return;
    this._sinLeer = 0;
    const nodo = cambiarNodo(this.datos);
    process.env.BSC_RPC_URL = nodo;
    this.keeper?.usarNodo?.(nodo);
    this._prisa = this.ahora() + PRISA_MS;
    this.apurar(true);
    this.agente.decir(`Three reads in a row have failed: for ten minutes, what saves the loan goes straight if the door allows it, and the public account says so. From now on it asks another BNB Chain node (${new URL(nodo).host}).`);
  }

  /** Before each pass: once the ten minutes are over, everything goes back through the mixnet. The first
   * read that fails then is enough to leave it again. */
  mirarPrisa() {
    if (!this._prisa || this.ahora() < this._prisa) return;
    this._prisa = null;
    this._sinLeer = LECTURAS_FALLIDAS - 1;
    this.apurar(false);
    this.agente.decir("Ten minutes gone: everything goes through the mixnet again.");
  }

  /** Manual rescue of a protected loan: the plan's amount if a defense is due, or the amount given. */
  async rescatar({ mercado, prestatario, cantidad }) {
    const x = this.buscar(mercado, prestatario);
    if (!x) throw new Aviso("that loan is not protected: «protect»");
    if (x.estado !== "armado") throw new Aviso("the owner has not signed yet: run «protect» again");
    const p = await this.agente.plan({ mercado: x.mercado, prestatario: x.prestatario, caida: x.caida, soloCerrada: true, disparo: x.disparo, objetivo: x.objetivo, senal: this.senal, callado: true });
    const m = monedaDeToken(p.prestado.token);
    if (!m) throw new Aviso(`the loan is in ${p.prestado.simbolo}; the agent pays USDT or USDC`);
    let repago;
    if (cantidad) {
      repago = aAtomico(cantidad, m.decimales);
      const deuda = BigInt(p.deuda_raw);
      const minimo = BigInt(p.prestamo_minimo_raw ?? 0);
      if (repago < deuda && deuda - repago < minimo + 2n) {
        // the cap, rounded down to cents so it reads well
        const centimo = 10n ** BigInt(Math.max(0, m.decimales - 2));
        const tope = deuda > minimo + 2n ? ((deuda - minimo - 2n) / centimo) * centimo : 0n;
        throw new Aviso(`repaying ${cantidad} would leave the debt below Lista's minimum loan: at most ${deAtomico(tope, m.decimales)} ${m.simbolo}, or the whole debt (${deAtomico(deuda, m.decimales)})`);
      }
    } else if (p.decision === "defender") {
      repago = BigInt(p.repago_raw);
    } else {
      throw new Aviso(`no defense is due now (${p.decision}): give --amount for a manual rescue`);
    }
    if (repago <= 0n) throw new Aviso("nothing to repay");
    const motivo = `Manual rescue of ${x.simbolo}: repay ${deAtomico(repago, m.decimales)} ${m.simbolo} (LTV ${p.ltv_pct ?? "-"} %)`;
    this.agente.decir(motivo);
    const estado = leer(this.ruta("defensa-estado.json"), {});
    const e = (estado[claveDe(x)] ??= {});
    const adelanto = e.adelanto?.vault === x.vault && e.adelanto.pagado && !e.adelanto.pagado.ya_estaba ? e.adelanto.pagado : null;
    e.ultima = await this.rescate(x, { repago, token: p.prestado.token, m, motivo, p, que: cantidad ? "manual" : "rescue", todo: !cantidad, adelanto });
    e.enfriamiento = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
    this.rotar(x, e.ultima);
    guardar(this.ruta("defensa-estado.json"), estado);
    // from the terminal the website folder is out of reach by design; the service publishes it
    this.publicar(estado, this.modo(), { desdeCli: true });
    return e.ultima;
  }

  /**
   * Once an hour, or every two minutes while gas is short: lets a prepared new keeper take over once
   * it has gas, and warns (once an hour) when the keeper has gas for only a few rescues left.
   * Recorded in keeper-gas.json. It never throws.
   */
  async revisarGas() {
    if (!this.keeper?.costeRescate || this.keeper.existe?.() === false) return null;
    const t = this.ahora();
    if (this._gas && t - this._gas < (this._gasPoco ? GAS_POCO_MS : GAS_CADA_MS)) return null;
    this._gas = t;
    try {
      const p = await this.keeper.promover();
      if (p?.nueva && !p.esperando) this.agente.decir(`Keeper: the new keeper ${p.nueva} has gas and takes over now.${p.anterior ? ` The old one (${p.anterior}) is kept: «keeper retire --to <your wallet>» empties it.` : ""}`);
      const saldo = await this.keeper.saldo();
      const coste = await this.keeper.costeRescate();
      const rescates = coste > 0n ? Number(saldo / coste) : null;
      const g = { revisado: new Date(t).toISOString(), keeper: this.keeper.direccion(), saldo_bnb: formatEther(saldo), coste_rescate_bnb: formatEther(coste), rescates, siguiente: p?.esperando ? { keeper: p.nueva, saldo_bnb: formatEther(p.saldo) } : null };
      guardar(this.ruta("keeper-gas.json"), g);
      this._gasPoco = (rescates !== null && rescates < GAS_AVISO_RESCATES) || Boolean(p?.esperando);
      if (rescates !== null && rescates < GAS_AVISO_RESCATES && !(this._gasAviso && t - this._gasAviso < GAS_CADA_MS)) {
        this._gasAviso = t;
        this.agente.decir(`WARNING: the keeper has ${g.saldo_bnb} BNB, gas for about ${rescates} rescue${rescates === 1 ? "" : "s"}. Top it up from another network: «keeper fund --chain base --amount 2 --refund <your Base address>».`);
      }
      return g;
    } catch (err) {
      this.agente.decir(`Keeper gas check failed: ${describirError(err)}`);
      return null;
    }
  }

  /** One pass over every loan. It never throws: each failure is recorded in its loan's state. */
  async ciclo() {
    this.mirarPrisa();
    await this.revisarGas();
    const estado = leer(this.ruta("defensa-estado.json"), {});
    const modo = this.modo();
    for (const x of this.prestamos()) {
      const e = (estado[claveDe(x)] ??= {});
      e.revisado = new Date(this.ahora()).toISOString();
      if (x.estado !== "armado" || !x.sello) {
        e.error = x.sello ? null : "no seal: protect it again with «protect»";
        continue; // awaiting the owner's signature: nothing is paid
      }
      // only a failure once a rescue has begun makes the next try wait
      let enJuego = false;
      let p = null;
      try {
        p = await this.agente.plan({ mercado: x.mercado, prestatario: x.prestatario, caida: x.caida, soloCerrada: true, disparo: x.disparo, objetivo: x.objetivo, senal: this.senal, callado: true });
        e.plan = { abierta: p.accion_abierta, fuera_de_horario: p.fuera_de_horario ?? null, ltv: p.ltv_pct, ltv_previsto: p.ltv_previsto_pct, caida: p.caida_pct, disparo: p.disparo_pct, objetivo: p.objetivo_pct, decision: p.decision, repago: p.repago, bloque: p.bloque, lltv: p.lltv_pct ?? null, deuda: p.deuda ?? null, colateral: p.colateral?.cantidad ?? null, precio: p.precio ?? null, minimo: p.prestamo_minimo_raw ? deAtomico(BigInt(p.prestamo_minimo_raw), 18) : null, margen: Defensa.margen(p), moneda: p.prestado?.simbolo ?? null, senal: p.senal ? { mercado: p.senal.mercado, precio: p.senal.precio_usd, diferencia: p.senal.diferencia_pct, usada: Boolean(p.senal.usada) } : null };
        e.error = null;
        e.leido = new Date(this.ahora()).toISOString();
        this._sinLeer = 0;
        if (p.decision !== "defender") {
          delete e.fallos;
          await this.adelantar(x, e, p, modo);
          continue;
        }
        if (e.enfriamiento && this.ahora() < Date.parse(e.enfriamiento)) {
          this.agente.decir(`[${x.simbolo}] a defense is due, but there was one recently: waiting until ${e.enfriamiento}`);
          continue;
        }
        const m = monedaDeToken(p.prestado.token);
        if (!m) throw new Error(`the loan is in ${p.prestado.simbolo}; the agent pays USDT or USDC`);
        const repago = BigInt(p.repago_raw);
        const desde24 = p.senal?.usada ? `, from the 24/7 price of ${p.senal.mercado}, ${Math.abs(p.senal.diferencia_pct)}% below Lista` : "";
        const motivo = `Forecast LTV ${p.ltv_previsto_pct}% (drop ${p.caida_pct}%${desde24}, ${p.accion_abierta === false ? "stock switched off on Lista" : p.fuera_de_horario ? "New York closed" : "New York open"}) above the ${p.disparo_pct}% trigger: repay ${p.repago} to get back to ${p.objetivo_pct}%`;
        if (modo !== "real") {
          // a simulation only logs, once every few minutes: it must not hold back a real rescue
          // when the mode changes to live, so it keeps its own pause
          if (e.silencio && this.ahora() < Date.parse(e.silencio)) continue;
          // what was set aside, as recorded: a simulation never asks the RPC about the sealed vault
          const saldo = Defensa.apartado(x, e, m.decimales);
          const falta = repago > saldo ? repago - saldo : 0n;
          this.agente.decir(`[${x.simbolo}] SIMULATION: would pay ${deAtomico(falta, m.decimales)} ${m.simbolo} to the invisible vault, then deploy it and repay in one transaction. ${motivo}`);
          e.simulada = { cuando: e.revisado, pagaria: deAtomico(falta, m.decimales), moneda: m.simbolo, motivo };
          e.silencio = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
          continue;
        }
        this.agente.decir(`[${x.simbolo}] RESCUE: ${motivo}`);
        const adelanto = e.adelanto?.vault === x.vault && e.adelanto.pagado && !e.adelanto.pagado.ya_estaba ? e.adelanto.pagado : null;
        enJuego = true;
        e.ultima = await this.rescate(x, { repago, token: p.prestado.token, m, motivo, p, todo: true, adelanto });
        this._saldos = null;
        // the rest of one that didn't fit in a payment doesn't wait as another rescue would
        e.enfriamiento = new Date(this.ahora() + (e.ultima.luego ? REINTENTO_MS : ENFRIAMIENTO_MS)).toISOString();
        delete e.fallos;
        this.rotar(x, e.ultima);
      } catch (err) {
        e.error = describirError(err);
        // a payment that may be on its way has to be given time, or it would be paid twice. If nothing
        // is, or the money is already in the vault, the next pass tries again, and each new failure
        // waits twice as long; while its ZEC is being sold, every pass looks. A read that failed holds nothing back
        if (enJuego) {
          e.fallos = (e.fallos ?? 0) + 1;
          e.enfriamiento = new Date(this.ahora() + (err.pagoDudoso ? ENFRIAMIENTO_MS : err.vendiendo ? REINTENTO_MS : Math.min(ENFRIAMIENTO_MS, REINTENTO_MS * 2 ** (e.fallos - 1)))).toISOString();
        } else if (p === null) this.lecturaFallida();
        this.agente.decir(`[${x.simbolo}] ERROR: ${e.error}`);
      }
    }
    guardar(this.ruta("defensa-estado.json"), estado);
    this.publicar(estado, modo);
    await this.publicarPanel(estado, modo);
    this.publicarDirecto(estado);
    await this.reponer(estado, modo);
    return estado;
  }

  /**
   * The confidential balance, asked for at most every five minutes: what the panel, the alerts, the guests' button and
   * the next rescue's dollars go by. `disponible`, the dollars; `zec`, the invisible collateral, if it is on.
   */
  async leerSaldos({ yaMismo = false } = {}) {
    // an order of the owner's may have moved it since
    const viejo = this.ruta("saldos.viejo");
    if (!yaMismo && this._saldos && this.ahora() - this._saldos.t < SALDOS_CADA_MS && !existsSync(viejo)) return this._saldos;
    rmSync(viejo, { force: true });
    let s;
    try {
      const b = this.agente.balance ? await this.agente.balance() : { dolares: await this.agente.saldo({ callado: true }), otros: [] };
      let zec = null;
      if (this.agente.garantia?.()) {
        const precio = b.zec.raw > 0n ? await this.garantia.precio(b).catch(() => this._saldos?.zec?.precio ?? null) : null;
        zec = { cantidad: deAtomico(b.zec.raw, 8), precio, valor: (Number(b.zec.raw) / 1e8) * (precio ?? 0), cuenta: cuentaZec(b.zec.raw, precio) };
      }
      s = { t: this.ahora(), disponible: b.dolares, zec, otros: (b.otros ?? []).filter((o) => o.raro).map((o) => o.simbolo ?? o.asset), error: null };
    } catch (err) {
      s = { ...this._saldos, t: this.ahora(), disponible: this._saldos?.disponible ?? null, error: describirError(err) };
    }
    // what runs next to the passes may forget it in between (a top-up that lands): whoever asked keeps its copy
    this._saldos = s;
    // for the console, which asks the enclave and not NEAR (resumen.mjs)
    guardar(this.ruta("saldos.json"), s);
    return s;
  }

  /** Whether some link of the owner's, or the button for everyone, can launch rescues now. */
  hayInvitados() {
    return leerInvitados(this.datos).some((i) => !i.quitado && this.ahora() < Date.parse(i.hasta));
  }

  /**
   * With the invisible collateral on, in a quiet pass: if the dollars at hand would not pay the next rescue, it sells
   * the ZEC that it takes to have them ready, so the rescue itself never has to wait for a sale. Never while one is
   * due or has just failed. It never throws.
   */
  async reponer(estado, modo) {
    try {
      if (modo !== "real" || !this.agente.garantia?.() || this.ahora() < (this._reponer ?? 0)) return null;
      const pide = {};
      for (const x of this.prestamos()) {
        const e = estado[claveDe(x)];
        if (x.estado !== "armado" || !x.sello || !e?.plan) continue;
        if (e.plan.decision === "defender" || e.fallos || e.error) return null;
        const clave = String(e.plan.moneda).toLowerCase();
        if (MONEDAS[clave]) pide[clave] = (pide[clave] ?? 0) + (proximoRescate(e.plan) ?? 0);
      }
      const abierto = this.hayInvitados();
      const s = await this.leerSaldos();
      if (s.error || !(s.zec?.valor >= 1)) return null;
      for (const [clave, r] of Object.entries(pide)) {
        const hay = Number(s.disponible[clave]);
        if (!(r > 0) || hay >= r + (abierto ? PARA_INVITADOS / 4 : 0)) continue;
        const necesita = r * 1.1 + (abierto ? PARA_INVITADOS : 0);
        // what is left of today's budget has to be enough for a rescue after this
        const dia = (await this.agente.politicaActual())?.usage?.budget?.daily;
        if (dia?.remaining_usd != null && Number(dia.remaining_usd) - (necesita - hay) < r) {
          this._reponer = this.ahora() + REPONER_REINTENTO_MS;
          this.agente.decir("The next rescue isn't in dollars yet, and today's budget is kept for it: ZEC will be sold then, or tomorrow.");
          return null;
        }
        const v = await this.garantia.vender({ necesita: aAtomico(necesita.toFixed(4), MONEDAS[clave].decimales), m: MONEDAS[clave], para: "refill" });
        this._saldos = null;
        if (v.motivo) {
          this._reponer = this.ahora() + (v.enCurso ? 2 * 60_000 : REPONER_REINTENTO_MS);
          this.agente.decir(`The next rescue isn't in dollars yet: no ZEC could be sold for it now (${v.motivo}). A rescue would still sell it on the spot.`);
        }
        return v;
      }
    } catch (err) {
      this._reponer = this.ahora() + REPONER_REINTENTO_MS;
      this.agente.decir(`Invisible collateral: ${describirError(err)}`);
    }
    return null;
  }

  /** How much of the debt can go before it reaches Lista's minimum loan, in units; null if unknown. */
  static margen(p) {
    const m = monedaDeToken(p.prestado?.token);
    return m && p.deuda_raw ? deAtomico(BigInt(p.deuda_raw) - BigInt(p.prestamo_minimo_raw ?? 0), m.decimales) : null;
  }

  /**
   * Whether this loan can take a guest's rescue of `cantidad` (invitados.mjs) after its latest pass, `e`.
   * Never in simulation, with a defense due or with money set aside in the vault. And never with the
   * last sealed vaults or the last of the reserve: those are for the loan. A guest's is paid with dollars; the
   * invisible collateral counts for what the loan keeps, as long as its next rescue stays in dollars.
   */
  admiteInvitado(x, e, cantidad, saldos = this._saldos) {
    if (!x?.sello || x.estado !== "armado" || x.revelado || this.modo() !== "real") return false;
    if (!e?.plan || e.error || e.plan.decision === "defender" || (e.adelanto?.pagado && e.adelanto.vault === x.vault)) return false;
    if ((x.reserva ?? []).filter((v) => v.estado === "armado").length < VAULTS_MINIMOS) return false;
    if (!(Number(e.plan.margen) > Number(cantidad) + 0.01)) return false;
    const queda = saldos?.disponible?.[String(e.plan.moneda).toLowerCase()];
    const guardado = saldos?.zec?.cuenta ?? 0;
    const resto = guardado > 0 ? Math.max(RESTO_RESERVA - guardado, Math.min(RESTO_RESERVA, proximoRescate(e.plan) ?? RESTO_RESERVA)) : RESTO_RESERVA;
    return queda === undefined || Number(queda) - Number(cantidad) >= resto;
  }

  /** What the enclave's server needs to answer a guest, and the order everyone can follow on the website. */
  publicarDirecto(estado) {
    const abiertos = leerInvitados(this.datos).filter((i) => !i.quitado && this.ahora() < Date.parse(i.hasta));
    const orden = pedidos(this.datos).at(-1) ?? null;
    if (!abiertos.length && !orden) return;
    anotarAbierto(this.datos, abiertos.some((i) => {
      const x = this.buscar(i.mercado, i.prestatario);
      return x && this.admiteInvitado(x, estado[claveDe(x)], i.cantidad);
    }), this.ahora());
    if (this.web && orden) guardar(join(this.web, "live.json"), { v: 1, run: pedidoPublico(orden) }, 0o640);
  }

  /**
   * Takes a guest's order, if there is one: the same rescue as the owner's by hand, with the guest's
   * amount. It runs here, between two passes, so it never meets another rescue. It never throws. Returns
   * whether it did something, and then the next pass comes at once.
   */
  async atenderInvitado() {
    const orden = pedidos(this.datos).find((y) => y.estado === "asked");
    if (!orden) return false;
    const estado = leer(this.ruta("defensa-estado.json"), {});
    const anotar = (paso, mas = {}) => {
      const t = new Date(this.ahora()).toISOString();
      Object.assign(orden, mas, { estado: paso, movido: t, pasos: { ...orden.pasos, [paso]: t } });
      guardarPedido(this.datos, orden);
      this.publicarDirecto(estado);
    };
    let pagando = false;
    try {
      anotar("reading");
      const x = this.buscar(orden.mercado, orden.prestatario);
      const e = x && (estado[claveDe(x)] ??= {});
      if (!x?.sello) throw new Aviso("that loan is no longer protected");
      // somebody is watching: a read that does not come back is asked for again there and then
      const p = await this.agente.plan({ mercado: x.mercado, prestatario: x.prestatario, caida: x.caida, soloCerrada: true, disparo: x.disparo, objetivo: x.objetivo, senal: this.senal, callado: true, lecturas: 3 });
      const m = monedaDeToken(p.prestado.token);
      const ahora = { ...e, error: null, plan: { decision: p.decision, margen: Defensa.margen(p), moneda: m?.simbolo, deuda: p.deuda, disparo: p.disparo_pct, objetivo: p.objetivo_pct } };
      const [saldos, politica] = await Promise.all([this.leerSaldos({ yaMismo: true }), this.agente.politicaActual()]);
      if (saldos.error) throw new Aviso("not now: NEAR doesn't say what the reserve has");
      if (!m || !this.admiteInvitado(x, ahora, orden.cantidad, saldos)) throw new Aviso("not now: the loan, its vaults or its reserve come first");
      // half of what the owner lets the agent spend in a day is kept for the defense
      const dia = politica?.usage?.budget?.daily;
      if (dia?.limit_usd && dia.remaining_usd != null && Number(dia.remaining_usd) - Number(orden.cantidad) < Number(dia.limit_usd) / 2) throw new Aviso("not now: the rest of today's budget is for the defense");
      orden.moneda = m.simbolo;
      const motivo = `Guest's rescue of ${x.simbolo}, from «${orden.nombre}»: repay ${orden.cantidad} ${m.simbolo} (LTV ${p.ltv_pct ?? "-"} %)`;
      this.agente.decir(motivo);
      const u = await this.rescate(x, {
        repago: aAtomico(orden.cantidad, m.decimales), token: p.prestado.token, m, motivo, p, que: "guest",
        alPaso: (paso) => {
          pagando = true;
          anotar(paso);
        },
      });
      const vault = x.vault;
      e.ultima = u;
      this.rotar(x, u);
      guardar(this.ruta("defensa-estado.json"), estado);
      this.publicar(estado, this.modo());
      anotar("done", { vault, op: u.op, tx_pago: u.tx_pago, tx_rescate: u.tx_rescate, deuda_antes: u.deuda_antes, deuda_despues: u.deuda_despues, repagado: u.repagado, pagado: true });
    } catch (err) {
      // what may have been paid is in a vault of this loan: its next rescue uses it
      anotar("failed", { pagado: pagando && !(err instanceof Aviso) && err.pagoDudoso !== false, error: describirError(err) });
      this.agente.decir(`Guest's rescue from «${orden.nombre}» not done: ${orden.error}`);
    }
    return true;
  }

  /** At the start: an order that was running when the process stopped can't go on. */
  cerrarPerdidos() {
    for (const orden of pedidos(this.datos).filter((y) => !["asked", "done", "failed"].includes(y.estado))) {
      guardarPedido(this.datos, { ...orden, estado: "failed", pagado: orden.estado !== "reading", error: "the defense stopped halfway", movido: new Date(this.ahora()).toISOString() });
    }
  }

  /**
   * The owner's private panel: everything the service knows, encrypted with the key that only the
   * owner's link carries («panel»), written next to the public data. Without that key there is no
   * panel. It never throws.
   */
  async publicarPanel(estado, modo) {
    if (!this.web) return null;
    try {
      const clave = leerClavePanel(this.ruta("panel.key"));
      const auditor = this.accesoAuditor();
      if (!clave && !auditor) return null;
      const antes = this._saldos;
      const s = await this.leerSaldos();
      if (s !== antes && auditor && this.agente.politicaActual) {
        try {
          this._politica = await this.agente.politicaActual();
        } catch {
          // the auditor's view keeps the last policy it read
        }
      }
      const c = this.agente.credencial?.() ?? { tipo: "none" };
      // never the key itself: only what it is and until when it is valid
      const credencial = { tipo: c.tipo, huella: c.huella ?? null, emitida: c.emitida ?? null, caduca: c.caduca ?? (c.emitida ? new Date(Date.parse(c.emitida) + 90 * 24 * 3600_000).toISOString() : null) };
      const saldos = { consultado: new Date(s.t).toISOString(), disponible: s.disponible, zec: s.zec ?? null, otros: s.otros ?? [], error: s.error };
      if (auditor) {
        const vista = datosAuditor({ version: VERSION, modo, ahora: this.ahora(), prestamos: this.prestamos(), estado, saldos, politica: this._politica ?? null, credencial, acceso: auditor });
        guardar(join(this.web, "auditor.enc"), cifrarPanel(vista, auditor.clave, AAD_AUDITOR), 0o640);
      }
      if (!clave) return null;
      const datos = datosPanel({
        version: VERSION, modo, ahora: this.ahora(), prestamos: this.prestamos(), estado, saldos,
        gas: leer(this.ruta("keeper-gas.json"), null), credencial, depositos: leerDepositos(this.ruta("depositos.json")),
      });
      guardar(join(this.web, "panel.enc"), cifrarPanel(datos, clave), 0o640);
      return datos;
    } catch (err) {
      this.agente.decir(`WARNING: the owner's panel was not written (${describirError(err)}); the defense keeps running`);
      return null;
    }
  }

  /**
   * The auditor's access if it exists and has not expired. An expired or removed access also takes
   * its encrypted view off the website.
   */
  accesoAuditor() {
    let a = null;
    try {
      a = leerAuditor(this.ruta("auditor.json"));
    } catch (err) {
      this.agente.decir(`WARNING: auditor.json is not readable (${describirError(err)}); the auditor's view is off`);
    }
    if (a && a.caduca && Date.parse(a.caduca) <= this.ahora()) a = null;
    if (!a && this.web) {
      try {
        unlinkSync(join(this.web, "auditor.enc"));
        this.agente.decir("The auditor's view is off (no access, or it expired): its file was removed from the website.");
      } catch {
        // there was none
      }
    }
    return a;
  }

  /** Every NEAR Intents payment this server recorded: for rescues, set aside, and top-ups that landed. */
  pagos(estado) {
    const ops = new Set(leerDepositos(this.ruta("depositos.json")).filter((d) => d.estado === "SUCCESS" && OPERACION.test(d.op)).map((d) => d.op));
    const de = (u) => [u?.op, u?.adelanto?.op, u?.venta?.op];
    for (const x of [...this.prestamos(), ...leer(this.ruta("prestamos-anteriores.json"), [])]) {
      const e = estado[claveDe(x)];
      for (const op of [...de(e?.ultima), e?.adelanto?.pagado?.op, ...de(x.ultima_retirada), ...(x.gastados ?? []).flatMap((v) => de(v.ultima))]) {
        if (typeof op === "string" && OPERACION.test(op)) ops.add(op);
      }
    }
    for (const x of leerCuentas(this.datos)) if (typeof x.ultima?.op === "string" && OPERACION.test(x.ultima.op)) ops.add(x.ultima.op);
    return [...ops];
  }

  /**
   * Tells the owner's own devices what has just happened, or what needs them (alertas.mjs). An alert that no
   * device took waits for the next pass, half a day at most. It never throws.
   */
  async alertar() {
    const ruta = this.ruta("alertas-dichas.json");
    try {
      if (!this.alertas.aparatos().length) {
        // whoever turns them on later is not told what is old news by then
        if (existsSync(ruta)) unlinkSync(ruta);
        return;
      }
      const antes = leer(ruta, null);
      const t = this.ahora();
      const c = this.agente.credencial?.() ?? {};
      const [prestamos, estado] = [this.prestamos(), leer(this.ruta("defensa-estado.json"), {})];
      const { mensajes, visto } = alertasDe({
        prestamos, estado, saldos: this._saldos, gas: leer(this.ruta("keeper-gas.json"), null),
        credencial: { caduca: c.caduca ?? (c.emitida ? new Date(Date.parse(c.emitida) + 90 * 24 * 3600_000).toISOString() : null) },
        vivo: this.modo() === "real", ahora: t, visto: antes,
      });
      const cola = [...(antes?.pendientes ?? []).filter((m) => t - m.t < 12 * 3600_000), ...mensajes.map((m) => ({ ...m, t }))].slice(-10);
      // written before sending: a process cut halfway may lose an alert, but never repeats one every minute
      const pagos = [...(antes?.pagos ?? []), ...mensajes.filter((m) => m.publico).map(({ titulo, texto }) => ({ t, titulo, texto }))].slice(-20);
      guardar(ruta, { ...visto, pagos, pendientes: [] });
      const pendientes = [];
      for (const m of cola) if (!(await this.alertas.avisar(m))) pendientes.push(m);
      if (pendientes.length) guardar(ruta, { ...visto, pagos, pendientes });
      await this.alertas.cadaManana((desde) => resumen({ prestamos, estado, pagos, desde }));
    } catch (err) {
      this.agente.decir(`Alerts: ${describirError(err)}`);
    }
  }

  /** The file the agent's ID on BNB Chain leads to (identidad.mjs), signed again when its key changes. */
  renovarFicha() {
    try {
      if (publicarFicha({ datos: this.datos, web: this.web })) this.agente.decir("The agent's ID on BNB Chain leads to a file signed with its current key.");
    } catch (err) {
      this.agente.decir(`The agent's ID: ${describirError(err)}`);
    }
  }

  /** What goes next to the passes, one run at a time and never awaited: no rescue waits for it. */
  async alLado() {
    // the alerts take their own turn: a push service that is slow to answer holds nothing else back
    this._alertando ??= this.alertar().finally(() => { this._alertando = null; });
    if (this._alLado) return;
    this._alLado = true;
    try {
      this.renovarFicha();
      await this.recogerRecibos();
      await this.revisarDepositos();
    } finally {
      this._alLado = false;
    }
  }

  /**
   * Keeps NEAR's receipt of every payment in recibos/, checked against the live log: NEAR deletes a
   * receipt's terms after 90 days, and money set aside may wait longer than that. They stay private;
   * `publicar` shows a payment's receipt only once its rescue has made the vault public. It never throws.
   */
  async recogerRecibos(ops = null) {
    this._recibosTras ??= new Map();
    let nuevos = 0;
    try {
      for (const op of ops ?? this.pagos(leer(this.ruta("defensa-estado.json"), {}))) {
        const ruta = this.ruta(join("recibos", `${op}.json`));
        if (existsSync(ruta) || this.ahora() < (this._recibosTras.get(op) ?? 0)) continue;
        try {
          const r = await this.agente.recibo(op);
          if (r.estado === "PENDING") continue;
          mkdirSync(this.ruta("recibos"), { recursive: true, mode: 0o700 });
          guardar(ruta, r.estado === "PROVEN" ? r.prueba : { status: r.estado });
          completarDeposito(this.ruta("depositos.json"), op, r.detalles);
          nuevos += 1;
          this.agente.decir(r.estado === "PROVEN" ? `NEAR's receipt for ${op} checked against its log and kept.` : `NEAR has no receipt for ${op} (${r.estado}).`);
        } catch (err) {
          if (!this._recibosTras.has(op)) this.agente.decir(`NEAR's receipt for ${op} could not be read, trying again later: ${describirError(err)}`);
          this._recibosTras.set(op, this.ahora() + RECIBO_REINTENTO_MS);
        }
      }
    } catch (err) {
      this.agente.decir(`Receipts: ${describirError(err)}`);
    }
    return nuevos;
  }

  /**
   * Follows the reserve's top-ups until they land: asks NEAR about the ones on the way, keeps their
   * receipts, and writes the file each ZEC top-up's page reads (removed a week after it ends). Like the
   * receipts, next to the passes and never inside one. It never throws.
   */
  async revisarDepositos() {
    const ruta = this.ruta("depositos.json");
    try {
      for (const { id } of leerDepositos(ruta).filter((d) => !terminado(d))) {
        try {
          const op = leerDepositos(ruta).find((d) => d.id === id).op;
          const s = await this.agente.api.getStatus(op);
          // read again: the terminal may have added a top-up while NEAR answered
          const lista = leerDepositos(ruta);
          const d = lista.find((x) => x.id === id);
          if (!actualizarDeposito(d, s, this.ahora())) continue;
          guardarDepositos(ruta, lista);
          if (d.estado === "SUCCESS") {
            this.agente.decir(d.llega === d.moneda ? `Top-up: ${d.recibido ?? "the"} ${d.moneda} arrived and stays in ${d.moneda}, in the confidential reserve.` : `Top-up: ${d.recibido ?? "the"} ${d.moneda} arrived and ${d.abonado ?? "its value in"} ${d.llega} is in the confidential reserve.`);
            this._saldos = null;
          }
          else if (terminado(d)) this.agente.decir(`Top-up in ${d.moneda} ended without money in the reserve: ${d.estado}${d.fallo ? ` (${d.fallo})` : ""}.`);
        } catch (err) {
          if (!this._deposito) this.agente.decir(`A top-up could not be checked, trying again on each pass: ${describirError(err)}`);
          this._deposito = true;
        }
      }
      if (!this.web) return;
      for (const d of leerDepositos(ruta).filter((x) => x.red === "zec")) {
        const archivo = join(this.web, archivoDePagina(d));
        if (conPagina(d, this.ahora())) guardar(archivo, vistaDePagina(d, this.ahora()), 0o640);
        else if (existsSync(archivo)) unlinkSync(archivo);
      }
      this.publicarRecarga();
    } catch (err) {
      this.agente.decir(`Top-ups: ${describirError(err)}`);
    }
  }

  /**
   * The ZEC page's own example: a top-up the owner chose to show («deposit show»), with NEAR's receipt.
   * Nothing is published about any other.
   */
  publicarRecarga() {
    const d = leerDepositos(this.ruta("depositos.json")).filter((x) => x.publico && x.estado === "SUCCESS").at(-1);
    const archivo = join(this.web, "zec.json");
    if (!d) {
      if (existsSync(archivo)) unlinkSync(archivo);
      return;
    }
    const { receipt, witness, tiles } = leer(this.ruta(join("recibos", `${d.op}.json`)), {});
    guardar(archivo, { asset: d.moneda, received: d.recibido ?? null, credited: d.abonado ?? null, lands: d.llega, at: d.terminado, zcashTx: d.publico.tx ?? null, nearOperation: d.op, proof: receipt ? { receipt, witness, tiles } : null }, 0o640);
  }

  /**
   * Puts on the website the receipt of a published rescue's payment, with the decision whose hash it
   * carries, and returns the file's name; null while there is no receipt.
   */
  publicarRecibo(op, decision = null) {
    if (typeof op !== "string" || !OPERACION.test(op)) return null;
    const nombre = `recibo-${op}.json`;
    const ruta = join(this.web, nombre);
    try {
      const { receipt, witness, tiles } = leer(this.ruta(join("recibos", `${op}.json`)), {});
      if (!receipt) return null;
      const texto = JSON.stringify({ receipt, witness, tiles, decision: decision ?? null });
      if (!existsSync(ruta) || readFileSync(ruta, "utf8") !== texto) {
        writeFileSync(`${ruta}.tmp`, texto, { mode: 0o640 });
        renameSync(`${ruta}.tmp`, ruta);
      }
    } catch {
      // from the terminal the website's folder is out of reach: the service writes it on its next pass.
      // The rescue is published all the same
      return null;
    }
    return nombre;
  }

  /** One rescue, with all that is needed to check it: vault `v` of loan `x`, and what its rescue `u` did. `prueba` says
   * where NEAR's receipt of an operation is: published next to it, unless it is somebody else's (guardia.mjs). */
  entrada(x, v, u, prueba = (op, decision) => this.publicarRecibo(op, decision)) {
    const recibo = (...a) => (prueba ? prueba(...a) : null);
    return {
      pair: x.simbolo,
      market: x.mercado,
      borrower: x.prestatario,
      owner: x.dueno,
      vault: v.vault,
      factory: v.fabrica,
      seal: v.sello,
      nonce: v.nonce,
      strategy: v.estrategia,
      revealedAt: v.revelado.cuando,
      revealTx: v.revelado.tx,
      lastRescue: !u ? null : {
        at: u.cuando, asset: u.moneda ?? null, paid: u.pagado ?? null, repaid: u.repagado, debtBefore: u.deuda_antes, debtAfter: u.deuda_despues,
        rescueTx: u.tx_rescate ?? u.tx_defend ?? null, submission: u.envio ?? null, orderedBy: { guest: "guest", manual: "owner" }[u.que] ?? null,
        paymentTx: u.tx_pago, nearOperation: u.op ?? null, proof: recibo(u.op, u.decision),
        collateral: u.venta ? { asset: "ZEC", sold: u.venta.vendido, bought: u.venta.comprado, at: u.venta.cuando, nearOperation: u.venta.op, proof: recibo(u.venta.op) } : null,
        prefunded: u.adelanto ? { at: u.adelanto.cuando, amount: u.adelanto.cantidad, paymentTx: u.adelanto.tx ?? null, nearOperation: u.adelanto.op ?? null, proof: recibo(u.adelanto.op, u.adelanto.decision) } : null,
      },
    };
  }

  /** The public data: every rescue, with all that is needed to check it, and nothing else. It does not
   * say how many loans are protected, nor whether a rescued loan still is: an entry looks the same
   * with and without another sealed vault behind it. Never the reserve's balance, never keys. */
  publicar(estado, modo, { desdeCli = false } = {}) {
    if (!this.web) return;
    const lista = this.prestamos(), entrada = (...a) => this.entrada(...a);
    const actuales = lista.flatMap((x) => {
      const out = (x.gastados ?? []).map((v) => entrada(x, v, v.ultima));
      if (x.revelado) out.push(entrada(x, x, estado[claveDe(x)]?.ultima));
      return out;
    });
    // loans protected again keep their rescues on the website: their vaults stay deployed and verifiable
    const retirados = leer(this.ruta("prestamos-anteriores.json"), []).flatMap((x) => {
      const out = (x.gastados ?? []).map((v) => entrada(x, v, v.ultima));
      if (x.revelado) out.push(entrada(x, x, x.ultima_retirada));
      return out;
    });
    const vistos = new Set(actuales.map((y) => y.vault.toLowerCase()));
    const rescatados = [...retirados.filter((y) => !vistos.has(y.vault.toLowerCase()) && vistos.add(y.vault.toLowerCase())), ...actuales]
      .sort((a, b) => String(a.revealedAt).localeCompare(String(b.revealedAt)));
    const fabrica = this.keeper?.contratos?.().fabrica ?? lista.find((x) => x.fabrica)?.fabrica ?? null;
    // a pass that could not read its loans watched nobody: the time shown is the last that could
    const lecturas = lista.filter((x) => x.estado === "armado" && x.sello).map((x) => Date.parse(estado[claveDe(x)]?.leido ?? 0));
    const visto = lecturas.length ? Math.min(...lecturas) : this.ahora();
    const pasada = this.ahora() - visto > CIEGA_MS ? visto : this.ahora();
    try {
      // the visitors' loans go in a file of their own, the last hundred
      const pruebas = leerCuentas(this.datos).filter((x) => x.revelado).sort((a, b) => a.visita - b.visita).slice(-100).map((x) => ({ ...entrada(x, x, x.ultima), trial: x.visita }));
      if (pruebas.length) guardar(join(this.web, "trials.json"), { version: VERSION, generatedAt: new Date(pasada).toISOString(), factory: fabrica, loans: pruebas }, 0o640);
      guardar(join(this.web, "defensa.json"), { version: VERSION, generatedAt: new Date(pasada).toISOString(), mode: modo === "real" ? "live" : "simulation", ...(process.env.SHIELD_ENCLAVE ? { enclave: true } : {}), factory: fabrica, loans: rescatados }, 0o640);
    } catch (e) {
      if (desdeCli && e.code === "EACCES") this.agente.decir("The website shows this within a minute: the shield-defensa service publishes it on its next pass.");
      else this.agente.decir(`WARNING: cannot write ${this.web}/defensa.json (${e.code ?? e.message}); the defense keeps running`);
    }
  }

  /** The website, with what there is on disk now. */
  publicarAhora() {
    this.publicar(leer(this.ruta("defensa-estado.json"), {}), this.modo());
  }

  /**
   * Behind the door: tries to get out without it, at the start and every hour, and says so if it can.
   * It writes the door's public account for the website, which only changes with the day. It never throws.
   */
  async mirarSalida() {
    if (!this.puerta) return;
    try {
      if (!this._red || this.ahora() - this._red.t >= RED_CADA_MS) {
        const r = await this.mirarRed();
        if (r.propia !== this._red?.propia) {
          this.agente.decir(r.propia === false
            ? `No network of its own (the system says ${r.dijo}): everything leaves by the door, through the Nym mixnet.`
            : r.propia
              ? "WARNING: this process reaches the Internet without the door: something could go round the mixnet. Its container or service must have no network."
              : `Trying to get out without the door got no answer (${r.dijo}): it seems closed, but it is not the system that says so.`);
        }
        this._red = { ...r, t: this.ahora() };
      }
      if (!this.web) return;
      const s = salidaPublica(libroPuerta(this.puerta), { red: this._red, ahora: this.ahora() });
      const texto = s && JSON.stringify(s);
      if (!s || texto === this._salida) return;
      guardar(join(this.web, "salida.json"), s, 0o640);
      this._salida = texto;
    } catch (err) {
      this.agente.decir(`The door's account was not written (${describirError(err)}); the defense keeps running`);
    }
  }

  /** Everything that is looked at once a minute. It never throws. */
  async pasada() {
    await this.mirarSalida();
    try {
      await this.ciclo();
    } catch (err) {
      this.agente.decir(`ERROR in the pass: ${describirError(err)}`);
    }
    await this.mesa.revisarSitio();
    await this.gente?.vuelta();
    this.alLado();
  }

  async bucle({ cadaMs = 60_000, parar = () => false } = {}) {
    this.cerrarPerdidos();
    await this.mesa.retomar();
    this.agente.decir(`Shield automatic defense: ${this.prestamos().length} loans, ${this.modoEn()} mode, one pass every ${cadaMs / 1000} s`);
    while (!parar()) {
      const t0 = this.ahora();
      // through the mixnet a pass takes half a minute, and the visitors at the desk don't wait for it
      await this.mesa.mientras(this.pasada());
      const fin = Date.now() + Math.max(1000, cadaMs - (this.ahora() - t0));
      // a pass fills the mixnet for some twenty seconds, and whoever is about to see their loan saved would wait for all of
      // them. So the next one waits for the visitor, and for a while only: the owner's loan is looked at all the same
      while ((Date.now() < fin || (Date.now() < fin + VISITA_MS && this.mesa.apurado())) && !parar()) {
        const falta = fin - Date.now();
        await new Promise((r) => setTimeout(r, falta > 0 ? Math.min(1000, falta) : 700));
        if (this.gente?.hayPrisa()) await this.gente.vuelta();
        if (await this.atenderInvitado()) break;
        if ((await this.mesa.atender()) && !this.mesa.apurado()) break;
      }
    }
  }
}
