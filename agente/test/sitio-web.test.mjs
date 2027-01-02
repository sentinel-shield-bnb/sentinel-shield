// The website as a whole: the night of «Crash», played on Lista's real contract; pages that link
// only to what exists and load nothing from anyone else; and the installer that publishes them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MERCADOS_VENUS } from "../src/venus.mjs";

const WEB = new URL("../../web/", import.meta.url);
const leer = (f) => readFileSync(new URL(f, WEB), "utf8");
const PAGINAS = readdirSync(WEB).filter((f) => f.endsWith(".html"));

// the sandbox's scripts as the page loads them: they leave what they do on the global object
for (const f of ["keccak.js", "abi.js", "evm.js", "mundo.js", "cielo.js"]) (0, eval)(leer(f));
const { shieldMundo, shieldAbi, shieldCielo } = globalThis;
const base = JSON.parse(leer("mundo.json"));

/** One night: a loan of 6,500 against 74 shares at $135, a reserve, and the fall in half-point steps. */
async function noche({ caida, reserva }) {
  const m = await shieldMundo.crear(base, { acciones: 74, precio: 135 });
  await m.pedir(6500);
  await m.guardar(reserva);
  m.cerrar(true);
  await m.vigilar();
  for (let c = 0.5; c <= caida; c += 0.5) {
    await m.fijar(135 * (1 - c / 100));
    await m.vigilar();
    for (const x of ["vecino", "tu"]) if (!m.ventas.some((v) => v.victima === x)) await m.liquidar(x);
  }
  return { m, tu: await m.prestamo("tu"), vecino: await m.prestamo("vecino") };
}

test("every script of the website parses", () => {
  // a stray quote stops a whole page, and nothing else here would notice
  for (const f of readdirSync(WEB).filter((x) => x.endsWith(".js"))) execFileSync(process.execPath, ["--check", fileURLToPath(new URL(f, WEB))], { stdio: "pipe" });
});

test("the night of «Crash»: on Lista's own contract, a 17% fall liquidates the loan on its own, and not with Shield", async () => {
  const { m, tu, vecino } = await noche({ caida: 17, reserva: 2000 });
  assert.deepEqual(m.ventas.map((v) => v.victima), ["vecino"]);
  // by hand: 6,500 owed over 75 % of 74 shares is a limit of $117.12, reached at −13.5 %
  assert.equal(m.ventas[0].precio, 135 * 0.865);
  assert.equal(Math.round(m.ventas[0].castigo), 527); // Moolah's incentive for a 75 % limit, 8.11 % of the debt
  assert.equal(vecino.debe, 0);
  assert.deepEqual([tu.acciones, tu.ltv < 75], [74, true]);
  // and by hand too: each payment is due when the forecast (10 % lower) reaches 70 %, and leaves 65 %
  let [d, pagado, n] = [6500, 0, 0];
  for (let c = 0; c <= 17; c += 0.5) {
    const v = 74 * 135 * (1 - c / 100) * 0.9;
    if (d / v >= 0.7) [pagado, d, n] = [pagado + d - 0.65 * v, 0.65 * v, n + 1];
  }
  assert.equal(m.rescates.length, n);
  assert.ok(Math.abs(tu.debe - d) < 0.01 && Math.abs(2000 - m.reserva - pagado) < 0.01, `${tu.debe} ${d}`);
});

test("hiding a reserve leaves no trace: its addresses are born in the transaction that uses them, and end empty", async () => {
  const m = await shieldMundo.crear(base, { acciones: 74, precio: 135 });
  await m.pedir(6500);
  const antes = await m.cuentas(), txs = m.txs.length;
  await m.guardar(2000);
  assert.deepEqual([await m.cuentas(), m.txs.length], [antes, txs]);
  const sellados = m.w.sellos.map((s) => s.vault);
  assert.equal(new Set(sellados).size, 6);
  for (const v of sellados) assert.ok(!antes.some((c) => c.direccion === v));
  m.cerrar(true);
  const r = await m.vigilar();
  assert.equal(r.vault, sellados[0]);
  const v = (await m.cuentas()).find((c) => c.direccion === r.vault);
  assert.deepEqual([v.codigo, v.usdc], [true, 0]);
  assert.equal(await m.comprobar(), 0, "its address comes out again from the loan, the owner and the seal");
});

test("Lista's contract refuses to liquidate a loan that Shield has just paid down", async () => {
  const { m } = await noche({ caida: 17, reserva: 2000 });
  assert.deepEqual(await m.liquidar("tu"), { ok: false, error: "position is healthy" });
});

test("a reserve that runs out pays what it has, and then the loan is on its own", async () => {
  const { m, tu } = await noche({ caida: 30, reserva: 500 });
  assert.deepEqual([m.rescates.length, m.rescates[0].pagado, m.rescates[0].corto, m.reserva], [1, 500, true, 0]);
  assert.deepEqual(m.ventas.map((v) => v.victima), ["vecino", "tu"]);
  assert.equal(tu.debe, 0);
});

test("the copy keeps BNB Chain's addresses and market, and signs for a chain that is not BNB Chain", () => {
  assert.equal(base.mercado, "0x0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a"); // our demo loan's market
  assert.equal(base.direcciones.moolah, JSON.parse(leer("shieldvault.json")).moolah);
  assert.notEqual(base.cadena, 56);
  assert.ok(!/"clave|private/i.test(leer("mundo.json")));
});

test("the visit's four steps: what is done stays on the tab, and a page that does one of them leads to what is left", () => {
  const guardado = new Map(), enlaces = [{ dataset: { tras: "rob" } }, { dataset: { tras: "crash" } }];
  const window = { addEventListener() {} };
  const document = { querySelectorAll: (q) => ({ "[data-tras]": enlaces })[q] ?? [], querySelector: () => null, getElementById: () => null };
  const sessionStorage = { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v) };
  const location = { hash: `#${"c".repeat(22)}` };
  new Function("window", "document", "sessionStorage", "location", leer("app.js"))(window, document, sessionStorage, location);
  const { hecho, hechos, codigo } = window.shieldApp, [rob, crash] = enlaces;
  assert.equal(codigo(), "c".repeat(22), "a judge's link can lead to any page");
  assert.deepEqual([hechos(), rob.hidden, crash.hidden], [[], true, true]);
  hecho("crash");
  assert.deepEqual([crash.hidden, crash.href, crash.textContent], [false, "judges.html#borrow", "Now with real money"], "the crash is a page of its own, and the visit starts from the first");
  hecho("rob");
  assert.deepEqual([rob.hidden, rob.href, rob.textContent], [false, "judges.html#check", "Go on with the visit"]);
  hecho("check");
  assert.equal(rob.href, "judges.html#borrow", "what was skipped comes round again");
  for (const p of ["borrow", "save", "save"]) hecho(p);
  assert.deepEqual([rob.href, rob.textContent], ["app.html", "Now with a loan of your own"]);
  // and the visit has a place for each
  const visita = leer("visita.js"), cual = Function(`return ${/const CUAL = (\{[^}]*\})/.exec(visita)[1]}`)();
  for (const p of ["borrow", "danger", "rob", "check"]) assert.ok(cual[p] && leer("judges.html").includes(`id="paso-${cual[p]}"`), p);
});

test("the clock of whoever waits goes down, goes down quicker once NEAR has paid, and stops at zero", () => {
  let t = 0;
  const window = { addEventListener() {} }, document = { querySelectorAll: () => [], querySelector: () => null, getElementById: () => null };
  new Function("window", "document", "sessionStorage", "location", "navigator", leer("app.js"))(window, document, { getItem: () => null, setItem() {} }, { hash: "", pathname: "/", search: "" }, { userAgent: "" });
  const c = window.shieldCuentaAtras({ tope: 120, pagado: 30 }, 0, () => t), visto = [];
  for (; t <= 130_000; t += 250) {
    if (t >= 65_000) c.pagado();
    visto.push(c.lee());
  }
  assert.equal(visto[0], 120);
  assert.equal(visto[4 * 60], 60);
  assert.ok(visto.every((x, i) => !i || (x <= visto[i - 1] && visto[i - 1] - x <= 2)), "it never goes up, and never jumps");
  assert.equal(visto[4 * 70], 25, "five seconds after the payment, twenty-five are left");
  assert.deepEqual([visto[4 * 95], visto.at(-1)], [0, 0]);
  // whoever comes back to a rescue that was on its way starts from where it is
  t = 50_000;
  assert.equal(window.shieldCuentaAtras({ tope: 150, pagado: 30 }, 0, () => t).lee(), 100);
});

/** app.js in a browser of that kind, with the links that the server has: what is shown of the ways to the app. */
async function tienda(agente, movil, extra = {}) {
  const html = leer("app.html"), elementos = [...html.matchAll(/<(\w+)([^>]*\sdata-(?:tienda|tienda-no|tienda-de|abre|en-ordenador)(?:="[^"]*")?[^>]*)>/g)].map(([, , a]) => {
    const puestas = new Set();
    return { a, hidden: / hidden/.test(a), href: null, textContent: /data-tienda=/.test(a) ? null : "", dataset: { tienda: /data-tienda="(\w+)"/.exec(a)?.[1], tiendaDe: /data-tienda-de="(\w+)"/.exec(a)?.[1] }, classList: { puestas, toggle: (c, si) => (si ? puestas.add(c) : puestas.delete(c)) } };
  }), enlace = { href: "shieldh10x://" };
  const de = (q) => (q === "[data-abre] a" ? [enlace] : elementos.filter((e) => new RegExp(`${q.slice(1, -1)}[ =>"]|${q.slice(1, -1)}$`).test(e.a)));
  const document = { querySelectorAll: (q) => (/^\[data-(tienda|abre|en-)/.test(q) ? de(q) : []), querySelector: () => null, getElementById: () => null };
  const fetch = async (u) => { assert.equal(u, "movil.json"); if (!movil) throw new Error("no connection"); return { ok: true, json: async () => movil }; };
  new Function("window", "document", "sessionStorage", "localStorage", "location", "navigator", "fetch", leer("app.js"))({ addEventListener() {} }, document, { getItem: () => null, setItem() {} }, { getItem: () => null }, { hash: "" }, { userAgent: agente, maxTouchPoints: 0, platform: "", ...extra }, fetch);
  await new Promise((ok) => setTimeout(ok, 5));
  const ve = (q) => de(q).some((e) => !e.hidden);
  const puestos = de("[data-tienda]").filter((e) => !e.hidden).sort((p, q) => q.classList.puestas.has("suya") - p.classList.puestas.has("suya")).map((e) => `${e.textContent ?? e.dataset.tienda}${e.classList.puestas.has("secundario") ? "" : " *"}`);
  return { puestos: puestos.join(", "), ios: de("[data-tienda]").find((e) => e.dataset.tienda === "ios" && !e.hidden)?.href ?? null, android: de("[data-tienda]").find((e) => e.dataset.tienda === "android" && !e.hidden)?.href ?? null, abre: ve("[data-abre]") && enlace.href, codigo: ve("[data-en-ordenador]"), falta: de("[data-tienda-no]").filter((e) => !e.hidden).map((e) => e.textContent)[0] ?? null };
}

test("the way to the app: both phones are always there, one's own first, and a computer has a code for the phone", async () => {
  const TODO = { ios: "https://testflight.apple.com/join/9Abgx3ck", android: "shield.apk" }, IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X)", ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 10)", PC = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
  assert.deepEqual(await tienda(IPHONE, TODO), { puestos: "ios *, android", ios: TODO.ios, android: "shield.apk", abre: "shieldh10x://", codigo: false, falta: null });
  const a = await tienda(ANDROID, TODO);
  assert.deepEqual([a.puestos, a.ios, a.android, a.codigo, a.falta], ["android *, ios", TODO.ios, "shield.apk", false, null]);
  assert.match(a.abre, /^intent:\/\/open#Intent;scheme=shieldh10x;package=xyz\.h10xindex\.shield;S\.browser_fallback_url=https%3A%2F%2Fshield\.h10xindex\.xyz%2Fget;end$/, "whoever hasn't got it goes where it is");
  assert.deepEqual(await tienda(PC, TODO), { puestos: "ios, android", ios: TODO.ios, android: "shield.apk", abre: false, codigo: true, falta: null });
  // an iPad says that it is a Mac
  assert.equal((await tienda("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", TODO, { maxTouchPoints: 5, platform: "MacIntel" })).codigo, false);
  // while one of them isn't out, it says so and leads nowhere
  for (const [en, puestos] of [[IPHONE, "ios *, Android, soon"], [ANDROID, "Android, soon, ios"], [PC, "ios *, Android, soon"]]) { const x = await tienda(en, { ios: TODO.ios }); assert.deepEqual([x.puestos, x.android, x.falta], [puestos, null, null], en); }
  assert.deepEqual([await tienda(IPHONE, null), (await tienda(PC, {})).falta], [{ puestos: "", ios: null, android: null, abre: "shieldh10x://", codigo: false, falta: "" }, ""], "nothing is offered that leads nowhere");
  // and nobody else's address, whatever the file says
  assert.equal((await tienda(PC, { ios: "https://testflight.apple.com.example.org/join/x", android: "https://example.org/shield.apk" })).ios, null);
});

test("the installer knows where the app is, and keeps what has been said on the server", () => {
  const sh = readFileSync(new URL("../../deploy/instalar_web.sh", import.meta.url), "utf8"), py = /movil\/tiendas\.json" "\$WEB\/movil\.json" <<'PY'\n([\s\S]*?)\nPY\n/.exec(sh)[1];
  const dir = mkdtempSync(join(tmpdir(), "shield-movil-")), de = fileURLToPath(new URL("../../movil/tiendas.json", import.meta.url)), a = join(dir, "movil.json");
  const poner = () => { execFileSync("python3", ["-I", "-", de, a], { input: py }); return JSON.parse(readFileSync(a, "utf8")); }, { ios } = JSON.parse(readFileSync(de, "utf8"));
  assert.match(ios, /^https:\/\/testflight\.apple\.com\/join\/\w+$/);
  assert.deepEqual(poner(), { ios }, "with nothing there");
  writeFileSync(a, '{"android":"shield.apk"}');
  assert.deepEqual(poner(), { ios, android: "shield.apk" });
  writeFileSync(a, '{"ios":"https://testflight.apple.com/join/Other1"}');
  assert.equal(poner().ios, "https://testflight.apple.com/join/Other1", "a newer link, of this server's");
  writeFileSync(a, "half of a fi");
  assert.deepEqual(poner(), { ios });
});

test("the site's sky and the watcher keep the same New York calendar", () => {
  const rust = readFileSync(new URL("../../crates/lista/src/horario.rs", import.meta.url), "utf8");
  const lista = (n) => [...rust.slice(rust.indexOf(`const ${n}`)).split("];")[0].matchAll(/\((202[67]), (\d+), (\d+)\)/g)].map(([, a, m, d]) => `${a}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`).filter((d) => d >= "2026-12-23");
  const [fiestas, medias] = [lista("FESTIVOS"), lista("CIERRES_TEMPRANOS")];
  assert.ok(fiestas.length > 8 && medias.length > 1);
  // 10:00 and 14:00 in New York
  const a = (dia, hora) => shieldCielo.abierta(Date.parse(`${dia}T${hora}:00:00${dia > "2027-03-14" && dia < "2027-11-07" ? "-04:00" : "-05:00"}`));
  for (const d of fiestas) assert.equal(a(d, "10"), false, d);
  for (const d of medias) assert.deepEqual([a(d, "10"), a(d, "14")], [true, false], d);
  for (const d of ["2026-12-23", "2026-12-28", "2027-07-06"]) assert.deepEqual([a(d, "09"), a(d, "10"), a(d, "15"), a(d, "16")], [false, true, true, false], d);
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
      // the one that opens the app in a phone: its scheme is in movil/app.json
      if (href === `${JSON.parse(readFileSync(new URL("../movil/app.json", WEB), "utf8")).expo.scheme}://`) continue;
      const [pagina, ancla] = href.split("#");
      const destino = pagina === "" ? p : pagina === "./" ? "index.html" : pagina;
      assert.ok(ids[destino], `${p}: ${href}`);
      if (ancla && !/^(?:(?:vault|a)=|practice$)/.test(ancla)) assert.ok(ids[destino].has(ancla), `${p}: ${href}`);
    }
  }
  for (const [, f] of (readdirSync(WEB).filter((x) => x.endsWith(".css")).map(leer).join("")).replace(/url\("data:[^"]*"\)/g, "").matchAll(/url\(([^)]+)\)/g)) assert.ok(existsSync(new URL(f, WEB)), f);
});

test("the documents link to files and sections that exist, and so do the pages that lead to them", () => {
  const RAIZ = new URL("../../", import.meta.url), de = (f) => readFileSync(new URL(f, RAIZ), "utf8"), sinCodigo = (t) => t.replace(/^```[\s\S]*?^```/gm, "");
  const docs = ["README.md", "CHANGELOG.md", "docs/evidence/README.md", ...readdirSync(new URL("docs/", RAIZ)).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
  // a heading's anchor, as GitHub makes it
  const ancla = (t) => t.toLowerCase().replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
  const anclas = Object.fromEntries(docs.map((f) => [f, new Set([...sinCodigo(de(f)).matchAll(/^#{1,6} (.+)$/gm)].map((m) => ancla(m[1])))]));
  const mirar = (quien, f, a) => {
    // what the publishing script adds isn't here yet (deploy/publicar_github.sh)
    if (!/^(?:deploy\/enclave\/(?:tee-app|app-compose)\.json|deploy\/enclave\/docker-compose\.yml|estudio\/liquidaciones\.json)$/.test(f)) assert.ok(existsSync(new URL(f, RAIZ)), `${quien}: ${f}`);
    if (a && anclas[f]) assert.ok(anclas[f].has(a), `${quien}: ${f}#${a}`);
  };
  for (const d of docs) for (const [, h] of sinCodigo(de(d)).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(?:https?:|mailto:)/.test(h)) continue;
    const [f, a] = h.split("#");
    mirar(d, f ? new URL(f, new URL(d, "file:///x/")).pathname.slice(3) : d, a);
  }
  const NUESTRO = /https:\/\/github\.com\/sentinel-shield-bnb\/sentinel-shield(?:\/(?:blob|tree)\/main\/([^"#)\s]*))?(?:#([\w-]+))?/g;
  for (const p of PAGINAS) for (const [, f, a] of leer(p).matchAll(NUESTRO)) if (f || a) mirar(p, f || "README.md", a === "readme" ? null : a);
});

test("each script finds the elements it asks its page for", () => {
  for (const [pagina, js] of [["index.html", "inicio.js"], ["judges.html", "visita.js"], ["crash.html", "finde.js"], ["live.html", "live.js"], ["near.html", "robo.js"], ["app.html", "usar.js"], ["data.html", "datos.js"], ["data.html", "radar.js"], ["verificar.html", "verificar.js"], ["zec.html", "zec.js"], ["panel.html", "panel.js"], ["enclave.html", "enclave.js"], ["nym.html", "nym.js"], ["console.html", "console.js"], ["dueno.html", "dueno.js"]]) {
    const html = leer(pagina), codigo = leer(js);
    assert.ok(html.includes(`src="${js}"`), `${pagina} loads ${js}`);
    for (const [, id] of codigo.matchAll(/\$\(['"]([\w-]+)['"]\)/g)) assert.ok(html.includes(`id="${id}"`), `${js} asks ${pagina} for #${id}`);
  }
});

test("the app offers an agent beside the loans that the enclave can defend, and no others: eight shares, and three coins", () => {
  // read as text: the desk's module brings packages that nothing else here needs
  const mesa = readFileSync(new URL("../src/mesa.mjs", import.meta.url), "utf8"), lista = /ACCIONES_MESA = \[([\s\S]*?)\n\];/.exec(mesa)[1];
  const enclave = [...lista.matchAll(/nombre: "([^"]+)"[^}]*mercado: "(0x[0-9a-f]{64})"/g)].map((m) => [m[2], m[1]]);
  const pagina = [...leer("lista.js").matchAll(/'(0x[0-9a-f]{64})': '([^']+)'/g)].map((m) => [m[1], m[2]]);
  assert.equal(enclave.length, 8);
  assert.deepEqual(pagina, [...enclave, ...MERCADOS_VENUS.map((m) => [m.mercado, m.nombre])]);
});

test("the installer publishes every file of the website", () => {
  const sh = readFileSync(new URL("../../deploy/instalar_web.sh", import.meta.url), "utf8");
  const caddy = readFileSync(new URL("../../deploy/shield.caddy", import.meta.url), "utf8");
  for (const f of readdirSync(WEB, { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || f.name.endsWith("-entrada.js")) continue; // what near.js, dcap.js, qr.js and evm.js are built from
    const ruta = `${f.parentPath ?? f.path}/${f.name}`.split("/web/").at(-1).replace(/^\/+/, "");
    assert.ok(sh.includes(ruta), `deploy/instalar_web.sh does not copy web/${ruta}`);
  }
  // no third party at all, besides the public BNB Chain nodes the visitor's browser reads
  const nodos = ["https://bsc-dataseed.bnbchain.org", "https://bsc-dataseed1.defibit.io", "https://bsc-rpc.publicnode.com"];
  const politicas = Object.fromEntries([...caddy.matchAll(/header (\S+) Content-Security-Policy "([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const hosts = (p) => [...p.matchAll(/(?:https|wss):(?:\/\/[^\s;]+)?/g)].map((m) => m[0]);
  assert.deepEqual(Object.keys(politicas), ["@pagina", "/nym.html"]);
  assert.match(caddy, /@pagina not path \/nym\.html\n/, "each page has one policy: with two, the order would decide");
  assert.deepEqual(hosts(politicas["@pagina"]), nodos);
  for (const f of readdirSync(WEB).filter((x) => x.endsWith(".js"))) for (const [n] of leer(f).matchAll(/https:\/\/bsc-[a-z0-9.-]+/g)) assert.ok(nodos.includes(n), `${f} asks ${n}, and the policy doesn't let it`);
  // the mixnet page has no BNB Chain node to go to: that is what keeps its question in the mixnet
  // (with the gateways' port: Safari takes leave for a bare wss: as leave for https: too)
  assert.deepEqual(hosts(politicas["/nym.html"]), ["wss://*:9001", "https://validator.nymtech.net"]);
  const nym = leer("nym.js");
  assert.ok(nodos.some((n) => nym.includes(`NODOS = ['${n}'`)), "nym.js tries one of them directly, to show that it cannot");
  // the client the page asks for is the one the installer brings, checked
  assert.equal(/\.\/nym\/mix-tunnel-([\d.]+)\.js/.exec(nym)[1], /^NYM_V=(\S+)$/m.exec(sh)[1]);
  assert.match(sh, /^NYM_SHA512=[0-9a-f]{128}$/m);
});
