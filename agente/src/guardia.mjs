// The defense of the loans of whoever has an agent of their own (personas.mjs). It is the owner's defense with somebody
// else's money: the watcher says whether a loan needs help, that person's agent pays a sealed vault of theirs from their
// confidential balance, and the keeper sends the one transaction that pays the debt. Nobody's money ever helps another's.
//
// Everybody's loans are read in one question to the node, among the hundred that hide the owner's own, so it can't tell
// whose Shield is behind any of them. Only one that is close to its line gets the watcher's whole plan. The ones on Venus are
// read apart, among some of the last to borrow there, and the plan is worked out here (venus.mjs).
//
// Each person's rescues are written in their folder and told to nobody else: this log is Shield's owner's to read, and
// all it says is that somebody's loan was defended.
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { describirError } from "./agente.mjs";
import { monedaDeToken, rutas } from "./config.mjs";
import { AgenteDe, MERCADOS, aSolas, carpetaDe, guardar, leer, personas, vigilados } from "./gente.mjs";
import { iMoolah } from "./mesa.mjs";
import { deAtomico } from "./politica.mjs";
import { esVenus, leerCuentas, planDe } from "./venus.mjs";

const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;
/** The whole plan is asked for from this part of the line on: a fall of the price until the next look, the fall that is
 * assumed outside New York's hours and a vault's own step all fit in the rest. */
const CERCA = 0.8;
const PASO_DE_VAULT = 6;
/** After a rescue, or after a payment that may be on its way; and after a try that failed, twice as long each time. */
const ENFRIAMIENTO_MS = 10 * MINUTO;
const REINTENTO_MS = MINUTO;
/** The owner's loan is looked at again after this long at most, however many of everybody else's are waiting. */
const TURNO_MS = MINUTO;
/** What one person's loans may ask of the keeper in a day: its gas is Shield's. */
const RESCATES_DIA = 6;
/** If the contracts for Venus could not be put on the chain, how long until another try. */
const VENUS_CADA_MS = 30 * MINUTO;
/** Less than this in somebody's balance pays for nothing. */
const ALGO = 0.5;

export class Guardia {
  /** @param {{defensa: import("./defensa.mjs").Defensa, datos: string, ahora?: () => number}} o */
  constructor({ defensa, datos, ahora = Date.now }) {
    Object.assign(this, { defensa, datos, ahora });
    this.suyas = new Map();
  }

  /** Somebody's agent and defense, over their folder, with the owner's keeper. */
  de(h) {
    let x = this.suyas.get(h);
    if (!x) {
      const { agente, keeper, senal } = this.defensa, carpeta = carpetaDe(this.datos, h);
      const ag = new AgenteDe({ api: agente.api, datos: carpeta, shield: agente.shield, ejecutar: agente.ejecutar, cubierta: agente.cubierta, esperaMaxMs: 3 * MINUTO });
      this.suyas.set(h, (x = { h, carpeta, ag, d: new this.defensa.constructor({ agente: ag, keeper, datos: carpeta, web: null, ahora: this.ahora, senal, gente: null }) }));
    }
    return x;
  }

  /** How each loan was the last time, for their page: {mirado, prestamos: {market: {ltv, lltv, deuda, estado, error}}}. */
  anotar(h, mercado, mas) {
    const ruta = join(carpetaDe(this.datos, h), "guardia.json"), g = leer(ruta, { prestamos: {} });
    g.prestamos[mercado] = { ...g.prestamos[mercado], ...mas };
    guardar(ruta, g);
    return g.prestamos[mercado];
  }

  /** Somebody has just asked for a look at their loan. */
  hayPrisa() {
    const ya = join(this.datos, "guardia.ya");
    if (!existsSync(ya)) return false;
    try { unlinkSync(ya); } catch { /* the next look will do */ }
    return true;
  }

  /** The markets as Lista's contract takes them. They never change. */
  async mercados() {
    if (!this._mercados) {
      const l = MERCADOS.filter((a) => !a.venus), r = await this.defensa.mesa.leerVarias(l.map((a) => [this.defensa.keeper.moolah, iMoolah, "idToMarketParams", [a.mercado]]));
      if (r.some((x) => !x)) throw new Error("the node doesn't know Lista's markets");
      this._mercados = l.map((a, i) => ({ ...a, params: [...r[i]], lltv: r[i][4] }));
    }
    return this._mercados;
  }

  /** Whether the contracts that stand behind the loans on Venus are on the chain. The first enclave that finds they aren't
   * puts them there: some cents, once, for everybody. */
  async venusListo() {
    const { keeper, agente } = this.defensa, t = this.ahora();
    if (this._venus === true || !keeper.hayVenus || t - (this._venusT ?? -Infinity) < VENUS_CADA_MS) return this._venus === true;
    this._venusT = t;
    try {
      this._venus = await keeper.hayVenus();
      if (!this._venus && this.defensa.modo() === "real") {
        const txs = await keeper.desplegarVenus();
        this._venus = true;
        agente.decir(`The contracts for the loans on Venus are on BNB Chain now: ${txs.map((x) => `https://bscscan.com/tx/${x}`).join(" · ")}`);
      }
    } catch (e) {
      agente.decir(`The contracts for the loans on Venus could not be put on BNB Chain: ${describirError(e)}. Another try in half an hour; the loans on Lista go on as always.`);
    }
    return this._venus === true;
  }

  /** After each pass, and when somebody asks: looks at everybody's loans, and helps the ones that need it, the closest to
   * its limit first. In a crash they are many: the ones it has no time for go on the next pass. Never throws. */
  async vuelta() {
    if (!this.defensa.keeper) return;
    const t = this.ahora(), queda = () => this.ahora() - t < TURNO_MS;
    await this.venusListo();
    try {
      const l = personas(this.datos).flatMap((h) => vigilados(this.datos, h).map((x) => ({ h, x })));
      if (!l.length) return;
      for (const y of await this.mirar(l)) if (queda()) await this.atender(y);
      for (const h of new Set(l.map((y) => y.h))) if (queda()) await this.recibos(h);
    } catch (e) {
      this.defensa.agente.decir(`The loans of the people with an agent of their own could not be looked at: ${describirError(e)}`);
    }
  }

  /** Those that need a closer look, the closest to its limit first. What goes wrong with one house says nothing of the other. */
  async mirar(todos) {
    const de = [[todos.filter((y) => !esVenus(y.x.mercado)), "mirarLista"], [todos.filter((y) => esVenus(y.x.mercado)), "mirarVenus"]].filter(([l]) => l.length), fallos = [];
    const cerca = (await Promise.all(de.map(([l, f]) => this[f](l).catch((e) => { fallos.push(e); return []; })))).flat();
    if (fallos.length === de.length) throw fallos[0];
    if (fallos.length) this.defensa.agente.decir(`Some of the loans of the people with an agent of their own could not be looked at: ${describirError(fallos[0])}`);
    return cerca.sort((a, b) => b.ltv / b.e.lltv - a.ltv / a.e.lltv);
  }

  /** The accounts of some loans on Venus, among some of the last to borrow there: see mirar. */
  cuentasDeVenus(l) {
    return leerCuentas((x) => this.defensa.mesa.leerVarias(x), l.map((x) => x.prestatario), leer(this.defensa.agente.cubierta ?? rutas().cubierta, null)?.venus ?? []);
  }

  async mirarVenus(l) {
    const cuentas = await this.cuentasDeVenus(l.map((y) => y.x)), mirado = new Date(this.ahora()).toISOString(), cerca = [];
    for (const { h, x } of l) {
      const c = cuentas.get(x.prestatario);
      if (!c) { this.anotar(h, x.mercado, { error: "Venus didn't answer about it" }); continue; }
      const p = planDe(c, x), e = this.anotar(h, x.mercado, { mirado, deuda: p.deuda, ltv: p.ltv_pct ?? 0, lltv: p.lltv_pct });
      if (p.decision === "defender") cerca.push({ h, x, e, ltv: p.ltv_pct });
      else if (e.estado !== "salvado") this.anotar(h, x.mercado, { estado: "bien", error: null });
    }
    return cerca;
  }

  /** One question for all of them, with the list that hides them (the watcher uses the same). */
  async mirarLista(l) {
    const moolah = this.defensa.keeper.moolah, ms = await this.mercados();
    const clave = (m, q) => `${m}:${q}`.toLowerCase(), pares = new Map((leer(this.defensa.agente.cubierta ?? rutas().cubierta, null)?.cuentas ?? []).map(([m, q]) => [clave(m, q), [m, q]]));
    for (const { x } of l) pares.set(clave(x.mercado, x.prestatario), [x.mercado, x.prestatario]);
    // in the order of their names, which says nothing of which ones are looked for
    const orden = [...pares.keys()].sort();
    const r = await this.defensa.mesa.leerVarias([
      ...ms.flatMap((a) => [[moolah, iMoolah, "market", [a.mercado]], [moolah, iMoolah, "getPrice", [a.params]]]),
      ...orden.map((k) => [moolah, iMoolah, "position", pares.get(k)]),
    ]);
    const mirado = new Date(this.ahora()).toISOString(), cerca = [];
    for (const { h, x } of l) {
      const i = ms.findIndex((a) => a.mercado === x.mercado), [mk, precio] = [r[2 * i], r[2 * i + 1]], pos = r[2 * ms.length + orden.indexOf(clave(x.mercado, x.prestatario))];
      if (!mk || !precio || !pos) { this.anotar(h, x.mercado, { error: "Lista didn't answer about it" }); continue; }
      const total = mk.totalBorrowShares + 10n ** 6n, lltv = Number(ms[i].lltv) / 1e16;
      const deuda = (pos.borrowShares * (mk.totalBorrowAssets + 1n) + total - 1n) / total, vale = (pos.collateral * precio[0]) / 10n ** 36n;
      const ltv = vale > 0n ? Number((deuda * 1_000_000n) / vale) / 1e4 : 0, e = this.anotar(h, x.mercado, { mirado, deuda: deAtomico(deuda, 18), ltv, lltv });
      if (deuda > 0n && ltv >= CERCA * (lltv - PASO_DE_VAULT)) cerca.push({ h, x, e, ltv });
      else if (e.estado !== "salvado") this.anotar(h, x.mercado, { estado: "bien", error: null });
    }
    return cerca;
  }

  /** The plan for one of them, read again now: the watcher's, or what its account on Venus says. */
  async plan(ag, d, x) {
    if (!esVenus(x.mercado)) return ag.plan({ mercado: x.mercado, prestatario: x.prestatario, caida: x.caida, soloCerrada: true, disparo: x.disparo, objetivo: x.objetivo, senal: d.senal, callado: true });
    if (!(await this.venusListo())) throw new Error("the contracts for the loans on Venus aren't on BNB Chain yet");
    const c = (await this.cuentasDeVenus([x])).get(x.prestatario);
    if (!c) throw new Error("Venus didn't answer about it");
    return planDe(c, x);
  }

  /** The plan for one of them and, if it says so, the rescue, with its own agent's money. */
  async atender({ h, x, e }) {
    const { ag, d, carpeta } = this.de(h), t = this.ahora();
    if (e.enfriamiento > t) return;
    const nota = (mas) => (e = this.anotar(h, x.mercado, mas));
    let enJuego = false;
    try {
      const p = await this.plan(ag, d, x);
      if (p.decision !== "defender") { nota({ estado: "bien", error: null, fallos: 0 }); return; }
      const m = monedaDeToken(p.prestado.token);
      if (!m) throw new Error(`the loan is in ${p.prestado.simbolo}, and the agent pays USDC`);
      if (this.defensa.modo() !== "real") { nota({ estado: "bien", error: "Shield is only practising now: it doesn't pay" }); return; }
      // with nothing to pay with there is nothing to try, nor to wait after: the next look will find whatever they hide now
      const { dolares } = await ag.balance();
      if (Number(dolares.usdc) + Number(dolares.usdt) < ALGO) { nota({ estado: "vacio", error: null, fallos: 0 }); return; }
      const hoy = (e.rescates ?? []).filter((y) => t - y < DIA);
      if (hoy.length >= RESCATES_DIA) throw new Error("that is a lot of rescues for one day: pay some of the debt back yourself");
      nota({ estado: "salvando", error: null });
      enJuego = true;
      const motivo = `Forecast LTV ${p.ltv_previsto_pct}% above the ${p.disparo_pct}% trigger: repay ${deAtomico(BigInt(p.repago_raw), m.decimales)} ${m.simbolo} to get back to ${p.objetivo_pct}%`;
      const u = await aSolas(carpeta, () => d.rescate(x, { repago: BigInt(p.repago_raw), token: p.prestado.token, m, motivo, p, todo: true }));
      guardar(join(carpeta, "defensa-estado.json"), { ...leer(join(carpeta, "defensa-estado.json"), {}), [`${x.mercado}:${x.prestatario.toLowerCase()}`]: { ultima: u } });
      // the vault that paid is public now, and the next one takes its place
      d.rotar(x, u);
      nota({ estado: "salvado", error: null, fallos: 0, ultima: { cuando: u.cuando, pagado: u.repagado, moneda: u.moneda, antes: u.deuda_antes, despues: u.deuda_despues, corto: u.corto }, rescates: [...hoy, t], enfriamiento: this.ahora() + (u.luego ? REINTENTO_MS : ENFRIAMIENTO_MS) });
      this.contar(h);
      this.defensa.agente.decir("The loan of somebody with an agent of their own was defended, with their own money.");
    } catch (err) {
      const fallos = enJuego ? (e.fallos ?? 0) + 1 : e.fallos ?? 0;
      nota({ estado: "mal", error: describirError(err), fallos, ...(enJuego ? { enfriamiento: this.ahora() + (err.pagoDudoso ? ENFRIAMIENTO_MS : Math.min(ENFRIAMIENTO_MS, REINTENTO_MS * 2 ** (fallos - 1))) } : {}) });
      this.defensa.agente.decir(`The loan of somebody with an agent of their own ${enJuego ? "needed a rescue that did not go through" : "could not be looked at"}. They can see why on their page.`);
    }
  }

  /** What their page needs to check each rescue by itself: the same that is published of the owner's. */
  contar(h) {
    const { d, carpeta } = this.de(h);
    const l = d.prestamos().flatMap((x) => [...(x.gastados ?? []).map((v) => d.entrada(x, v, v.ultima, null)), ...(x.revelado ? [d.entrada(x, x, leer(join(carpeta, "defensa-estado.json"), {})[`${x.mercado}:${x.prestatario.toLowerCase()}`]?.ultima, null)] : [])]);
    guardar(join(carpeta, "rescates.json"), l.sort((a, b) => String(a.revealedAt).localeCompare(String(b.revealedAt))).map((y) => {
      const op = y.lastRescue?.nearOperation, r = op ? leer(join(carpeta, "recibos", `${op}.json`), null) : null;
      return { ...y, factory: y.factory, ...(r?.receipt ? { receipt: { receipt: r.receipt, witness: r.witness, tiles: r.tiles, decision: this.decision(d, y.vault) } } : {}) };
    }));
  }

  /** The text of the decision whose hash went with the payment. */
  decision(d, vault) {
    for (const x of d.prestamos()) {
      for (const v of x.gastados ?? []) if (v.vault === vault) return v.ultima?.decision ?? null;
      if (x.vault === vault) return leer(join(d.datos, "defensa-estado.json"), {})[`${x.mercado}:${x.prestatario.toLowerCase()}`]?.ultima?.decision ?? null;
    }
    return null;
  }

  /** NEAR's receipt of each payment comes some minutes after it. */
  async recibos(h) {
    const faltan = leer(join(carpetaDe(this.datos, h), "rescates.json"), []).filter((y) => y.lastRescue?.nearOperation && !y.receipt).map((y) => y.lastRescue.nearOperation);
    if (faltan.length && (await this.de(h).d.recogerRecibos(faltan))) this.contar(h);
  }
}
