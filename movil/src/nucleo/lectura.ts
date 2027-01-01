// What a transaction does, read by the app itself from its bytes before it signs anything. The page that asks says what it
// is for, and this doesn't take its word: if both don't match, what counts is this.
//
// It knows letting an exchange, Lista or Venus take a token, a swap, the moves of a loan at either of them, BNB into its token
// and back, sending, and several of those in one transaction. Anything else is «unknown», and is said to be.
import { keccak_256 } from "@noble/hashes/sha3.js";
import { aHex, deTexto } from "./octetos.ts";
import { CASAS, LISTA, ORACULOS, VENUS, VENUS_GUARDA, VENUS_PRESTA, WBNB } from "./contratos.ts";

/** Some of a token, in its smallest unit. `token` null: BNB itself. `todo`: all there is, however much it comes to. */
export type Cantidad = { token: string | null; n: bigint; todo?: boolean };
export type Tipo = "permiso" | "envio" | "cambio" | "dejar" | "pedir" | "devolver" | "retirar" | "usar" | "envolver" | "varias" | "desconocido";
export type Lectura = {
  tipo: Tipo;
  /** What leaves the wallet, or what the other one may take. */
  da: Cantidad[];
  /** What comes to the wallet, at least. */
  recibe: Cantidad[];
  /** The contract, or whoever gets it. */
  quien: string;
  /** Its name, if the app knows it. */
  nombre: string | null;
  /** Who gets what it gives, if it isn't the one who signs. */
  para?: string;
  /** For «varias»: each of them, in order. */
  pasos?: Lectura[];
  /** What nobody but its owner should be able to do without noticing: money for others, or a contract that isn't known. */
  ajeno: boolean;
  /** For «desconocido»: why it isn't known. */
  porque?: string;
};

export type Pedida = { a: string; datos: string; valor: bigint };

const selector = (firma: string) => aHex(keccak_256(deTexto(firma)).subarray(0, 4));
const M = "(address,address,address,address,uint256)";
const S = {
  permitir: selector("approve(address,uint256)"),
  enviar: selector("transfer(address,uint256)"),
  varias: selector("multicall(uint256,bytes[])"),
  cambiar: selector("exactInput((bytes,address,uint256,uint256))"),
  desenvolver: selector("unwrapWETH9(uint256,address)"),
  ejecutar: selector("executeBatch((address,uint256,bytes)[])"),
  dejar: selector(`supplyCollateral(${M},uint256,address,bytes)`),
  pedir: selector(`borrow(${M},uint256,uint256,address,address)`),
  devolver: selector(`repay(${M},uint256,uint256,address,bytes)`),
  retirar: selector(`withdrawCollateral(${M},uint256,address,address)`),
};
/** The same at Venus: there it is always for whoever signs. */
const V = {
  dejar: selector("mint(uint256)"), usar: selector("enterMarkets(address[])"), pedir: selector("borrow(uint256)"), devolver: selector("repayBorrow(uint256)"),
  retirar: selector("redeem(uint256)"), retirarTanto: selector("redeemUnderlying(uint256)"), aToken: selector("deposit()"), deToken: selector("withdraw(uint256)"),
};
const TODO = (1n << 256n) - 1n;
/** The names of those that may be let take a token. */
const conocido = (a: string): string | null => CASAS[a] ?? (a === LISTA ? "Lista" : a in VENUS_GUARDA || a in VENUS_PRESTA ? "Venus" : null);

/** 32-byte words, one after another. */
class Palabras {
  readonly h: string;
  constructor(h: string) { this.h = h; }
  get n(): number { return this.h.length / 64; }
  entero(): boolean { return this.h.length % 64 === 0; }
  num(i: number): bigint { const s = this.h.slice(64 * i, 64 * i + 64); if (s.length !== 64) throw new Error("short"); return BigInt("0x" + s); }
  dir(i: number): string { const s = this.h.slice(64 * i, 64 * i + 64); if (s.length !== 64 || !/^0{24}/.test(s)) throw new Error("not an address"); return "0x" + s.slice(24); }
  /** The `bytes` that starts at that byte: its length, and then what it holds. */
  octetos(byte: bigint): string {
    if (byte % 32n || byte > BigInt(this.h.length)) throw new Error("a strange offset");
    const i = Number(byte / 32n), l = this.num(i);
    if (l > BigInt(this.h.length / 2)) throw new Error("too long");
    const de = 64 * (i + 1), s = this.h.slice(de, de + 2 * Number(l));
    if (s.length !== 2 * Number(l)) throw new Error("short");
    return s;
  }
}

/** token, fee, token, fee, token: the way a swap goes. */
function tokensDe(camino: string): string[] {
  const resto = camino.length - 40;
  if (resto <= 0 || resto % 46) throw new Error("not a way");
  return Array.from({ length: resto / 46 + 1 }, (_, i) => "0x" + camino.slice(46 * i, 46 * i + 40));
}

function cambio(p: Pedida, cuerpo: string, yo: string, nombre: string): Lectura {
  const w = new Palabras(cuerpo);
  if (w.num(1) !== 64n) throw new Error("a strange list");
  const l = new Palabras(cuerpo.slice(128)), n = Number(l.num(0));
  if (n < 1 || n > 2) throw new Error("a list with other things");
  const partes = Array.from({ length: n }, (_, i) => new Palabras(cuerpo.slice(192)).octetos(l.num(1 + i)));
  if (partes[0]!.slice(0, 8) !== S.cambiar) throw new Error("it isn't a swap");
  const c = new Palabras(partes[0]!.slice(8));
  if (c.num(0) !== 32n) throw new Error("a strange swap");
  const t = new Palabras(partes[0]!.slice(72)), via = tokensDe(t.octetos(t.num(0))), n0 = t.num(2), minimo = t.num(3);
  const de = via[0]!, a = via[via.length - 1]!;
  // BNB goes in with the transaction, and then it has to be the same amount: more would stay in the exchange
  const conBnb = p.valor > 0n;
  if (conBnb && (de !== WBNB || p.valor !== n0)) throw new Error("it leaves BNB in the exchange");
  let destino = t.dir(1), sale: string | null = a, al = minimo;
  if (n === 2) {
    // to come out as BNB, the exchange keeps it a moment and unwraps it
    const u = new Palabras(partes[1]!.slice(8));
    if (partes[1]!.slice(0, 8) !== S.desenvolver || a !== WBNB || destino !== "0x" + "2".padStart(40, "0")) throw new Error("a list with other things");
    destino = u.dir(1);
    sale = null;
    al = u.num(0);
  }
  return { tipo: "cambio", da: [{ token: conBnb ? null : de, n: n0 }], recibe: [{ token: sale, n: al }], quien: p.a.toLowerCase(), nombre, ajeno: destino !== yo, ...(destino !== yo ? { para: destino } : {}) };
}

/** Several in one transaction: an address that acts as the contract that does them in order, or none of them. */
function varias(cuerpo: string, yo: string): Lectura {
  const w = new Palabras(cuerpo);
  if (w.num(0) !== 32n) throw new Error("a strange list");
  const l = new Palabras(cuerpo.slice(64)), n = Number(l.num(0));
  if (n < 1 || n > 12) throw new Error("a list with too many things");
  const pasos: Lectura[] = [];
  for (let i = 0; i < n; i++) {
    const de = l.num(1 + i);
    if (de % 32n || de > BigInt(cuerpo.length)) throw new Error("a strange offset");
    const x = new Palabras(cuerpo.slice(128 + 2 * Number(de)));
    if (x.num(2) !== 96n) throw new Error("a strange step");
    pasos.push(leer({ a: x.dir(0), valor: x.num(1), datos: x.octetos(x.num(2)) }, yo, false));
  }
  const raro = pasos.find((x) => x.tipo === "desconocido");
  if (raro) throw new Error(raro.porque ?? "one of its steps isn't known");
  return { tipo: "varias", da: [], recibe: [], quien: yo, nombre: null, pasos, ajeno: pasos.some((x) => x.ajeno) };
}

function enLista(sel: string, cuerpo: string, yo: string): Lectura {
  const w = new Palabras(cuerpo), [prestan, accion, oraculo] = [w.dir(0), w.dir(1), w.dir(2)];
  const base = { quien: LISTA, nombre: "Lista", ajeno: !ORACULOS.includes(oraculo) };
  const mio = (i: number) => w.dir(i) === yo;
  const sinMas = (i: number) => { if (w.octetos(w.num(i)) !== "") throw new Error("it calls something else on the way"); };
  if (sel === S.dejar) { sinMas(7); return { ...base, tipo: "dejar", da: [{ token: accion, n: w.num(5) }], recibe: [], ajeno: base.ajeno || !mio(6) }; }
  if (sel === S.pedir) return { ...base, tipo: "pedir", da: [], recibe: [{ token: prestan, n: w.num(5), todo: w.num(5) === 0n }], ajeno: base.ajeno || !mio(7) || !mio(8), ...(mio(8) ? {} : { para: w.dir(8) }) };
  if (sel === S.devolver) { sinMas(8); return { ...base, tipo: "devolver", da: [{ token: prestan, n: w.num(5), todo: w.num(5) === 0n }], recibe: [], ajeno: base.ajeno || !mio(7) }; }
  return { ...base, tipo: "retirar", da: [], recibe: [{ token: accion, n: w.num(5) }], ajeno: base.ajeno || !mio(6) || !mio(7), ...(mio(7) ? {} : { para: w.dir(7) }) };
}

/** What is asked of Venus. Null if it isn't one of the moves of a loan. */
function enVenus(a: string, sel: string, w: Palabras): Lectura | null {
  const base = { quien: a, nombre: "Venus", ajeno: false }, guarda = VENUS_GUARDA[a], presta = VENUS_PRESTA[a];
  if (a === VENUS) return sel === V.usar && w.n === 3 && w.num(0) === 32n && w.num(1) === 1n && w.dir(2) in VENUS_GUARDA ? { ...base, tipo: "usar", da: [], recibe: [{ token: VENUS_GUARDA[w.dir(2)]!, n: 0n, todo: true }] } : null;
  if (w.n !== 1) return null;
  const n = w.num(0);
  if (guarda && sel === V.dejar) return { ...base, tipo: "dejar", da: [{ token: guarda, n }], recibe: [] };
  // it says how much in Venus's own units, which aren't the token's
  if (guarda && sel === V.retirar) return { ...base, tipo: "retirar", da: [], recibe: [{ token: guarda, n: 0n, todo: true }] };
  if (guarda && sel === V.retirarTanto) return { ...base, tipo: "retirar", da: [], recibe: [{ token: guarda, n }] };
  if (presta && sel === V.pedir) return { ...base, tipo: "pedir", da: [], recibe: [{ token: presta, n }] };
  if (presta && sel === V.devolver) return { ...base, tipo: "devolver", da: [{ token: presta, n, todo: n === TODO }], recibe: [] };
  return null;
}

/** Reads it. `yo`: the address that signs. It never throws: what can't be read is unknown. `sola`: whether it can be several
 * in one; those that are inside of it can't. */
export function leer(p: Pedida, yo: string, sola = true): Lectura {
  const mi = yo.toLowerCase(), a = p.a.toLowerCase(), d = p.datos.replace(/^0x/i, "").toLowerCase();
  const raro = (porque: string): Lectura => ({ tipo: "desconocido", da: p.valor > 0n ? [{ token: null, n: p.valor }] : [], recibe: [], quien: a, nombre: conocido(a) ?? (a === VENUS ? "Venus" : null), ajeno: true, porque });
  if (d === "") return p.valor > 0n ? { tipo: "envio", da: [{ token: null, n: p.valor }], recibe: [], quien: a, nombre: null, ajeno: a !== mi } : raro("It sends nothing.");
  const sel = d.slice(0, 8), cuerpo = d.slice(8), w = new Palabras(cuerpo);
  if (sel.length !== 8 || !w.entero()) return raro("It can't be read.");
  try {
    if (a in CASAS) return sel === S.varias ? cambio(p, cuerpo, mi, CASAS[a]!) : raro("It isn't a swap.");
    if (a === WBNB && sel === V.aToken && !cuerpo && p.valor > 0n) return { tipo: "envolver", da: [{ token: null, n: p.valor }], recibe: [{ token: WBNB, n: p.valor }], quien: a, nombre: "BNB", ajeno: false };
    if (p.valor > 0n) return raro("It takes BNB with it.");
    if (a === WBNB && sel === V.deToken && w.n === 1) return { tipo: "envolver", da: [{ token: WBNB, n: w.num(0) }], recibe: [{ token: null, n: w.num(0) }], quien: a, nombre: "BNB", ajeno: false };
    if (sola && a === mi) return sel === S.ejecutar ? varias(cuerpo, mi) : raro("The app doesn't know what is asked of this address.");
    if (a === LISTA) return [S.dejar, S.pedir, S.devolver, S.retirar].includes(sel) ? enLista(sel, cuerpo, mi) : raro("It isn't one of the moves of a loan.");
    if (a === VENUS || a in VENUS_GUARDA || a in VENUS_PRESTA) return enVenus(a, sel, w) ?? raro("It isn't one of the moves of a loan.");
    if (sel === S.permitir && w.n === 2) {
      const quien = w.dir(0), nombre = conocido(quien), n = w.num(1);
      // leaving it open for ever is what thieves ask for, and nothing here needs it
      return { tipo: "permiso", da: [{ token: a, n, todo: n >= 1n << 200n }], recibe: [], quien, nombre, ajeno: !nombre || n >= 1n << 200n };
    }
    if (sel === S.enviar && w.n === 2) { const quien = w.dir(0); return { tipo: "envio", da: [{ token: a, n: w.num(1) }], recibe: [], quien, nombre: null, ajeno: quien !== mi }; }
  } catch (e) {
    return raro(`It can't be read: ${e instanceof Error ? e.message : "strange"}.`);
  }
  return raro("The app doesn't know that contract, or what is asked of it.");
}
