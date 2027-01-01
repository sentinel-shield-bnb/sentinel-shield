// The wallets of this phone, and the key of the one that is open. The key is only in memory while the app is being used: it
// goes when it is locked, and when the app has been away for two minutes.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { getRandomBytes } from "expo-crypto";
import { mirarCara } from "./ayudas";
import { borrarSecreto, guardarLista, guardarSecreto, leerLista, leerSecreto, type Cartera, type Lista } from "./guardado";
import { claveDe, direccionDe, palabrasNuevas, ramaDe, secretoDeClave, secretoDePalabras, suyasDe, type Secreto } from "./nucleo/llaves.ts";
import { aHex } from "./nucleo/octetos.ts";
import { firmarReto, pasaporteDe, type Firma, type Pasaporte } from "./nucleo/pasaporte.ts";
import { firmar as firmarTx, type Transaccion } from "./nucleo/transaccion.ts";
import { CUANTAS_SUYAS, RP_ID, SITIO } from "./nucleo/contratos.ts";

export type Estado = "leyendo" | "ninguna" | "cerrada" | "abierta";
const FUERA_MS = 120_000;
/** The phone hasn't the key any more, and only the words, or the key itself, bring it back. */
export class SinLlave extends Error {
  constructor() { super("This phone no longer gives the key of this wallet. It happens when the faces or the fingers that it knows change. Bring it back with its words, or with its key."); }
}

type Contexto = {
  estado: Estado; lista: Lista; actual: Cartera | null;
  /** Makes a wallet, or brings one. What comes back is the wallet: its words are shown with `secreto`. */
  crear: (nombre?: string) => Promise<Cartera>;
  traer: (texto: string, nombre?: string) => Promise<Cartera>;
  abrir: () => Promise<void>; cerrar: () => void;
  elegir: (id: string) => Promise<void>; quitar: (id: string) => Promise<void>;
  nombrar: (id: string, nombre: string) => Promise<void>; anotarApuntada: (id: string) => Promise<void>;
  /** The secret, to be seen by its owner: it always asks for Face ID. */
  secreto: (id: string, para: string) => Promise<Secreto>;
  /** `cuenta`: 0, the wallet's own; from 1 on, the address of each loan. */
  firmar: (t: Transaccion, cuenta?: number) => Promise<{ cruda: string; hash: string }>;
  /** The addresses of the loans of the wallet that is open. */
  suyas: () => Promise<string[]>;
  firmarReto: (reto: Uint8Array) => Promise<Firma>;
  /** Waits until the wallet is open, if it isn't. */
  espera: () => Promise<Cartera>;
};
const Ctx = createContext<Contexto | null>(null);
export function useCartera(): Contexto { const c = useContext(Ctx); if (!c) throw new Error("outside of the provider"); return c; }

const enNombre = (t: string | undefined, n: number): string => (t ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 24) || (n ? `Wallet ${n + 1}` : "My wallet");
/** What takes a second of work is left for after the screen has said so. */
const respiro = () => new Promise<void>((ok) => setTimeout(ok, 60));

export function CarteraProvider({ children }: { children: React.ReactNode }) {
  const [estado, setEstado] = useState<Estado>("leyendo");
  const [lista, setLista] = useState<Lista>({ v: 1, elegida: null, carteras: [] });
  const viva = useRef(lista);
  const llave = useRef<{ id: string; secreto: Secreto; pasaporte: Pasaporte | null } | null>(null);
  const esperan = useRef<((c: Cartera) => void)[]>([]);
  const actual = lista.carteras.find((c) => c.id === lista.elegida) ?? null;

  const poner = useCallback(async (l: Lista) => { viva.current = l; setLista(l); await guardarLista(l); }, []);
  const abierta = useCallback((id: string, secreto: Secreto) => {
    llave.current = { id, secreto, pasaporte: null };
    setEstado("abierta");
    const c = viva.current.carteras.find((x) => x.id === id);
    if (c) for (const f of esperan.current.splice(0)) f(c);
  }, []);
  const cerrar = useCallback(() => { llave.current = null; setEstado((e) => (e === "abierta" ? "cerrada" : e)); }, []);

  useEffect(() => {
    leerLista().then((l) => { viva.current = l; setLista(l); setEstado(l.carteras.length ? "cerrada" : "ninguna"); }, () => setEstado("ninguna"));
  }, []);
  useEffect(() => {
    let desde: number | null = null;
    const s = AppState.addEventListener("change", (e) => {
      if (e === "background") desde ??= Date.now();
      else if (e === "active") { if (desde !== null && Date.now() - desde > FUERA_MS) cerrar(); desde = null; }
    });
    return () => s.remove();
  }, [cerrar]);

  const meter = useCallback(async (s: Secreto, nombre: string | undefined): Promise<Cartera> => {
    const direccion = direccionDe(s.clave), l = viva.current, ya = l.carteras.find((c) => c.direccion === direccion);
    const id = ya?.id ?? aHex(getRandomBytes(8)), p = pasaporteDe(s.clave);
    const cara = await guardarSecreto(id, s);
    const c: Cartera = { ...(ya ?? { nombre: enNombre(nombre, l.carteras.length), apuntada: false, creada: Date.now() }), id, direccion, cara, conPalabras: !!s.palabras, pasaporte: { id: p.id, publica: p.publica }, suyas: suyasDe(ramaDe(s)) };
    await poner({ v: 1, elegida: id, carteras: ya ? l.carteras.map((x) => (x.id === id ? c : x)) : [...l.carteras, c] });
    abierta(id, s);
    return c;
  }, [abierta, poner]);

  const leer = useCallback(async (c: Cartera, para: string): Promise<Secreto> => {
    // without Face ID in the keychain, it is the app that asks for whatever the phone has
    if (!c.cara && !(await mirarCara(para))) throw new Error("cancelled");
    const s = await leerSecreto(c, para);
    if (!s) throw new SinLlave();
    return s;
  }, []);

  const abrir = useCallback(async () => {
    const l = viva.current, c = l.carteras.find((x) => x.id === l.elegida);
    if (!c) return;
    if (llave.current?.id !== c.id) abierta(c.id, await leer(c, "Open your wallet"));
    else setEstado("abierta");
  }, [abierta, leer]);

  const espera = useCallback(async (): Promise<Cartera> => {
    const l = viva.current, c = l.carteras.find((x) => x.id === l.elegida);
    return c && llave.current?.id === c.id ? c : new Promise((ok) => { esperan.current.push(ok); });
  }, []);

  const valor = useMemo<Contexto>(() => {
    const cambiar = (id: string, x: Partial<Cartera>) => poner({ ...viva.current, carteras: viva.current.carteras.map((c) => (c.id === id ? { ...c, ...x } : c)) });
    const mia = async () => { await espera(); return llave.current!; };
    return {
      estado, lista, actual, abrir, cerrar, espera,
      async crear(nombre) { await respiro(); return meter(secretoDePalabras(palabrasNuevas(getRandomBytes(16))), nombre); },
      async traer(texto, nombre) {
        await respiro();
        const c = await meter(/^\s*(0x)?[0-9a-f]{64}\s*$/i.test(texto) ? secretoDeClave(texto) : secretoDePalabras(texto), nombre);
        await cambiar(c.id, { apuntada: true }); // whoever has brought them has them
        return { ...c, apuntada: true };
      },
      async elegir(id) {
        const c = viva.current.carteras.find((x) => x.id === id);
        if (!c || id === viva.current.elegida) return;
        const s = await leer(c, `Open ${c.nombre}`);
        await poner({ ...viva.current, elegida: id });
        abierta(id, s);
      },
      async quitar(id) {
        await borrarSecreto(id);
        const l = viva.current.carteras.filter((c) => c.id !== id), era = viva.current.elegida === id;
        await poner({ v: 1, elegida: era ? (l[0]?.id ?? null) : viva.current.elegida, carteras: l });
        if (era) { llave.current = null; setEstado(l.length ? "cerrada" : "ninguna"); }
      },
      nombrar: (id, nombre) => cambiar(id, { nombre: enNombre(nombre, 0) }),
      anotarApuntada: (id) => cambiar(id, { apuntada: true }),
      async secreto(id, para) {
        const c = viva.current.carteras.find((x) => x.id === id);
        if (!c) throw new Error("that wallet isn't here");
        return leer(c, para);
      },
      async firmar(t, cuenta = 0) { const { secreto: s } = await mia(); return firmarTx(t, cuenta ? claveDe((s.rama ??= ramaDe(s)), cuenta) : s.clave); },
      async suyas() {
        const c = await espera();
        if (c.suyas && c.suyas.length >= CUANTAS_SUYAS) return c.suyas;
        // a wallet of before, with fewer of them or none: it takes a second, once
        await respiro();
        const { secreto: s } = await mia(), l = suyasDe((s.rama ??= ramaDe(s)));
        await cambiar(c.id, { suyas: l });
        return l;
      },
      async firmarReto(reto) { const k = await mia(); k.pasaporte ??= pasaporteDe(k.secreto.clave); return firmarReto({ pasaporte: k.pasaporte, reto, rpId: RP_ID, origen: SITIO }); },
    };
  }, [abierta, abrir, actual, cerrar, espera, estado, leer, lista, meter, poner]);
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}
