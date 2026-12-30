// The camera, to read where to send something.
import React, { useRef } from "react";
import { StyleSheet, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { vibra } from "../ayudas";
import { Marco } from "../iconos";
import { esDireccion } from "../nucleo/llaves.ts";
import { Boton, Fondo, Pantalla, Pista, Titulo } from "../piezas";
import { hueco } from "../tema";

/** The address that a QR code has: by itself, or as wallets write it (ethereum:0x…@56). */
export function direccionEn(t: string): string | null {
  const a = /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/.exec(t)?.[0];
  return a && esDireccion(a) ? a : null;
}

export function Escaner({ da }: { da: (direccion: string | null) => void }) {
  const [permiso, pedir] = useCameraPermissions(), m = useSafeAreaInsets(), hecho = useRef(false);
  if (!permiso?.granted) {
    return (
      <Pantalla titulo="Scan" atras={() => da(null)} pie={<Boton dice="Use the camera" alTocar={() => void pedir()} />}>
        <Titulo>Read an address</Titulo>
        <Pista>The app uses the camera only here, to read the QR code of the address where you want to send something. Nothing is recorded.</Pista>
      </Pantalla>
    );
  }
  return (
    <Fondo>
      <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={({ data }) => { const a = direccionEn(String(data)); if (!a || hecho.current) return; hecho.current = true; vibra.bien(); da(a); }} />
      <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]} pointerEvents="none"><Marco lado={250} /></View>
      <View style={{ position: "absolute", left: hueco.xl, right: hueco.xl, bottom: Math.max(m.bottom, hueco.xl) }}><Boton dice="Cancel" clase="gris" alTocar={() => da(null)} /></View>
    </Fondo>
  );
}
