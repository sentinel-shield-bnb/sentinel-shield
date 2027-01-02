// Shield, for iPhone and Android.
import React, { useEffect, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { NavigationBar } from "expo-navigation-bar";
import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { mirando } from "./src/ayudas";
import { CarteraProvider, useCartera } from "./src/cartera";
import type { Cartera } from "./src/guardado";
import { Fondo } from "./src/piezas";
import { Ajustes } from "./src/pantallas/Ajustes";
import { Cerrada, Tapada } from "./src/pantallas/Cerrada";
import { Entrada } from "./src/pantallas/Entrada";
import { Palabras } from "./src/pantallas/Palabras";
import { Principal } from "./src/pantallas/Principal";

const VERSION = Constants.expoConfig?.version ?? "0";
type Encima = { que: "ajustes" } | { que: "otra" } | { que: "traer" } | { que: "palabras"; de: string; nueva: boolean };

function Raiz() {
  const { estado, lista } = useCartera();
  const [encima, setEncima] = useState<Encima | null>(null), [tapada, setTapada] = useState(false);
  // in the list of open apps, nothing of it is seen
  useEffect(() => { const s = AppState.addEventListener("change", (e) => setTapada(e === "background" || (e === "inactive" && !mirando.ahora))); return () => s.remove(); }, []);
  if (estado === "leyendo") return <Fondo />;
  const hecha = (c: Cartera, nueva: boolean) => setEncima(nueva ? { que: "palabras", de: c.id, nueva: true } : null);
  const suya = encima?.que === "palabras" ? lista.carteras.find((c) => c.id === encima.de) : undefined;
  if (estado === "ninguna") return <Entrada lista={hecha} />;
  // the first time, the words come before anything else
  if (suya && encima?.que === "palabras" && encima.nueva && estado === "abierta") return <Palabras cartera={suya} nueva listo={() => setEncima(null)} />;
  return (
    <View style={{ flex: 1 }}>
      <Principal version={VERSION} ajustes={() => setEncima({ que: "ajustes" })} palabras={(c) => setEncima({ que: "palabras", de: c.id, nueva: false })} />
      {encima ? (
        <View style={StyleSheet.absoluteFill}>
          {encima.que === "ajustes" ? <Ajustes version={VERSION} atras={() => setEncima(null)} palabras={(c) => setEncima({ que: "palabras", de: c.id, nueva: false })} otra={() => setEncima({ que: "otra" })} />
            : encima.que === "palabras" ? (suya ? <Palabras cartera={suya} nueva={false} listo={() => setEncima(null)} /> : null)
              : <Entrada atras={() => setEncima(null)} lista={hecha} />}
        </View>
      ) : null}
      {estado === "cerrada" && encima?.que !== "traer" ? <Cerrada traer={() => setEncima({ que: "traer" })} /> : null}
      {tapada ? <Tapada /> : null}
    </View>
  );
}

export default function App() {
  return <SafeAreaProvider><StatusBar style="light" /><NavigationBar style="light" /><CarteraProvider><Raiz /></CarteraProvider></SafeAreaProvider>;
}
