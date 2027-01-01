// Two loans against the same share, both taken on purpose to the edge of Lista's limit: one with Shield behind it, and
// one with nothing. This writes down how far from the limit each of them was, and what was done to them, for the
// website to show (web/gemelos.js). It reads BNB Chain and nothing else: it holds no key, and it cannot touch either
// loan. deploy/gemelos.sh turns it on.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Interface, getAddress } from "ethers";
import { MOOLAH } from "./config.mjs";

const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
/** NVIDIA's market on Lista, in USDC. Its identifier is the hash of the other five, so none of them can change. */
export const MERCADO = {
  symbol: "NVDAB",
  id: "0x0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a",
  loan: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
  collateral: "0x02Fca66C1D1aFB4E2A7884261eB00F63598a7436",
  oracle: "0x526D09c604A17D98cb1f260a7774A239990dbDfb",
  irm: "0xFe7dAe87Ebb11a7BEB9F534BB23267992d9cDe7c",
  lltv: 750000000000000000n,
};
/** The project's own loan, the one the website opens with. */
export const CON = "0xFcC4343f766Af57a157BCe775631eaC1736a3b38";

const LISTA = new Interface([
  "function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
  "function market(bytes32 id) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)",
  "function getPrice((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams) view returns (uint256)",
  "event Borrow(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares)",
  "event Repay(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares)",
  "event SupplyCollateral(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets)",
  "event WithdrawCollateral(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets)",
  "event Liquidate(bytes32 indexed id, address indexed caller, address indexed borrower, uint256 repaidAssets, uint256 repaidShares, uint256 seizedAssets, uint256 badDebtAssets, uint256 badDebtShares)",
]);
const VARIAS = new Interface([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])",
  "function getBlockNumber() view returns (uint256)",
  "function getCurrentBlockTimestamp() view returns (uint256)",
]);
/** What is kept of each of Lista's events. */
const SUCESOS = { Borrow: "borrowed", Repay: "repaid", SupplyCollateral: "added", WithdrawCollateral: "removed", Liquidate: "liquidated" };

/** How near the limit is the edge, in points of what the shares are worth. */
export const AL_BORDE = 2;
/** Near the edge it looks every 20 seconds. Otherwise, once a minute is enough. */
export const PASO_MS = 20_000;
export const DESCANSO_MS = 60_000;
/** A quiet stretch keeps one point every five minutes. */
const QUIETO_MS = 5 * 60_000;
/** How long it goes on looking once the second loan is over, so that the page shows what came after. */
export const COLA_MS = 30 * 60_000;
/** The blocks that one question about events may cover. */
const TRAMO = 2_000;
const MAX_PUNTOS = 3_000;

const num = (x, d = 18) => Number(x) / 10 ** d;
const redondo = (x, d) => Number(x.toFixed(d));
const hex = (n) => `0x${BigInt(n).toString(16)}`;

/** An address of BNB Chain as it is written. One with a letter wrong is told apart by its capitals. */
export function direccion(x) {
  try {
    return getAddress(x);
  } catch {
    throw new Error(`${x} is not an address of BNB Chain, or it has a letter wrong: copy it again`);
  }
}

/** One question to a BNB Chain node. */
export function preguntar(url, { fetch = globalThis.fetch, espera = 15_000 } = {}) {
  return async (method, params) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(espera) });
    const j = await r.json().catch(() => null);
    // the address of a private node carries its key, so it never goes in a message
    if (!j || j.error || j.result === undefined) throw new Error(`BNB Chain's node did not answer ${method}: ${String(j?.error?.message ?? `HTTP ${r.status}`).replaceAll(url, "…").slice(0, 200)}`);
    return j.result;
  };
}

/** Both loans, as one block has them. `ltv`, what is owed as a percentage of what the shares are worth. */
export async function leerPar({ pedir, con, sin, mercado = MERCADO }) {
  const par = [con, sin];
  const calls = [
    ...par.map((a) => [MOOLAH, LISTA.encodeFunctionData("position", [mercado.id, a])]),
    [MOOLAH, LISTA.encodeFunctionData("market", [mercado.id])],
    [MOOLAH, LISTA.encodeFunctionData("getPrice", [[mercado.loan, mercado.collateral, mercado.oracle, mercado.irm, mercado.lltv]])],
    [MULTICALL, VARIAS.encodeFunctionData("getBlockNumber")],
    [MULTICALL, VARIAS.encodeFunctionData("getCurrentBlockTimestamp")],
  ].map(([target, callData]) => ({ target, allowFailure: false, callData }));
  const r = VARIAS.decodeFunctionResult("aggregate3", await pedir("eth_call", [{ to: MULTICALL, data: VARIAS.encodeFunctionData("aggregate3", [calls]) }, "latest"]))[0].map((x) => x.returnData);
  const m = LISTA.decodeFunctionResult("market", r[2]);
  const [precio] = LISTA.decodeFunctionResult("getPrice", r[3]);
  const uno = (data) => {
    const p = LISTA.decodeFunctionResult("position", data);
    // the debt rounds up, as Lista's own contract does (SharesMathLib.toAssetsUp)
    const arriba = p.borrowShares * (m.totalBorrowAssets + 1n), entre = m.totalBorrowShares + 1_000_000n;
    const debe = p.borrowShares ? (arriba + entre - 1n) / entre : 0n;
    const vale = (p.collateral * precio) / 10n ** 36n;
    return { debt: num(debe), shares: num(p.collateral), ltv: vale ? Number((debe * 10_000_000n) / vale) / 100_000 : 0 };
  };
  return { bloque: Number(BigInt(r[4])), t: Number(BigInt(r[5])) * 1000, precio: num(precio, 36), con: uno(r[0]), sin: uno(r[1]) };
}

/** What was done to either of them between two blocks. */
export async function leerSucesos({ pedir, con, sin, desde, hasta, mercado = MERCADO }) {
  const temas = Object.keys(SUCESOS).map((n) => LISTA.getEvent(n).topicHash);
  const logs = await pedir("eth_getLogs", [{ address: MOOLAH, topics: [temas, mercado.id], fromBlock: hex(desde), toBlock: hex(hasta) }]);
  const out = [], horas = new Map();
  for (const l of logs) {
    const e = LISTA.parseLog(l);
    const de = getAddress(e.args.borrower ?? e.args.onBehalf);
    if (l.removed || (de !== con && de !== sin)) continue;
    if (!horas.has(l.blockNumber)) horas.set(l.blockNumber, l.blockTimestamp ?? (await pedir("eth_getBlockByNumber", [l.blockNumber, false])).timestamp);
    const x = { t: Number(BigInt(horas.get(l.blockNumber))) * 1000, who: de === con ? "with" : "without", what: SUCESOS[e.name], tx: l.transactionHash };
    if (e.name === "Liquidate") Object.assign(x, { usdc: redondo(num(e.args.repaidAssets), 6), shares: redondo(num(e.args.seizedAssets), 8), by: getAddress(e.args.caller) });
    else if (e.name === "Borrow") x.usdc = redondo(num(e.args.assets), 6);
    else if (e.name === "Repay") Object.assign(x, { usdc: redondo(num(e.args.assets), 6), by: getAddress(e.args.caller) });
    else x.shares = redondo(num(e.args.assets), 8);
    out.push(x);
  }
  return out;
}

/** Whether a repayment came from Shield: its vault calls Lista, and not the wallet whose loan it is. */
export const deShield = (e, con) => e.who === "with" && e.what === "repaid" && e.by !== con;

export class Gemelos {
  /** `pedir(method, params)`, a BNB Chain node. `archivo`, what the website reads. */
  constructor({ pedir, archivo, con = CON, sin, mercado = MERCADO, decir = () => {} }) {
    Object.assign(this, { pedir, archivo, mercado, decir, con: direccion(con), sin: direccion(sin) });
    if (this.con === this.sin) throw new Error("the two loans are the same one");
    this.j = this.cargar();
  }

  cargar() {
    const nuevo = {
      format: 1, market: { symbol: this.mercado.symbol, id: this.mercado.id, lltv: num(this.mercado.lltv) * 100 },
      with: this.con, without: this.sin, block: null, edge: null, over: null, columns: ["t", "price", "withLtv", "withoutLtv", "withDebt", "withoutDebt", "withShares", "withoutShares"], points: [], events: [],
    };
    if (!existsSync(this.archivo)) return nuevo;
    try {
      const j = JSON.parse(readFileSync(this.archivo, "utf8"));
      // another pair of loans is another story
      return j.format === 1 && j.with === this.con && j.without === this.sin && Array.isArray(j.points) && Array.isArray(j.events) ? j : nuevo;
    } catch {
      return nuevo;
    }
  }

  guardar() {
    writeFileSync(`${this.archivo}.tmp`, `${JSON.stringify(this.j)}\n`, { mode: 0o640 });
    renameSync(`${this.archivo}.tmp`, this.archivo);
  }

  /** One look. Returns the pair, and how long to wait until the next one: null, when it is over. */
  async mirar() {
    const { j, pedir, con, sin, mercado } = this;
    const p = await leerPar({ pedir, con, sin, mercado });
    this.anotar(p);
    try {
      await this.ponerseAlDia(p.bloque);
      this.sordo = false;
    } catch (e) {
      // a node that gives no events now gives them later: the loans are still read meanwhile
      if (!this.sordo) this.decir(`WARNING: ${e.message}`);
      this.sordo = true;
    }
    const lltv = j.market.lltv, cerca = (x) => x.debt > 0 && lltv - x.ltv <= AL_BORDE;
    j.edge = { with: j.edge?.with ?? (cerca(p.con) ? p.t : null), without: j.edge?.without ?? (cerca(p.sin) ? p.t : null) };
    // it is over when the one with nothing behind it has been liquidated, or somebody has paid it off
    const fin = j.events.filter((e) => e.who === "without" && (e.what === "liquidated" || (e.what === "repaid" && !p.sin.debt))).at(-1);
    if (fin && j.edge.without && p.t - fin.t >= COLA_MS) j.over = fin.t;
    this.guardar();
    return { ...p, espera: j.over ? null : [p.con, p.sin].some(cerca) ? PASO_MS : DESCANSO_MS };
  }

  /** What was done to them in the blocks since the last look. The first one goes back some minutes, for a loan that is at the
   * edge already. */
  async ponerseAlDia(bloque) {
    const { j, pedir, con, sin, mercado } = this;
    let desde = j.block === null ? Math.max(0, bloque - TRAMO) : j.block + 1;
    while (desde <= bloque) {
      const hasta = Math.min(bloque, desde + TRAMO - 1);
      for (const e of await leerSucesos({ pedir, con, sin, desde, hasta, mercado })) {
        if (j.events.some((x) => x.tx === e.tx && x.what === e.what && x.who === e.who)) continue;
        j.events.push(e);
        this.decir(`${e.who === "with" ? "With Shield" : "With nothing"}: ${deShield(e, con) ? "paid by Shield" : e.what}${e.usdc ? ` ${e.usdc.toFixed(2)} USDC` : ""}${e.shares ? ` ${e.shares} ${mercado.symbol}` : ""} · https://bscscan.com/tx/${e.tx}`);
      }
      j.block = hasta;
      desde = hasta + 1;
    }
  }

  /** A point, if it says something that the last one doesn't. */
  anotar(p) {
    const q = [p.t, redondo(p.precio, 4), redondo(p.con.ltv, 3), redondo(p.sin.ltv, 3), redondo(p.con.debt, 4), redondo(p.sin.debt, 4), redondo(p.con.shares, 8), redondo(p.sin.shares, 8)];
    const a = this.j.points.at(-1), s = this.saltado;
    this.saltado = null;
    if (a && q[0] <= a[0]) return;
    const cambia = !a || q.slice(4).some((x, i) => Math.abs(x - a[i + 4]) > (i < 2 ? 0.01 : 0)) || Math.abs(q[1] / a[1] - 1) >= 0.0002;
    if (!cambia && q[0] - a[0] < QUIETO_MS) { this.saltado = q; return; }
    // where a change begins: the look just before it, so that the line goes straight up and not along a slope
    if (cambia && s && s[0] > a[0]) this.j.points.push(s);
    this.j.points.push(q);
    if (this.j.points.length > MAX_PUNTOS) this.j.points.splice(1, this.j.points.length - MAX_PUNTOS);
  }

  /** What to say of them on a screen. */
  contar(p) {
    const lltv = this.j.market.lltv;
    const uno = (t, x) => {
      if (!x.debt) return `  ${t}: owes nothing${x.shares ? `, with ${x.shares.toFixed(4)} ${this.mercado.symbol} on Lista` : ", and has no shares on Lista"}`;
      const limite = (p.precio * x.ltv) / lltv;
      return `  ${t}: owes ${x.debt.toFixed(2)} USDC on ${x.shares.toFixed(4)} ${this.mercado.symbol}, ${x.ltv.toFixed(2)} % of what they are worth. ${x.ltv < lltv ? `Lista's limit, ${lltv} %, is at $${limite.toFixed(2)} a share: ${((1 - x.ltv / lltv) * 100).toFixed(2)} % under today's $${p.precio.toFixed(2)}` : `That is over Lista's limit, ${lltv} %: its shares can be taken now`}`;
    };
    return [uno("With Shield ", p.con), uno("With nothing", p.sin)];
  }
}

/** The loop of the service. A look that fails is tried again a minute later. */
export async function seguir(g, { dormir = (ms) => new Promise((ok) => setTimeout(ok, ms)), decir = () => {} } = {}) {
  if (g.j.over) return null; // it was over already: a server that starts again has nothing to do
  for (let primera = true; ; primera = false) {
    let p = null;
    try {
      p = await g.mirar();
      if (primera) decir("Watching both:", ...g.contar(p));
    } catch (e) {
      decir(`WARNING: ${e.message}`);
    }
    if (p && p.espera === null) return p;
    await dormir(p?.espera ?? DESCANSO_MS);
  }
}

// for the tests, that stand in for the node
export { LISTA, VARIAS };
