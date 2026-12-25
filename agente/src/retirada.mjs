// Taking money out of the reserve («cash-out»): to a shielded Zcash address, or to a wallet on BNB Chain.
// The signed rules let the agent pay sealed vaults and nobody else, so nothing leaves without the owner:
// one signature opens a way out, to one address and for about that amount, and another closes it. In
// between, for Zcash, the agent turns the money into ZEC inside the confidential balance, where nobody
// sees it, and sends it. Each step is written down before the next one, so an order that was cut goes on
// where it stopped and pays nothing twice.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentApiError, createIdempotencyKey } from "@near-intents-agent-api/sdk";
import { Aviso, describirError } from "./agente.mjs";
import { CADENA, MONEDAS, ZEC_ASSET, moneda } from "./config.mjs";
import { aAtomico, deAtomico, direccion } from "./politica.mjs";
import { direccionZcash } from "./zcash.mjs";

const FICHERO = "salida.json";
const ZEC = { simbolo: "ZEC", asset: ZEC_ASSET, decimales: 8 };
/** A preview says what the rules would refuse today: that is what the signature is for. */
const ESPERADOS = new Set(["policy_action_denied", "policy_destination_denied", "policy_asset_denied", "policy_transaction_limit_exceeded", "policy_limit_exceeded", "spend_budget_exceeded", "insufficient_balance"]);
/** Everything the way out needs from the daily budget is counted twice for Zcash: the change and the payment. */
const HOLGURA = 1.1;

const ruta = (datos) => join(datos, FICHERO);
/** The way out that is not finished, or null. */
export function salidaPendiente(datos) {
  const r = ruta(datos);
  const s = existsSync(r) ? JSON.parse(readFileSync(r, "utf8")) : null;
  return s && s.estado !== "cerrada" ? s : null;
}
function anotar(datos, s, mas) {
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
    .map(([a, v]) => [a, a === s.asset ? antes.limites?.[a] ?? v : v]));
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
  /** @param {{ag: import("./agente.mjs").Agente, datos: string, decir: Function}} o */
  constructor({ ag, datos, decir }) {
    Object.assign(this, { ag, datos, decir });
  }

  /** What would arrive, from NEAR's own previews. Nothing moves. */
  async presupuestar({ red, destino, m, entra }) {
    const { agent_id } = this.ag.agente();
    const as = this.ag.asistente();
    const mal = (q) => (q.warnings ?? q.quote?.warnings ?? []).find((w) => !ESPERADOS.has(w.code) && w.code !== "high_fee" && w.code !== "policy_usage_unavailable");
    let zec = null;
    let minimo = null;
    if (red === "zec") {
      const q = await as.swap(agent_id, { origin_asset: m.asset, destination_asset: ZEC.asset, amount: entra.toString(), dry: true });
      if (mal(q)) throw new Aviso(`NEAR Intents would not change it into ZEC now: ${mal(q).code}${mal(q).detail ? `, ${mal(q).detail}` : ""}`);
      zec = BigInt(q.quote?.amount_out ?? 0);
      minimo = BigInt(q.quote?.min_amount_out ?? (zec * 98n) / 100n);
      if (zec <= 0n) throw new Aviso("NEAR Intents gives no price for that in ZEC now. Try again in a while");
    }
    const [x, cuanto] = zec ? [ZEC, zec] : [m, entra];
    const q = await as.withdraw(agent_id, { asset: x.asset, amount: cuanto.toString(), chain: red, recipient: destino, dry: true });
    if (mal(q)) throw new Aviso(`NEAR Intents would not pay that address: ${mal(q).code}${mal(q).detail ? `, ${mal(q).detail}` : ""}`);
    return { zec, minimo, llega: BigInt(q.quote?.amount_out ?? 0), x };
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
      return this.cerrar(s);
    }
    if (s && !simular) {
      this.decir(`There is a way out that was not finished: ${s.cantidad} ${s.simbolo} to ${s.destino}. Going on with it.`);
      return this.seguir(s);
    }
    const d = destinoDe(hacia, red);
    const hay = await this.ag.saldo({ callado: true });
    const todo = String(cantidad ?? "").toLowerCase() === "all";
    if (!todo && !(Number(cantidad) > 0)) throw new Aviso("cash-out needs --amount: how much, in USDC or USDT, or «all»");
    const m = clave ? moneda(clave) : Object.values(MONEDAS).filter((x) => Number(hay[x.clave]) > 0).sort((a, b) => Number(hay[b.clave]) - Number(hay[a.clave]))[0];
    if (!m) throw new Aviso("the reserve is empty: there is nothing to take out");
    const tiene = aAtomico(hay[m.clave], m.decimales);
    const entra = todo ? tiene : aAtomico(cantidad, m.decimales);
    if (entra <= 0n) throw new Aviso(`the reserve has no ${m.simbolo}`);
    if (entra > tiene) throw new Aviso(`the reserve has ${hay[m.clave]} ${m.simbolo}, less than that`);
    const importe = deAtomico(entra, m.decimales);
    const v = await this.presupuestar({ red: d.red, destino: d.direccion, m, entra });
    const queda = deAtomico(tiene - entra, m.decimales);
    const llega = `${deAtomico(v.llega, v.x.decimales)} ${v.x.simbolo}`;
    this.decir(
      `${importe} ${m.simbolo} out of the reserve: about ${llega} would arrive, after NEAR Intents' fees.`,
      `  To ${d.direccion}, on ${d.red === "zec" ? "Zcash" : "BNB Chain"}`,
      ...(d.red !== "zec" ? ["  WARNING: on BNB Chain everybody sees this payment and its address. If your wallet is there, a reserve that has left is tied to it. Zcash (u1…) leaves nothing on BNB Chain."]
        : d.blindada ? ["  It arrives in Zcash's shielded pool, and nothing appears on BNB Chain. NEAR's bridge publishes the address and the amount of what it pays: use an address you have not given to anybody, and it says nothing about you."]
          : ["  WARNING: a t1… address is public, and so is everything it does. A unified one (u1…) keeps the money in the shielded pool."]),
      `  The reserve keeps ${queda} ${m.simbolo}.${Number(queda) < 1 ? " Your loan is left without a defense until you top it up." : " If that is less than a rescue needs, top it up before the weekend."}`,
    );
    if (simular) return { ...v, simulada: true };
    const pol = (await this.ag.politicaActual()).policy;
    if (!pol) throw new Aviso("the current policy is not ready yet (policy_not_ready)");
    s = anotar(this.datos, {
      estado: "firmando", creada: new Date().toISOString(), red: d.red, destino: d.direccion, asset: m.asset, simbolo: m.simbolo, cantidad: importe, entra: entra.toString(), minimo: v.minimo?.toString() ?? null,
      antes: { actions: pol.actions, assets: pol.assets, limites: pol.limits?.per_transaction ?? {}, diario: pol.budget?.daily_usd ?? null, destino: pol.destinations.list.some((x) => x.chain === d.red && x.address === d.direccion) },
    }, {});
    const precio = Number(importe);
    const nueva = abrirSalida(pol, { red: d.red, destino: d.direccion, m, entra: (entra * 102n) / 100n, zec: v.zec ? (v.zec * 115n) / 100n : null, gastoUsd: precio * (v.zec ? 2 : 1) * HOLGURA });
    this.decir("", "First signature: it opens the way out, to that address only.");
    await this.ag.firmarPolitica(nueva, [`Open a way out of the reserve: ${importe} ${m.simbolo} to ${d.direccion} on ${d.red === "zec" ? "Zcash" : "BNB Chain"}`, "A second signature closes it when the money has left."], [], { sal: { chain: d.red, address: d.direccion } });
    return this.seguir(anotar(this.datos, s, { estado: "abierta" }));
  }

  /** From wherever it stopped to the end. */
  async seguir(s) {
    const { agent_id } = this.ag.agente();
    if (s.estado === "abierta" && s.red === "zec") {
      this.decir("Turning it into ZEC inside the confidential balance…");
      anotar(this.datos, s, { estado: "cambiando", clave_cambio: createIdempotencyKey(), pide_cambio: { origin_asset: s.asset, destination_asset: ZEC.asset, amount: s.entra, min_amount_out: ((BigInt(s.minimo) * 99n) / 100n).toString(), note: "Shield: way out of the reserve" } });
    }
    if (s.estado === "cambiando" || s.estado === "enviando") await this.retomar(s);
    if (s.estado === "abierta" || s.estado === "cambiada") {
      let [asset, sale] = [s.asset, BigInt(s.entra)];
      if (s.red === "zec") {
        const filas = (await this.ag.api.getBalances(agent_id)).balances ?? [];
        const z = filas.find((x) => x.asset_id === ZEC.asset);
        const tengo = BigInt(z?.available_raw ?? z?.balance_raw ?? "0");
        [asset, sale] = [ZEC.asset, tengo > 0n && tengo < BigInt(s.zec) ? tengo : BigInt(s.zec)];
      }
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
    const atras = !cambio && s.red === "zec" ? "cambiada" : "abierta";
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
      `Sent: ${s.llego ? `${s.llego} ${x.simbolo}` : "done"} · operation ${s.op_envio}`,
      ...(s.tx ? [`  ${s.red === "zec" ? `Zcash transaction ${s.tx}` : `https://bscscan.com/tx/${s.tx}`}`] : []),
    );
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
    this.decir("", "Second signature: it closes the way out. Your rules go back to what they were, and the agent can only pay your sealed vaults.");
    try {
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
