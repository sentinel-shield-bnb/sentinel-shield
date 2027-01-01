// The settings: the wallets of this phone, and what keeps them.
import React, { useState } from "react";
import { Linking, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { cancelado, pregunta, queDice, vibra } from "../ayudas";
import { useCartera } from "../cartera";
import type { Cartera } from "../guardado";
import { CUANTAS_SUYAS } from "../nucleo/contratos.ts";
import { claveDe, corta, direccionDe, ramaDe } from "../nucleo/llaves.ts";
import { enGrupos } from "../nucleo/hoja.ts";
import { Boton, Cuidado, estilo, Linea, Pantalla, Pista, Tarjeta } from "../piezas";
import { color, hueco } from "../tema";

export function Ajustes({ version, atras, palabras, otra }: { version: string; atras: () => void; palabras: (c: Cartera) => void; otra: () => void }) {
  const { lista, actual, elegir, quitar, nombrar, secreto, cerrar } = useCartera();
  const [nombre, setNombre] = useState<string | null>(null), [claves, setClaves] = useState<string[] | null>(null), [copiado, setCopiado] = useState(""), [mal, setMal] = useState("");
  if (!actual) return null;
  const haz = async (f: () => Promise<unknown>) => { setMal(""); try { await f(); } catch (e) { if (!cancelado(e)) { vibra.mal(); setMal(queDice(e)); } } };
  const copiar = (que: string, texto: string) => void Clipboard.setStringAsync(texto).then(() => { vibra.bien(); setCopiado(que); setTimeout(() => setCopiado(""), 1800); }).catch(() => undefined);
  const borrar = () => haz(async () => {
    const sin = actual.conPalabras && !actual.apuntada;
    if (!(await pregunta(`Take ${actual.nombre} off this phone?`, sin ? "You haven't written its words down. If you go on, nobody can ever open it again, and what it has is lost." : "It goes on existing, with what it has. To open it again you will need its words, or its key.", "Take it off", true))) return;
    // whoever takes it off has to be its owner
    await secreto(actual.id, `Take ${actual.nombre} off this phone`);
    await quitar(actual.id);
    atras();
  });
  return (
    <Pantalla titulo="Settings" atras={atras}>
      <Tarjeta style={{ gap: hueco.m }}>
        {nombre === null ? (
          <View style={propio.linea}>
            <View style={{ flex: 1 }}><Text style={propio.nombre} numberOfLines={1}>{actual.nombre}</Text><Text style={estilo.pista}>{corta(actual.direccion)}</Text></View>
            <Boton dice="Rename" clase="enlace" alTocar={() => setNombre(actual.nombre)} />
          </View>
        ) : (
          <View style={propio.linea}>
            <TextInput style={[estilo.campo, { flex: 1 }]} value={nombre} onChangeText={setNombre} maxLength={24} autoFocus autoCorrect={false} accessibilityLabel="The wallet's name" onSubmitEditing={() => { void nombrar(actual.id, nombre); setNombre(null); }} />
            <Boton dice="Save" alTocar={() => { void nombrar(actual.id, nombre); setNombre(null); }} />
          </View>
        )}
        <Text style={estilo.mono} selectable>{enGrupos(actual.direccion)}</Text>
        <Boton dice={copiado === "direccion" ? "Copied" : "Copy the address"} clase="gris" icono="copiar" alTocar={() => copiar("direccion", actual.direccion)} />
      </Tarjeta>
      {mal ? <View style={{ marginTop: hueco.m }}><Cuidado mal>{mal}</Cuidado></View> : null}

      <Text style={propio.titulo}>Keep it safe</Text>
      <Tarjeta style={propio.lista}>
        {actual.conPalabras ? <Linea primera icono="palabras" dice="Its 12 words" detalle={actual.apuntada ? "Written down" : "Not written down yet. Without them, losing the phone is losing the wallet"} alTocar={() => palabras(actual)} /> : null}
        <Linea primera={!actual.conPalabras} icono="llave" dice="Its private key" detalle="To open it in another app" alTocar={() => haz(async () => {
          if (claves) { setClaves(null); return; }
          const s = await secreto(actual.id, "Show the private key");
          // with its words, any wallet finds the addresses of its loans. Without them, nothing but these keys does
          setClaves([s.clave, ...(s.palabras ? [] : Array.from({ length: CUANTAS_SUYAS }, (_, i) => claveDe(ramaDe(s), i + 1)))]);
        })} />
        <Linea icono="candado" dice="Lock it now" detalle="It locks by itself after two minutes away" alTocar={() => { cerrar(); atras(); }} />
      </Tarjeta>
      {claves ? (
        <Tarjeta style={{ marginTop: hueco.m, gap: hueco.m }}>
          <Cuidado mal>Whoever has it has your money. Paste it only into another wallet of yours.</Cuidado>
          {claves.map((clave, i) => (
            <View key={clave} style={{ gap: hueco.s }}>
              {i ? <Text style={estilo.pista}>Loan {i}, {corta(direccionDe(clave))}</Text> : null}
              <Text style={estilo.mono} selectable>{clave}</Text>
              <Boton dice={copiado === clave ? "Copied" : "Copy it"} clase="gris" icono="copiar" alTocar={() => copiar(clave, clave)} />
            </View>
          ))}
          <Pista>{actual.conPalabras ? `The loans that have no name live in the next accounts of the same words: other wallets show them as their accounts 2 to ${CUANTAS_SUYAS + 1}. Only opening them there, all together, would tie them to you.` : "The first one is the wallet's. Each of the others opens the address of one of its loans."}</Pista>
        </Tarjeta>
      ) : null}

      <Text style={propio.titulo}>Wallets in this phone</Text>
      <Tarjeta style={propio.lista}>
        {lista.carteras.map((c, i) => <Linea key={c.id} primera={!i} icono={c.id === actual.id ? "bien" : "wallet"} dice={c.nombre} detalle={corta(c.direccion)} {...(c.id === actual.id ? { valor: "Open" } : { alTocar: () => haz(async () => { await elegir(c.id); setClaves(null); atras(); }) })} />)}
        <Linea icono="mas" dice="Another wallet" alTocar={otra} />
      </Tarjeta>

      <Text style={propio.titulo}>About</Text>
      <Tarjeta style={propio.lista}>
        <Linea primera icono="compartir" dice="Source code" detalle="All of it, this app's too" alTocar={() => void Linking.openURL("https://github.com/sentinel-shield-bnb/sentinel-shield").catch(() => undefined)} />
        <Linea icono="candado" dice="Privacy" detalle="What this app keeps, and what it asks the network" alTocar={() => void Linking.openURL("https://shield.h10xindex.xyz/privacy.html").catch(() => undefined)} />
        <Linea icono="papelera" dice={`Take ${actual.nombre} off this phone`} mal alTocar={() => void borrar()} />
      </Tarjeta>
      <Pista style={{ textAlign: "center", fontSize: 13, lineHeight: 19, marginTop: hueco.xl }}>Shield {version}, by H10X. The app keeps nothing about you anywhere but in this phone. It is new and nobody from outside has audited it: keep small amounts in it. Not financial advice.</Pista>
    </Pantalla>
  );
}

const propio = StyleSheet.create({
  linea: { flexDirection: "row", alignItems: "center", gap: hueco.s },
  nombre: { color: color.tinta, fontSize: 22, fontWeight: "700", letterSpacing: -0.3 },
  titulo: { color: color.tinta2, fontSize: 15, fontWeight: "600", marginTop: hueco.xl, marginBottom: hueco.s, paddingHorizontal: hueco.xs },
  lista: { padding: 0, overflow: "hidden" },
});
