// The browser recomputes a rescue's decision with web/abi.js; the watcher takes it with plan.rs. Both
// are held to the same file of plans, so a change in one that the other does not follow fails here or in
// `cargo test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { escribirDecision } from "../src/decision.mjs";
import { referenciaDe } from "../src/recibo.mjs";

const raiz = new URL("../../", import.meta.url);
const leer = (f) => readFileSync(new URL(f, raiz), "utf8");
const ctx = vm.createContext({ TextEncoder });
for (const f of ["keccak.js", "abi.js"]) vm.runInContext(leer(`web/${f}`), ctx);

test("the browser and the watcher compute the same plans", () => {
  const casos = JSON.parse(leer("bin/shield/tests/planes.json"));
  assert.ok(casos.length >= 200);
  for (const [i, { entrada, plan }] of casos.entries()) {
    const n = (k) => BigInt(entrada[k]);
    const p = ctx.shieldAbi.plan({ ...entrada, colateral: n("colateral"), deuda: n("deuda"), precio: n("precio"), lltv: n("lltv"), minimo: n("minimo") });
    assert.deepEqual([p.decision, String(p.ltv), String(p.ltvPrevisto), String(p.repago), p.total], [plan.decision, plan.ltv, plan.ltvPrevisto, plan.repago, plan.total], `plan ${i}`);
  }
});

test("a decision's hash says nothing without its salt, which is new each time", () => {
  const x = { simbolo: "NVDAB/USDC", mercado: "0x" + "aa".repeat(32), prestatario: "0x" + "33".repeat(20), vault: "0x" + "11".repeat(20), caida: 10, disparo: 5, objetivo: 10 };
  const o = { que: "rescue", x, p: { bloque: 7, deuda_raw: "5" }, paga: 3n, repago: 4n, simbolo: "USDC", ahora: Date.UTC(2026, 11, 26) };
  const [a, b] = [escribirDecision(o), escribirDecision(o)];
  assert.match(a.referencia, /^sha256:[0-9a-f]{64}$/, "what NEAR takes as a reference: printable, no spaces, at most 128");
  assert.equal(a.referencia, referenciaDe(a.texto));
  assert.notEqual(a.referencia, b.referencia);
  const [da, db] = [a, b].map((y) => JSON.parse(y.texto));
  assert.equal(da.salt.length, 64);
  assert.deepEqual({ ...da, salt: null }, { ...db, salt: null }, "the same decision");
  assert.deepEqual([da.what, da.decidedAt, da.pay, da.plan.repay, da.rules], ["rescue", "2026-12-26T00:00:00.000Z", "3", "4", { dropPct: 10, triggerPoints: 5, targetPoints: 10 }]);
});
