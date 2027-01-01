// What the phone keeps. The secrets, one by one, in the system's own keychain: only on this phone, out of any copy, and
// each behind Face ID or a finger if the phone has them. The list of wallets has nothing secret, and goes apart so that it
// can be read without asking for anything.
import * as SecureStore from "expo-secure-store";
import { CARA, conCara } from "./ayudas";
import type { Secreto } from "./nucleo/llaves.ts";

export type Cartera = {
  id: string; nombre: string; direccion: string;
  /** What the enclave knows of its owner: the passkey that comes out of its key (nucleo/pasaporte.ts). None of it is secret. */
  pasaporte: { id: string; publica: string };
  conPalabras: boolean;
  /** Whether its owner has said that the words are written down. */
  apuntada: boolean;
  /** Whether the system itself asks for Face ID before giving its key. */
  cara: boolean;
  creada: number;
  /** The addresses of its loans, one for each share (nucleo/llaves.ts). Written down so that nobody waits for them to be
   * worked out; the wallets of before have fewer of them, or none. */
  suyas?: string[];
};
export type Lista = { v: 1; elegida: string | null; carteras: Cartera[] };

const LISTA = "shield.carteras", SECRETO = (id: string) => `shield.secreto.${id}`;
const SOLO_AQUI = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export async function leerLista(): Promise<Lista> {
  const t = await SecureStore.getItemAsync(LISTA, SOLO_AQUI);
  const l = t ? (JSON.parse(t) as Lista) : null;
  if (!l || l.v !== 1 || !Array.isArray(l.carteras)) return { v: 1, elegida: null, carteras: [] };
  return { ...l, elegida: l.carteras.some((c) => c.id === l.elegida) ? l.elegida : (l.carteras[0]?.id ?? null) };
}
export const guardarLista = (l: Lista): Promise<void> => SecureStore.setItemAsync(LISTA, JSON.stringify(l), SOLO_AQUI);

/** Keeps a secret. Says whether the system will ask for Face ID before giving it back. */
export async function guardarSecreto(id: string, s: Secreto): Promise<boolean> {
  let cara = false;
  try { cara = SecureStore.canUseBiometricAuthentication(); } catch { /* a phone without them */ }
  await conCara(() => SecureStore.setItemAsync(SECRETO(id), JSON.stringify(s), { ...SOLO_AQUI, requireAuthentication: cara, authenticationPrompt: `Keep your wallet behind ${CARA}` }));
  return cara;
}
/** Null: the phone no longer has it. It happens when the faces or the fingers that the phone knows change. */
export async function leerSecreto(c: Pick<Cartera, "id" | "cara">, para: string): Promise<Secreto | null> {
  const t = await conCara(() => SecureStore.getItemAsync(SECRETO(c.id), { ...SOLO_AQUI, requireAuthentication: c.cara, authenticationPrompt: para }));
  const s = t ? (JSON.parse(t) as Secreto) : null;
  return s && s.v === 1 && /^0x[0-9a-f]{64}$/.test(s.clave) ? s : null;
}
export const borrarSecreto = (id: string): Promise<void> => SecureStore.deleteItemAsync(SECRETO(id), SOLO_AQUI);
