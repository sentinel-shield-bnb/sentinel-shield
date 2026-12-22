// The website as a whole: the crash simulator against the agent's own plan, the numbers written into
// the pages, and pages that link only to what exists and load nothing from anyone else.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const WEB = new URL("../../web/", import.meta.url);
const leer = (f) => readFileSync(new URL(f, WEB), "utf8");
const PAGINAS = readdirSync(WEB).filter((f) => f.endsWith(".html"));

const ctx = { TextEncoder };
vm.createContext(ctx);
for (const f of ["keccak.js", "abi.js", "simulador.js"]) vm.runInContext(leer(f), ctx);
const S = ctx.shieldSimulador;

test("the crash simulator: a 17% fall liquidates the loan on its own, and not with Shield", () => {
  const r = S.simular({ caida: 17 });
  assert.equal(r.solo.liquidado, true);
  assert.equal(r.solo.ltv.toFixed(1), "78.3"); // 6,500 / 8,300
  assert.equal(Math.round(r.solo.castigo), 527); // 6,500 at Moolah's 8.11 % incentive for a 75 % limit
  assert.equal(r.shield.liquidado, false);
  // by hand: the forecast reaches the 70 % trigger at the close (6,500 / 9,000) and again each time
  // the price has fallen by 65/70 since the last rescue; each one leaves 65 % of the price less 10 %
  let [d, movido, n] = [6500, 0, 0];
  for (let i = 0; i <= 170; i++) {
    const v = 10_000 * (1 - i / 1000) * 0.9;
    if (d / v >= 0.7) {
      movido += d - 0.65 * v;
      d = 0.65 * v;
      n += 1;
    }
  }
  assert.equal(r.shield.rescates, n);
  assert.ok(Math.abs(r.shield.movido - movido) < 0.01 && Math.abs(r.shield.deuda - d) < 0.01);
});

test("the crash simulator: at the close, before any fall, Shield has already paid; it holds down to −30%", () => {
  const cero = S.simular({ caida: 0 });
  assert.deepEqual([cero.solo.liquidado, cero.shield.rescates, Math.round(cero.shield.movido)], [false, 1, 650]);
  // even if the whole 17 % came in one price update, that first payment would be enough
  assert.ok(cero.shield.deuda / 8300 < 0.75);
  for (let c = 0; c <= 30; c++) {
    const r = S.simular({ caida: c });
    assert.ok(r.shield.ltv < 70, `−${c}%: ${r.shield.ltv}`);
    assert.equal(r.solo.liquidado, 6500 / (100 * (100 - c)) >= 0.75, `−${c}%`);
  }
});

test("without JavaScript the home page shows the same numbers the simulator computes", () => {
  const html = leer("index.html");
  const r = S.simular({ caida: 17 });
  const usd = (n) => "$" + Math.round(n).toLocaleString("en-US");
  assert.ok(html.includes(`${r.shield.ltv.toFixed(1)}% LTV`));
  assert.ok(html.includes(`plus up to ${usd(r.solo.castigo)} in penalty`));
  assert.ok(html.includes(`${usd(r.shield.movido)} moved from the owner's reserve into their own debt, in ${r.shield.rescates} rescues`));
  assert.ok(leer("estilo.css").includes(`#barra-solo { width: ${r.solo.ltv.toFixed(1)}%; }`));
  assert.ok(leer("estilo.css").includes(`#barra-shield { width: ${r.shield.ltv.toFixed(1)}%; }`));
});

test("every page loads only this site's files, and links to pages and sections that exist", () => {
  const ids = Object.fromEntries(PAGINAS.map((p) => [p, new Set([...leer(p).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))]));
  for (const p of PAGINAS) {
    const html = leer(p);
    for (const [, src] of html.matchAll(/<(?:script|img)[^>]*\ssrc="([^"]+)"/g)) assert.ok(existsSync(new URL(src, WEB)), `${p}: ${src}`);
    for (const [, href] of html.matchAll(/<link[^>]*rel="(?:stylesheet|preload)"[^>]*href="([^"]+)"/g)) assert.ok(existsSync(new URL(href, WEB)), `${p}: ${href}`);
    assert.ok(!/style="/.test(html), `${p}: the site's Content-Security-Policy blocks style attributes`);
    for (const [, href] of html.matchAll(/<a[^>]*\shref="([^"]+)"/g)) {
      if (/^https:/.test(href)) continue;
      const [pagina, ancla] = href.split("#");
      const destino = pagina === "" ? p : pagina === "./" ? "index.html" : pagina;
      assert.ok(ids[destino], `${p}: ${href}`);
      if (ancla && !/^(vault|a)=/.test(ancla)) assert.ok(ids[destino].has(ancla), `${p}: ${href}`);
    }
  }
  for (const [, f] of leer("estilo.css").matchAll(/url\(([^)]+)\)/g)) assert.ok(existsSync(new URL(f, WEB)), f);
});

test("each script finds the elements it asks its page for", () => {
  for (const [pagina, js] of [["index.html", "portada.js"], ["data.html", "datos.js"], ["radar.html", "radar.js"], ["verificar.html", "verificar.js"], ["zec.html", "zec.js"], ["panel.html", "panel.js"], ["enclave.html", "enclave.js"], ["console.html", "console.js"], ["dueno.html", "dueno.js"]]) {
    const html = leer(pagina), codigo = leer(js);
    assert.ok(html.includes(`src="${js}"`), `${pagina} loads ${js}`);
    for (const [, id] of codigo.matchAll(/\$\(['"]([\w-]+)['"]\)/g)) assert.ok(html.includes(`id="${id}"`), `${js} asks for #${id}`);
  }
});

test("the installer publishes every file of the website", () => {
  const sh = readFileSync(new URL("../../deploy/instalar_web.sh", import.meta.url), "utf8");
  const caddy = readFileSync(new URL("../../deploy/shield.caddy", import.meta.url), "utf8");
  for (const f of readdirSync(WEB, { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || f.name.endsWith("-entrada.js")) continue; // what near.js, dcap.js and qr.js are built from
    const ruta = `${f.parentPath ?? f.path}/${f.name}`.split("/web/").at(-1).replace(/^\/+/, "");
    assert.ok(sh.includes(ruta), `deploy/instalar_web.sh does not copy web/${ruta}`);
  }
  // no third party at all, besides the two public BNB Chain nodes the visitor's browser reads
  const csp = caddy.match(/Content-Security-Policy "([^"]+)"/)[1];
  assert.deepEqual([...csp.matchAll(/https:\/\/[^\s;]+/g)].map((m) => m[0]), ["https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com"]);
});
