// verify.mjs, the check that anybody can run with nothing to install, against a real rescue of mainnet: the first one
// paid with ZEC, on 27 December 2026. The website, a node of BNB Chain and Sourcify are played here with what they
// answered, and then with each of them telling a lie.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const raiz = fileURLToPath(new URL("../..", import.meta.url));
const leer = (p) => JSON.parse(readFileSync(join(raiz, p), "utf8"));
const real = leer("agente/test/mainnet/rescue-with-zec.json"), bnb = leer("agente/test/mainnet/rescue-with-zec-bnb.json");
const fuentes = leer("contracts/verificacion/entrada-estandar.json").sources, vault = leer("web/shieldvault.json");
const copia = (x) => structuredClone(x);

/** The world as it was, for each test to change something in it. */
function mundo() {
  const u = real.loan.lastRescue;
  const L = { ...copia(real.loan), revealTx: u.rescueTx, revealedAt: u.at, lastRescue: { ...copia(u), proof: "recibo-pago.json", collateral: { ...copia(u.collateral), proof: "recibo-venta.json" } } };
  return {
    sitio: { "defensa.json": { mode: "live", loans: [L] }, "trials.json": { loans: [] }, "recibo-pago.json": copia(real.payment), "recibo-venta.json": copia(real.sale) },
    recibos: copia(bnb), codigo: `0x60806040${vault.bytecode.slice(2)}5b00`, calla: new Set(),
    sourcify: { match: "exact_match", sources: copia(Object.fromEntries(Object.entries(fuentes).map(([p, x]) => [p, { content: x.content }]))) },
  };
}
let m, servidor, base;
before(async () => {
  servidor = http.createServer(async (req, res) => {
    let cuerpo = "";
    for await (const x of req) cuerpo += x;
    const di = (codigo, x) => { res.writeHead(codigo, { "content-type": "application/json" }); res.end(JSON.stringify(x)); };
    const [, quien, resto] = req.url.match(/^\/([a-z]+)\/?(.*)$/) ?? [];
    if (m.calla.has(quien)) return di(503, {});
    if (quien === "sitio") { const x = m.sitio[resto.replace(/^datos\//, "")]; return x ? di(200, x) : di(404, {}); }
    if (quien === "nodo") {
      const { method, params } = JSON.parse(cuerpo);
      return di(200, { jsonrpc: "2.0", id: 1, result: method === "eth_getTransactionReceipt" ? m.recibos[params[0]] ?? null : method === "eth_getCode" ? m.codigo : null });
    }
    if (quien === "sourcify") return di(200, m.sourcify);
    return di(404, {});
  });
  await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => servidor.close());

const correr = (args, env = {}) => new Promise((ok) => {
  const p = spawn(process.execPath, [join(raiz, "verify.mjs"), ...args], { cwd: tmpdir(), env: { ...process.env, SHIELD_SITE: `${base}/sitio`, SHIELD_NODES: `${base}/nodo`, SHIELD_SOURCIFY_URL: `${base}/sourcify`, SHIELD_SAVED: join(tmpdir(), "no-such-folder"), ...env } });
  let texto = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (texto += d));
  p.on("close", (codigo) => ok({ codigo, texto }));
});

test("a real rescue and the contracts hold, with nothing installed", async () => {
  m = mundo();
  const { codigo, texto } = await correr(["rescues", "contracts"]);
  assert.equal(codigo, 0, texto);
  assert.match(texto, /The rescues: 1 on BNB Chain mainnet/);
  assert.match(texto, /ok {2}27 Dec 2026 {3}9\.07 USDC {2}.*with ZEC.*0x04fD…330C {2}11 checks/);
  assert.match(texto, /15 checks passed, and none failed\./);
  const una = await correr(["--vault", real.loan.vault]);
  assert.equal(una.codigo, 0, una.texto);
  for (const t of ["The seal commits to the rules", "NEAR's log holds the payment", "It came from a confidential balance", "The decision came before the payment", "The decision follows the sealed rules", "ZEC nobody had seen was sold for it", "BNB Chain shows the payment", "The same transaction repaid the loan"]) assert.ok(una.texto.includes(`ok  ${t}`), t);
  assert.ok(!una.texto.includes("The contracts"), "one rescue, and nothing else");
});

test("whoever lies is caught", async () => {
  const uno = (f) => { m = mundo(); f(m, m.sitio["defensa.json"].loans[0]); };
  const topico = (t) => (l) => l.topics[0].startsWith(t);
  for (const [que, cambia, dice] of [
    ["other rules than the sealed ones", (_, L) => { L.strategy = L.strategy.replace("15.75", "14.75"); }, "The seal commits to the rules"],
    ["another vault", (_, L) => { L.vault = L.vault.replace("04fD", "04fE"); }, "The vault's address comes from that seal"],
    ["more repaid than there was", (_, L) => { L.lastRescue.repaid = "19.06"; }, "The same transaction repaid the loan"],
    ["a decision written later", (x) => { const r = x.sitio["recibo-pago.json"]; r.decision = r.decision.replace(/"block":(\d+)/, (_, n) => `"block":${Number(n) + 1}`); }, "The decision came before the payment"],
    ["the receipt of another payment", (x) => { x.sitio["recibo-pago.json"] = x.sitio["recibo-venta.json"]; }, "NEAR's log holds the payment"],
    ["a receipt that NEAR never wrote", (x) => { const t = JSON.stringify(x.sitio["recibo-pago.json"].tiles), i = t.search(/[A-Za-z0-9+/]{40}/); x.sitio["recibo-pago.json"].tiles = JSON.parse(t.slice(0, i) + (t[i] === "A" ? "B" : "A") + t.slice(i + 1)); }, "NEAR's log holds the payment"],
    ["money that went somewhere else", (x) => { for (const l of x.recibos[real.loan.lastRescue.paymentTx].logs) if (topico("0xddf252ad")(l)) l.topics[2] = l.topics[2].replace(/.{4}$/, "0000"); }, "BNB Chain shows the payment"],
    ["a transaction that failed", (x) => { x.recibos[real.loan.lastRescue.rescueTx].status = "0x0"; }, "The vault was created in the transaction of the rescue"],
    ["a source with a letter changed", (x) => { x.sourcify.sources["src/ShieldVault.sol"].content += " "; }, "ShieldVaultFactory"],
    ["a factory that makes other vaults", (x) => { x.codigo = "0x6080604052"; }, "The factory only makes vaults of this code"],
  ]) {
    uno(cambia);
    const { codigo, texto } = await correr(["rescues", "contracts"]);
    assert.equal(codigo, 1, `${que}: ${texto}`);
    assert.ok(texto.includes(`NO  ${dice}`), `${que}: ${texto}`);
    assert.match(texto, /checks FAILED/, que);
  }
});

test("somebody who doesn't answer is not a lie, and the proofs kept here will do without the website", async () => {
  m = mundo();
  m.calla.add("nodo");
  let r = await correr(["rescues"]);
  assert.equal(r.codigo, 2, r.texto);
  assert.match(r.texto, /none failed\. 2 could not be made/);
  m = mundo();
  m.calla.add("sitio");
  r = await correr(["rescues"]);
  assert.equal(r.codigo, 2, r.texto);
  assert.match(r.texto, /The website doesn't answer/);
  const casa = mkdtempSync(join(tmpdir(), "shield-pruebas-"));
  try {
    for (const [f, x] of Object.entries(m.sitio)) writeFileSync(join(casa, f), JSON.stringify(x));
    r = await correr(["rescues"], { SHIELD_SAVED: casa });
    assert.equal(r.codigo, 0, r.texto);
    assert.match(r.texto, /from the proofs kept in this repository/);
    assert.equal((await correr(["rescues", "--saved"], { SHIELD_SAVED: casa })).codigo, 0);
  } finally {
    rmSync(casa, { recursive: true, force: true });
  }
  r = await correr(["--vault", "0x1111111111111111111111111111111111111111"].slice(0, 2));
  assert.equal(r.codigo, 2, r.texto);
  for (const a of [["--everything"], ["--vault"], ["--vault", "0x12"]]) assert.equal((await correr(a)).codigo, 2, a.join(" "));
});
