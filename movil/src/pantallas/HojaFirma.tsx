// The sheet that comes up over the page before something is signed.
import React, { useEffect, useRef, useState } from "react";
import { Animated, BackHandler, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Hoja } from "../nucleo/hoja.ts";
import { Icono } from "../iconos";
import { Boton, Cuidado, estilo } from "../piezas";
import { color, hueco, radio } from "../tema";

export function HojaFirma({ hoja, responde }: { hoja: Hoja; responde: (si: boolean) => void }) {
  const m = useSafeAreaInsets(), { height } = useWindowDimensions();
  const sube = useRef(new Animated.Value(0)).current, [dicho, setDicho] = useState(false);
  const di = (si: boolean) => { if (dicho) return; setDicho(true); responde(si); };
  useEffect(() => { Animated.timing(sube, { toValue: 1, duration: 220, useNativeDriver: true }).start(); }, [sube]);
  useEffect(() => { const s = BackHandler.addEventListener("hardwareBackPress", () => { di(false); return true; }); return () => s.remove(); });
  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.6)", opacity: sube }]}><Pressable style={{ flex: 1 }} onPress={() => di(false)} accessibilityLabel="Cancel" /></Animated.View>
      <Animated.View style={[propio.hoja, { maxHeight: height - m.top - 24, paddingBottom: Math.max(m.bottom, hueco.l), transform: [{ translateY: sube.interpolate({ inputRange: [0, 1], outputRange: [420, 0] }) }] }]}>
        <View style={propio.asa} />
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: hueco.xl, paddingBottom: hueco.m }}>
          <Text style={propio.titulo} accessibilityRole="header">{hoja.titulo}</Text>
          {hoja.nota ? <Text style={propio.nota}>The page says: “{hoja.nota}”</Text> : null}
          <View style={propio.filas}>
            {hoja.filas.map((f, i) => (
              <View key={f.que} style={[propio.fila, i ? estilo.raya : null, f.largo ? { flexDirection: "column", alignItems: "stretch", gap: 5 } : null]}>
                <Text style={propio.que}>{f.que}</Text>
                <View style={f.largo ? null : { flex: 1, alignItems: "flex-end" }}>
                  <Text style={f.largo ? estilo.mono : propio.valor} selectable={!!f.largo}>{f.valor}</Text>
                  {f.detalle ? <Text style={propio.detalle}>{f.detalle}</Text> : null}
                </View>
              </View>
            ))}
          </View>
          <View style={{ gap: hueco.s }}>{hoja.avisos.map((a) => (a.mal ? <Cuidado key={a.t} mal>{a.t}</Cuidado> : <Text key={a.t} style={estilo.pista}>{a.t}</Text>))}</View>
        </ScrollView>
        <View style={propio.botones}>
          <Boton dice="Cancel" clase="gris" alTocar={() => di(false)} style={{ flex: 1 }} />
          <Boton dice={hoja.boton} clase={hoja.avisos.some((a) => a.mal) ? "mal" : "menta"} {...(hoja.cara ? { icono: "cara" as const } : {})} alTocar={() => di(true)} style={{ flex: 1.6 }} />
        </View>
        <View style={propio.pie}><Icono nombre="candado" lado={13} tinta={color.tinta3} /><Text style={propio.pieT}>Read by the app from the transaction itself</Text></View>
      </Animated.View>
    </View>
  );
}

const propio = StyleSheet.create({
  hoja: { position: "absolute", left: 0, right: 0, bottom: 0, paddingTop: hueco.s, borderTopLeftRadius: radio.xl, borderTopRightRadius: radio.xl, backgroundColor: "#0E1612", borderTopWidth: StyleSheet.hairlineWidth, borderColor: color.mentaL },
  asa: { alignSelf: "center", width: 38, height: 5, borderRadius: 3, marginBottom: hueco.l, backgroundColor: color.carta2 },
  titulo: { color: color.tinta, fontSize: 25, fontWeight: "700", letterSpacing: -0.3 },
  nota: { color: color.tinta2, fontSize: 14.5, lineHeight: 20, marginTop: 4 },
  filas: { marginVertical: hueco.l, borderRadius: radio.m, backgroundColor: color.carta, borderWidth: StyleSheet.hairlineWidth, borderColor: color.filo },
  fila: { flexDirection: "row", alignItems: "center", gap: hueco.m, paddingHorizontal: hueco.l, paddingVertical: 13 },
  que: { color: color.tinta2, fontSize: 15 },
  valor: { color: color.tinta, fontSize: 17, fontWeight: "600", textAlign: "right" },
  detalle: { color: color.tinta2, fontSize: 13.5, marginTop: 1 },
  botones: { flexDirection: "row", gap: hueco.s, paddingHorizontal: hueco.xl, paddingTop: hueco.s },
  pie: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginTop: hueco.m },
  pieT: { color: color.tinta3, fontSize: 12.5 },
});
