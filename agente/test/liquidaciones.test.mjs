// The replay of Lista's liquidations (estudio/liquidaciones.mjs), with answers known beforehand.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { deLaBase, historias, incentivo, mirar } from "../../estudio/liquidaciones.mjs";

const HORA = 3600_000;
const T0 = Date.parse("2026-10-05T00:00:00Z");
const LIF = incentivo(0.75);
const [A, B] = [`0x${"a".repeat(64)}`, `0x${"b".repeat(64)}`];
const E18 = (x) => (BigInt(Math.round(x * 1e6)) * 10n ** 12n).toString();

/** A radar's database: [hours, market, borrower, repaid, price]. */
function base(golpes) {
  const ruta = join(mkdtempSync(join(tmpdir(), "shield-liq-")), "radar.db");
  const db = new DatabaseSync(ruta);
  db.exec(`CREATE TABLE radar_mercados (id TEXT PRIMARY KEY, prestado TEXT, colateral TEXT, oraculo TEXT, irm TEXT, lltv TEXT, accion INTEGER, simbolo TEXT, simbolo_prestado TEXT, dec_colateral INTEGER, dec_prestado INTEGER);
    CREATE TABLE radar_liquidaciones (tx TEXT, indice INTEGER, bloque INTEGER, t_s INTEGER, mercado TEXT, prestatario TEXT, repagado TEXT, incautado TEXT, deuda_mala TEXT, PRIMARY KEY (tx, indice));`);
  const m = db.prepare("INSERT INTO radar_mercados VALUES (?, '', '', '', '', ?, ?, ?, 'USDC', 18, 18)");
  m.run(A, "750000000000000000", 1, "NVDAB");
  m.run(B, "750000000000000000", 2, "TSLAB"); // a short: a rise liquidates it, and it isn't counted
  const l = db.prepare("INSERT INTO radar_liquidaciones VALUES (?, 1, ?, ?, ?, ?, ?, ?, '0')");
  golpes.forEach(([h, mercado, quien, usd, precio], i) => l.run(`0x${String(i).padStart(64, "0")}`, 1000 + i, h === null ? null : (T0 + h * HORA) / 1000, mercado, quien, E18(usd), E18((usd * LIF) / precio)));
  db.close();
  return ruta;
}
/** Hourly candles that follow `precio(h)`, a dollar up and down. */
const velas = (desde, hasta, precio) => Array.from({ length: hasta - desde }, (_, i) => { const p = precio(desde + i); return { t: T0 + (desde + i) * HORA, h: p + 1, l: p - 1, c: p }; });

const GOLPES = [
  [100, A, "0x01", 200, 100],
  [150, A, "0x01", 300, 92],    // the same loan, two days later
  [130, A, "0x02", 50, 96],
  [600, A, "0x01", 80, 100],    // three weeks later: another story
  [100, B, "0x03", 900, 200],
  [null, A, "0x04", 10, 100],   // its block has no time yet
];

test("the radar's list becomes one story per loan, with the price Lista used", async () => {
  const x = await deLaBase(base(GOLPES));
  assert.equal(x.length, 4);
  for (const [i, p] of [100, 92, 96, 100].entries()) assert.ok(Math.abs(x[i].price - p) < 1e-3, `${x[i].price}`);
  assert.deepEqual(x.map((y) => y.loan), [1, 1, 2, 1]);
  const h = historias(x);
  assert.deepEqual(h.map((y) => y.golpes.length), [2, 1, 1]);
  assert.equal(h[0].golpes[0].t, T0 + 100 * HORA);
});

test("what a loan needed is the deepest fall of the week after it reached the limit", async () => {
  const [h] = historias(await deLaBase(base(GOLPES)));
  // down from 130 to 100 in the hours before, then to 90 three days later, and up again
  const v = velas(0, 400, (t) => (t < 70 ? 130 : t < 100 ? 130 - (t - 70) : t < 170 ? 100 - (t - 100) / 7 : 95));
  const q = mirar(h, v);
  assert.ok(Math.abs(q.falta - (1 - 89.142857 / 100)) < 1e-3, `${q.falta}`);
  // Shield pays at 60 %: when the share is worth 125. It got there 25 hours before
  assert.equal(q.aviso, 25);
  // it never came back down: nothing more was needed
  assert.ok(mirar(h, velas(0, 400, (t) => (t < 100 ? 101 : 102))).falta < 0.011);
  assert.equal(mirar(h, velas(0, 400, () => 102)).aviso, null);
  assert.equal(mirar(h, []), null);
});

test("the whole study, from the database and from the published list, says the same", async (t) => {
  const pedidos = [];
  const srv = createServer(async (req, res) => {
    let c = "";
    for await (const x of req) c += x;
    const q = JSON.parse(c).req;
    pedidos.push(q);
    if (pedidos.length === 1) return res.writeHead(429).end();
    return res.end(JSON.stringify(velas(0, 800, (h) => (h < 100 ? 130 : h < 170 ? 100 - (h - 100) / 7 : 100)).filter((v) => v.t >= q.startTime - HORA && v.t <= q.endTime).map((v) => ({ t: v.t, h: String(v.h), l: String(v.l), c: String(v.c) }))));
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  t.after(() => srv.close());
  const programa = fileURLToPath(new URL("../../estudio/liquidaciones.mjs", import.meta.url));
  const correr = (...a) => promisify(execFile)(process.execPath, ["--no-warnings", programa, ...a], { env: { ...process.env, SHIELD_HYPERLIQUID: `http://127.0.0.1:${srv.address().port}` } });
  const lista = join(mkdtempSync(join(tmpdir(), "shield-liq-")), "lista.json");
  const uno = (await correr("--db", base(GOLPES), "--save", lista)).stdout;
  assert.equal(pedidos[0].coin, "xyz:NVDA");
  assert.match(uno, /4 liquidations from 2026-10-09 to 2026-10-30: 3 loans of 2 borrowers, against 1 stocks/);
  assert.match(uno, /\n {4}5% of the debt {6}1 of 3 {3}33%\n {3}10% of the debt/);
  const guardado = readFileSync(lista, "utf8");
  assert.ok(!guardado.includes("0x01\""), "the borrowers stay out of the list");
  assert.equal(JSON.parse(guardado).liquidations.length, 4);
  const dos = (await correr("--from", lista)).stdout;
  assert.equal(dos.replace(/of \d+ borrowers/, ""), uno.replace(/of \d+ borrowers/, "").replace(/\n\nSaved in .*\n/, "\n"));
});
