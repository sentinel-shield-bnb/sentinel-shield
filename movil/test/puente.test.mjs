// What the page can ask of the app, and what it can't.
import assert from "node:assert/strict";
import { L } from "./sitio.mjs";
import { test } from "node:test";
import { adonde, delSitio, entender, respuesta, suceso } from "../src/nucleo/puente.ts";

const TX = { a: "0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C", nonce: "0x5", precioGas: "50000000", gas: "210000", valor: "0x0", datos: "0x1234abcd" };
const m = (x) => entender(JSON.stringify({ shield: 1, id: 7, ...x }));

test("only Shield's own pages are inside, and only they are listened to", () => {
  for (const u of ["https://shield.h10xindex.xyz", "https://shield.h10xindex.xyz/", "https://shield.h10xindex.xyz/app.html#a=1", "https://shield.h10xindex.xyz?x"]) assert.ok(delSitio(u), u);
  for (const u of ["http://shield.h10xindex.xyz/", "https://shield.h10xindex.xyz.evil.com/", "https://shield.h10xindex.xyz@evil.com/", "https://evil.com/https://shield.h10xindex.xyz/", "javascript:alert(1)", "", null, undefined, "https://shield.h10xindex.xyz:8443/"]) assert.ok(!delSitio(u), String(u));
  for (const u of ["https://shield.h10xindex.xyz/app.html", "https://shield.h10xindex.xyz/app.html#swap", "about:blank"]) assert.equal(adonde(u), "dentro");
  for (const u of ["https://shield.h10xindex.xyz/judges.html", "https://shield.h10xindex.xyz/try.html", "https://shield.h10xindex.xyz/app.html.x"]) assert.equal(adonde(u), "fuera");
  assert.equal(adonde("https://bscscan.com/tx/0x1"), "fuera");
  for (const u of ["http://bscscan.com", "tel:112", "intent://x", "file:///etc/passwd", "javascript:1"]) assert.equal(adonde(u), "nada");
  assert.equal(adonde("https://bscscan.com", false), "nada"); // a frame, that nobody has touched
});

test("a transaction comes with all its numbers, or it doesn't come", () => {
  const r = m({ op: "firmar", tx: TX, nota: "Buy\u202e a share\n" });
  assert.deepEqual(r, { id: 7, op: "firmar", nota: "Buy  a share", cuenta: 0, tx: { cadena: 56, nonce: 5n, precioGas: 50_000_000n, gas: 210_000n, a: TX.a, valor: 0n, datos: "0x1234abcd" } });
  const mal = [{ a: "0x12" }, { a: TX.a.replace("8F73", "8f73") }, { datos: "0x123" }, { datos: "hola" }, { datos: "0x" + "00".repeat(10_001) }, { nonce: 5 }, { nonce: "-1" }, { gas: "1e9" }, { gas: "40000000" }, { valor: "" }, { precioGas: "9".repeat(79) },
    { gas: "5000000", precioGas: "5000000000" }]; // 0.025 BNB of fees: nobody would want that
  for (const x of mal) assert.throws(() => m({ op: "firmar", tx: { ...TX, ...x } }), (e) => e.id === 7, JSON.stringify(x));
  // from the address of a loan, that acts as the one contract that the app hands addresses over to
  const suya = m({ op: "firmar", cuenta: 3, tx: { ...TX, delega: L.DELEGADO } });
  assert.deepEqual([suya.cuenta, suya.tx.delega], [3, L.DELEGADO.toLowerCase()]);
  for (const cuenta of [-1, 12, 1.5, "1", null]) assert.throws(() => m({ op: "firmar", tx: TX, cuenta }), /no such address/);
  for (const delega of [TX.a, "0x", 1, {}]) assert.throws(() => m({ op: "firmar", tx: { ...TX, delega } }), /doesn't know/);
  assert.throws(() => m({ op: "firmar" }));
});

test("what isn't for the app is let go, and what it doesn't know is said", () => {
  for (const x of [null, 5, "", "hola", "[]", "null", '{"id":1,"op":"hola"}', '{"shield":1,"op":"hola"}', '{"shield":2,"id":1,"op":"hola"}', "x".repeat(60_001)]) assert.equal(entender(x), null);
  assert.deepEqual(m({ op: "hola", otra: 1 }), { id: 7, op: "hola" });
  for (const op of ["claves", "exportar", "__proto__", null, ["hola"]]) assert.throws(() => m({ op }), /Update it/);
  assert.throws(() => m({ op: "pasaporte", reto: "corto" }));
  assert.equal(m({ op: "pasaporte", reto: "A".repeat(43), nota: "" }).reto.length, 32);
  assert.equal(m({ op: "vibrar", como: "raro" }).como, "toque");
  assert.throws(() => m({ op: "copiar", texto: "" }));
  assert.equal(m({ op: "salir", url: "https://bscscan.com/tx/0x1" }).url, "https://bscscan.com/tx/0x1");
  for (const url of ["http://x.com", "tel:112", "https://", "https://a", null]) assert.throws(() => m({ op: "salir", url }));
});

test("the answer goes back as data, and never as code", () => {
  const e = respuesta(3, { ok: false, error: '"); alert(1); ("</script>' });
  const recibido = [];
  new Function("window", e)({ shieldMovil: { contesta: (x) => recibido.push(x) } });
  assert.deepEqual(recibido, [{ id: 3, ok: false, error: '"); alert(1); ("</script>' }]);
  new Function("window", suceso("cartera", { a: 1 }))({ shieldMovil: { sucede: (...x) => recibido.push(x) } });
  assert.deepEqual(recibido[1], ["cartera", { a: 1 }]);
  new Function("window", e)({}); // the page may not have it yet
});
