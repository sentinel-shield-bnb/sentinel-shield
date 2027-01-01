// The app itself: Shield's site, with this phone's wallet. The page shows and asks; what it asks for is looked at here
// (nucleo/puente.ts), read (nucleo/lectura.ts), shown (HojaFirma.tsx) and signed by the phone. It never gets the key.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Keyboard, Linking, Platform, Share, StyleSheet, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import type { ShouldStartLoadRequest, WebViewOpenWindowEvent } from "react-native-webview/lib/WebViewTypes";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mirarCara, queDice, vibra } from "../ayudas";
import { useCartera } from "../cartera";
import type { Cartera } from "../guardado";
import { Marca } from "../iconos";
import { SITIO } from "../nucleo/contratos.ts";
import { hojaDe, hojaDePasaporte, tokensDe, type Hoja } from "../nucleo/hoja.ts";
import { leer } from "../nucleo/lectura.ts";
import { valorDe, type Valor } from "../nucleo/nodo.ts";
import { retoDeSesion } from "../nucleo/pasaporte.ts";
import { adonde, delSitio, entender, respuesta, suceso, type Mensaje } from "../nucleo/puente.ts";
import { Boton, Fondo, Pista, Titulo } from "../piezas";
import { color, hueco } from "../tema";
import { Escaner } from "./Escaner";
import { HojaFirma } from "./HojaFirma";

// the types of react-native-webview take `undefined` for its own properties unless something is said
type Web = WebView<{}>;
/** The page decides nothing about where it goes: every address is looked at (adonde). */
const TODAS = ["*"];
const INICIO = `${SITIO}/app.html`;
/** The error that a page understands as «its owner has said no». */
class No extends Error { constructor() { super("You cancelled it. Nothing happened."); this.name = "NotAllowedError"; } }

export function Principal({ version, ajustes, palabras }: { version: string; ajustes: () => void; palabras: (c: Cartera) => void }) {
  const m = useSafeAreaInsets(), { espera, firmar, firmarReto, suyas, lista, actual, estado } = useCartera();
  const web = useRef<Web>(null), donde = useRef(INICIO), puedeAtras = useRef(false), deApp = useRef(false);
  const [falla, setFalla] = useState<string | null>(null), [lista1, setLista1] = useState(false), [vez, setVez] = useState(0);
  const [hoja, setHoja] = useState<{ h: Hoja; ok: (si: boolean) => void } | null>(null), hayHoja = useRef(false);
  const [escaner, setEscaner] = useState<((a: string | null) => void) | null>(null);
  const decir = useCallback((js: string) => web.current?.injectJavaScript(js), []);

  /** Shows a sheet, and says whether its owner wants to sign it. */
  const permiso = useCallback(async (h: Hoja) => {
    if (h.callada) return;
    if (hayHoja.current) throw new Error("There is something else to sign. Finish it first.");
    hayHoja.current = true;
    const si = await new Promise<boolean>((ok) => setHoja({ h, ok }));
    hayHoja.current = false;
    setHoja(null);
    if (!si || (h.cara && !(await mirarCara(h.titulo)))) throw new No();
  }, []);

  const atender = useCallback(async (x: Mensaje): Promise<unknown> => {
    switch (x.op) {
      case "hola": {
        const c = await espera();
        return { version, plataforma: Platform.OS, margen: { arriba: m.top, abajo: m.bottom }, cuantas: lista.carteras.length, cartera: { id: c.pasaporte.id, publica: c.pasaporte.publica, direccion: c.direccion, nombre: c.nombre, conPalabras: c.conPalabras, apuntada: c.apuntada, suyas: await suyas() } };
      }
      case "firmar": {
        const c = await espera(), t = x.tx, de = x.cuenta ? (await suyas())[x.cuenta - 1]! : c.direccion, valores = new Map<string | null, Valor>();
        // to hand an address over is only for what it does by itself
        if (t.delega && t.a.toLowerCase() !== de.toLowerCase()) throw new Error("the app doesn't know what that would do");
        const lectura = leer({ a: t.a, datos: t.datos, valor: t.valor }, de);
        const [bnb] = await Promise.all([valorDe(null), ...tokensDe(lectura).map(async (y) => { valores.set(y, await valorDe(y)); })]);
        await permiso(hojaDe({ lectura, valores, comision: t.gas * t.precioGas, bnb, nota: x.nota }));
        // the wallet may have been closed, or another one opened, while the sheet was there
        if ((await espera()).id !== c.id) throw new No();
        return firmar(t, x.cuenta);
      }
      case "sesion": {
        const reto = retoDeSesion(x.mensaje);
        if (!reto) throw new Error("that doesn't open the line with the enclave");
        return firmarReto(reto);
      }
      case "pasaporte": await permiso(hojaDePasaporte(x.nota)); return firmarReto(x.reto);
      case "copiar": await Clipboard.setStringAsync(x.texto); vibra.bien(); return true;
      case "compartir": await Share.share({ message: x.texto }); return true;
      case "escanear": return new Promise<string | null>((ok) => setEscaner(() => (a: string | null) => { setEscaner(null); ok(a); }));
      case "ajustes": ajustes(); return true;
      case "respaldo": { const c = await espera(); if (c.conPalabras) palabras(c); return true; }
      case "vibrar": vibra[x.como](); return true;
      case "salir": await Linking.openURL(x.url); return true;
      case "fuera": BackHandler.exitApp(); return true;
    }
  }, [ajustes, espera, firmar, firmarReto, lista.carteras.length, m.bottom, m.top, palabras, permiso, suyas, version]);

  const alLlegar = useCallback((e: WebViewMessageEvent) => {
    if (!delSitio(e.nativeEvent.url) || !delSitio(donde.current)) return;
    let x: Mensaje | null = null;
    try { x = entender(e.nativeEvent.data); } catch (y) { decir(respuesta((y as { id: number }).id, { ok: false, error: queDice(y) })); return; }
    if (!x) return;
    if (x.op === "hola") { deApp.current = true; setLista1(true); }
    const { id } = x;
    atender(x).then((r) => decir(respuesta(id, { ok: true, r })), (y) => decir(respuesta(id, { ok: false, error: queDice(y), ...(y instanceof No ? { nombre: y.name } : {}) })));
  }, [atender, decir]);

  const alIr = useCallback((r: ShouldStartLoadRequest) => {
    const d = adonde(r.url, r.isTopFrame !== false);
    if (d === "fuera") void Linking.openURL(r.url).catch(() => undefined);
    return d === "dentro";
  }, []);
  const enOtra = useCallback(({ nativeEvent: { targetUrl } }: WebViewOpenWindowEvent) => {
    const d = adonde(targetUrl);
    if (d === "fuera") void Linking.openURL(targetUrl).catch(() => undefined);
    else if (d === "dentro") decir(`window.location.href = ${JSON.stringify(targetUrl)}; true;`);
  }, [decir]);

  // Android's button: the page goes back one screen by itself, or the browser one page; and at the first one, the app closes
  useEffect(() => {
    const s = BackHandler.addEventListener("hardwareBackPress", () => {
      if (escaner) { escaner(null); return true; }
      if (deApp.current) { decir(suceso("atras")); return true; }
      if (puedeAtras.current) { web.current?.goBack(); return true; }
      return false;
    });
    return () => s.remove();
  }, [decir, escaner]);
  // the page takes its bar away while somebody writes, and has no way to know that they have hidden the keyboard
  useEffect(() => { const s = Keyboard.addListener("keyboardDidHide", () => decir(suceso("teclado", false))); return () => s.remove(); }, [decir]);
  // another wallet has been chosen in the settings, or this one has another name or its words written down
  const antes = useRef(actual?.id);
  useEffect(() => { if (estado === "abierta" && actual && antes.current !== actual.id) { antes.current = actual.id; decir(`window.location.replace(${JSON.stringify(INICIO)}); true;`); } }, [actual, decir, estado]);
  useEffect(() => { if (actual) decir(suceso("cartera", { nombre: actual.nombre, apuntada: actual.apuntada })); }, [actual, decir]);
  const otraVez = () => { setFalla(null); setLista1(false); setVez((n) => n + 1); };

  return (
    <View style={{ flex: 1, backgroundColor: color.fondo }}>
      <WebView<{}>
        key={vez} ref={web} source={{ uri: INICIO }} style={{ flex: 1, backgroundColor: color.fondo }}
        applicationNameForUserAgent={`ShieldApp/${version}`} originWhitelist={TODAS}
        onMessage={alLlegar} onShouldStartLoadWithRequest={alIr} onOpenWindow={enOtra}
        onNavigationStateChange={(s) => { donde.current = s.url; puedeAtras.current = s.canGoBack; if (s.loading) deApp.current = false; }}
        onLoadEnd={() => setLista1(true)}
        onError={({ nativeEvent }) => setFalla(nativeEvent.description || "No connection.")}
        onHttpError={({ nativeEvent }) => { if (nativeEvent.statusCode >= 500 && delSitio(nativeEvent.url)) setFalla(`The site answers ${nativeEvent.statusCode}.`); }}
        onContentProcessDidTerminate={otraVez} onRenderProcessGone={otraVez}
        contentInsetAdjustmentBehavior="never" automaticallyAdjustContentInsets={false} allowsBackForwardNavigationGestures bounces overScrollMode="never"
        allowsInlineMediaPlayback allowsLinkPreview={false} dataDetectorTypes="none" decelerationRate="normal" keyboardDisplayRequiresUserAction={false} hideKeyboardAccessoryView={false}
        allowFileAccess={false} mixedContentMode="never" setBuiltInZoomControls={false} textZoom={100} webviewDebuggingEnabled={__DEV__}
      />
      {!lista1 && !falla ? <View style={StyleSheet.absoluteFill} pointerEvents="none"><Fondo><View style={propio.medio}><Marca lado={78} /><ActivityIndicator color={color.menta} style={{ marginTop: hueco.xl }} /></View></Fondo></View> : null}
      {falla ? (
        <View style={StyleSheet.absoluteFill}>
          <Fondo>
            <View style={{ flex: 1, justifyContent: "center", padding: hueco.xl, gap: hueco.s }}>
              <Titulo>Shield doesn't answer</Titulo>
              <Pista>{falla} Your wallet is in this phone, and what it has is in BNB Chain: nothing is lost.</Pista>
              <View style={{ height: hueco.m }} />
              <Boton dice="Try again" alTocar={otraVez} />
              <Boton dice="Settings of the wallet" clase="gris" alTocar={ajustes} />
            </View>
          </Fondo>
        </View>
      ) : null}
      {escaner ? <View style={StyleSheet.absoluteFill}><Escaner da={escaner} /></View> : null}
      {hoja ? <HojaFirma hoja={hoja.h} responde={hoja.ok} /> : null}
    </View>
  );
}

const propio = StyleSheet.create({ medio: { flex: 1, alignItems: "center", justifyContent: "center" } });
