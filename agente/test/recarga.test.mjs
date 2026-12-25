import assert from "node:assert/strict";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ErrorRecarga, Recarga, lineaRecarga } from "../src/recarga.mjs";

const KEEPER = "0x" + "4b".repeat(20);
const MIA_BASE = "0x" + "a1".repeat(20);
const USDC_BASE = "nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near";
const BNB = "nep245:v2_1.omni.hot.tg:56_11111111111111111111";
const TOKENS = [
  { assetId: USDC_BASE, blockchain: "base", symbol: "USDC", decimals: 6, contractAddress: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
  { assetId: "nep245:v2_1.omni.hot.tg:56_2CMMyVTGZkeyNZTSvS5sarzfir6g", blockchain: "bsc", symbol: "USDT", decimals: 18, contractAddress: "0x55d398326f99059ff775485246999027b3197955" },
  { assetId: BNB, blockchain: "bsc", symbol: "BNB", decimals: 18 },
];

/** 1Click de mentira: lista, cotiza (con lo que `trampa` cambie) y da estados. */
function unoClick({ trampa = (r) => r, estados = ["PROCESSING", "SUCCESS"] } = {}) {
  const f = { pedidos: [], estados: [...estados] };
  f.fetch = async (url, init = {}) => {
    const u = new URL(url);
    f.pedidos.push({ camino: u.pathname, metodo: init.method, cuerpo: init.body ? JSON.parse(init.body) : null });
    const json = (status, cuerpo) => ({ ok: status < 400, status, text: async () => JSON.stringify(cuerpo) });
    if (u.pathname === "/v0/tokens") return json(200, TOKENS);
    if (u.pathname === "/v0/quote") {
      const q = JSON.parse(init.body);
      if (BigInt(q.amount) < 500_000n) return json(400, { message: "Amount is too low for bridge, try at least 500000" });
      return json(201, trampa({
        timestamp: "2026-12-19T15:00:00Z", signature: "ed25519:x", quoteRequest: { ...q },
        quote: { depositAddress: "0x" + "de".repeat(20), deadline: "2026-12-22T15:00:00Z", amountIn: q.amount, amountInFormatted: "2.0", amountInUsd: "2.0", amountOut: "2850000000000000", amountOutFormatted: "0.00285", amountOutUsd: "1.97", minAmountOut: "2821500000000000" },
      }));
    }
    if (u.pathname === "/v0/status") {
      const status = f.estados.shift() ?? "SUCCESS";
      if (status === "REFUNDED") return json(200, { status, swapDetails: { refundedAmountFormatted: "1.9976", refundReason: "QUOTE_EXPIRED", destinationChainTxHashes: [{ hash: "0x" + "86".repeat(32) }] } });
      return json(200, { status, swapDetails: status === "SUCCESS" ? { amountOutFormatted: "0.00284", destinationChainTxHashes: [{ hash: "0x" + "b5".repeat(32) }] } : {} });
    }
    return json(404, { message: "no" });
  };
  return f;
}

const nueva = (f) => new Recarga({ datos: mkdtempSync(join(tmpdir(), "shield-recarga-")), fetch: f.fetch, ahora: () => Date.parse("2026-12-19T15:00:00Z") });

test("keeper fund: a 1Click deposit on Base that pays BNB to the keeper, checked before anything is sent", async () => {
  const f = unoClick();
  const r = nueva(f);
  const x = await r.cotizar({ red: "Base", cantidad: "2", reembolso: MIA_BASE, keeper: KEEPER });
  const q = f.pedidos.find((p) => p.camino === "/v0/quote").cuerpo;
  // what Shield asks for: USDC on Base in, BNB itself on BSC out, to the keeper, refunds to the payer
  assert.equal(q.originAsset, USDC_BASE);
  assert.equal(q.destinationAsset, BNB, "BNB itself (no contract), not a BEP-20 token");
  assert.equal(q.amount, "2000000", "USDC has 6 decimals on Base");
  assert.equal(q.recipient, KEEPER);
  assert.equal(q.recipientType, "DESTINATION_CHAIN");
  assert.equal(q.refundTo, MIA_BASE);
  assert.equal(q.depositType, "ORIGIN_CHAIN");
  assert.equal(q.dry, false);
  assert.equal(x.deposito, "0x" + "de".repeat(20));
  assert.equal(x.recibe, "0.00285");
  assert.equal(x.perdida_pct, 1.5);
  assert.equal(q.deadline, "2026-12-20T15:00:00.000Z", "24 hours to send it");
  assert.equal(x.antes_de, q.deadline, "the deadline shown is the request's, not quote.deadline (when 1Click stops watching)");
  // the record stays private to the service user
  assert.equal(statSync(r.ruta()).mode & 0o777, 0o600);
  assert.equal(r.historial().length, 1);

  // its status, until the BNB arrives
  let h = await r.revisar();
  assert.equal(h[0].estado, "PROCESSING");
  assert.match(lineaRecarga(h[0]), /swapping/);
  h = await r.revisar();
  assert.equal(h[0].estado, "SUCCESS");
  assert.equal(h[0].tx_bsc, "0x" + "b5".repeat(32));
  assert.match(lineaRecarga(h[0]), /done · 0\.00284 BNB arrived · https:\/\/bscscan\.com\/tx\/0x(b5){32}/);
  // a finished top-up is not asked about again
  const antes = f.pedidos.length;
  await r.revisar();
  assert.equal(f.pedidos.length, antes);
});

test("keeper fund: an answer from 1Click that pays someone else, another token or another refund address is refused", async () => {
  const casos = [
    [(r) => ({ ...r, quoteRequest: { ...r.quoteRequest, recipient: "0x" + "66".repeat(20) } }), /pays 0x6666.*not the keeper/],
    [(r) => ({ ...r, quoteRequest: { ...r.quoteRequest, destinationAsset: TOKENS[1].assetId } }), /not BNB/],
    [(r) => ({ ...r, quoteRequest: { ...r.quoteRequest, refundTo: "0x" + "66".repeat(20) } }), /not your address/],
    [(r) => ({ ...r, quoteRequest: { ...r.quoteRequest, amount: "20000000" } }), /another amount/],
    [(r) => ({ ...r, quote: { ...r.quote, depositAddress: undefined } }), /no deposit address/],
    [(r) => ({ ...r, quote: { ...r.quote, amountOutUsd: "1.5" } }), /fees would take 25\.0%/],
  ];
  for (const [trampa, error] of casos) {
    const r = nueva(unoClick({ trampa }));
    await assert.rejects(r.cotizar({ red: "base", cantidad: "2", reembolso: MIA_BASE, keeper: KEEPER }), error);
    assert.equal(r.historial().length, 0, "nothing is recorded for a refused answer");
  }
});

test("keeper fund: clear errors before asking 1Click for anything", async () => {
  const r = nueva(unoClick());
  await assert.rejects(r.cotizar({ cantidad: "2", reembolso: MIA_BASE, keeper: KEEPER }), /--chain base/);
  await assert.rejects(r.cotizar({ red: "bnb", cantidad: "2", reembolso: MIA_BASE, keeper: KEEPER }), /send BNB straight to the keeper/);
  await assert.rejects(r.cotizar({ red: "base", reembolso: MIA_BASE, keeper: KEEPER }), /--amount/);
  await assert.rejects(r.cotizar({ red: "base", cantidad: "2", keeper: KEEPER }), /--refund/);
  await assert.rejects(r.cotizar({ red: "base", cantidad: "2", reembolso: "not-an-address", keeper: KEEPER }), /invalid EVM address/);
  await assert.rejects(r.cotizar({ red: "base", cantidad: "2", moneda: "doge", reembolso: MIA_BASE, keeper: KEEPER }), /takes no doge on base; it takes: USDC/);
  await assert.rejects(r.cotizar({ red: "base", cantidad: "0.1", reembolso: MIA_BASE, keeper: KEEPER }), (e) => e instanceof ErrorRecarga && /too low/.test(e.message));
  const caida = new Recarga({ datos: mkdtempSync(join(tmpdir(), "shield-recarga-")), fetch: async () => { throw new Error("ECONNREFUSED"); } });
  await assert.rejects(caida.cotizar({ red: "base", cantidad: "2", reembolso: MIA_BASE, keeper: KEEPER }), /cannot be reached/);
});

test("keeper fund status: a refund says how much came back, to where and why", async () => {
  const r = nueva(unoClick({ estados: ["REFUNDED"] }));
  await r.cotizar({ red: "base", cantidad: "2", reembolso: MIA_BASE, keeper: KEEPER });
  const [x] = await r.revisar();
  assert.equal(x.estado, "REFUNDED");
  assert.equal(x.tx_bsc, undefined, "a refund is not a BNB Chain transaction");
  assert.match(lineaRecarga(x), new RegExp(`refunded to you: 1\\.9976 USDC to ${MIA_BASE} · the deposit arrived after the deadline · tx 0x(86){32}`));
});

test("a price for the way out is asked dry, for the owner's address, and names nobody to refund", async () => {
  const pedidos = [];
  const r = new Recarga({ datos: "/nowhere", fetch: async (url, o) => { pedidos.push({ url, ...JSON.parse(o.body) }); return new Response(JSON.stringify({ quote: { amountOut: "245000" } }), { status: 200 }); } });
  const pide = { origen: "nep141:usdc", destino: "nep141:zec.omft.near", cantidad: 2n * 10n ** 18n, recibe: "u1abc" };
  assert.equal(await r.tantear(pide), 245000n);
  await r.tantear(pide);
  assert.ok(pedidos.every((p) => p.dry === true && p.recipient === "u1abc" && p.amount === "2000000000000000000" && /^0x[0-9a-fA-F]{40}$/.test(p.refundTo)));
  assert.notEqual(pedidos[0].refundTo, pedidos[1].refundTo);
});
