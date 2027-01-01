// The sheet that is seen before signing: what it says, when it isn't shown, and when it asks for Face ID again.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { enCifras, enDolares, enGrupos, hojaDe, hojaDePasaporte, tokensDe } from "../src/nucleo/hoja.ts";
import { leer } from "../src/nucleo/lectura.ts";
import { nombreDe, olvidarFichas, valorDe } from "../src/nucleo/nodo.ts";
import { A, E18, L, LISTA, NVIDIA, V } from "./sitio.mjs";

const YO = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", OTRO = "0x00000000000000000000000000000000DeaDBeef", FALSA = "0x1111111111111111111111111111111111111111";
const { USDC, BNB } = L.DINERO, P8 = 10n ** 8n, hex = (x) => "0x" + x.toString(16).padStart(64, "0"), m = (x) => x.toLowerCase();
/** BNB Chain, as far as the app asks it: what Lista says that each token is worth, and the names. */
const PRECIOS = { [m(USDC.token)]: P8, [m(BNB.token)]: 458n * P8, [m(NVIDIA.collateral)]: 140n * P8 };
let preguntas = 0;
const nodo = async (url, cuerpo) => {
  preguntas++;
  const { params: [{ to, data }] } = JSON.parse(cuerpo), de = "0x" + data.slice(-40);
  const mal = JSON.stringify({ error: { message: "execution reverted: invalid resilient oracle price" } });
  if (data.startsWith("0xacefafae")) return de in PRECIOS ? JSON.stringify({ result: hex(PRECIOS[de]) }) : mal;
  if (data === "0x95d89b41") return JSON.stringify({ result: "0x" + "20".padStart(64, "0") + "5".padStart(64, "0") + Buffer.from("NVDAB").toString("hex").padEnd(64, "0") });
  return JSON.stringify({ result: hex(18n) });
};
beforeEach(() => { olvidarFichas(); preguntas = 0; });
async function hoja(t, mas = {}) {
  const lectura = leer({ a: t.to, datos: t.data ?? "0x", valor: t.value ?? 0n }, YO), valores = new Map();
  for (const t of tokensDe(lectura)) valores.set(t, await valorDe(t, nodo));
  return hojaDe({ lectura, valores, comision: 10n ** 13n, bnb: await valorDe(null, nodo), ...mas });
}
const fila = (h, que) => h.filas.find((f) => f.que === que), casa = L.CASAS[1];
const compra = (n, minimo, mas = {}) => L.cambiar({ casa, r: L.caminosEntre({ de: USDC.token, a: NVIDIA.collateral, n }).filter((x) => x.casa === casa).at(-1).r, n, minimo, quien: YO, hasta: 1_900_000_000, ...mas });

test("a purchase, with what goes, what comes at least and what both are worth", async () => {
  const h = await hoja(compra(20n * E18, 142n * E18 / 1000n));
  assert.equal(h.titulo, "Swap");
  assert.deepEqual(fila(h, "You give"), { que: "You give", valor: "20 USDC", detalle: "$20.00" });
  assert.deepEqual(fila(h, "You get, at least"), { que: "You get, at least", valor: "0.142 NVDAB", detalle: "$19.88" });
  assert.equal(fila(h, "Through").valor, "PancakeSwap");
  assert.equal(fila(h, "Network fee, at most").valor, "less than $0.01");
  assert.deepEqual([h.avisos, h.cara, h.callada], [[], false, false]);
});

test("a bad price is said, and a very bad one asks for Face ID", async () => {
  const poco = await hoja(compra(20n * E18, 135n * E18 / 1000n)), nada = await hoja(compra(20n * E18, E18 / 10n)), cero = await hoja(compra(20n * E18, 0n));
  assert.match(poco.avisos[0].t, /6% less/);
  assert.deepEqual([poco.cara, nada.cara, cero.cara], [false, true, true]);
  assert.match((await hoja(compra(20n * E18, 142n * E18 / 1000n, { quien: OTRO }))).avisos[0].t, /goes to somebody else/);
});

test("letting an exchange take what is about to be swapped isn't shown; the rest is", async () => {
  assert.equal((await hoja(L.aprobar(USDC.token, casa.router, 20n * E18))).callada, true);
  const siempre = await hoja(L.aprobar(USDC.token, casa.router, 2n ** 256n - 1n)), otro = await hoja(L.aprobar(USDC.token, OTRO, 1n));
  assert.deepEqual([siempre.callada, siempre.cara, otro.callada, otro.cara], [false, true, false, true]);
  assert.match(siempre.avisos[0].t, /for ever/);
  assert.match(otro.avisos[0].t, /doesn't know that contract/);
});

test("sending asks for Face ID, and shows the whole address", async () => {
  const h = await hoja({ to: USDC.token, data: A.llamada("transfer(address,uint256)", OTRO, 5n * E18) });
  assert.deepEqual([h.titulo, h.boton, h.cara, h.callada], ["Send", "Send it", true, false]);
  assert.equal(fila(h, "To").valor.replace(/ /g, ""), m(OTRO));
  assert.equal((await hoja({ to: OTRO, value: E18 / 100n })).filas[0].valor, "0.01 BNB");
});

test("a token with NVIDIA's name that Lista doesn't know isn't NVIDIA's", async () => {
  const v = await valorDe(FALSA, nodo);
  assert.deepEqual([v.simbolo, v.cierta, v.precio], ["NVDAB", false, null]);
  const r = L.caminosEntre({ de: USDC.token, a: FALSA, n: 1n }).filter((x) => x.casa === casa).at(-1).r, h = await hoja({ ...compra(20n * E18, E18), ...L.cambiar({ casa, r, n: 20n * E18, minimo: E18, quien: YO, hasta: 1_900_000_000 }) });
  assert.equal(h.cara, true);
  assert.match(h.avisos.at(-1).t, /can't tell which token/);
});

test("the loan's moves, and what isn't known", async () => {
  const q = L.lista(LISTA);
  assert.deepEqual((await hoja(q.pedir(NVIDIA, 15n * E18, YO))).filas.slice(0, 2), [{ que: "You get", valor: "15 USDC", detalle: "$15.00" }, { que: "From", valor: "Lista" }]);
  assert.equal((await hoja(q.devolver(NVIDIA, { partes: 7n }, YO))).filas[0].valor, "All that you owe, in USDC");
  assert.equal((await hoja(q.dejar(NVIDIA, E18, YO))).cara, false);
  assert.equal((await hoja(q.dejar({ ...NVIDIA, oracle: OTRO }, E18, YO))).cara, true);
  const raro = await hoja({ to: OTRO, data: "0x12345678" });
  assert.deepEqual([raro.titulo, raro.cara, raro.avisos[0].mal], ["Something that the app doesn't know", true, true]);
  assert.equal(hojaDePasaporte("x").cara, true);
});

test("without anybody to ask, it says what it knows and nothing more", async () => {
  const v = await valorDe(USDC.token, async () => { throw new Error("no network"); });
  assert.deepEqual(v, { simbolo: "USDC", decimales: 18, precio: null, cierta: true });
  const w = await valorDe(FALSA, async () => { throw new Error("no network"); });
  assert.deepEqual([w.cierta, w.decimales], [false, -1]);
  await valorDe(USDC.token, nodo); await valorDe(USDC.token, nodo); // the second time it remembers
  assert.equal(preguntas, 1);
});

test("figures as people read them", () => {
  assert.deepEqual([enCifras(1234567n * E18, 18), enCifras(E18 / 3n, 18), enCifras(1n, 18), enCifras(0n, 18), enCifras(5n, -1), enCifras(1_500_000n, 6)], ["1,234,567", "0.333333", "less than 0.000001", "0", "5 units", "1.5"]);
  assert.deepEqual([enDolares(0n), enDolares(5n), enDolares(123456n)], ["less than $0.01", "$0.05", "$1,234.56"]);
  assert.equal(enGrupos(m(OTRO)), "0x 0000 0000 0000 0000 0000 0000 0000 0000 dead beef");
  assert.equal(nombreDe("4e56444142".padEnd(64, "0")), "NVDAB");
  assert.equal(nombreDe("20".padStart(64, "0") + "ff".repeat(32) + "00".repeat(32)), "");
});

test("several steps are read one by one, on one sheet: what goes in, what is owed and where the dollars go", async () => {
  const q = L.enUna(LISTA), VUELVE = "0x2222222222222222222222222222222222222222", casa = L.CASAS[0], r = (a, b) => L.caminosEntre({ de: a, a: b, n: E18 }).filter((x) => x.casa === casa).at(-1).r;
  const hay = { usdc: 35n * E18, acciones: 0n, colateral: E18 / 4n, partes: 9n * 10n ** 24n, deuda: 16n * E18 }, base = { m: NVIDIA, yo: YO, vuelve: VUELVE, hasta: 1_900_000_000, hay };
  const abre = q.abrir({ ...base, n: 30n * E18, c: { casa, r: r(USDC.token, NVIDIA.collateral), minimo: (21n * E18) / 100n }, pido: 16n * E18 });
  const h = await hoja({ to: YO, data: L.lote(abre) }), dice = (x) => x.filas.map((f) => [f.que, f.valor, f.detalle ?? ""].join(" · "));
  assert.equal(h.titulo, "Buy and borrow");
  assert.deepEqual(dice(h).slice(0, 5), ["Swap · 30 USDC · for at least 0.21 NVDAB, through Uniswap", "Lock at Lista · 0.21 NVDAB · ", "Borrow · 16 USDC · ", `From · ${enGrupos(m(YO))} · `, `What comes out goes to · ${enGrupos(VUELVE)} · `]);
  // money that goes to another address takes a face, and nothing in it is alarming
  assert.deepEqual([h.cara, h.callada, h.avisos.filter((a) => a.mal)], [true, false, []]);
  const cierra = q.cerrar({ ...base, c: { casa, r: r(NVIDIA.collateral, USDC.token), minimo: 34n * E18 } });
  const z = await hoja({ to: YO, data: L.lote(cierra) });
  assert.equal(z.titulo, "Close the loan");
  assert.match(dice(z).join("\n"), /Pay back · All that you owe, in USDC[\s\S]*Take out of Lista · 0\.25 NVDAB[\s\S]*Swap · 0\.25 NVDAB · for at least 34 USDC[\s\S]*Send · 52\.9/);
  // a bad price is said here too, and a contract that nobody knows
  const caro = q.comprar({ ...base, n: 30n * E18, c: { casa, r: r(USDC.token, NVIDIA.collateral), minimo: E18 / 10n } });
  assert.match((await hoja({ to: YO, data: L.lote(caro) })).avisos.find((a) => a.mal).t, /53% less/);
  assert.ok((await hoja({ to: YO, data: L.lote([L.aprobar(USDC.token, OTRO, E18), ...abre]) })).avisos.some((a) => a.mal && /doesn't know take money/.test(a.t)));
  assert.equal((await hoja({ to: YO, data: L.lote([...abre, { to: OTRO, data: "0x12345678" }]) })).titulo, "Something that the app doesn't know");
});

test("a loan on Venus is read as one on Lista, with its own words", async () => {
  const [x] = V.MERCADOS, q = L.casa(x, LISTA), e = L.enUna(LISTA), casa = L.CASAS[0], VUELVE = "0x2222222222222222222222222222222222222222", r = (a, b) => L.caminosEntre({ de: a, a: b, n: E18 }).filter((y) => y.casa === casa).at(-1).r;
  assert.deepEqual((await hoja(q.pedir(x, 15n * E18))).filas.slice(0, 2), [{ que: "You get", valor: "15 USDC", detalle: "$15.00" }, { que: "From", valor: "Venus" }]);
  const deja = await hoja(q.dejar(x, E18 / 2n));
  assert.deepEqual([deja.titulo, deja.filas[0].valor, deja.cara], ["Lock it at Venus", "0.5 WBNB", false]);
  assert.equal((await hoja(q.entrar())).callada, true);
  assert.deepEqual([(await hoja(q.retirar(x, E18, YO, 99n))).filas[0].valor, (await hoja(q.devolver(x, { partes: 7n }))).filas[0].valor], ["The WBNB", "All that you owe, in USDC"]);
  assert.equal((await hoja(V.envolver(E18))).titulo, "BNB and its token");
  const hay = { usdc: 0n, acciones: 0n, colateral: E18 / 20n, partes: 12n * 10n ** 24n, deuda: 12n * E18, vales: 4970630n }, base = { m: x, yo: YO, vuelve: VUELVE, hasta: 1_900_000_000, hay };
  const h = await hoja({ to: YO, data: L.lote(e.abrir({ ...base, n: 25n * E18, c: { casa, r: r(USDC.token, x.collateral), minimo: (54n * E18) / 1000n }, pido: 12n * E18 })) }), dice = (y) => y.filas.map((f) => [f.que, f.valor].join(" · "));
  assert.deepEqual(dice(h).slice(0, 5), ["Swap · 25 USDC", "Lock at Venus · 0.054 WBNB", "Use to borrow · The WBNB", "Borrow · 12 USDC", "Send · 12 USDC"]);
  assert.deepEqual([h.titulo, h.cara, h.avisos.filter((a) => a.mal).map((a) => a.t)], ["Buy and borrow", true, []]);
  const z = await hoja({ to: YO, data: L.lote(e.cerrar({ ...base, hay: { ...hay, usdc: 13n * E18 }, c: { casa, r: r(x.collateral, USDC.token), minimo: 22n * E18 } })) });
  assert.equal(z.titulo, "Close the loan");
  assert.match(dice(z).join("\n"), /Pay back · All that you owe, in USDC\nTake out of Venus · The WBNB\nSwap · 0\.05 WBNB\nSend · 22\.9/);
});
