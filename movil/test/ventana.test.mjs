// The web view's settings, against the code that takes them on each phone. Android casts each one to its type without
// looking at it: with another type, the app closes. So each setting has to be of the type that the library itself declares.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { ANDROID, IPHONE } from "../src/nucleo/ventana.ts";

const pide = createRequire(import.meta.url), { TypeScriptParser } = pide("@react-native/codegen/lib/parsers/typescript/parser");
const { RNCWebView } = Object.values(new TypeScriptParser().parseFile(pide.resolve("react-native-webview/src/RNCWebViewNativeComponent.ts")).modules)[0].components;
const TIPOS = new Map(RNCWebView.props.map((p) => [p.name, p.typeAnnotation]));
/** Whether Android's code can take a value as it comes. */
function cabe(nombre, v) {
  const t = TIPOS.get(nombre);
  if (!t) return true; // it isn't the native view's, and nobody casts it
  switch (t.type) {
    case "BooleanTypeAnnotation": return typeof v === "boolean";
    case "StringTypeAnnotation": return typeof v === "string";
    case "StringEnumTypeAnnotation": return t.options.includes(v);
    case "DoubleTypeAnnotation": case "FloatTypeAnnotation": case "Int32TypeAnnotation": return typeof v === "number";
    case "ArrayTypeAnnotation": return Array.isArray(v);
    default: return typeof v === "object";
  }
}
const mal = (x) => Object.entries(x).filter(([n, v]) => !cabe(n, v)).map(([n]) => n);

test("what Android's web view is told is of the types that its code takes", () => {
  assert.ok(TIPOS.size > 50, "the library's own list has been read");
  assert.deepEqual(mal(ANDROID), []);
  assert.deepEqual(Object.keys(ANDROID).filter((n) => !TIPOS.has(n)), [], "and all of them exist");
  // these two closed the app on every Android until 1.0.1: they are why there are two lists
  assert.deepEqual(mal(IPHONE), ["dataDetectorTypes", "decelerationRate"]);
});

test("the screen gives each phone its own list, and says by itself nothing that Android can't take", () => {
  const t = readFileSync(new URL("../src/pantallas/Principal.tsx", import.meta.url), "utf8"), web = t.slice(t.indexOf("<WebView<{}>"), t.indexOf("/>", t.indexOf("<WebView<{}>")));
  assert.match(web, /\{\.\.\.\(Platform\.OS === "ios" \? IPHONE : ANDROID\)\}/);
  const dicho = {};
  for (const [, n, texto, otro] of web.matchAll(/\s(\w+)=(?:"([^"]*)"|\{(true|false|-?\d+(?:\.\d+)?)\})/g)) dicho[n] = texto ?? JSON.parse(otro);
  assert.deepEqual(mal(dicho), []);
  for (const n of Object.keys(IPHONE)) assert.ok(!new RegExp(`\\s${n}[=\\s]`).test(web), `${n} is the iPhone's`);
});
