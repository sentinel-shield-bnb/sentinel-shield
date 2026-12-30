// The sheet that comes up before something is signed: what leaves the wallet, what comes in, who for and what it costs, in
// words. It is made from what the app has read in the transaction (lectura.ts) and what BNB Chain says of those tokens
// (nodo.ts). What the page says goes apart, as the page's.
import type { Cantidad, Lectura } from "./lectura.ts";
import type { Valor } from "./nodo.ts";
import { corta } from "./llaves.ts";

export type Fila = { que: string; valor: string; detalle?: string; largo?: boolean };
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

export function hojaDe({ lectura: l, valores, comision, bnb, nota = "" }: Datos): Hoja {
  const v = (c: Cantidad): Valor => valores.get(c.token) ?? { simbolo: "", decimales: -1, precio: null, cierta: false };
  const cuanto = (c: Cantidad, todo: string): string => { const x = v(c), s = x.simbolo || (c.token ? corta(c.token) : "BNB"); return c.todo ? `${todo} ${s}` : `${enCifras(c.n, x.decimales)} ${s}`; };
  const fila = (que: string, c: Cantidad, todo = "All the"): Fila => { const d = centavos(c, v(c)); return { que, valor: cuanto(c, todo), ...(d === null ? {} : { detalle: enDolares(d) }) }; };
  const avisos: Aviso[] = [], filas: Fila[] = [];
  const mal = (t: string) => avisos.push({ t, mal: true }), di = (t: string) => avisos.push({ t, mal: false });
  let titulo = "", boton = "Confirm", cara = l.ajeno;

  switch (l.tipo) {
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
      const a = centavos(da, v(da)), b = centavos(recibe, v(recibe));
      if (l.ajeno) mal("What comes out goes to somebody else, not to your wallet.");
      if (a !== null && b !== null && a > 0n) {
        const pierde = Number(((a - b) * 1000n) / a) / 10;
        if (pierde >= 3) { mal(`By Lista's prices, you could get ${pierde.toFixed(0)}% less than what you give.`); if (pierde >= 8) cara = true; }
      } else if (recibe.n <= 1n) { mal("It doesn't say how much you get, at least."); cara = true; }
      break;
    }
    case "dejar":
      titulo = "Lock your shares at Lista";
      filas.push(fila("You lock", l.da[0]!), { que: "Where", valor: "Lista" });
      di("They are still yours. While you owe something, they can be sold if their price falls too far.");
      break;
    case "pedir":
      titulo = "Borrow";
      filas.push(fila("You get", l.recibe[0]!, "Some"), { que: "From", valor: "Lista" });
      di("You will owe it, with its interest, until you pay it back.");
      break;
    case "devolver":
      titulo = "Pay back";
      filas.push(l.da[0]!.todo ? { que: "You pay", valor: `All that you owe, in ${v(l.da[0]!).simbolo || "its token"}` } : fila("You pay", l.da[0]!), { que: "To", valor: "Lista" });
      break;
    case "retirar":
      titulo = "Take your shares out";
      filas.push(fila("You get", l.recibe[0]!), { que: "From", valor: "Lista" });
      break;
    default:
      titulo = "Something that the app doesn't know";
      for (const c of l.da) filas.push(fila("It takes", c));
      filas.push({ que: "Contract", valor: l.nombre ?? enGrupos(l.quien), largo: !l.nombre });
      mal(`${l.porque ?? ""} Sign it only if you know what it is.`.trim());
  }
  // a loan with somebody else in it, or a market that takes its prices from who knows where
  if (l.ajeno && ["dejar", "pedir", "devolver", "retirar"].includes(l.tipo)) mal("This isn't one of the loans that Shield knows, or it is for somebody else.");
  for (const c of [...l.da, ...l.recibe]) if (c.token && !v(c).cierta) { mal(`The app can't tell which token ${corta(c.token)} is. Anybody can give a token the name they like.`); cara = true; }
  const f = centavos({ token: null, n: comision }, bnb);
  filas.push({ que: "Network fee, at most", valor: f === null ? `${enCifras(comision, 18)} BNB` : enDolares(f) });
  return { titulo, filas, avisos, boton, cara, nota, callada: !l.ajeno && l.tipo === "permiso" };
}

/** What is said when the wallet's passkey signs something that isn't the line with the enclave. */
export const hojaDePasaporte = (nota: string): Hoja => ({
  titulo: "Sign for your agent", boton: "Sign it", cara: true, callada: false, nota,
  filas: [{ que: "Who signs", valor: "The owner of the agent, you" }],
  avisos: [{ t: "Shield's page has just shown what it is. It may change what your agent can do, or take its money out. Sign it only if you have asked for it now.", mal: false }],
});
