// Gas for the keeper from another network. 1Click (NEAR Intents' swap service) gives a one-time
// deposit address on, say, Base: USDC sent there arrives as BNB on BNB Smart Chain at the keeper's
// address, paid from NEAR Intents' own BSC wallets, which everyone shares. The keeper's gas then has
// no link to the borrower's wallet, and the agent's confidential balance is not touched: its policy
// can still pay only the sealed vaults.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { aAtomico, deAtomico, direccion } from "./politica.mjs";

export const UNO_CLICK = "https://1click.chaindefuser.com";
/** Names people use for the networks 1Click knows by a short code. */
const REDES = { arbitrum: "arb", ethereum: "eth", polygon: "pol", optimism: "op", avalanche: "avax", solana: "sol" };
/** Networks whose addresses are EVM addresses (the refund address is checked as one). */
const EVM = new Set(["base", "arb", "eth", "op", "pol", "avax", "bera", "gnosis"]);
const FINALES = new Set(["SUCCESS", "REFUNDED", "FAILED"]);
/** How long the deposit address takes a deposit: 1Click refunds one that arrives later. */
const PLAZO_MS = 24 * 3600_000;
const MOTIVOS = { QUOTE_EXPIRED: "the deposit arrived after the deadline", SLIPPAGE_EXCEEDED: "the price moved more than 1 %", DEPOSIT_TOO_SMALL: "the deposit was smaller than asked" };

export class ErrorRecarga extends Error {}

function guardar(ruta, valor) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${ruta}.tmp`, ruta);
}

const minus = (x) => String(x ?? "").toLowerCase();

export class Recarga {
  /** @param {{datos: string, fetch?: typeof fetch, url?: string, clave?: string, ahora?: () => number}} o */
  constructor(o) {
    this.datos = o.datos;
    this.fetch = o.fetch ?? globalThis.fetch;
    this.url = o.url ?? UNO_CLICK;
    this.clave = o.clave ?? process.env.ONE_CLICK_API_KEY ?? null;
    this.ahora = o.ahora ?? Date.now;
  }

  ruta() {
    return join(this.datos, "recargas.json");
  }

  historial() {
    return existsSync(this.ruta()) ? JSON.parse(readFileSync(this.ruta(), "utf8")) : [];
  }

  async llamar(metodo, camino, cuerpo) {
    let r;
    try {
      r = await this.fetch(this.url + camino, {
        method: metodo,
        headers: { accept: "application/json", ...(cuerpo ? { "content-type": "application/json" } : {}), ...(this.clave ? { authorization: `Bearer ${this.clave}` } : {}) },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw new ErrorRecarga(`1Click cannot be reached (${e?.message ?? e})`);
    }
    const texto = await r.text();
    let j = null;
    try {
      j = JSON.parse(texto);
    } catch { /* not JSON */ }
    if (!r.ok) throw Object.assign(new ErrorRecarga(`1Click refused it: ${j?.message ?? j?.error ?? texto.slice(0, 200)}`), { rechazo: r.status === 400 || r.status === 422, motivo: j?.message ?? j?.error ?? null });
    return j;
  }

  /** The tokens 1Click swaps (assetId, blockchain, symbol, decimals, contractAddress...). */
  async tokens() {
    const t = await this.llamar("GET", "/v0/tokens");
    if (!Array.isArray(t)) throw new ErrorRecarga("1Click's token list has an unknown format");
    return t;
  }

  /**
   * What `cantidad` (atomic) of `origen` would leave at an address on another network, after fees: 1Click's
   * price, asked dry. It gives no deposit address and keeps nothing, and it refuses an address or an amount
   * it would not pay.
   */
  async tantear({ origen, destino, cantidad, recibe }) {
    const r = await this.llamar("POST", "/v0/quote", {
      dry: true,
      swapType: "EXACT_INPUT",
      slippageTolerance: 100,
      originAsset: origen,
      depositType: "ORIGIN_CHAIN",
      destinationAsset: destino,
      amount: cantidad.toString(),
      // it asks for one always, and a dry quote never uses it: another at random each time, which is
      // nobody's and says nothing. It does not take the addresses everybody burns money at.
      refundTo: direccion(`0x${randomBytes(20).toString("hex")}`),
      refundType: "ORIGIN_CHAIN",
      recipient: recibe,
      recipientType: "DESTINATION_CHAIN",
      deadline: new Date(this.ahora() + 3600_000).toISOString(),
    });
    return BigInt(r?.quote?.amountOut ?? 0);
  }

  /** BNB itself on BNB Smart Chain: the gas token, not a BEP-20 contract. */
  static bnb(tokens) {
    const c = tokens.filter((t) => t.blockchain === "bsc" && String(t.symbol).toUpperCase() === "BNB");
    return c.find((t) => !t.contractAddress) ?? (c.length === 1 ? c[0] : null);
  }

  /**
   * Asks 1Click for a deposit address: `cantidad` of `moneda` sent there on `red` arrives as BNB at
   * `keeper`. Checks that 1Click's answer pays exactly that address, in BNB, and refunds `reembolso`.
   */
  async cotizar({ red, moneda = "usdc", cantidad, reembolso, keeper }) {
    if (!red) throw new ErrorRecarga("say where the money comes from: --chain base (or arbitrum, ethereum...)");
    const cadena = REDES[minus(red)] ?? minus(red);
    if (cadena === "bsc" || cadena === "bnb") throw new ErrorRecarga("from BNB Chain itself, send BNB straight to the keeper: this is for another network");
    if (!cantidad) throw new ErrorRecarga("say how much: --amount 2 (in the currency you send)");
    if (!reembolso) throw new ErrorRecarga(`say where a failed swap goes back to: --refund <your address on ${cadena}>, the wallet you pay from`);
    const destinoKeeper = direccion(keeper);
    if (EVM.has(cadena)) direccion(reembolso);
    const tokens = await this.tokens();
    const bnb = Recarga.bnb(tokens);
    if (!bnb) throw new ErrorRecarga("1Click lists no BNB on BNB Smart Chain right now");
    const desde = tokens.find((t) => t.blockchain === cadena && minus(t.symbol) === minus(moneda));
    if (!desde) {
      const hay = [...new Set(tokens.filter((t) => t.blockchain === cadena).map((t) => t.symbol))];
      throw new ErrorRecarga(hay.length ? `1Click takes no ${moneda} on ${cadena}; it takes: ${hay.slice(0, 20).join(", ")}` : `1Click knows no network called ${red}`);
    }
    const pedido = {
      dry: false,
      swapType: "EXACT_INPUT",
      slippageTolerance: 100,
      originAsset: desde.assetId,
      depositType: "ORIGIN_CHAIN",
      destinationAsset: bnb.assetId,
      amount: aAtomico(cantidad, desde.decimals).toString(),
      refundTo: reembolso,
      refundType: "ORIGIN_CHAIN",
      recipient: destinoKeeper,
      recipientType: "DESTINATION_CHAIN",
      deadline: new Date(this.ahora() + PLAZO_MS).toISOString(),
    };
    const r = await this.llamar("POST", "/v0/quote", pedido);
    const q = r?.quote ?? {};
    const eco = r?.quoteRequest ?? pedido;
    const fallos = [];
    if (typeof q.depositAddress !== "string" || !q.depositAddress) fallos.push("it gave no deposit address");
    if (minus(eco.recipient) !== destinoKeeper || eco.recipientType !== "DESTINATION_CHAIN") fallos.push(`it pays ${eco.recipient}, not the keeper`);
    if (eco.destinationAsset !== bnb.assetId) fallos.push(`it pays ${eco.destinationAsset}, not BNB`);
    if (eco.originAsset !== desde.assetId || String(eco.amount) !== pedido.amount) fallos.push("it is for another amount or currency");
    if (minus(eco.refundTo) !== minus(reembolso)) fallos.push(`it refunds ${eco.refundTo}, not your address`);
    if (!(BigInt(q.amountOut ?? 0) > 0n)) fallos.push("it would deliver nothing");
    if (fallos.length) throw new ErrorRecarga(`1Click's answer does not match what Shield asked for, so do not send anything: ${fallos.join("; ")}`);
    const entra = Number(q.amountInUsd ?? NaN);
    const sale = Number(q.amountOutUsd ?? NaN);
    const perdida = Number.isFinite(entra) && Number.isFinite(sale) && entra > 0 ? (1 - sale / entra) * 100 : null;
    if (perdida !== null && perdida > 10) throw new ErrorRecarga(`fees would take ${perdida.toFixed(1)}% of it: send more, or try later`);
    const rec = {
      creada: new Date(this.ahora()).toISOString(),
      red: cadena,
      moneda: desde.symbol,
      envia: q.amountInFormatted ?? deAtomico(q.amountIn ?? pedido.amount, desde.decimals),
      recibe: q.amountOutFormatted ?? deAtomico(q.amountOut, bnb.decimals),
      recibe_minimo: q.minAmountOut ? deAtomico(q.minAmountOut, bnb.decimals) : null,
      perdida_pct: perdida === null ? null : Number(perdida.toFixed(2)),
      deposito: q.depositAddress,
      memo: q.depositMemo ?? null,
      // the request's deadline is the one that counts: quote.deadline is when 1Click stops watching
      antes_de: pedido.deadline,
      keeper: destinoKeeper,
      reembolso,
      bnb: bnb.assetId,
      estado: "PENDING_DEPOSIT",
    };
    guardar(this.ruta(), [...this.historial(), rec]);
    return rec;
  }

  /** Asks 1Click how each unfinished top-up is going and records it. Returns the history. */
  async revisar() {
    const h = this.historial();
    for (const rec of h) {
      if (FINALES.has(rec.estado)) continue;
      const s = await this.llamar("GET", `/v0/status?depositAddress=${encodeURIComponent(rec.deposito)}${rec.memo ? `&depositMemo=${encodeURIComponent(rec.memo)}` : ""}`);
      rec.estado = s?.status ?? rec.estado;
      rec.revisada = new Date(this.ahora()).toISOString();
      const d = s?.swapDetails ?? {};
      const tx = (d.destinationChainTxHashes ?? [])[0];
      if (rec.estado === "SUCCESS" && tx?.hash) rec.tx_bsc = tx.hash;
      if (d.amountOutFormatted) rec.recibido = d.amountOutFormatted;
      if (rec.estado === "REFUNDED") {
        rec.devuelto = d.refundedAmountFormatted ?? null;
        rec.motivo = d.refundReason ?? null;
        rec.tx_devolucion = tx?.hash ?? null;
      }
    }
    guardar(this.ruta(), h);
    return h;
  }
}

/** One line per top-up, for the terminal. */
export function lineaRecarga(r) {
  const estado = { PENDING_DEPOSIT: "waiting for your deposit", KNOWN_DEPOSIT_TX: "deposit seen", PROCESSING: "swapping", SUCCESS: "done", INCOMPLETE_DEPOSIT: "deposit too small", REFUNDED: "refunded to you", FAILED: "failed" }[r.estado] ?? r.estado;
  const recibido = r.estado === "SUCCESS" ? ` · ${r.recibido ?? r.recibe} BNB arrived${r.tx_bsc ? ` · https://bscscan.com/tx/${r.tx_bsc}` : ""}`
    : r.estado === "REFUNDED" ? `${r.devuelto ? `: ${r.devuelto} ${r.moneda} to ${r.reembolso}` : ""}${r.motivo ? ` · ${MOTIVOS[r.motivo] ?? r.motivo}` : ""}${r.tx_devolucion ? ` · tx ${r.tx_devolucion}` : ""}` : "";
  return `${r.creada.slice(0, 16).replace("T", " ")} · ${r.envia} ${r.moneda} on ${r.red} → about ${r.recibe} BNB for ${r.keeper.slice(0, 6)}…${r.keeper.slice(-4)} · ${estado}${recibido}`;
}
