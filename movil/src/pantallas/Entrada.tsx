// The first time: making a wallet, or bringing one's own.
import React, { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CARA, cancelado, queDice, vibra } from "../ayudas";
import { useCartera } from "../cartera";
import type { Cartera } from "../guardado";
import { Marca } from "../iconos";
import { queFalla } from "../nucleo/llaves.ts";
import { Boton, Cuidado, estilo, Fondo, Pantalla, Pista, Titulo } from "../piezas";
import { color, hueco } from "../tema";

/** `atras`: somebody who has a wallet here and wants another one. */
export function Entrada({ atras, lista }: { atras?: () => void; lista: (c: Cartera, nueva: boolean) => void }) {
  const { crear } = useCartera(), m = useSafeAreaInsets();
  const [trae, setTrae] = useState(false), [ocupado, setOcupado] = useState(false), [mal, setMal] = useState("");
  if (trae) return <Traer atras={() => setTrae(false)} lista={(c) => lista(c, false)} />;
  const hacer = async () => {
    setOcupado(true); setMal("");
    try { const c = await crear(); vibra.bien(); lista(c, true); } catch (e) { if (!cancelado(e)) setMal(queDice(e)); setOcupado(false); }
  };
  const pie = (
    <>
      {mal ? <Cuidado mal>{mal}</Cuidado> : null}
      <Boton dice="Create a wallet" alTocar={() => void hacer()} ocupado={ocupado} />
      <Boton dice="I have one already" clase="gris" alTocar={() => setTrae(true)} apagado={ocupado} />
    </>
  );
  if (atras) return <Pantalla titulo="Another wallet" atras={atras} pie={pie}><Titulo>Another wallet</Titulo><Pista>Each one has its own words, its own money and its own agent. You choose which one is open in the settings.</Pista></Pantalla>;
  return (
    <Fondo>
      <View style={[propio.entera, { paddingTop: m.top + hueco.xl, paddingBottom: Math.max(m.bottom, hueco.l) }]}>
        <View style={propio.marca}><Marca lado={34} /><Text style={propio.nombre}>Shield</Text></View>
        <View style={{ flex: 1, justifyContent: "center" }}>
          <Text style={propio.grande} accessibilityRole="header">Borrow against your shares.{"\n"}<Text style={{ color: color.menta }}>Hide what defends them.</Text></Text>
          <Pista style={{ fontSize: 16.5, lineHeight: 24, marginTop: hueco.l }}>A wallet of BNB Chain, for tokenized shares: buy them, swap them, borrow dollars against them, and keep a loan from being liquidated with money that nobody can see.</Pista>
        </View>
        <View style={{ gap: hueco.s }}>
          {pie}
          <Pista style={{ textAlign: "center", fontSize: 13, lineHeight: 18, marginTop: hueco.s }}>The key is made in this phone and never leaves it. It is a new app, with real money: keep small amounts in it.</Pista>
        </View>
      </View>
    </Fondo>
  );
}

function Traer({ atras, lista }: { atras: () => void; lista: (c: Cartera) => void }) {
  const { traer } = useCartera();
  const [t, setT] = useState(""), [pegado, setPegado] = useState(false), [ocupado, setOcupado] = useState(false), [mal, setMal] = useState("");
  const clave = /^\s*(0x)?[0-9a-f]{64}\s*$/i.test(t), pega = clave ? null : queFalla(t), va = clave || !pega;
  // while it is being written, what is missing isn't a mistake
  const dice = mal || (!t.trim() ? "" : clave ? "It is a private key." : (pega ?? "They fit together."));
  const hacer = async () => {
    setOcupado(true); setMal("");
    // what was pasted doesn't stay in the clipboard, where any other app could read it
    try { const c = await traer(t); setT(""); if (pegado) await Clipboard.setStringAsync("").catch(() => undefined); vibra.bien(); lista(c); } catch (e) { if (!cancelado(e)) setMal(queDice(e)); setOcupado(false); }
  };
  return (
    <Pantalla titulo="Your wallet" atras={atras} pie={<Boton dice="Open it" alTocar={() => void hacer()} apagado={!va} ocupado={ocupado} />}>
      <Titulo>Bring your wallet</Titulo>
      <Pista style={{ marginBottom: hueco.l }}>Its 12 or 24 words, or its private key, from MetaMask, Trust Wallet or any other. They stay in this phone, behind {CARA}.</Pista>
      <TextInput
        style={[estilo.campo, { minHeight: 132, textAlignVertical: "top" }]} multiline value={t} onChangeText={(x) => { setT(x); setMal(""); }}
        placeholder="word word word…" placeholderTextColor={color.tinta3} autoCapitalize="none" autoCorrect={false} autoComplete="off" spellCheck={false} keyboardType="ascii-capable" accessibilityLabel="The words or the private key"
      />
      <View style={propio.debajo}>
        <Text style={[estilo.pista, { flex: 1, color: mal ? color.mal : va ? color.menta : color.tinta2 }]} accessibilityLiveRegion="polite">{dice}</Text>
        <Boton dice="Paste" clase="enlace" icono="copiar" alTocar={() => void Clipboard.getStringAsync().then((x) => { setT(x); setPegado(true); setMal(""); }).catch(() => undefined)} />
      </View>
      <Cuidado>Nobody from Shield will ever ask you for them. If you came here because somebody told you to write them, stop.</Cuidado>
      <Pista style={{ marginTop: hueco.l, fontSize: 14 }}>A wallet made on Shield's website with Face ID has no words: open it there and touch “take its key”. If it has an agent, take its private balance out first, because the agent belongs to that passkey.</Pista>
    </Pantalla>
  );
}

const propio = StyleSheet.create({
  entera: { flex: 1, paddingHorizontal: hueco.xl },
  marca: { flexDirection: "row", alignItems: "center", gap: 10 },
  nombre: { color: color.tinta, fontSize: 25, fontWeight: "700", letterSpacing: -0.5 },
  grande: { color: color.tinta, fontSize: 38, lineHeight: 44, fontWeight: "700", letterSpacing: -0.9 },
  debajo: { flexDirection: "row", alignItems: "center", gap: hueco.s, minHeight: 56, marginTop: hueco.xs, marginBottom: hueco.s },
});
