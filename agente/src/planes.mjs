// What somebody signs once and their agent does later. Each loan of whoever has an agent here (personas.mjs) lives at an
// address of its own, that comes out of their wallet's words and that nothing ties to the wallet or to the other loans. All
// that is done there goes in one transaction, written and signed in their phone before the money has left: buying the
// share, locking it, borrowing, and the dollars straight back to their confidential balance. Or the whole way back.
//
// The agent keeps it signed, pays that address, and sends it when the money is there: right away, or at an hour that nobody
// chose. It can't change a letter of it, and nobody has to have their phone open. It leaves by the door, as everything
// else from here, so no node sees who is behind that address. And before it takes it, it reads each step: the phone shows
// them to its owner, but only here is it known whose is the address that the money comes back to.
//
// One transaction for several steps takes the address to act as a contract that does them in order, or none of them
// (EIP-7702). It is always the same one, Simple7702Account, by the people of ERC-4337; only the address itself can order it
// anything.
import { createHash } from "node:crypto";
import { AbiCoder, Interface, Transaction, dataLength, dataSlice, keccak256 } from "ethers";
import { Aviso } from "./agente.mjs";
import { CASAS, MONEDAS, MOOLAH } from "./config.mjs";
import { COMPTROLLER, MERCADOS_VENUS } from "./venus.mjs";

export const DELEGADO = "0x4Cd241E8d1510e30b2076397afc7508Ae59C66c9";
/** What can be asked for, and whether the loan is looked after from then on: null, as it was. */
export const QUE = { open: true, borrow: true, buy: null, sell: null, repay: null, close: false, free: false, back: null };
/** The most that one of these may cost in fees: many times what any of them takes. */
const TOPE_GAS = 2n * 10n ** 16n;
const LARGO = 24_000;
/** While it may still be that the node hasn't seen the money yet, in milliseconds since it was paid. */
const PACIENCIA_MS = 90_000;

const iCuenta = new Interface(["error ExecuteError(uint256 index, bytes reason)", "error Error(string)"]);
const igual = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const hex = (x) => `0x${BigInt(x).toString(16)}`;

/** A signed transaction, as it has to be to be kept here: from that address to itself. Throws if it isn't. */
export function leerFirmada(cruda, { de, cadena = 56n }) {
  let t;
  if (typeof cruda !== "string" || cruda.length > LARGO || !/^0x([0-9a-f]{2})+$/.test(cruda)) throw new Aviso("that isn't a signed transaction");
  try { t = Transaction.from(cruda); } catch { throw new Aviso("that isn't a signed transaction"); }
  if (!t.from || !igual(t.from, de)) throw new Aviso("that address hasn't signed it");
  if (!t.to || !igual(t.to, de)) throw new Aviso("what is kept here is what an address does by itself");
  if (t.chainId !== cadena) throw new Aviso("it is for another chain");
  if ((t.authorizationList ?? []).some((a) => !igual(a.address, DELEGADO) || BigInt(a.chainId) !== cadena)) throw new Aviso("it would hand the address over to a contract that isn't the one that is used here");
  if (t.gasLimit * (t.maxFeePerGas ?? t.gasPrice ?? 0n) > TOPE_GAS) throw new Aviso("its fee is far more than it should be");
  return t;
}

const MERCADO = "(address loanToken,address collateralToken,address oracle,address irm,uint256 lltv)";
const iPasos = new Interface([
  "function executeBatch((address target,uint256 value,bytes data)[] calls)",
  "function approve(address spender,uint256 amount)", "function transfer(address to,uint256 amount)",
  "function multicall(uint256 deadline,bytes[] parts)", "function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum) params)",
  `function supplyCollateral(${MERCADO} market,uint256 assets,address onBehalf,bytes extra)`, `function borrow(${MERCADO} market,uint256 assets,uint256 shares,address onBehalf,address receiver)`,
  `function repay(${MERCADO} market,uint256 assets,uint256 shares,address onBehalf,bytes extra)`, `function withdrawCollateral(${MERCADO} market,uint256 assets,address onBehalf,address receiver)`,
]);

/** What is done at Venus: there, only whoever calls can borrow or take out, and it goes to them. */
const iVenus = new Interface([
  "function mint(uint256 n)", "function enterMarkets(address[] l)", "function borrow(uint256 n)", "function repayBorrow(uint256 n)", "function redeem(uint256 n)", "function redeemUnderlying(uint256 n)",
]);

/**
 * Every step of what is done at the address `de`, whose loan is of `mercado` against `token`. Nothing may go anywhere but to
 * that address and to `vuelve`, which takes one payment and no more, and nothing may be done but in that market, Lista's or
 * Venus's, and at the two exchanges. Throws if something would. Returns whether `vuelve` is paid.
 */
export function revisarPasos(data, { de, mercado, token, vuelve = null }) {
  const no = (que) => { throw new Aviso(`that isn't done from here: ${que}`); };
  const suyo = (a) => igual(a, de), dolares = (a) => igual(a, MONEDAS.usdc.token), casa = (a) => Object.values(CASAS).some((c) => igual(c, a));
  const v = MERCADOS_VENUS.find((m) => m.mercado === mercado) ?? null;
  let pasos, pagos = 0;
  try { pasos = [...iPasos.decodeFunctionData("executeBatch", data).calls]; } catch { no("it isn't a list of steps"); }
  for (const { target, value, data: d } of pasos) {
    let x = null;
    try { x = (v && iVenus.parseTransaction({ data: d })) || iPasos.parseTransaction({ data: d }); } catch { /* it has that name and isn't it */ }
    if (value !== 0n) no("a step sends BNB");
    const a = x?.args;
    if (x?.name === "approve") {
      if (!(dolares(target) || igual(target, token)) || !(casa(a.spender) || igual(a.spender, !v ? MOOLAH : dolares(target) ? v.cobra : v.guarda))) no("somebody else would be let take something");
    } else if (x?.name === "transfer") {
      if (!dolares(target) || !vuelve || !igual(a.to, vuelve)) no("money would go somewhere else");
      pagos++;
    } else if (x?.name === "multicall") {
      if (!casa(target)) no("that isn't an exchange that is used here");
      for (const y of a.parts) {
        let z = null;
        try { z = iPasos.parseTransaction({ data: y }); } catch { /* as before */ }
        if (z?.name !== "exactInput" || !suyo(z.args.params.recipient)) no("what is swapped would go to somebody else");
        const { path } = z.args.params, n = dataLength(path), dos = [dataSlice(path, 0, 20), dataSlice(path, n - 20)];
        if (!(dos.some(dolares) && dos.some((t) => igual(t, token)))) no("it would be swapped for something else");
      }
    } else if (v) {
      const alli = { mint: v.guarda, redeem: v.guarda, redeemUnderlying: v.guarda, borrow: v.cobra, repayBorrow: v.cobra, enterMarkets: COMPTROLLER }[x?.name];
      if (!alli) no("there is a step that nobody knows here");
      if (!igual(target, alli) || (x.name === "enterMarkets" && !(a.l.length === 1 && igual(a.l[0], v.guarda)))) no("it isn't the market of that loan");
    } else if (["supplyCollateral", "borrow", "repay", "withdrawCollateral"].includes(x?.name)) {
      if (!igual(target, MOOLAH) || keccak256(AbiCoder.defaultAbiCoder().encode([MERCADO], [a.market])) !== mercado) no("it isn't the market of that loan");
      if (!suyo(a.onBehalf) || ("supplyCollateral repay".includes(x.name) && a.extra !== "0x")) no("it would be done for another loan");
      if (x.name === "withdrawCollateral" && !suyo(a.receiver)) no("the shares would go to somebody else");
      if (x.name === "borrow" && !suyo(a.receiver)) {
        if (!vuelve || !igual(a.receiver, vuelve)) no("what is borrowed would go to somebody else");
        pagos++;
      }
    } else no("there is a step that nobody knows here");
  }
  if (pagos > 1) no("the address that it comes back to takes one payment only");
  return pagos === 1;
}

/** Why the chain refuses it, as its contracts say it: {paso, porque}. `e` is a node's error: {message, data}. */
export function porQueNo(e) {
  const abre = (d) => { try { return iCuenta.parseError(d); } catch { return null; } };
  const d = typeof e?.data === "string" ? e.data : e?.data?.data, x = d ? abre(d) : null;
  if (x?.name === "ExecuteError") {
    const y = abre(x.args[1]);
    return { paso: Number(x.args[0]) + 1, porque: y?.name === "Error" ? String(y.args[0]).slice(0, 160) : "one of its contracts says no" };
  }
  return { paso: null, porque: x?.name === "Error" ? String(x.args[0]).slice(0, 160) : String(e?.message ?? "the chain says no").slice(0, 200) };
}

/** `preguntar`: one question to a node, [method, params] -> {result} or {error}. */
export class Planes {
  constructor({ preguntar, ahora = Date.now, pausaMs = 2000, esperaMs = 75_000 }) {
    Object.assign(this, { preguntar, ahora, pausaMs, esperaMs });
  }

  /** Whether it would go through now. Null if it would; otherwise why not. */
  async tantear(x) {
    const t = leerFirmada(x.cruda, { de: x.de, cadena: BigInt(x.cadena ?? 56) });
    const pide = { from: x.de, to: x.de, data: t.data, value: hex(t.value), gas: hex(t.gasLimit) };
    // the address isn't that contract until this very transaction says so: the node is told to take it for done
    const como = t.authorizationList?.length ? [{ [x.de]: { code: `0xef0100${DELEGADO.slice(2).toLowerCase()}` } }] : [];
    const r = await this.preguntar("eth_call", [pide, "latest", ...como]);
    if (!r.error) return null;
    // one that doesn't know how to do that says nothing about the transaction
    if (como.length && !/revert/i.test(r.error.message) && /argument|param|overrid|unsupported|not supported/i.test(r.error.message)) return null;
    return porQueNo(r.error);
  }

  /**
   * One step more of something that was left signed: {estado, ...} to write down. `pagado`: when its money got to the
   * address, or null if it needed none. Nothing is ever sent twice: it is always the same transaction.
   */
  async avanzar(x, { pagado = null, anotar }) {
    const t = this.ahora();
    if (!x.enviada) {
      if (t > Date.parse(x.hasta)) return { estado: "fallido", fallo: "it was signed for a while only, and that is over" };
      const no = await this.tantear(x);
      if (no) {
        // the money has just left NEAR, and this node may not have seen it yet
        if (pagado !== null && t - pagado < PACIENCIA_MS) return { tras: t + 4000 };
        return { estado: "fallido", fallo: no.porque, paso: no.paso };
      }
      Object.assign(x, { estado: "enviando", enviada: new Date(t).toISOString() });
      anotar();
    }
    const r = await this.preguntar("eth_sendRawTransaction", [x.cruda]);
    const conocida = !r.error || /already known|known transaction|already exists|nonce too low|replacement/i.test(r.error.message);
    for (const fin = Date.now() + this.esperaMs; ;) {
      const { result } = await this.preguntar("eth_getTransactionReceipt", [x.hash]);
      if (result?.status === "0x1") return { estado: "hecho", hecho: new Date(this.ahora()).toISOString(), fallo: null };
      if (result) return { estado: "fallido", fallo: "BNB Chain took it, and one of its contracts refused it. Nothing changed but the gas" };
      if (!conocida || Date.now() > fin) break;
      await new Promise((ok) => setTimeout(ok, this.pausaMs));
    }
    // not there yet: the same is sent again in a while, for as long as it was signed for and a little more
    if (this.ahora() > Date.parse(x.hasta) + 10 * 60_000) return { estado: "fallido", fallo: conocida ? "BNB Chain never took it" : porQueNo(r.error).porque };
    return { tras: this.ahora() + 8000, fallo: conocida ? null : porQueNo(r.error).porque };
  }
}

/** What BNB Chain will call it once it is sent. */
export const hashDe = (cruda) => Transaction.from(cruda).hash;
/** A name for it that says nothing of whose it is. */
export const nombrePlan = (cruda) => createHash("sha256").update(cruda).digest("base64url").slice(0, 12);
