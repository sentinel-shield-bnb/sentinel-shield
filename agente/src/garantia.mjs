// The invisible collateral («zec»): ZEC that waits in the confidential reserve as ZEC, and is sold only when the
// loan needs it. What backs a loan on Lista is there for everyone to see. This isn't, and neither is the fact
// that it exists.
//
// One rule. If the dollars at hand reach, a rescue is paid with them and leaves at once; then ZEC is sold to have
// the next one ready. If they don't, ZEC is sold on the spot for the whole rescue. Either way it is what the loan
// takes and no more, and it happens inside the confidential balance: on BNB Chain the payment looks like any other.
//
// ZEC can fall when the shares do. Between 5 October and 15 December 2026 NVIDIA lost 51 % and ZEC 54 %. So only
// half of its price counts when Shield says what the reserve covers.
//
// It takes one more thing in the rules the owner signs: `swap`. NEAR Intents' rules limit which assets the agent
// spends, how much at once and how much a day. They don't say what it buys, nor at what price. So whoever stole the
// agent's key could turn the money into something else, up to the day's budget, and still take none of it out: what
// leaves goes to the sealed vaults and nowhere else. Nobody has to steal anything for a price to be bad, though, and
// that is watched here: every sale is compared with NEAR's own price before it is asked for.
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentApiError, createIdempotencyKey } from "@near-intents-agent-api/sdk";
import { Aviso, describirError } from "./agente.mjs";
import { MONEDAS, ZEC, moneda, monedaDeAsset } from "./config.mjs";
import { aAtomico, cambiaZec, conGarantia, deAtomico, sinGarantia } from "./politica.mjs";
import { salidaPendiente } from "./retirada.mjs";

/** The part of ZEC's price that counts. In its worst month between July and December 2026 it lost 48 %. */
export const CUENTA = 0.5;
/** The worst price a sale takes, in % under NEAR's own: a rescue can't be picky, everything else can. It costs
 * some 1.5 % on a normal day (measured on Sunday 27 December 2026, the same for 2 dollars as for 200). */
const PEOR = { rescue: 15, refill: 4, owner: 4 };
/** The smallest change worth asking for, in dollars. */
const MINIMO = 1;
/** How long a sale is waited for; after how long nobody waits any more for one that NEAR has not finished; and until
 * when one whose answer was lost may be asked for again with its key. */
const ESPERA_MS = 3 * 60_000;
const ATASCADA_MS = 5 * 60_000;
const VIGENTE_MS = 10 * 60_000;
/** A sale whose rescue has not been paid within this long is no longer told with one. */
const SIN_CONTAR_MS = 30 * 60_000;
/** Two processes sell: the defense, and an order of the owner's. One at a time. */
const CERROJO_MS = 5 * 60_000;
const VENTAS = 200;
const E8 = 1e8;

const leer = (ruta, porDefecto) => (existsSync(ruta) ? JSON.parse(readFileSync(ruta, "utf8")) : porDefecto);
function guardar(ruta, valor) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${ruta}.tmp`, ruta);
}
const menor = (a, b) => (a < b ? a : b);
const usd = (x) => Number(x).toFixed(2);
/** What a trial run warns of, unless it is only that the fee is high. */
const pega = (q) => (q.warnings ?? q.quote?.warnings ?? []).find((w) => w.code !== "high_fee");

/** What some ZEC (atomic) is worth at a price, and what of it counts. */
export const valorZec = (raw, precio) => (precio ? (Number(raw) / E8) * precio : null);
export const cuentaZec = (raw, precio) => (valorZec(raw, precio) ?? 0) * CUENTA;

/** The changes this agent has made between ZEC and dollars, oldest first. */
export const leerVentas = (datos) => leer(join(datos, "ventas.json"), []);

export class Garantia {
  /** @param {{ag: import("./agente.mjs").Agente, datos: string, decir?: Function, ahora?: () => number, pausaMs?: number}} o */
  constructor({ ag, datos, decir = null, ahora = Date.now, pausaMs = 1500 }) {
    Object.assign(this, { ag, datos, ahora, pausaMs });
    this.decir = decir ?? ((...l) => l.forEach((x) => ag.decir(x)));
  }

  ruta(n) {
    return join(this.datos, n);
  }

  anotar(v) {
    const lista = leerVentas(this.datos).filter((x) => x.id !== v.id);
    guardar(this.ruta("ventas.json"), [...lista, v].slice(-VENTAS));
    return v;
  }

  /** NEAR's price of ZEC, from the balance if it has any and otherwise from its public list. */
  async precio(b = null) {
    if (b?.zec.precio) return b.zec.precio;
    const p = Number((await this.ag.api.getTokens()).find((x) => x.asset_id === ZEC.asset)?.price ?? 0);
    if (!(p > 0)) throw new Aviso("NEAR gives no price for ZEC now. Try again in a while");
    return p;
  }

  /** One sale at a time, whichever process it comes from. Returns how to let go, or null. */
  async cerrojo(esperaMs = 0) {
    const ruta = this.ruta("venta.lock");
    const fin = Date.now() + esperaMs;
    for (;;) {
      try {
        closeSync(openSync(ruta, "wx", 0o600));
        return () => { try { unlinkSync(ruta); } catch { /* somebody took it for lost */ } };
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
      }
      try {
        if (Date.now() - statSync(ruta).mtimeMs > CERROJO_MS) unlinkSync(ruta);
      } catch { /* it has just been let go */ }
      if (Date.now() > fin) return null;
      await new Promise((ok) => setTimeout(ok, Math.min(1000, this.pausaMs)));
    }
  }

  /**
   * A change, asked for with the key that was written down: asked twice, NEAR answers the same operation and does
   * nothing again. It ends «done» or «failed», or stays «asking» if nobody can tell yet.
   */
  async pedir(v, esperaMs = ESPERA_MS) {
    const { agent_id } = this.ag.agente();
    let s = null;
    try {
      if (!v.op) {
        const r = await this.ag.asistente().swap(agent_id, v.pide, { idempotencyKey: v.clave });
        v.op = r.correlation_id;
        this.anotar(v);
      }
      s = await this.ag.esperar(v.op, esperaMs);
    } catch (e) {
      // refused before it began: nothing has moved. After any other failure it may be on its way
      if (!v.op && e instanceof AgentApiError && e.status < 500 && e.status !== 429) return this.anotar(Object.assign(v, { estado: "failed", codigo: e.code, fallo: describirError(e) }));
      return this.anotar(Object.assign(v, { fallo: describirError(e) }));
    }
    if (["PROCESSING", "QUEUED"].includes(s.status)) return this.anotar(Object.assign(v, { fallo: `NEAR is still at it (${v.op})` }));
    if (s.status !== "SUCCESS") return this.anotar(Object.assign(v, { estado: "failed", codigo: s.failure_code ?? s.status, fallo: `it ended in ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}` }));
    const d = s.details ?? {};
    const recibe = v.pide.destination_asset === ZEC.asset ? ZEC : monedaDeAsset(v.pide.destination_asset);
    return this.anotar(Object.assign(v, {
      estado: "done", hecha: new Date(this.ahora()).toISOString(), fallo: null,
      sale: v.pide.amount, entra: String(d.amount_out ?? d.quote?.amount_out ?? v.pide.min_amount_out),
      cambio: `${deAtomico(v.pide.amount, v.pide.origin_asset === ZEC.asset ? ZEC.decimales : 18)} ${v.pide.origin_asset === ZEC.asset ? ZEC.simbolo : monedaDeAsset(v.pide.origin_asset).simbolo}`,
      por: `${deAtomico(d.amount_out ?? d.quote?.amount_out ?? v.pide.min_amount_out, recibe.decimales)} ${recibe.simbolo}`,
    }));
  }

  /**
   * How the last change ended, if the process was cut halfway or NEAR took too long. One that never got an operation
   * is not asked for again ten minutes later, because it would happen then; and one that has been stuck at NEAR for
   * five doesn't hold the next one back. The balance says what there is.
   */
  async terminar(esperaMs = ESPERA_MS) {
    const v = leerVentas(this.datos).at(-1);
    if (v?.estado !== "asking") return null;
    const lleva = this.ahora() - Date.parse(v.pedida);
    if (lleva <= (v.op ? ATASCADA_MS : VIGENTE_MS)) return this.pedir(v, esperaMs);
    if (v.op) await this.pedir(v, 1000);
    return v.estado === "asking" ? this.anotar(Object.assign(v, { estado: v.op ? "stuck" : "lost" })) : v;
  }

  /** The ones that got stuck at NEAR, asked about again: they may have ended since then. */
  async atascadas() {
    for (const v of leerVentas(this.datos).filter((x) => x.estado === "stuck")) {
      await this.pedir(Object.assign(v, { estado: "asking" }), 1000);
      if (v.estado === "asking") this.anotar(Object.assign(v, { estado: "stuck" }));
    }
  }

  /** A change of `amount` (atomic) with its trial run first. {v} once it is asked for, or {motivo}. */
  async cambiar({ de, a, amount, recibe = null, tope = null, precio, para, mas = {} }) {
    const { agent_id } = this.ag.agente();
    const as = this.ag.asistente();
    const vende = de.asset === ZEC.asset;
    let q;
    let sale;
    let suelo;
    for (let i = 0; ; i++) {
      q = await as.swap(agent_id, { origin_asset: de.asset, destination_asset: a.asset, amount: amount.toString(), dry: true });
      const w = pega(q);
      if (w) return { motivo: `${w.code}${w.detail ? `, ${w.detail}` : ""}` };
      sale = BigInt(q.quote?.amount_out ?? 0);
      if (sale <= 0n) return { motivo: "NEAR gives no price for it now" };
      suelo = BigInt(q.quote?.min_amount_out ?? (sale * 99n) / 100n);
      // what NEAR guarantees, not what it expects: that is what has to reach
      if (!recibe || suelo >= recibe || amount >= tope || i > 2) break;
      amount = menor(tope, (amount * recibe * 1002n) / (suelo * 1000n) + 1n);
    }
    const [zec, dolares] = vende ? [Number(amount) / E8, Number(deAtomico(sale, a.decimales))] : [Number(sale) / E8, Number(deAtomico(amount, de.decimales))];
    const peor = vende ? 100 * (1 - dolares / (zec * precio)) : 100 * (1 - (zec * precio) / dolares);
    if (peor > PEOR[para]) return { motivo: `the price is ${peor.toFixed(1)} % worse than NEAR's own (at most ${PEOR[para]} % is taken)`, peor };
    const v = this.anotar({
      id: randomUUID(), para, ...mas, estado: "asking", pedida: new Date(this.ahora()).toISOString(), clave: createIdempotencyKey(), precio, peor: Number(peor.toFixed(2)),
      pide: { origin_asset: de.asset, destination_asset: a.asset, amount: amount.toString(), min_amount_out: (recibe && suelo >= recibe ? recibe : (suelo * 995n) / 1000n).toString(), note: "Shield: the reserve's own change, for the loan it defends" },
    });
    return { v: await this.pedir(v) };
  }

  /** Until the balance shows the money of a change that has ended: it may take it some seconds. */
  async llegar(clave, minimo) {
    let b;
    for (let i = 0; i < 12; i++) {
      if (i) await new Promise((ok) => setTimeout(ok, this.pausaMs));
      b = await this.ag.balance();
      const hay = clave === "zec" ? b.zec.raw : aAtomico(b.dolares[clave], MONEDAS[clave].decimales);
      if (hay >= minimo) break;
    }
    return b;
  }

  /**
   * Sells ZEC until there are `necesita` dollars (atomic) of `m` to pay with, or all there is if it doesn't reach.
   * For a rescue it sells the whole of it, if there is enough, rather than what the dollars were short of: a sale
   * that is published with its rescue then says nothing of what was there. It never throws: {venta} with the last
   * sale, null if none was needed, or {motivo} with why not, and `enCurso` if it may still happen.
   */
  async vender({ necesita, m, para = "rescue" }) {
    let suelta = null;
    try {
      const g = this.ag.garantia();
      if (!g) return { motivo: "it is not on" };
      suelta = await this.cerrojo(para === "rescue" ? 60_000 : 0);
      if (!suelta) return { motivo: "another sale is still running" };
      const antes = await this.terminar();
      if (antes?.estado === "asking") return { motivo: `the last sale has not ended yet: ${antes.fallo ?? "NEAR has not answered"}`, enCurso: true };
      let intento = null;
      for (let i = 0; i < 3; i++) {
        const b = await this.ag.balance();
        const hay = aAtomico(b.dolares[m.clave], m.decimales);
        if (hay >= necesita) return { venta: antes?.estado === "done" ? antes : null };
        const precio = await this.precio(b);
        const tope = menor(b.zec.raw, BigInt(g.tope));
        const hasta = valorZec(tope, precio);
        if (hasta < MINIMO / 2) return { motivo: b.zec.raw > 0n ? "there is too little ZEC left" : "there is no ZEC left" };
        const pide = Number(deAtomico(necesita, m.decimales));
        const entera = para === "rescue" && hasta * 0.96 >= pide;
        const recibe = entera ? necesita : aAtomico(Math.max(MINIMO, pide - Number(b.dolares[m.clave])).toFixed(6), m.decimales);
        const quiere = BigInt(Math.ceil((Number(deAtomico(recibe, m.decimales)) / precio) * 1.03 * (1 + i / 100) * E8));
        const r = await this.cambiar({ de: ZEC, a: m, amount: menor(tope, quiere), recibe, tope, precio, para, mas: { entera } });
        if (r.motivo) return r;
        intento = r.v;
        // the price moved between the trial and the sale: nothing was sold, and the next trial knows
        if (intento.estado === "failed" && intento.codigo === "below_min_amount_out") continue;
        if (intento.estado !== "done") return { motivo: intento.fallo, enCurso: intento.estado === "asking" };
        this.decir(`Invisible collateral: ${intento.cambio} sold for ${intento.por}, inside the confidential balance. Nothing of it shows on BNB Chain.`);
        await this.llegar(m.clave, hay + (BigInt(intento.entra) * 99n) / 100n);
        return { venta: intento };
      }
      return { motivo: intento.fallo };
    } catch (e) {
      return { motivo: describirError(e) };
    } finally {
      suelta?.();
    }
  }

  /**
   * The sale that paid for a whole rescue which has not gone out yet: its payment failed after it, or the process
   * was cut in between. The rescue that is paid now is the one it was for, and says so.
   */
  async sinContar() {
    // one whose answer was lost: whether it happened is one quick question
    if (leerVentas(this.datos).at(-1)?.estado === "asking") await this.terminar(2000).catch(() => {});
    const v = leerVentas(this.datos).findLast((x) => x.para === "rescue");
    return v?.estado === "done" && v.entera && !v.contada && this.ahora() - Date.parse(v.hecha) < SIN_CONTAR_MS ? v : null;
  }

  contada(v) {
    if (v) this.anotar(Object.assign(v, { contada: true }));
  }

  // --- the owner's side -------------------------------------------------------------------------------

  /** Turns it on: one signature lets the agent change ZEC and dollars into each other inside the balance. */
  async encender({ presupuesto = null } = {}) {
    if (this.ag.garantia()) throw new Aviso("it is already on: «zec» says how it is");
    if (salidaPendiente(this.datos)) throw new Aviso("a way out of the reserve is still open: «cash-out» finishes it, and «cash-out --close» closes it");
    const { policy } = await this.ag.politicaActual();
    if (!policy) throw new Aviso("the current policy is not ready yet (policy_not_ready)");
    const maximo = Math.max(0, ...Object.entries(policy.limits?.per_transaction ?? {}).filter(([a]) => monedaDeAsset(a)).map(([a, x]) => Number(deAtomico(x, monedaDeAsset(a).decimales))));
    if (!(maximo > 0)) throw new Aviso("the current policy has no per-payment limit: use «change»");
    const diario = Number(policy.budget?.daily_usd ?? 0);
    const g = { v: 1, activa: true, desde: new Date(this.ahora()).toISOString(), antes: { diario: policy.budget?.daily_usd ?? null } };
    if (cambiaZec(policy)) {
      // signed before, and the answer was lost on its way
      guardar(this.ruta("garantia.json"), { ...g, antes: leer(this.ruta("garantia.json"), g).antes, tope: policy.limits.per_transaction[ZEC.asset], diario: policy.budget.daily_usd });
      this.decir("Your rules already let the agent do it: it is on, with nothing more to sign.");
      return this.ag.garantia();
    }
    const precio = await this.precio();
    // enough for the largest payment even if ZEC loses half its price
    const tope = BigInt(Math.ceil(((maximo * 1.05) / (precio * CUENTA)) * E8));
    const nuevo = presupuesto ?? String(Math.ceil(diario + 2 * maximo));
    if (!/^\d+(\.\d{1,2})?$/.test(nuevo) || !(Number(nuevo) > 0)) throw new Aviso(`invalid daily budget: ${nuevo}`);
    this.decir(
      "Your reserve will be able to hold ZEC: collateral that nobody can see, and that is sold only when your loan needs it.",
      `  New in the rules: the agent may change money inside the confidential balance. At most ${deAtomico(tope, 8)} ZEC at once, and ${nuevo} USD a day in all (it was ${diario}): a sale and the payment it is for both count.`,
      "  The same as before: what leaves goes to your sealed vaults, and nowhere else.",
      "  Worth knowing: NEAR's rules don't say what a change may buy, nor at what price. Whoever stole the agent's key could waste that much a day in bad changes. They could take none of it.",
    );
    guardar(this.ruta("garantia.json"), { ...g, activa: false, firmando: true, tope: tope.toString(), diario: nuevo });
    await this.ag.firmarPolitica(conGarantia(policy, { tope, diario: nuevo }), [
      "Let the agent keep ZEC in the reserve and sell it when the loan needs it.",
      "It changes money inside the confidential balance only. What leaves still goes to your sealed vaults.",
    ]);
    guardar(this.ruta("garantia.json"), { ...g, tope: tope.toString(), diario: nuevo });
    this.decir("", "It is on. To fill it: «deposit --from zec --keep», or «zec buy --amount 10» to turn dollars of the reserve into ZEC.");
    return this.ag.garantia();
  }

  /** Turns it off, with its ZEC sold first if the owner wants. */
  async apagar() {
    const g = this.ag.garantia();
    if (!g) throw new Aviso("it is not on");
    const b = await this.ag.balance();
    const vale = b.zec.raw > 0n ? valorZec(b.zec.raw, await this.precio(b)) : 0;
    if (vale >= MINIMO / 2) {
      this.decir(`There are ${deAtomico(b.zec.raw, 8)} ZEC in the reserve, some ${usd(vale)} USD. Once this is off, the agent can neither sell them nor send them anywhere.`);
      const r = await this.ag.io.preguntar("Answer sell to turn them into USDC first, or leave to leave them there: ");
      if (/^\s*sell\s*$/i.test(r ?? "")) await this.venderA({ cantidad: "all" });
      else if (!/^\s*leave\s*$/i.test(r ?? "")) throw new Aviso("nothing has changed");
    }
    const { policy } = await this.ag.politicaActual();
    if (!policy) throw new Aviso("the current policy is not ready yet (policy_not_ready)");
    if (cambiaZec(policy)) await this.ag.firmarPolitica(sinGarantia(policy, { diario: g.antes?.diario }), ["The agent stops changing money: from now on it only pays your sealed vaults."]);
    guardar(this.ruta("garantia.json"), { ...g, activa: false, hasta: new Date(this.ahora()).toISOString() });
    this.decir("The invisible collateral is off, and your rules are what they were.");
  }

  /** The owner's own sale: `cantidad` dollars, or «all» the ZEC there is. */
  async venderA({ cantidad, moneda: clave = "usdc" }) {
    const g = this.exigir();
    const m = moneda(clave);
    const todo = String(cantidad ?? "").toLowerCase() === "all";
    if (!todo && !(Number(cantidad) >= MINIMO)) throw new Aviso(`zec sell needs --amount: the ${m.simbolo} you want, ${MINIMO} at least, or «all» your ZEC`);
    return this.propio(async () => {
      let ultima = null;
      for (let i = 0; i < 20; i++) {
        const b = await this.ag.balance();
        const precio = await this.precio(b);
        const tope = menor(b.zec.raw, BigInt(g.tope));
        if (valorZec(tope, precio) < MINIMO / 2) {
          if (ultima) return ultima;
          throw new Aviso("there is no ZEC to sell");
        }
        const recibe = todo ? null : aAtomico(cantidad, m.decimales);
        const amount = todo ? tope : menor(tope, BigInt(Math.ceil((Number(cantidad) / precio) * 1.03 * E8)));
        ultima = await this.hecho(await this.cambiar({ de: ZEC, a: m, amount, recibe, tope, precio, para: "owner" }));
        const queda = await this.llegar(m.clave, aAtomico(b.dolares[m.clave], m.decimales) + (BigInt(ultima.entra) * 99n) / 100n);
        if (!todo || queda.zec.raw === 0n) return ultima;
      }
      return ultima;
    });
  }

  /** The owner's own purchase: `cantidad` dollars of the reserve become ZEC, and nobody sees it. */
  async comprar({ cantidad, moneda: clave = "usdc", proximo = 0 }) {
    this.exigir();
    const m = moneda(clave);
    if (!(Number(cantidad) >= MINIMO)) throw new Aviso(`zec buy needs --amount: how many ${m.simbolo} of the reserve become ZEC, ${MINIMO} at least`);
    return this.propio(async () => {
      const b = await this.ag.balance();
      const amount = aAtomico(cantidad, m.decimales);
      const queda = Number(b.dolares[m.clave]) - Number(cantidad);
      if (queda < 0) throw new Aviso(`the reserve has ${b.dolares[m.clave]} ${m.simbolo}, less than that`);
      if (queda < proximo) throw new Aviso(`that would leave ${usd(queda)} ${m.simbolo}, and the next rescue should wait in dollars: it takes some ${usd(proximo)}. At most ${usd(Math.max(0, Number(b.dolares[m.clave]) - proximo))} can go into ZEC now`);
      return this.hecho(await this.cambiar({ de: m, a: ZEC, amount, precio: await this.precio(b), para: "owner" }));
    });
  }

  exigir() {
    const g = this.ag.garantia();
    if (!g) throw new Aviso("the invisible collateral is not on: «zec on»");
    return g;
  }

  /** An order of the owner's, with the turn taken and what was left halfway finished. */
  async propio(f) {
    const suelta = await this.cerrojo(30_000);
    if (!suelta) throw new Aviso("the defense is changing money right now: try again in a minute");
    try {
      const antes = await this.terminar();
      if (antes?.estado === "asking") throw new Aviso(`the last change has not ended yet (${antes.fallo ?? "NEAR has not answered"}): try again in a few minutes`);
      return await f();
    } finally {
      suelta();
    }
  }

  async hecho(r) {
    if (r.motivo) throw new Aviso(`nothing has changed: ${r.motivo}`);
    if (r.v.estado !== "done") throw new Aviso(r.v.estado === "failed" ? `nothing has changed: ${r.v.fallo}` : `NEAR has not finished yet (${r.v.fallo ?? r.v.op}): «zec» will say how it ended`);
    this.decir(`Done, inside the confidential balance: ${r.v.cambio} for ${r.v.por}, ${r.v.peor} % under NEAR's price · operation ${r.v.op}`);
    return r.v;
  }

  /** How it is: what there is, what of it counts, and what has been sold. `proximo`: dollars a rescue would take. */
  async contar({ proximo = null } = {}) {
    const g = this.ag.garantia();
    await this.atascadas();
    if (!g) {
      this.decir(
        "The invisible collateral is off: your reserve waits in dollars.",
        "With it on, the reserve can hold ZEC instead. Nobody sees it, and the agent sells only what your loan needs, when it needs it. «zec on» turns it on, with one signature.",
      );
      return null;
    }
    const b = await this.ag.balance();
    const precio = b.zec.raw > 0n ? await this.precio(b) : null;
    const vale = valorZec(b.zec.raw, precio) ?? 0;
    this.decir(
      `Invisible collateral: on since ${g.desde.slice(0, 10)}. ${b.zec.raw > 0n ? `${deAtomico(b.zec.raw, 8)} ZEC, some ${usd(vale)} USD at ${usd(precio)} each. Shield counts on half of that, ${usd(vale * CUENTA)}: ZEC can fall when your shares do.` : "There is no ZEC in it yet: «deposit --from zec --keep»."}`,
      `In dollars: ${Object.values(MONEDAS).map((m) => `${b.dolares[m.clave]} ${m.simbolo}`).join(" and ")}.${proximo ? ` The next rescue would take some ${usd(proximo)}, and it always waits in dollars.` : ""}`,
      ...(b.zec.raw > BigInt(g.tope) ? [`At most ${deAtomico(g.tope, 8)} ZEC can be sold at once, by the rules you signed.`] : []),
      ...b.otros.map((x) => `WARNING: there is something else in the balance that nobody should have put there: ${x.simbolo ?? x.asset}. If it wasn't you, «freeze» the agent.`),
    );
    for (const v of leerVentas(this.datos).slice(-5).reverse()) {
      this.decir(`  ${v.pedida.slice(0, 16).replace("T", " ")} UTC · ${v.estado === "done" ? `${v.cambio} for ${v.por}` : ["asking", "stuck"].includes(v.estado) ? `not finished: ${v.fallo ?? "waiting for NEAR"}` : `not done: ${v.fallo ?? "never asked for"}`} · ${{ rescue: "for a rescue", refill: "to have the next rescue ready", owner: "your order" }[v.para]}${v.op ? ` · ${v.op}` : ""}`);
    }
    return { vale, precio };
  }
}
