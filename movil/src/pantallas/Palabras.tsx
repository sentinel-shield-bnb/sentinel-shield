// The words, to be written down on paper; and three of them asked for, to see that they are.
import React, { useEffect, useMemo, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import * as ScreenCapture from "expo-screen-capture";
import { getRandomBytes } from "expo-crypto";
import { cancelado, queDice, vibra } from "../ayudas";
import { useCartera } from "../cartera";
import type { Cartera } from "../guardado";
import { Boton, Cuidado, estilo, Pantalla, Pista, Tarjeta, Titulo } from "../piezas";
import { color, hueco, radio } from "../tema";

/** A picture of the words is its owner's to take: what it is worth is said at that moment. */
function useFoto(): boolean {
  const [foto, setFoto] = useState(false);
  useEffect(() => {
    try { const s = ScreenCapture.addScreenshotListener(() => setFoto(true)); return () => s.remove(); } catch { return undefined; /* a phone that has no way to say it */ }
  }, []);
  return foto;
}
/** Numbers under `n`, in no order. */
const barajar = (l: number[]): number[] => { const a = [...l], r = getRandomBytes(a.length); for (let i = a.length - 1; i > 0; i--) { const j = r[i]! % (i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };

/** `nueva`: it has just been made, and they can be left for later. */
export function Palabras({ cartera, nueva, listo }: { cartera: Cartera; nueva: boolean; listo: () => void }) {
  const { secreto, anotarApuntada } = useCartera();
  const [palabras, setPalabras] = useState<string[] | null>(null), [pide, setPide] = useState(false), [mal, setMal] = useState(""), foto = useFoto();
  const ver = async () => {
    setMal("");
    try { setPalabras((await secreto(cartera.id, "Show the words of your wallet")).palabras?.split(" ") ?? []); } catch (e) { if (!cancelado(e)) setMal(queDice(e)); }
  };
  const luego = () => Alert.alert("Without the words", "If you lose this phone, or its faces or fingers change, nobody can bring your wallet back. Not even us. You can write them down later, in the settings.", [{ text: "Go back", style: "cancel" }, { text: "Later", onPress: listo }]);
  if (pide && palabras) return <Comprobar palabras={palabras} atras={() => setPide(false)} listo={() => void anotarApuntada(cartera.id).then(listo)} />;
  return (
    <Pantalla titulo="Your words" {...(nueva ? {} : { atras: listo })} pie={
      <>
        {palabras ? <Boton dice="I have written them down" alTocar={() => setPide(true)} /> : <Boton dice="Show them" icono="cara" alTocar={() => void ver()} />}
        {nueva ? <Boton dice="Later" clase="enlace" alTocar={luego} /> : null}
      </>
    }>
      <Titulo>{nueva ? "Your wallet is made. These words are its key." : "The key of your wallet"}</Titulo>
      <Pista style={{ marginBottom: hueco.l }}>Write them on paper, in their order. With them you open your wallet on any phone, in this app or in another one, and get your agent back too.{nueva ? " Then you will be asked for three of them, and you can come back to see them as often as you need." : ""}</Pista>
      <Tarjeta style={{ padding: hueco.m, marginBottom: hueco.l }}>
        <View style={propio.rejilla}>
          {(palabras ?? Array.from({ length: 12 }, () => "")).map((p, i) => (
            <View key={i} style={propio.palabra} accessible accessibilityLabel={palabras ? `Word ${i + 1}: ${p}` : `Word ${i + 1}, hidden`}>
              <Text style={propio.numero}>{i + 1}</Text>
              {palabras ? <Text style={propio.texto}>{p}</Text> : <View style={propio.tapada} />}
            </View>
          ))}
        </View>
      </Tarjeta>
      {mal ? <Cuidado mal>{mal}</Cuidado> : foto ? <Cuidado mal>You have taken a picture of them. It is in your photos, and perhaps in the cloud too: whoever sees it has your money. Write them on paper and delete it.</Cuidado>
        : <Cuidado>Whoever sees them has your money. Paper is better than a picture. Nobody from Shield will ever ask you for them.</Cuidado>}
    </Pantalla>
  );
}

function Comprobar({ palabras, atras, listo }: { palabras: string[]; atras: () => void; listo: () => void }) {
  // three places, and for each the right word among other five of the same wallet
  const pide = useMemo(() => barajar(palabras.map((_, i) => i)).slice(0, 3).sort((a, b) => a - b).map((i) => ({ i, entre: barajar([i, ...barajar(palabras.map((_, j) => j).filter((j) => palabras[j] !== palabras[i])).slice(0, 5)]) })), [palabras]);
  const [n, setN] = useState(0), [mal, setMal] = useState(false), q = pide[n]!;
  const toca = (j: number) => {
    if (palabras[j] !== palabras[q.i]) { vibra.mal(); setMal(true); return; }
    setMal(false);
    if (n + 1 < pide.length) { vibra.toque(); setN(n + 1); } else { vibra.bien(); listo(); }
  };
  return (
    <Pantalla titulo={`${n + 1} of ${pide.length}`} atras={atras} pie={<Boton dice="See the words again" clase="gris" alTocar={atras} />}>
      <Titulo>Which one is word {q.i + 1}?</Titulo>
      <Pista style={{ marginBottom: hueco.l }}>Look at your paper.</Pista>
      <View style={propio.rejilla}>
        {q.entre.map((j) => (
          <Pressable key={`${n}-${j}`} onPress={() => toca(j)} accessibilityRole="button" style={({ pressed }) => [propio.opcion, pressed ? { backgroundColor: color.mentaS, borderColor: color.mentaL } : null]}><Text style={propio.texto}>{palabras[j]}</Text></Pressable>
        ))}
      </View>
      {mal ? <View style={{ marginTop: hueco.l }}><Cuidado mal>It isn't that one. Look at the paper again, or see the words once more.</Cuidado></View> : null}
    </Pantalla>
  );
}

const propio = StyleSheet.create({
  rejilla: { flexDirection: "row", flexWrap: "wrap", gap: hueco.s },
  palabra: { flexDirection: "row", alignItems: "center", gap: 9, width: "48.4%", minHeight: 44, paddingHorizontal: hueco.m, borderRadius: radio.s, backgroundColor: color.carta },
  numero: { width: 20, color: color.tinta3, fontSize: 14, fontVariant: ["tabular-nums"] },
  texto: { color: color.tinta, fontSize: 17, fontWeight: "600" },
  tapada: { height: 10, width: 74, borderRadius: 5, backgroundColor: color.carta2 },
  opcion: { ...estilo.filo, width: "48.4%", minHeight: 58, alignItems: "center", justifyContent: "center", borderRadius: radio.m, backgroundColor: color.carta },
});
