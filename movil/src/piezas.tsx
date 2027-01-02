// The pieces that all the app's own screens are made of.
import React, { useEffect, useRef } from "react";
import { ActivityIndicator, BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, type TextStyle, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { vibra } from "./ayudas";
import { Icono, type NombreIcono } from "./iconos";
import { color, hueco, radio } from "./tema";

export function Fondo({ children }: { children?: React.ReactNode }) {
  return (
    <View style={estilo.fondo}>
      <LinearGradient colors={[color.arriba, color.fondo]} locations={[0, 0.65]} style={StyleSheet.absoluteFill} />
      {children}
    </View>
  );
}

/** A screen of the app's own: with a way back, a title and what fits, which can be scrolled. */
export function Pantalla({ titulo, atras, children, pie }: { titulo?: string; atras?: () => void; children: React.ReactNode; pie?: React.ReactNode }) {
  const m = useSafeAreaInsets(), vuelve = useRef(atras);
  vuelve.current = atras;
  // Android's button does what the arrow does. Without an arrow there is nowhere to go back to
  useEffect(() => { const s = BackHandler.addEventListener("hardwareBackPress", () => { vuelve.current?.(); return !!vuelve.current; }); return () => s.remove(); }, []);
  return (
    <Fondo>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <View style={[estilo.cabecera, { paddingTop: m.top + hueco.s }]}>
          {atras ? <Redondo icono="atras" dice="Back" alTocar={atras} /> : <View style={{ width: 44 }} />}
          <Text style={estilo.cabeza} numberOfLines={1}>{titulo ?? ""}</Text>
          <View style={{ width: 44 }} />
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: hueco.l, paddingBottom: hueco.xxl }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
        {pie ? <View style={{ paddingHorizontal: hueco.l, paddingTop: hueco.s, paddingBottom: Math.max(m.bottom, hueco.l), gap: hueco.s }}>{pie}</View> : null}
      </KeyboardAvoidingView>
    </Fondo>
  );
}

export function Boton({ dice, alTocar, clase = "menta", icono, ocupado, apagado, style }: { dice: string; alTocar: () => void; clase?: "menta" | "gris" | "mal" | "enlace"; icono?: NombreIcono; ocupado?: boolean; apagado?: boolean; style?: ViewStyle }) {
  const fondo = clase === "menta" ? color.menta : clase === "mal" ? color.mal : clase === "gris" ? color.carta2 : "transparent";
  const tinta = clase === "menta" ? color.sobreMenta : clase === "mal" ? color.sobreMal : clase === "enlace" ? color.enlace : color.tinta, no = !!(ocupado || apagado);
  return (
    <Pressable
      onPress={no ? undefined : () => { vibra.toque(); alTocar(); }}
      accessibilityRole="button" accessibilityLabel={dice} accessibilityState={{ disabled: no, busy: !!ocupado }}
      style={({ pressed }) => [estilo.boton, { backgroundColor: fondo, opacity: no ? 0.45 : pressed ? 0.82 : 1 }, clase === "gris" ? estilo.filo : null, clase === "enlace" ? { minHeight: 44 } : null, style]}
    >
      {ocupado ? <ActivityIndicator color={tinta} /> : (
        <View style={estilo.fila}>
          {icono ? <Icono nombre={icono} lado={19} tinta={tinta} grueso={2.2} /> : null}
          <Text style={[estilo.botonT, { color: tinta }]}>{dice}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function Redondo({ icono, dice, alTocar }: { icono: NombreIcono; dice: string; alTocar: () => void }) {
  return (
    <Pressable onPress={() => { vibra.toque(); alTocar(); }} hitSlop={8} accessibilityRole="button" accessibilityLabel={dice} style={({ pressed }) => [estilo.redondo, pressed ? { backgroundColor: color.carta2 } : null]}>
      <Icono nombre={icono} lado={20} />
    </Pressable>
  );
}

export const Titulo = ({ children }: { children: React.ReactNode }) => <Text style={estilo.titulo} accessibilityRole="header">{children}</Text>;
export const Texto = ({ children, style }: { children: React.ReactNode; style?: TextStyle }) => <Text style={[estilo.texto, style]}>{children}</Text>;
export const Pista = ({ children, style }: { children: React.ReactNode; style?: TextStyle }) => <Text style={[estilo.pista, style]}>{children}</Text>;
export const Tarjeta = ({ children, style }: { children: React.ReactNode; style?: ViewStyle }) => <View style={[estilo.tarjeta, style]}>{children}</View>;

/** Something to be careful with. `mal`: with danger, and not only care. */
export function Cuidado({ children, mal }: { children: React.ReactNode; mal?: boolean }) {
  return (
    <View style={[estilo.cuidado, { backgroundColor: mal ? color.malS : color.avisoS, borderColor: mal ? color.malL : color.avisoL }]}>
      <Icono nombre="aviso" lado={20} tinta={mal ? color.mal : color.aviso} />
      <Text style={estilo.cuidadoT}>{children}</Text>
    </View>
  );
}

/** One line of a list: what it is, what it says, and what happens when it is touched. */
export function Linea({ icono, dice, detalle, valor, alTocar, mal, primera }: { icono?: NombreIcono; dice: string; detalle?: string; valor?: string; alTocar?: () => void; mal?: boolean; primera?: boolean }) {
  const t = mal ? color.mal : color.tinta;
  return (
    <Pressable disabled={!alTocar} onPress={() => { vibra.toque(); alTocar?.(); }} accessibilityRole={alTocar ? "button" : "text"} style={({ pressed }) => [estilo.linea, primera ? null : estilo.raya, pressed ? { backgroundColor: color.carta } : null]}>
      {icono ? <View style={[estilo.sello, mal ? { backgroundColor: color.malS } : null]}><Icono nombre={icono} lado={18} tinta={mal ? color.mal : color.menta} /></View> : null}
      <View style={{ flex: 1 }}>
        <Text style={[estilo.lineaT, { color: t }]}>{dice}</Text>
        {detalle ? <Text style={estilo.lineaD}>{detalle}</Text> : null}
      </View>
      {valor ? <Text style={estilo.lineaV}>{valor}</Text> : null}
      {alTocar && !mal ? <Icono nombre="sigue" lado={16} tinta={color.tinta3} /> : null}
    </Pressable>
  );
}

export const estilo = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: color.fondo },
  fila: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9 },
  cabecera: { flexDirection: "row", alignItems: "center", gap: hueco.s, paddingHorizontal: hueco.l, paddingBottom: hueco.xs },
  cabeza: { flex: 1, textAlign: "center", color: color.tinta, fontSize: 17, fontWeight: "600" },
  titulo: { color: color.tinta, fontSize: 31, lineHeight: 37, fontWeight: "700", letterSpacing: -0.3, marginBottom: hueco.m },
  texto: { color: color.tinta, fontSize: 16, lineHeight: 23 },
  pista: { color: color.tinta2, fontSize: 15, lineHeight: 21 },
  tarjeta: { backgroundColor: color.carta, borderRadius: radio.l, padding: hueco.l, borderWidth: StyleSheet.hairlineWidth, borderColor: color.filo },
  filo: { borderWidth: StyleSheet.hairlineWidth, borderColor: color.filo },
  boton: { minHeight: 54, borderRadius: radio.m, paddingHorizontal: hueco.l, alignItems: "center", justifyContent: "center" },
  botonT: { fontSize: 17, fontWeight: "600" },
  redondo: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: color.carta, borderWidth: StyleSheet.hairlineWidth, borderColor: color.filo },
  cuidado: { flexDirection: "row", gap: hueco.m, borderRadius: radio.m, borderWidth: StyleSheet.hairlineWidth, padding: hueco.m },
  cuidadoT: { flex: 1, color: color.tinta, fontSize: 14.5, lineHeight: 20 },
  linea: { flexDirection: "row", alignItems: "center", gap: hueco.m, minHeight: 58, paddingVertical: 11, paddingHorizontal: hueco.l },
  raya: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.filo },
  sello: { width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: color.mentaS },
  lineaT: { fontSize: 16, fontWeight: "500" },
  lineaD: { color: color.tinta2, fontSize: 13.5, lineHeight: 18, marginTop: 2 },
  lineaV: { color: color.tinta2, fontSize: 15 },
  campo: { backgroundColor: color.carta, color: color.tinta, borderRadius: radio.m, borderWidth: StyleSheet.hairlineWidth, borderColor: color.filo, paddingHorizontal: hueco.l, paddingVertical: 15, fontSize: 16.5 },
  mono: { color: color.tinta, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontSize: 14, lineHeight: 21 },
});
