// What the app asks BNB Chain by itself: which token is behind an address, and what Lista says that it is worth. So the
// sheet where something is signed doesn't depend on what the page says. It asks about tokens, never about a wallet.
import { FICHAS, NODOS, ORACULO, WBNB, type Ficha } from "./contratos.ts";
import { deHex } from "./octetos.ts";

export type Valor = Ficha & {
  /** In dollars, with 8 decimals, as Lista's oracle gives it. Null if Lista doesn't know the token or nobody answers. */
  precio: bigint | null;
  /** Whether its name is to be believed: the app knows it, or Lista has a price for it. */
  cierta: boolean;
};

type Pedir = (url: string, cuerpo: string) => Promise<string>;
const conFetch: Pedir = async (url, cuerpo) => {
  const ac = new AbortController(), reloj = setTimeout(() => ac.abort(), 5000);
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: cuerpo, signal: ac.signal });
    return await r.text();
  } finally { clearTimeout(reloj); }
};

/** The words of a call's answer: null if the contract says no. Throws if no node answers. */
async function llamar(a: string, datos: string, pedir: Pedir): Promise<string | null> {
  let ultimo: unknown = null;
  for (const url of NODOS) {
    try {
      const j = JSON.parse(await pedir(url, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: a, data: datos }, "latest"] }))) as { result?: unknown; error?: { message?: string } };
      if (typeof j.result === "string" && /^0x[0-9a-fA-F]*$/.test(j.result)) return j.result.slice(2);
      if (/revert/i.test(j.error?.message ?? "")) return null;
      ultimo = new Error(j.error?.message ?? "a strange answer");
    } catch (e) { ultimo = e; }
  }
  throw ultimo instanceof Error ? ultimo : new Error("no node answers");
}

/** A name as contracts give it: a string, or 32 bytes. Only the letters that a token's name has. */
export function nombreDe(h: string | null): string {
  if (!h) return "";
  let b = "";
  if (h.length >= 192) {
    const n = Number(BigInt("0x" + h.slice(64, 128)));
    if (n > 0 && n <= 64) b = h.slice(128, 128 + 2 * n);
  } else if (h.length === 64) b = h.replace(/(00)+$/, "");
  try { return Array.from(deHex(b), (c) => String.fromCharCode(c)).join("").replace(/[^A-Za-z0-9.+$-]/g, "").slice(0, 12); } catch { return ""; }
}

const palabra = (a: string) => a.replace(/^0x/i, "").toLowerCase().padStart(64, "0");
const guardadas = new Map<string, { cuando: number; v: Valor }>();
export const olvidarFichas = (): void => guardadas.clear();

/** Which token it is and what it is worth. `token` null: BNB. It never throws: what isn't known is said not to be. */
export async function valorDe(token: string | null, pedir: Pedir = conFetch): Promise<Valor> {
  const t = (token ?? WBNB).toLowerCase(), hay = guardadas.get(t);
  if (hay && Date.now() - hay.cuando < 45_000) return token ? hay.v : { ...hay.v, simbolo: "BNB" };
  const sabida = FICHAS[t], callado = async <T>(p: Promise<T>, si: T) => p.catch(() => si);
  const [s, d, p] = await Promise.all([
    sabida ? null : callado(llamar(t, "0x95d89b41", pedir), null), // symbol()
    sabida ? null : callado(llamar(t, "0x313ce567", pedir), null), // decimals()
    callado(llamar(ORACULO, "0xacefafae" + palabra(t), pedir), null), // peek(address)
  ]);
  const precio = p && p.length === 64 && BigInt("0x" + p) > 0n ? BigInt("0x" + p) : null;
  const dec = d && d.length === 64 ? BigInt("0x" + d) : null;
  const v: Valor = { ...(sabida ?? { simbolo: nombreDe(s), decimales: dec !== null && dec <= 36n ? Number(dec) : -1 }), precio, cierta: !!sabida || (precio !== null && dec !== null && nombreDe(s) !== "") };
  if (precio !== null) guardadas.set(t, { cuando: Date.now(), v });
  return token ? v : { ...v, simbolo: "BNB" };
}
