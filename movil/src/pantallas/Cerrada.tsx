// The app, locked: over everything else, which stays as it was.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, BackHandler, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cancelado, queDice } from "../ayudas";
import { SinLlave, useCartera } from "../cartera";
import { Marca } from "../iconos";
import { Boton, Cuidado, Fondo, Pista } from "../piezas";
import { color, hueco } from "../tema";

export function Cerrada({ traer }: { traer: () => void }) {
  const { actual, abrir } = useCartera(), m = useSafeAreaInsets();
  const [mal, setMal] = useState(""), [sin, setSin] = useState(false), [ocupado, setOcupado] = useState(false), pidiendo = useRef(false);
  const pedir = useCallback(async () => {
    if (pidiendo.current) return;
    pidiendo.current = true;
    setOcupado(true); setMal("");
    try { await abrir(); } catch (e) { if (e instanceof SinLlave) setSin(true); if (!cancelado(e)) setMal(queDice(e)); } finally { pidiendo.current = false; setOcupado(false); }
  }, [abrir]);
  // it asks by itself once, when the app is in front of somebody
  useEffect(() => {
    if (AppState.currentState === "active") { void pedir(); return; }
    const s = AppState.addEventListener("change", (e) => { if (e === "active") { s.remove(); void pedir(); } });
    return () => s.remove();
  }, [pedir]);
  // the page that is under it doesn't get Android's button: from here, one leaves
  useEffect(() => { const s = BackHandler.addEventListener("hardwareBackPress", () => { BackHandler.exitApp(); return true; }); return () => s.remove(); }, []);
  return (
    <View style={StyleSheet.absoluteFill}>
      <Fondo>
        <View style={{ flex: 1, padding: hueco.xl, paddingTop: m.top + hueco.xl, paddingBottom: Math.max(m.bottom, hueco.xl) }}>
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: hueco.m }}>
            <Marca lado={78} />
            <Text style={{ color: color.tinta, fontSize: 32, fontWeight: "700", letterSpacing: -0.6 }}>Shield</Text>
            {actual ? <Pista>{actual.nombre}</Pista> : null}
          </View>
          <View style={{ gap: hueco.s }}>
            {mal ? <Cuidado mal>{mal}</Cuidado> : null}
            <Boton dice="Open" icono="cara" ocupado={ocupado} alTocar={() => void pedir()} />
            {sin ? <Boton dice="Bring it back" clase="gris" alTocar={traer} /> : null}
          </View>
        </View>
      </Fondo>
    </View>
  );
}

/** What is seen of the app in the list of open ones: nothing. */
export const Tapada = () => <View style={StyleSheet.absoluteFill} pointerEvents="none"><Fondo><View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Marca lado={78} /></View></Fondo></View>;
