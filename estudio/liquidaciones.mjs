#!/usr/bin/env node
// Every liquidation of a stock-backed loan on Lista, played again with a reserve behind the loan.
//
//   node liquidaciones.mjs --db /srv/shield/data/radar.db [--save liquidaciones.json]     (on Shield's server)
//   node liquidaciones.mjs                                                                (anywhere: the list is in this folder)
//
// Node 24, nothing to install and no key. The list comes from Shield's radar, which reads the events of
// Lista's contract; each entry carries its transaction. Prices by the hour come from Hyperliquid, where the
// same stocks trade day and night.
//
// The question for each loan: once it reached Lista's limit, how much of the borrower's own money would have
// kept it open through the following week?
//
// - Lista gives the liquidator the debt repaid plus a fixed incentive, in shares. So the shares taken and the
//   debt repaid give the price it used.
// - At the limit, the debt is as large as Lista allows at that price. If the price falls another 10 %, paying
//   back 10 % of the debt keeps the loan at the limit. The reserve needed is the deepest fall of that week.
// - The liquidations of the same loan within two weeks are one story, that starts with the first one.
//
// What it leaves out: what each borrower did in between, and the interest of a week. And it takes each loan as
// if it had just reached the limit when it was first liquidated, which is when a liquidator gets there.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const HYPERLIQUID = process.env.SHIELD_HYPERLIQUID ?? "https://api.hyperliquid.xyz/info";
const HORA = 3600_000;
const DIA = 24 * HORA;
export const SEMANA = 7 * DIA;
/** Reserves tried, as a percentage of the debt. */
export const RESERVAS = [5, 10, 15, 20, 25, 30, 40, 50];
/** Where Shield's demo loan has its line: points of LTV under Lista's limit. */
export const MARGEN = 0.15;

/** Lista's incentive for a liquidator (Morpho Blue's formula): 1.0811 with a limit of 75 %. */
export const incentivo = (lltv) => Math.min(1.15, 1 / (1 - 0.3 * (1 - lltv)));

/** The radar's liquidations: when, which stock, how much, at what price, and which ones are the same loan. */
export async function deLaBase(ruta) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(ruta, { readOnly: true });
  const filas = db.prepare(`SELECT l.tx, l.t_s, l.mercado, l.prestatario, l.repagado, l.incautado, m.simbolo, m.lltv, m.dec_colateral, m.dec_prestado
    FROM radar_liquidaciones l JOIN radar_mercados m ON m.id = l.mercado WHERE m.accion = 1 AND l.t_s IS NOT NULL ORDER BY l.bloque, l.indice`).all();
  db.close();
  const cuentas = new Map();
  return filas.map((f) => {
    const lltv = Number(BigInt(f.lltv)) / 1e18;
    const [repagado, incautado] = [Number(BigInt(f.repagado)) / 10 ** f.dec_prestado, Number(BigInt(f.incautado)) / 10 ** f.dec_colateral];
    const clave = `${f.mercado}:${f.prestatario}`;
    if (!cuentas.has(clave)) cuentas.set(clave, cuentas.size + 1);
    // the borrower is a number here: who it is is in the transaction, for whoever wants to check it
    return { t: Number(f.t_s) * 1000, tx: f.tx, stock: f.simbolo, lltv, repaid: repagado, shares: incautado, price: (repagado * incentivo(lltv)) / incautado, loan: cuentas.get(clave), borrower: f.prestatario };
  }).filter((x) => x.repaid > 0 && x.shares > 0);
}

/** One entry per loan: its first liquidation, and those within two weeks of the one before. */
export function historias(liquidaciones) {
  const abiertas = new Map();
  const todas = [];
  for (const x of [...liquidaciones].sort((a, b) => a.t - b.t)) {
    let h = abiertas.get(x.loan);
    if (!h || x.t - h.golpes.at(-1).t > 14 * DIA) {
      h = { stock: x.stock, lltv: x.lltv, golpes: [] };
      abiertas.set(x.loan, h);
      todas.push(h);
    }
    h.golpes.push(x);
  }
  return todas;
}

/** What the price did around a loan's first liquidation. `velas`: [{t, h, l, c}], one per hour. */
export function mirar(h, velas) {
  const { t, price } = h.golpes[0];
  const dentro = velas.filter((v) => v.t + HORA > t && v.t < t + SEMANA);
  if (!dentro.length) return null;
  // the candle in which it happened holds the price both saw: a difference between markets goes out here
  const aqui = velas.findLast((v) => v.t <= t) ?? dentro[0];
  const suyo = Math.min(Math.max(price, aqui.l), aqui.h);
  const bajo = Math.min(...dentro.map((v) => v.l));
  // how long before it the price crossed the line at which Shield pays
  const linea = (suyo * h.lltv) / (h.lltv - MARGEN);
  const antes = velas.filter((v) => v.t <= t);
  const arriba = antes.findLast((v) => v.h >= linea);
  return { falta: Math.max(0, 1 - bajo / suyo), aviso: arriba ? Math.max(0, (t - arriba.t) / HORA) : null };
}

const mediana = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
const r1 = (x) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);

export function resumir(liquidaciones, vistas, velas) {
  const suma = (v, f) => v.reduce((n, x) => n + f(x), 0);
  const con = vistas.filter((v) => v.que);
  // the worst hour of any of these stocks: from the highest price of an hour to the lowest of the next
  const peor = Object.entries(velas).flatMap(([stock, vs]) => vs.slice(1).map((v, i) => ({ stock, t: v.t, caida: 1 - v.l / vs[i].h }))).sort((a, b) => b.caida - a.caida)[0] ?? null;
  const avisos = con.map((v) => v.que.aviso).filter((x) => x !== null);
  return {
    v: 2, from: new Date(liquidaciones[0].t).toISOString().slice(0, 10), to: new Date(liquidaciones.at(-1).t).toISOString().slice(0, 10),
    liquidations: liquidaciones.length, loans: vistas.length, borrowers: new Set(liquidaciones.map((x) => x.borrower ?? x.loan)).size, stocks: new Set(liquidaciones.map((x) => x.stock)).size,
    repaidUsd: Math.round(suma(liquidaciones, (x) => x.repaid)), penaltyUsd: Math.round(suma(liquidaciones, (x) => x.repaid * (incentivo(x.lltv) - 1))),
    withPrices: con.length, medianReservePct: r1(mediana(con.map((v) => v.que.falta * 100))),
    byReserve: RESERVAS.map((pct) => ({ reservePct: pct, saved: con.filter((v) => v.que.falta * 100 <= pct + 1e-6).length })),
    worstTwoHours: peor && { stock: peor.stock, day: new Date(peor.t).toISOString().slice(0, 10), fallPct: r1(peor.caida * 100) },
    warning: { loans: avisos.length, shortestHours: r1(avisos.length ? Math.min(...avisos) : null), medianHours: r1(mediana(avisos)) },
  };
}

const usd = (x) => `$${Math.round(x).toLocaleString("en-US")}`;
export function contar(r) {
  return [
    `${r.liquidations} liquidations from ${r.from} to ${r.to}: ${r.loans} loans of ${r.borrowers} borrowers, against ${r.stocks} stocks`,
    `  debt repaid by liquidators ${usd(r.repaidUsd)}, and ${usd(r.penaltyUsd)} of penalties on top`,
    "",
    `How many would still be open a week later, with a reserve of… (prices found for ${r.withPrices} of ${r.loans}; half needed ${r.medianReservePct}% or less)`,
    ...r.byReserve.map((f) => `  ${String(f.reservePct).padStart(3)}% of the debt   ${String(f.saved).padStart(4)} of ${r.withPrices}   ${Math.round((100 * f.saved) / (r.withPrices || 1))}%`),
    "",
    r.worstTwoHours ? `The deepest fall within two hours, of any of these stocks: ${r.worstTwoHours.fallPct}% (${r.worstTwoHours.stock}, ${r.worstTwoHours.day}). To get past Shield it would take some ${Math.round((1 - (0.75 - MARGEN) / 0.75) * 100)}% in two minutes` : "",
    r.warning.loans ? `From Shield's line to Lista's limit: ${r.warning.shortestHours} hours at the least, ${r.warning.medianHours} in half of them (${r.warning.loans} loans)` : "",
  ].join("\n");
}

/** A stock's candles, one per hour. Hyperliquid keeps the last 5,000: some 200 days. */
async function pedirVelas(simbolo, desde, hasta) {
  const coin = `xyz:${simbolo.replace(/B$/, "")}`;
  for (let n = 1; ; n += 1) {
    try {
      const r = await fetch(HYPERLIQUID, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: "1h", startTime: desde, endTime: hasta } }), signal: AbortSignal.timeout(30_000) });
      if (r.ok) return ((await r.json()) ?? []).map((v) => ({ t: v.t, h: Number(v.h), l: Number(v.l), c: Number(v.c) }));
      if (r.status !== 429 && r.status < 500) return [];
    } catch (e) {
      if (n >= 5) throw e;
    }
    if (n >= 5) return [];
    await new Promise((ok) => setTimeout(ok, 2000 * n));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const de = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const base = de("--db"), aqui = fileURLToPath(new URL("liquidaciones.json", import.meta.url));
  const lista = de("--from") ?? (!base && existsSync(aqui) ? aqui : null);
  if (!lista && !(base && existsSync(base))) {
    console.error("Give it a list, --from liquidaciones.json, or the radar's database, --db radar.db");
    process.exit(1);
  }
  const liquidaciones = lista ? JSON.parse(readFileSync(lista, "utf8")).liquidations : await deLaBase(base);
  const velas = {};
  const acciones = [...new Set(liquidaciones.map((x) => x.stock))].sort();
  for (const s of acciones) {
    const suyas = liquidaciones.filter((x) => x.stock === s);
    velas[s] = await pedirVelas(s, Math.min(...suyas.map((x) => x.t)) - 30 * DIA, Math.min(Date.now(), Math.max(...suyas.map((x) => x.t)) + SEMANA));
  }
  const sin = acciones.filter((s) => !velas[s].length);
  const vistas = historias(liquidaciones).map((h) => ({ h, que: mirar(h, velas[h.stock]) }));
  const r = resumir(liquidaciones, vistas, velas);
  console.log(contar(r));
  if (sin.length) console.log(`\nNo round-the-clock prices for ${sin.join(", ")}`);
  if (de("--save")) {
    writeFileSync(de("--save"), `${JSON.stringify({ summary: r, liquidations: liquidaciones.map(({ borrower, ...x }) => x) }, null, 1)}\n`);
    console.log(`\nSaved in ${de("--save")}`);
  }
}
