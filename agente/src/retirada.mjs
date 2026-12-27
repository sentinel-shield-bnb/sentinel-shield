// Taking money out of the reserve («cash-out»): to a shielded Zcash address, or to a wallet on BNB Chain.
// The signed rules let the agent pay sealed vaults and nobody else, so nothing leaves without the owner:
// one signature opens a way out, to one address and for about that amount, and another closes it, some
// minutes later: NEAR leaves a wait between two changes of rules. In between, for Zcash, the agent turns
// the money into ZEC inside the confidential balance, where nobody sees it, and sends it. ZEC that was kept as
// invisible collateral (garantia.mjs) goes back as it came, with nothing to change. Each step is
// written down before the next one, so an order that was cut goes on where it stopped and pays nothing twice.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentApiError, createIdempotencyKey } from "@near-intents-agent-api/sdk";
import { Aviso, describirError } from "./agente.mjs";
import { CADENA, MONEDAS, ZEC, moneda } from "./config.mjs";
import { aAtomico, deAtomico, direccion } from "./politica.mjs";
import { Recarga } from "./recarga.mjs";
import { direccionZcash } from "./zcash.mjs";

const FICHERO = "salida.json";
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** What a trial run warns of, unless it is only that the fee is high or `dejar` explains it. */
const pega = (q, dejar = []) => (q.warnings ?? q.quote?.warnings ?? []).find((w) => w.code !== "high_fee" && !dejar.includes(w.code));
/** Everything the way out needs from the daily budget is counted twice for Zcash: the change and the payment. */
const HOLGURA = 1.1;
/** Whether it has to be turned into ZEC on its way: dollars that go to Zcash, not ZEC that was already ZEC. */
const seCambia = (s) => s.red === "zec" && s.asset !== ZEC.asset;

const ruta = (datos) => join(datos, FICHERO);
/** The last way out, finished or not. */
export const leerSalida = (datos) => (existsSync(ruta(datos)) ? JSON.parse(readFileSync(ruta(datos), "utf8")) : null);
/** The way out that is not finished, or null. */
export function salidaPendiente(datos) {
  const s = leerSalida(datos);
  return s && s.estado !== "cerrada" ? s : null;
}
export function anotar(datos, s, mas) {
  Object.assign(s, mas, { movida: new Date().toISOString() });
  writeFileSync(`${ruta(datos)}.tmp`, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${ruta(datos)}.tmp`, ruta(datos));
  return s;
}

/** Where to: {red, direccion, blindada}. The network goes with the address; it says what is wrong with it. */
export function destinoDe(texto, red = null) {
  const t = String(texto ?? "").trim();
  if (!t) throw new Aviso("cash-out needs --to: your Zcash address (u1…), or your wallet on BNB Chain (0x…)");
  if (/^0x/i.test(t)) {
    if (red && !["bsc", "bnb", "bep20"].includes(red.toLowerCase())) throw new Aviso("cash-out pays on BNB Chain or on Zcash");
    if (!/^0x[0-9a-fA-F]{40}$/.test(t)) throw new Aviso("that BNB Chain address has a typo: copy it again from your wallet");
    return { red: CADENA, direccion: direccion(t), blindada: false };
  }
  const z = direccionZcash(t);
  if (!z.ok) throw new Aviso(z.motivo);
  return { red: "zec", direccion: t.toLowerCase().startsWith("u1") ? t.toLowerCase() : t, blindada: z.blindada };
}

/** The rules with the way out open. `antes` keeps what they were, to close it. */
export function abrirSalida(politica, { red, destino, m, entra, zec = null, gastoUsd }) {
  const tope = (a, v) => {
    const hay = politica.limits?.per_transaction?.[a];
    return { [a]: hay != null && BigInt(hay) >= v ? hay : v.toString() };
  };
  const dia = Number(politica.budget?.daily_usd ?? 0);
  return {
    ...politica,
    actions: [...new Set([...politica.actions, "withdraw", ...(zec ? ["swap"] : [])])],
    assets: [...new Set([...politica.assets, m.asset, ...(zec ? [ZEC.asset] : [])])],
    limits: { ...politica.limits, per_transaction: { ...politica.limits?.per_transaction, ...tope(m.asset, entra), ...(zec ? tope(ZEC.asset, zec) : {}) } },
    destinations: { mode: "only", list: [...politica.destinations.list.filter((d) => !(d.chain === red && d.address === destino)), { action: "withdraw", chain: red, address: destino, memo: null }] },
    // what has been spent today stays spent, and the loan's own defense keeps the budget it had
    budget: { ...politica.budget, daily_usd: politica.budget?.daily_usd == null ? null : String(Math.ceil(dia + gastoUsd)) },
  };
}

/** The rules without it, whatever else the owner has signed since then. */
export function cerrarSalida(politica, s) {
  const { antes } = s;
  const fuera = new Set([ZEC.asset, s.asset].filter((a) => !antes.assets.includes(a)));
  const limites = Object.fromEntries(Object.entries(politica.limits?.per_transaction ?? {})
    .filter(([a]) => !fuera.has(a))
    .map(([a, v]) => [a, a === s.asset || a === ZEC.asset ? antes.limites?.[a] ?? v : v]));
  return {
    ...politica,
    actions: politica.actions.filter((a) => a !== "swap" || antes.actions.includes("swap")),
    assets: politica.assets.filter((a) => !fuera.has(a)),
    limits: { ...politica.limits, per_transaction: limites },
    destinations: { ...politica.destinations, list: politica.destinations.list.filter((d) => !(d.chain === s.red && d.address === s.destino) || antes.destino) },
    budget: { ...politica.budget, daily_usd: antes.diario },
  };
}

export class Retirada {
  /** @param {{ag: import("./agente.mjs").Agente, datos: string, decir: Function, recarga?: Recarga}} o */
  constructor({ ag, datos, decir, recarga = new Recarga({ datos }) }) {
    Object.assign(this, { ag, datos, decir, recarga });
  }

  /**
   * What would arrive, before anything is signed. NEAR refuses even its trial runs while the rules do not
   * have this way out in them (`policy_denied`), so for Zcash the price is the public one of 1Click, which
   * NEAR Intents pays through; it also says if it would not pay that address, or so little. Nothing moves.
   */
  async presupuestar({ red, destino, m, entra }) {
    if (!seCambia({ red, asset: m.asset })) return { zec: null, previsto: null, llega: null, parte: 0 };
    const tokens = await this.ag.api.getTokens().catch(() => []);
    const precio = (a) => Number(tokens.find((x) => x.asset_id === a)?.price ?? 0);
    let llega = 0n;
    try {
      llega = await this.recarga.tantear({ origen: m.asset, destino: ZEC.asset, cantidad: entra, recibe: destino });
    } catch (e) {
      // what it says of the address or the amount matters; anything else only leaves us without its price
      if (e.rechazo && /recipient|amount|too low|bridge/i.test(e.motivo ?? "")) throw new Aviso(`NEAR Intents would not take that out to that address: ${e.motivo}. Nothing has been signed`);
      this.decir(`1Click gives no price now (${e.motivo ?? e.message}): the one below is the market's.`);
    }
    // the ZEC it is worth: the limit in the rules comes from it, and the worst change that is taken
    const usd = Number(deAtomico(entra, m.decimales)) * precio(m.asset);
    const vale = usd > 0 && precio(ZEC.asset) > 0 ? BigInt(Math.floor((usd / precio(ZEC.asset)) * 1e8)) : 0n;
    if (vale <= 0n && llega <= 0n) throw new Aviso("NEAR Intents gives no price for that in ZEC now. Try again in a while");
    return {
      zec: vale || (llega * 13n) / 10n,
      previsto: vale || llega,
      llega: llega || null,
      parte: vale && llega ? 100 - Number((llega * 1000n) / vale) / 10 : 0,
    };
  }

  /**
   * With the way out open, NEAR's own trial runs do answer: what the change gives, what arrives, and
   * whether anything stands in the way. Nothing moves until they agree.
   */
  async ensayar(s) {
    const { agent_id } = this.ag.agente();
    const as = this.ag.asistente();
    const no = (que, w) => new Aviso(`NEAR Intents would not ${que} now: ${w.code}${w.detail ? `, ${w.detail}` : ""}. Nothing has moved, and the money is in the reserve. «cash-out» tries again from here, and «cash-out --close» closes the way out`);
    const pedir = async (que, f, dejar = []) => {
      for (let i = 0; ; i++) {
        try {
          return await f();
        } catch (e) {
          if (!(e instanceof AgentApiError)) throw e;
          if (dejar.includes(e.code)) return {};
          // the rules have just changed, and not every service of NEAR's knows it at once
          if (i > 4 || !["policy_denied", "policy_not_ready", "wallet_busy"].includes(e.code)) throw no(que, { code: e.code, detail: e.message });
          await dormir(Math.min(6000, this.ag.esperaMaxMs / 50));
        }
      }
    };
    let [asset, sale, minimo] = [s.asset, BigInt(s.entra), null];
    if (seCambia(s)) {
      const que = "change it into ZEC";
      const q = await pedir(que, () => as.swap(agent_id, { origin_asset: s.asset, destination_asset: ZEC.asset, amount: s.entra, dry: true }));
      if (pega(q)) throw no(que, pega(q));
      [asset, sale] = [ZEC.asset, BigInt(q.quote?.amount_out ?? 0)];
      if (sale <= 0n) throw no(que, { code: "it gives no price" });
      if (sale < (BigInt(s.previsto) * 95n) / 100n) {
        const antes = deAtomico(s.previsto, 8);
        anotar(this.datos, s, { previsto: sale.toString(), llega: null });
        throw new Aviso(`NEAR Intents now gives ${deAtomico(sale, 8)} ZEC for it, and it was worth ${antes} when you signed. Nothing has moved. «cash-out» again takes it, and «cash-out --close» closes the way out`);
      }
      minimo = BigInt(q.quote?.min_amount_out ?? (sale * 98n) / 100n);
    }
    // the ZEC is not there until it is changed, and the trial of its payment says so
    const falta = seCambia(s) ? ["insufficient_balance", "provider_would_refuse"] : [];
    const que = "pay that address";
    const q = await pedir(que, () => as.withdraw(agent_id, { asset, amount: sale.toString(), chain: s.red, recipient: s.destino, dry: true }), falta);
    if (pega(q, falta)) throw no(que, pega(q, falta));
    const llega = BigInt(q.quote?.amount_out ?? 0);
    const x = s.red === "zec" ? ZEC : { simbolo: s.simbolo, decimales: 18 };
    const dicho = BigInt(s.llega ?? 0);
    if (llega > 0n) this.decir(`NEAR's own trial run agrees, now that the rules allow it: about ${deAtomico(llega, x.decimales)} ${x.simbolo} will arrive.`);
    if (llega > 0n && llega < (dicho * 95n) / 100n) {
      // on mainnet NEAR has charged more for the payment than 1Click's public price said: the owner decides
      const r = await this.ag.io.preguntar(`That is ${100 - Number((llega * 100n) / dicho)} % less than the ${deAtomico(dicho, x.decimales)} you were shown before signing: NEAR charges more for the payment. Answer yes to send it, or no to leave the money where it is: `);
      if (!/^\s*(y|yes|s|si|sí|ok)\s*$/i.test(r ?? "")) throw new Aviso("Nothing has moved, and the money is in the reserve. «cash-out --close» closes the way out, and «cash-out» asks this again");
      anotar(this.datos, s, { llega: llega.toString() });
    }
    return { minimo };
  }

  /** Whether the signed rules have this way out in them now. */
  async abierta(s) {
    const pol = (await this.ag.politicaActual()).policy;
    return Boolean(pol?.destinations.list.some((x) => x.chain === s.red && x.address === s.destino) && (s.red !== "zec" || pol.actions.includes("swap")));
  }

  /** The whole order. With `cerrar`, it only takes the way out off the rules. */
  async retirar({ hacia, red = null, cantidad, moneda: clave = null, simular = false, cerrar = false }) {
    let s = salidaPendiente(this.datos);
    if (s?.estado === "firmando") {
      // signed, and the answer lost; or never signed, and then it is as if nobody had asked
      anotar(this.datos, s, { estado: (await this.abierta(s)) ? "abierta" : "cerrada" });
      if (s.estado === "cerrada") s = null;
    }
    if (cerrar) {
      if (!s) throw new Aviso("there is no way out open");
      if (s.estado === "cambiando" || s.estado === "enviando") await this.retomar(s).catch((e) => this.decir(`The last step ended in: ${describirError(e)}`));
      if (s.estado === "cambiada" || s.estado === "deshaciendo") await this.deshacer(s);
      return this.cerrar(s);
    }
    if (s && !simular) {
      this.decir(`There is a way out that was not finished: ${s.cantidad} ${s.simbolo} to ${s.destino}. Going on with it.`);
      return this.seguir(s);
    }
    const d = destinoDe(hacia, red);
    const b = await this.ag.balance();
    const hay = { ...b.dolares, zec: deAtomico(b.zec.raw, ZEC.decimales) };
    // the invisible collateral goes back as it came: as ZEC, to Zcash
    const guardado = String(clave ?? "").toLowerCase() === "zec";
    if (guardado && !this.ag.garantia()) throw new Aviso("the invisible collateral is not on: without it the reserve holds no ZEC. «zec» says how it is");
    if (guardado && d.red !== "zec") throw new Aviso("your ZEC goes back to Zcash: --to needs a Zcash address (u1…). «zec sell» turns it into dollars first");
    const todo = String(cantidad ?? "").toLowerCase() === "all";
    if (!todo && !(Number(cantidad) > 0)) throw new Aviso(`cash-out needs --amount: how much, in ${guardado ? "ZEC" : "USDC or USDT"}, or «all»`);
    const m = guardado ? ZEC : clave ? moneda(clave) : Object.values(MONEDAS).filter((x) => Number(hay[x.clave]) > 0).sort((a, b) => Number(hay[b.clave]) - Number(hay[a.clave]))[0];
    if (!m) throw new Aviso("the reserve is empty: there is nothing to take out");
    const tiene = aAtomico(hay[m.clave], m.decimales);
    const entra = todo ? tiene : aAtomico(cantidad, m.decimales);
    if (entra <= 0n) throw new Aviso(`the reserve has no ${m.simbolo}`);
    if (entra > tiene) throw new Aviso(`the reserve has ${hay[m.clave]} ${m.simbolo}, less than that`);
    const importe = deAtomico(entra, m.decimales);
    const v = await this.presupuestar({ red: d.red, destino: d.direccion, m, entra });
    const queda = deAtomico(tiene - entra, m.decimales);
    this.decir(
      `${importe} ${m.simbolo} out of the reserve: ${guardado ? "it arrives as it is, less NEAR Intents' fee for the payment, which was 0.00057 ZEC on 26 December 2026" : v.llega ? `about ${deAtomico(v.llega, 8)} ZEC would arrive, after NEAR Intents' fees` : v.zec ? `about ${deAtomico(v.zec, 8)} ZEC would arrive, less NEAR Intents' fees` : `it would arrive less NEAR Intents' fee, some cents`}.`,
      ...(v.parte >= 5 ? [`  Those fees are ${v.parte.toFixed(0)} % of so small an amount, and hardly grow with a larger one.`] : []),
      `  To ${d.direccion}, on ${d.red === "zec" ? "Zcash" : "BNB Chain"}`,
      ...(d.red !== "zec" ? ["  WARNING: on BNB Chain everybody sees this payment and its address. If your wallet is there, a reserve that has left is tied to it. Zcash (u1…) leaves nothing on BNB Chain."]
        : d.blindada ? ["  It arrives in Zcash's shielded pool, and nothing appears on BNB Chain. NEAR's bridge publishes the address and the amount of what it pays: use an address you have not given to anybody, and it says nothing about you."]
          : ["  WARNING: a t1… address is public, and so is everything it does. A unified one (u1…) keeps the money in the shielded pool."]),
      `  The reserve keeps ${queda} ${m.simbolo}.${guardado ? ` And ${Object.values(MONEDAS).map((x) => `${hay[x.clave]} ${x.simbolo}`).join(" and ")}, which is what the next rescue is paid with.` : Number(queda) < 1 ? " Your loan is left without a defense until you top it up." : " If that is less than a rescue needs, top it up before the weekend."}`,
    );
    const pol = (await this.ag.politicaActual()).policy;
    if (!pol) throw new Aviso("the current policy is not ready yet (policy_not_ready)");
    const usd = guardado ? Number(importe) * Number(b.zec.precio ?? (await this.ag.api.getTokens()).find((x) => x.asset_id === ZEC.asset)?.price ?? 0) : Number(importe);
    if (!(usd > 0)) throw new Aviso("NEAR gives no price for ZEC now, and the day's budget is in dollars. Try again in a while");
    const nueva = abrirSalida(pol, { red: d.red, destino: d.direccion, m, entra: (entra * 102n) / 100n, zec: v.zec ? (v.zec * 115n) / 100n : null, gastoUsd: usd * (v.zec ? 2 : 1) * HOLGURA });
    if (simular) {
      await this.simular(nueva);
      return { ...v, simulada: true };
    }
    s = anotar(this.datos, {
      estado: "firmando", creada: new Date().toISOString(), red: d.red, destino: d.direccion, asset: m.asset, simbolo: m.simbolo, cantidad: importe, entra: entra.toString(), previsto: v.previsto?.toString() ?? null, llega: v.llega?.toString() ?? null,
      antes: { actions: pol.actions, assets: pol.assets, limites: pol.limits?.per_transaction ?? {}, diario: pol.budget?.daily_usd ?? null, destino: pol.destinations.list.some((x) => x.chain === d.red && x.address === d.direccion) },
    }, {});
    await this.ag.esperarTurno();
    this.decir("", "First signature: it opens the way out, to that address only. The one that closes it comes some minutes later: NEAR leaves a wait between two changes of rules.");
    await this.ag.firmarPolitica(nueva, [`Open a way out of the reserve: ${importe} ${m.simbolo} to ${d.direccion} on ${d.red === "zec" ? "Zcash" : "BNB Chain"}`, "A second signature closes it when the money has left."], [], { sal: { chain: d.red, address: d.direccion } });
    return this.seguir(anotar(this.datos, s, { estado: "abierta" }));
  }

  /** The rest of a dry run: NEAR prepares the rules that would open the way out, and they are checked as the phone does. */
  async simular(nueva) {
    try {
      const { g } = await this.ag.prepararPolitica(nueva);
      this.decir(`NEAR has prepared the rules that open it, and your phone would accept them (${g.preview?.wallet_request ? "a step of NEAR's wallet contract" : "a message to NEAR"}). Nothing is signed: that request expires by itself.`);
    } catch (e) {
      if (e?.code !== "policy_change_throttled") throw e;
      this.decir(`The rules can't be changed before ${e.availableAt ?? "a few minutes from now"}: NEAR leaves some minutes between two changes.`);
    }
  }

  /** From wherever it stopped to the end. */
  async seguir(s) {
    const { agent_id } = this.ag.agente();
    if (s.estado === "deshaciendo") await this.deshacer(s);
    if (s.estado !== "enviada" && s.estado !== "deshecha") await this.ag.reglasEnVigor();
    if (s.estado === "abierta") {
      const { minimo } = await this.ensayar(s);
      if (seCambia(s)) {
        this.decir("Turning it into ZEC inside the confidential balance…");
        anotar(this.datos, s, { estado: "cambiando", clave_cambio: createIdempotencyKey(), pide_cambio: { origin_asset: s.asset, destination_asset: ZEC.asset, amount: s.entra, min_amount_out: ((minimo * 99n) / 100n).toString(), note: "Shield: way out of the reserve" } });
      }
    }
    if (s.estado === "cambiando" || s.estado === "enviando") await this.retomar(s);
    if (s.estado === "abierta" || s.estado === "cambiada") {
      const [asset, sale] = seCambia(s) ? [ZEC.asset, await this.zecDentro(s)] : [s.asset, BigInt(s.entra)];
      this.decir(`Sending it to ${s.destino}…`);
      anotar(this.datos, s, { estado: "enviando", clave_envio: createIdempotencyKey(), pide_envio: { asset, amount: sale.toString(), chain: s.red, recipient: s.destino, note: "Shield: way out of the reserve" } });
      await this.retomar(s);
    }
    return this.cerrar(s);
  }

  /**
   * The change or the payment, asked with the key that was written down: asked twice, NEAR answers the
   * same operation and does nothing again.
   */
  async retomar(s) {
    const { agent_id } = this.ag.agente();
    const as = this.ag.asistente();
    const cambio = s.estado === "cambiando";
    const atras = !cambio && seCambia(s) ? "cambiada" : "abierta";
    const [que, pide, clave] = cambio ? ["swap", s.pide_cambio, s.clave_cambio] : ["withdraw", s.pide_envio, s.clave_envio];
    let r;
    try {
      r = await as[que](agent_id, pide, { idempotencyKey: clave });
      if (r.correlation_id) anotar(this.datos, s, cambio ? { op_cambio: r.correlation_id } : { op_envio: r.correlation_id });
      if (["PROCESSING", "QUEUED"].includes(r.status)) r = await this.ag.esperar(r.correlation_id);
    } catch (e) {
      // refused before it began: the next try is another one, with a key of its own
      if (!r && e instanceof AgentApiError && e.status < 500 && e.status !== 429) anotar(this.datos, s, { estado: atras });
      throw new Aviso(`${cambio ? "the change into ZEC" : "the payment"} did not go through: ${describirError(e)}. ${cambio ? "The money is still in the reserve" : "The money is still in the confidential balance"}. «cash-out» tries again from here, and «cash-out --close» closes the way out`);
    }
    if (["PROCESSING", "QUEUED"].includes(r.status)) throw new Aviso(`NEAR is still at it (${r.correlation_id}): give «cash-out» again in a few minutes and it goes on from here`);
    if (r.status !== "SUCCESS") {
      anotar(this.datos, s, { estado: atras });
      throw new Aviso(`${cambio ? "the change into ZEC" : "the payment"} ended in ${r.status}${r.failure_code ? ` (${r.failure_code})` : ""}, and the money is still in the confidential balance. «cash-out» tries again, and «cash-out --close» closes the way out`);
    }
    const d = r.details ?? {};
    if (cambio) {
      anotar(this.datos, s, { estado: "cambiada", zec: String(d.amount_out ?? d.quote?.amount_out ?? s.pide_cambio.min_amount_out) });
      this.decir(`  ${s.cantidad} ${s.simbolo} are ${deAtomico(s.zec, 8)} ZEC now, still in the confidential balance.`);
      return;
    }
    const x = s.red === "zec" ? ZEC : { simbolo: s.simbolo, decimales: 18 };
    anotar(this.datos, s, { estado: "enviada", llego: d.amount_out ? deAtomico(d.amount_out, x.decimales) : null, tx: d.destination_tx_hash ?? null });
    this.decir(
      `Sent: ${s.llego ? `about ${s.llego} ${x.simbolo}` : "done"} · operation ${s.op_envio}`,
      ...(s.tx ? [`  ${s.red === "zec" ? `Zcash transaction ${s.tx}` : `https://bscscan.com/tx/${s.tx}`}`] : []),
    );
  }

  /** The ZEC of this way out that is in the confidential balance. */
  async zecDentro(s) {
    const { agent_id } = this.ag.agente();
    let tengo = 0n;
    // the balance may show it some seconds after the change has ended
    for (let i = 0; i < 10 && tengo <= 0n; i++) {
      if (i) await dormir(Math.min(3000, this.ag.esperaMaxMs / 50));
      const z = ((await this.ag.api.getBalances(agent_id)).balances ?? []).find((x) => x.asset_id === ZEC.asset);
      tengo = BigInt(z?.available_raw ?? z?.balance_raw ?? "0");
    }
    return tengo > 0n && tengo < BigInt(s.zec) ? tengo : BigInt(s.zec);
  }

  /** A way out that closes with its ZEC still inside: it goes back to what a rescue is paid with. */
  async deshacer(s) {
    const { agent_id } = this.ag.agente();
    if (s.estado === "cambiada") {
      this.decir(`The ZEC that did not leave goes back to ${s.simbolo} first: that is what a rescue is paid with.`);
      anotar(this.datos, s, { estado: "deshaciendo", clave_vuelta: createIdempotencyKey(), pide_vuelta: { origin_asset: ZEC.asset, destination_asset: s.asset, amount: (await this.zecDentro(s)).toString(), note: "Shield: way out of the reserve, undone" } });
    }
    let r;
    try {
      r = await this.ag.asistente().swap(agent_id, s.pide_vuelta, { idempotencyKey: s.clave_vuelta });
      if (["PROCESSING", "QUEUED"].includes(r.status)) r = await this.ag.esperar(r.correlation_id);
      if (r.status !== "SUCCESS") throw new Aviso(`it ended in ${r.status}${r.failure_code ? ` (${r.failure_code})` : ""}`);
    } catch (e) {
      // refused before it began, or ended without doing it: the next try is another one, with a key of its own
      if (r ? !["PROCESSING", "QUEUED"].includes(r.status) : e instanceof AgentApiError && e.status < 500 && e.status !== 429) anotar(this.datos, s, { estado: "cambiada" });
      throw new Aviso(`the ZEC did not go back to ${s.simbolo} (${describirError(e)}). It is still in the confidential balance, and the way out is still open, to ${s.destino} and nowhere else. «cash-out» sends it there, and «cash-out --close» tries this again`);
    }
    anotar(this.datos, s, { estado: "deshecha" });
    const vuelve = r.details?.amount_out ?? r.details?.quote?.amount_out;
    this.decir(`  ${vuelve ? `${deAtomico(vuelve, 18)} ` : ""}${s.simbolo} back in the reserve.`);
  }

  /** The second signature. */
  async cerrar(s) {
    const actual = await this.ag.politicaActual();
    const pol = actual.policy;
    const nueva = cerrarSalida(pol, s);
    if (JSON.stringify(nueva) === JSON.stringify(pol)) {
      anotar(this.datos, s, { estado: "cerrada" });
      this.decir("The way out was closed already.");
      return s;
    }
    try {
      await this.ag.esperarTurno();
      this.decir("", "Second signature: it closes the way out. Your rules go back to what they were, and the agent can only pay your sealed vaults.");
      await this.ag.firmarPolitica(nueva, ["Close the way out of the reserve: the agent pays your sealed vaults and nobody else."], [], { cierra: true });
    } catch (e) {
      throw new Aviso(`the way out is still open in your rules, to ${s.destino} and nowhere else (${describirError(e)}). «cash-out --close» closes it`);
    }
    anotar(this.datos, s, { estado: "cerrada" });
    this.decir(s.op_envio && s.llego !== undefined ? "Done: the money has left, and the way out is closed." : "The way out is closed.");
    // what left counts in the day's budget, and a rescue today has to fit in the rest
    const gastado = Number(actual.usage?.budget?.daily?.spent_usd ?? 0);
    const diario = Number(s.antes.diario ?? 0);
    if (diario && gastado > diario / 2) this.decir(`Until midnight UTC a rescue can use ${Math.max(0, diario - gastado).toFixed(2)} of your ${diario} USD a day: what left today counts.`);
    return s;
  }
}
