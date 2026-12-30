// Shield's mark and a few line icons, drawn here so that they are the same on every phone.
import React from "react";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { color } from "./tema";

export function Marca({ lado = 28 }: { lado?: number }) {
  return (
    <Svg width={lado} height={lado} viewBox="0 0 64 64">
      <Path d="M32 6 54 14v16c0 14-9.4 24.4-22 28-12.6-3.6-22-14-22-28V14z" fill={color.menta} />
      <Path d="m21.5 31.5 7.5 7.5L43 25" fill="none" stroke={color.fondo} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

const TRAZOS = {
  copiar: ["M9 9h10v11H9z", "M15 9V4H5v11h4"],
  cerrar: ["m6 6 12 12", "M18 6 6 18"],
  atras: ["m14.5 5-7 7 7 7"],
  sigue: ["m9.5 5 7 7-7 7"],
  bien: ["m5 12.5 4.5 4.5L19 7.5"],
  mas: ["M12 5v14", "M5 12h14"],
  aviso: ["M12 3.5 21.5 20h-19z", "M12 10v4.5", "M12 17.4h.01"],
  llave: ["M14.5 9.5a4.5 4.5 0 1 0-4.3 4.5l1.3-1.3", "m11.4 12.6 7.1 7.1", "m15.5 16.6 2-2"],
  palabras: ["M5 5h14v14H5z", "M8.5 9.5h3", "M14 9.5h1.5", "M8.5 14.5h1.5", "M12.5 14.5h3"],
  compartir: ["M12 15V4", "m8 7.5 4-3.7 4 3.7", "M7 11H5v9h14v-9h-2"],
  papelera: ["M5 7h14", "M9.5 7V4.5h5V7", "M7 7l.8 12.5h8.4L17 7"],
  candado: ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
  wallet: ["M4 7.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1V9.5a1 1 0 0 0-1-1H5.5A1.5 1.5 0 0 1 4 7a2 2 0 0 1 2-2h11", "M16.5 14.2h.01"],
  editar: ["m5 19 1-4L16.5 4.5l3 3L9 18z"],
} satisfies Record<string, string[]>;
export type NombreIcono = keyof typeof TRAZOS | "cara";

export function Icono({ nombre, lado = 22, tinta = color.tinta, grueso = 2 }: { nombre: NombreIcono; lado?: number; tinta?: string; grueso?: number }) {
  const t = { fill: "none", stroke: tinta, strokeWidth: grueso, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <Svg width={lado} height={lado} viewBox="0 0 24 24">
      {nombre === "cara"
        ? ["M4 8.5V6a2 2 0 0 1 2-2h2.5", "M15.5 4H18a2 2 0 0 1 2 2v2.5", "M20 15.5V18a2 2 0 0 1-2 2h-2.5", "M8.5 20H6a2 2 0 0 1-2-2v-2.5", "M9 9.2v1.3", "M15 9.2v1.3", "M12 9.2v3.6h-1", "M9.2 15.4c1.6 1.3 4 1.3 5.6 0"].map((d) => <Path key={d} d={d} {...t} />)
        : TRAZOS[nombre].map((d) => <Path key={d} d={d} {...t} />)}
    </Svg>
  );
}

/** Where a QR code goes. */
export function Marco({ lado }: { lado: number }) {
  return (
    <Svg width={lado} height={lado} viewBox="0 0 100 100">
      <Rect x={2} y={2} width={96} height={96} rx={14} fill="none" stroke={color.menta} strokeWidth={1.6} />
      <Circle cx={50} cy={50} r={0.8} fill={color.menta} />
    </Svg>
  );
}
