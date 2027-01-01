// The sheet that comes up before something is signed: what leaves the wallet, what comes in, who for and what it costs, in
// words. It is made from what the app has read in the transaction (lectura.ts) and what BNB Chain says of those tokens
// (nodo.ts). What the page says goes apart, as the page's.
import type { Cantidad, Lectura } from "./lectura.ts";
import type { Valor } from "./nodo.ts";
import { corta } from "./llaves.ts";

export type Fila = { que: string; valor: string; detalle?: string; largo?: boolean };
/** What is said of each step when there are several in one transaction. */
type Paso = { que: string; valor: string; detalle?: string };
export type Aviso = { t: string; mal: boolean };
export type Hoja = { titulo: string; filas: Fila[]; avisos: Aviso[]; boton: string; nota: string;
  /** It asks for Face ID again, and not just for a tap. */
  cara: boolean;
  /** It needn't be shown: it moves nothing, and nobody else can move anything with it. */
  callada: boolean };

/** An amount as people write it: up to six decimals, cut and never rounded up. */
export function enCifras(n: bigint, decimales: number): string {
  if (decimales < 0) return `${n} units`;
  const u = 10n ** BigInt(decimales), entero = n / u, resto = (n % u).toString().padStart(decimales, "0").slice(0, 6).replace(/0+$/, "");
  if (!entero && !resto && n > 0n) return "less than 0.000001";
  return entero.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (resto ? "." + resto : "");
}
/** What it is worth in cents, or null if nobody says a price. */
const centavos = (c: Cantidad, v: Valor): bigint | null => (v.precio === null || v.decimales < 0 || c.todo ? null : (c.n * v.precio) / 10n ** BigInt(v.decimales + 6));
export const enDolares = (c: bigint): string => (c === 0n ? "less than $0.01" : `$${(c / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${(c % 100n).toString().padStart(2, "0")}`);

/** Forty letters in groups of four are read; all together they aren't. */
export const enGrupos = (a: string): string => a.replace(/^0x/, "0x ").replace(/([0-9a-fA-F]{4})(?=[0-9a-fA-F])/g, "$1 ");

export type Datos = { lectura: Lectura; valores: Map<string | null, Valor>; comision: bigint; bnb: Valor; nota?: string };

/** Every token that is in it, its steps' too: what the app has to ask about. */
export const tokensDe = (l: Lectura): (string | null)[] => [...new Set([l, ...(l.pasos ?? [])].flatMap((x) => [...x.da, ...x.recibe]).map((c) => c.token))];

export function hojaDe({ lectura: l, valores, comision, bnb, nota = "" }: Datos): Hoja {
  const v = (c: Cantidad): Valor => valores.get(c.token) ?? { simbolo: "", decimales: -1, precio: null, cierta: false };
  const cuanto = (c: Cantidad, todo: string): string => { const x = v(c), s = x.simbolo || (c.token ? corta(c.token) : "BNB"); return c.todo ? `${todo} ${s}` : `${enCifras(c.n, x.decimales)} ${s}`; };
  const fila = (que: string, c: Cantidad, todo = "All the"): Fila => { const d = centavos(c, v(c)); return { que, valor: cuanto(c, todo), ...(d === null ? {} : { detalle: enDolares(d) }) }; };
  const avisos: Aviso[] = [], filas: Fila[] = [];
  const mal = (t: string) => avisos.push({ t, mal: true }), di = (t: string) => avisos.push({ t, mal: false });
  let titulo = "", boton = "Confirm", cara = l.ajeno;
  /** One step of several, on one line. */
  const paso = (x: Lectura): Paso => {
    const da = x.da[0], recibe = x.recibe[0];
    switch (x.tipo) {
      case "cambio": return { que: "Swap", valor: x.da.map((c) => cuanto(c, "All the")).join(" + "), detalle: `for at least ${cuanto(recibe!, "some")}, through ${x.nombre}` };
      case "dejar": return { que: `Lock at ${x.nombre}`, valor: cuanto(da!, "All the") };
      case "usar": return { que: "Use to borrow", valor: cuanto(recibe!, "The") };
      case "envolver": return { que: "Turn into its token", valor: cuanto(da!, "") };
      case "pedir": return { que: "Borrow", valor: cuanto(recibe!, "Some") };
      case "devolver": return { que: "Pay back", valor: da!.todo ? `All that you owe, in ${v(da!).simbolo || "its token"}` : cuanto(da!, "") };
      case "retirar": return { que: `Take out of ${x.nombre}`, valor: cuanto(recibe!, x.nombre === "Lista" ? "All the" : "The") };
      case "envio": return { que: "Send", valor: cuanto(da!, "All the") };
      case "permiso": return { que: "Let it take", valor: cuanto(da!, "All your"), detalle: x.nombre ?? corta(x.quien) };
      default: return { que: "Something else", valor: x.nombre ?? corta(x.quien) };
    }
  };
  /** Whether what a swap gives is worth far less than what it takes, by Lista's prices. */
  const pierde = (x: Lectura) => {
    const vale = (l2: Cantidad[]) => l2.reduce<bigint | null>((s, c) => { const d = centavos(c, v(c)); return s === null || d === null ? null : s + d; }, 0n), a = vale(x.da), b = vale(x.recibe);
    if (a !== null && b !== null && a > 0n) {
      const n = Number(((a - b) * 1000n) / a) / 10;
      if (n >= 3) { mal(`By Lista's prices, you could get ${n.toFixed(0)}% less than what you give.`); if (n >= 8) cara = true; }
    } else if (x.recibe[0]!.n <= 1n) { mal("It doesn't say how much you get, at least."); cara = true; }
  };

  switch (l.tipo) {
    case "varias": {
      // letting Lista, Venus or an exchange take the exact amount of the next step says nothing that the next step doesn't
      const pasos = l.pasos!, dicho = pasos.filter((x) => x.tipo !== "permiso" || x.ajeno), hay = (t: Lectura["tipo"]) => pasos.find((x) => x.tipo === t);
      titulo = hay("pedir") ? (hay("cambio") ? "Buy and borrow" : "Borrow") : hay("devolver") && hay("retirar") ? "Close the loan" : hay("devolver") ? "Pay back" : hay("cambio") ? "Swap" : hay("envio") ? "Send" : "Several steps";
      boton = "Sign it";
      for (const x of dicho) { const p = paso(x); filas.push({ que: p.que, valor: p.valor, ...(p.detalle ? { detalle: p.detalle } : {}) }); }
      filas.push({ que: "From", valor: enGrupos(l.quien), largo: true });
      for (const a of new Set(pasos.flatMap((x) => (x.para ? [x.para] : x.tipo === "envio" ? [x.quien] : [])))) filas.push({ que: "What comes out goes to", valor: enGrupos(a), largo: true });
      if (l.ajeno) { cara = true; di("The money goes to that other address. It is Shield's page that says that it is the way into your hidden balance."); }
      const sale = pasos.find((x) => x.tipo === "cambio");
      if (sale) pierde(sale);
      di("All of it is done, or nothing is.");
      if (pasos.some((x) => x.tipo === "permiso" && x.ajeno)) mal("It also lets a contract that the app doesn't know take money.");
      if (pasos.some((x) => ["dejar", "pedir", "devolver", "retirar"].includes(x.tipo) && x.ajeno && !(x.tipo === "pedir" && x.para))) mal("This isn't one of the loans that Shield knows, or it is for somebody else.");
      break;
    }
    case "permiso":
      titulo = l.nombre ? `Let ${l.nombre} take your money` : "Let a contract take your money";
      filas.push(fila("It can take", l.da[0]!, "All your"), { que: "Which one", valor: l.nombre ?? enGrupos(l.quien), largo: !l.nombre });
      if (!l.nombre) mal("The app doesn't know that contract. Whoever is behind it could take that money whenever they want.");
      else if (l.da[0]!.todo) mal("It is without a limit and for ever. Nothing in Shield asks for that.");
      break;
    case "envio":
      titulo = "Send";
      boton = "Send it";
      filas.push(fila("You send", l.da[0]!), { que: "To", valor: enGrupos(l.quien), largo: true });
      di("Nobody can undo it. Look at the first letters of the address and at the last ones.");
      break;
    case "cambio": {
      titulo = "Swap";
      const da = l.da[0]!, recibe = l.recibe[0]!;
      filas.push(fila("You give", da), fila("You get, at least", recibe), { que: "Through", valor: l.nombre ?? "" });
      if (l.ajeno) mal("What comes out goes to somebody else, not to your wallet.");
      pierde(l);
      break;
    }
    case "dejar":
      titulo = l.nombre === "Lista" ? "Lock your shares at Lista" : `Lock it at ${l.nombre}`;
      filas.push(fila("You lock", l.da[0]!), { que: "Where", valor: l.nombre ?? "" });
      di(l.nombre === "Lista" ? "They are still yours. While you owe something, they can be sold if their price falls too far." : "It is still yours. While you owe something, it can be sold if its price falls too far.");
      break;
    case "pedir":
      titulo = "Borrow";
      filas.push(fila("You get", l.recibe[0]!, "Some"), { que: "From", valor: l.nombre ?? "" });
      di("You will owe it, with its interest, until you pay it back.");
      break;
    case "devolver":
      titulo = "Pay back";
      filas.push(l.da[0]!.todo ? { que: "You pay", valor: `All that you owe, in ${v(l.da[0]!).simbolo || "its token"}` } : fila("You pay", l.da[0]!), { que: "To", valor: l.nombre ?? "" });
      break;
    case "retirar":
      titulo = l.nombre === "Lista" ? "Take your shares out" : `Take it out of ${l.nombre}`;
      filas.push(fila("You get", l.recibe[0]!, l.nombre === "Lista" ? "All the" : "The"), { que: "From", valor: l.nombre ?? "" });
      break;
    case "usar":
      titulo = "Use it to borrow";
      filas.push({ que: "What backs your loan", valor: cuanto(l.recibe[0]!, "The") }, { que: "Where", valor: l.nombre ?? "" });
      break;
    case "envolver":
      titulo = "BNB and its token";
      filas.push(fila("You give", l.da[0]!), fila("You get", l.recibe[0]!));
      di("They are the same thing, one for one. Lending markets and exchanges want the token.");
      break;
    default:
      titulo = "Something that the app doesn't know";
      for (const c of l.da) filas.push(fila("It takes", c));
      filas.push({ que: "Contract", valor: l.nombre ?? enGrupos(l.quien), largo: !l.nombre });
      mal(`${l.porque ?? ""} Sign it only if you know what it is.`.trim());
  }
  // a loan with somebody else in it, or a market that takes its prices from who knows where
  if (l.ajeno && ["dejar", "pedir", "devolver", "retirar"].includes(l.tipo)) mal("This isn't one of the loans that Shield knows, or it is for somebody else.");
  for (const c of [l, ...(l.pasos ?? [])].flatMap((x) => [...x.da, ...x.recibe]).filter((c, i, t) => t.findIndex((y) => y.token === c.token) === i)) if (c.token && !v(c).cierta) { mal(`The app can't tell which token ${corta(c.token)} is. Anybody can give a token the name they like.`); cara = true; }
  const f = centavos({ token: null, n: comision }, bnb);
  filas.push({ que: "Network fee, at most", valor: f === null ? `${enCifras(comision, 18)} BNB` : enDolares(f) });
  return { titulo, filas, avisos, boton, cara, nota, callada: !l.ajeno && (l.tipo === "permiso" || l.tipo === "usar") };
}

/** What is said when the wallet's passkey signs something that isn't the line with the enclave. */
export const hojaDePasaporte = (nota: string): Hoja => ({
  titulo: "Sign for your agent", boton: "Sign it", cara: true, callada: false, nota,
  filas: [{ que: "Who signs", valor: "The owner of the agent, you" }],
  avisos: [{ t: "Shield's page has just shown what it is. It may change what your agent can do, or take its money out. Sign it only if you have asked for it now.", mal: false }],
});
