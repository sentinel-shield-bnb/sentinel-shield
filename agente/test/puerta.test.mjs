// The agent's side of the door (src/puerta.mjs), with a stand-in for shield-door: a socket that
// understands CONNECT and says who asked for what. What the real one does is tested in puerta/.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { FLUJOS, NODOS_PUBLICOS, cambiarNodo, nodoPublico, redPropia, redondo, salidaPublica } from "../src/puerta.mjs";
import { PREGUNTAS, informeRutas, medirFlujos, medirLectura, noDejaPasar, textoPuerta } from "../src/informe.mjs";
import { API_URL, ENVIO_PRIVADO, NEAR_AI_URL, NRAS_URL, ORIGEN, LOG_URL } from "../src/config.mjs";
import { Defensa } from "../src/defensa.mjs";
import { URL_CUBIERTA } from "../src/traslado.mjs";

const RAIZ = fileURLToPath(new URL("../..", import.meta.url));
const carpeta = () => mkdtempSync(join(tmpdir(), "shield-puerta-"));

/**
 * The start of a command that runs without a network, only with its loopback, like a container with
 * `network_mode: none`. Null where a test is not allowed to make one.
 */
const SIN_RED = (() => {
  const lo = `ip link set lo up 2>/dev/null || python3 -c 'import fcntl, socket, struct; fcntl.ioctl(socket.socket(), 0x8914, struct.pack("16sH14s", b"lo", 0x41, b""))' 2>/dev/null || exit 9; exec "$0" "$@"`;
  try {
    execFileSync("unshare", ["-rn", "sh", "-c", lo, "true"], { stdio: "ignore" });
    return ["unshare", "-rn", "sh", "-c", lo];
  } catch {
    return null;
  }
})();

/** Answers every CONNECT with 200 and then hangs up: enough to see what was asked for. */
async function falsaPuerta(dir, socket = "out.sock") {
  const pedidos = [];
  const s = net.createServer((c) => {
    c.on("error", () => {});
    c.once("data", (d) => {
      pedidos.push(String(d).split("\r\n")[0]);
      c.write("HTTP/1.1 200 Connection established\r\n\r\n");
      c.once("data", () => c.destroy());
    });
  });
  await new Promise((ok) => s.listen(join(dir, socket), ok));
  return { pedidos, cerrar: () => s.close() };
}

test("behind the door, everything the agent, ethers and the watcher ask for goes through its socket", async () => {
  const dir = carpeta();
  const p = await falsaPuerta(dir);
  const env = { ...process.env, SHIELD_PUERTA: dir, SHIELD_AGENTE_DATOS: dir, SHIELD_ENV: join(dir, "no-hay.env"), HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "*" };
  const correr = (codigo) => promisify(execFile)(process.execPath, ["--input-type=module", "-e", codigo], { cwd: join(RAIZ, "agente"), env, timeout: 30_000 });
  try {
    const { stdout } = await correr(`
      import { execFileSync } from "node:child_process";
      import { porLaPuerta } from "./src/puerta.mjs";
      import { rpcBsc } from "./src/config.mjs";
      const url = await porLaPuerta();
      const { JsonRpcProvider } = await import("ethers");
      const { createAgentApi } = await import("@near-intents-agent-api/sdk");
      const calla = (x) => x.then(() => {}, () => {});
      await calla(fetch("https://api.ipify.org/"));
      await calla(createAgentApi({ apiKey: "x".repeat(20) }).whoami());
      const e = new JsonRpcProvider(rpcBsc(), 56, { staticNetwork: true, batchMaxCount: 1 });
      await calla(Promise.race([e.send("eth_chainId", []), new Promise((ok) => setTimeout(ok, 3000))]));
      // a child that is not Node's finds the same way in its environment
      const hijo = JSON.parse(execFileSync(process.execPath, ["-p", "JSON.stringify([process.env.HTTPS_PROXY, process.env.BSC_RPC_URL, process.env.NO_PROXY, process.env.https_proxy])"], { encoding: "utf8" }));
      console.log(JSON.stringify({ url, hijo }));
      process.exit(0);`);
    const { url, hijo } = JSON.parse(stdout.trim().split("\n").at(-1));
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.deepEqual(hijo, [url, NODOS_PUBLICOS[0], null, null].map((x) => x ?? null));
    const hosts = new Set(p.pedidos.map((x) => /^CONNECT (\S+):443 HTTP\/1\.1$/.exec(x)?.[1]));
    assert.deepEqual([...hosts].sort(), ["api.agentsonintents.com", "api.ipify.org", "bsc-rpc.publicnode.com"], p.pedidos.join(" | "));
  } finally {
    p.cerrar();
    rmSync(dir, { recursive: true });
  }
});

test("without the door's process nothing leaves, and the error says why", async () => {
  const dir = carpeta();
  const env = { ...process.env, SHIELD_PUERTA: dir, SHIELD_AGENTE_DATOS: dir };
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", `
    import { porLaPuerta } from "./src/puerta.mjs";
    import { describirError } from "./src/agente.mjs";
    await porLaPuerta();
    await fetch("https://api.ipify.org/").then(() => console.log("salió"), (e) => console.log("no sale:", describirError(e)));
    process.exit(0);`], { cwd: join(RAIZ, "agente"), env, timeout: 30_000 });
  assert.equal(stdout.trim(), "no sale: the door (shield-door) is not running, and there is no other way out");
  rmSync(dir, { recursive: true });
});

test("the agent's code opens no connection of its own that the proxy setting would miss", () => {
  // fetch and node:https obey it; a raw socket, a WebSocket or a client of its own would not
  const permitido = { "puerta.mjs": /node:(?:net|http)"/, "tee.mjs": /node:http"/, "enclave.mjs": /node:http"/ };
  for (const f of readdirSync(join(RAIZ, "agente/src"))) {
    const t = readFileSync(join(RAIZ, "agente/src", f), "utf8");
    for (const m of t.matchAll(/from "(node:(?:net|tls|dgram|dns|http2?|https)(?:\/promises)?|undici|ws)"|new WebSocket\(|EventSource\(/g)) {
      assert.ok(permitido[f]?.test(m[0]), `${f} uses ${m[0]}`);
    }
  }
  // tee.mjs speaks HTTP only to the machine's own socket; enclave.mjs only listens
  assert.match(readFileSync(join(RAIZ, "agente/src/tee.mjs"), "utf8"), /socketPath: this\.socket/);
});

test("every address the agent and the watcher have in their code is on the door's list", () => {
  const lista = new Set(FLUJOS.flatMap((f) => f.hosts));
  const usados = [API_URL, LOG_URL, ENVIO_PRIVADO, NEAR_AI_URL, NRAS_URL, ORIGEN].map((u) => new URL(u).host);
  const { PHALA_PCCS_URL } = JSON.parse(execFileSync(process.execPath, ["-p", 'JSON.stringify({ PHALA_PCCS_URL: require("@phala/dcap-qvl").PHALA_PCCS_URL })'], { cwd: join(RAIZ, "agente"), encoding: "utf8" }));
  usados.push(new URL(PHALA_PCCS_URL).host);
  // links the agent prints, the name of a standard, and what only the server does while deploying or reading the whole market
  const ajenos = new Set(["bscscan.com", "ghcr.io", "api.github.com", "github.com", "mainnet.base.org", "portal.sqd.dev", "eips.ethereum.org"]);
  const archivos = [...readdirSync(join(RAIZ, "agente/src")).map((f) => join(RAIZ, "agente/src", f)), ...readdirSync(join(RAIZ, "crates/lista/src")).map((f) => join(RAIZ, "crates/lista/src", f))];
  for (const f of archivos) for (const m of readFileSync(f, "utf8").matchAll(/https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/g)) if (!ajenos.has(m[1])) usados.push(m[1]);
  for (const h of usados) if (!/\.example$|^nodo\.|\.ejemplo/.test(h)) assert.ok(lista.has(h), `${h} is not in puerta/flujos.json`);
  for (const f of FLUJOS) assert.ok(f.id && f.name && f.why && typeof f.critical === "boolean" && typeof f.steady === "boolean" && f.hosts.length, f.id);
  assert.deepEqual(FLUJOS.filter((f) => f.critical).map((f) => f.id), ["bnb", "relay", "near"], "only what saves a loan may ever go straight");
});

test("without a network, the system itself says no", async (t) => {
  assert.deepEqual(await redPropia({ a: ["127.0.0.1"], puerto: 1, ms: 500 }), { propia: true, dijo: "ECONNREFUSED" }, "a refusal means there is a road");
  if (!SIN_RED) return t.skip("no network namespaces here");
  const r = execFileSync(SIN_RED[0], [...SIN_RED.slice(1), process.execPath, "--input-type=module", "-e", 'import { redPropia } from "./src/puerta.mjs"; console.log(JSON.stringify(await redPropia({ ms: 2000 }))); process.exit(0)'], { cwd: join(RAIZ, "agente"), encoding: "utf8" });
  assert.deepEqual(JSON.parse(r), { propia: false, dijo: "ENETUNREACH" });
});

test("the whole enclave runs with no network: it is asked through one socket and asks through the other", async (t) => {
  if (!SIN_RED) return t.skip("no network namespaces here");
  const raiz = carpeta(), dir = join(raiz, "puerta");
  for (const d of ["puerta", "config", "agente", "web", "compartido"]) mkdirSync(join(raiz, d));
  const p = await falsaPuerta(dir);
  const dstack = http.createServer((q, r) => {
    let c = "";
    q.on("data", (x) => (c += x));
    q.on("end", () => r.end(JSON.stringify(q.url === "/GetQuote" ? { quote: `04${JSON.parse(c).report_data}`, event_log: "[]", vm_config: "{}" } : { tcb_info: { app_compose: "{}" } })));
  });
  await new Promise((ok) => dstack.listen(join(raiz, "dstack.sock"), ok));
  const env = {
    PATH: process.env.PATH, SHIELD_ENCLAVE: "1", SHIELD_PUERTA: dir, SHIELD_OWNER: "d0".repeat(32), SHIELD_DSTACK_SOCKET: join(raiz, "dstack.sock"),
    SHIELD_AGENTE_ENV: join(raiz, "config/agente.env"), SHIELD_ENV: join(raiz, "config/shield.env"), SHIELD_COPILOTO_ENV: join(raiz, "config/copiloto.env"),
    SHIELD_AGENTE_DATOS: join(raiz, "agente"), SHIELD_WEB_DATOS: join(raiz, "web"), SHIELD_CUBIERTA: join(raiz, "compartido/cubierta.json"), SHIELD_BIN: "/bin/false",
  };
  // the cover list is the first thing it goes out for
  writeFileSync(join(raiz, "agente/traslado.json"), JSON.stringify({ prestamos: [], cubierta: { url: URL_CUBIERTA, clave: "A".repeat(43) } }));
  const h = spawn(SIN_RED[0], [...SIN_RED.slice(1), process.execPath, join(RAIZ, "agente/src/cli.mjs"), "enclave"], { env, stdio: ["ignore", "pipe", "pipe"] });
  let dicho = "";
  for (const s of [h.stdout, h.stderr]) s.on("data", (x) => (dicho += x));
  const pedir = (ruta) => new Promise((ok, mal) => http.get({ socketPath: join(dir, "in.sock"), path: ruta, headers: { host: "x" } }, (r) => {
    let c = "";
    r.on("data", (x) => (c += x));
    r.on("end", () => ok([r.statusCode, JSON.parse(c)]));
  }).on("error", mal));
  try {
    for (let i = 0; i < 100 && !/behind its door/.test(dicho); i++) await new Promise((ok) => setTimeout(ok, 50));
    assert.match(dicho, /behind its door, with no network of its own/);
    const [codigo, salud] = await pedir("/health");
    assert.deepEqual([codigo, salud.ok], [200, true]);
    const nonce = "ab".repeat(32);
    const [, a] = await pedir(`/attestation?nonce=${nonce}`);
    assert.equal(a.nonce, nonce);
    assert.match(a.quote, /^04[0-9a-f]{128}$/);
    assert.ok(a.error.startsWith("Intel's collateral could not be read"), "the stand-in gives none, and the attestation says so");
    assert.deepEqual([...new Set(p.pedidos)], [`CONNECT ${new URL(URL_CUBIERTA).host}:443 HTTP/1.1`]);
  } finally {
    h.kill("SIGKILL");
    p.cerrar();
    dstack.close();
    rmSync(raiz, { recursive: true, force: true });
  }
});

const HOY = Date.parse("2026-12-28T15:00:00Z");
const flujo = (mixnet, direct = 0) => ({ mixnet, direct, failed: 1, up: 2048, down: 4096, median_ms: 800, p95_ms: 2100 });
const LIBRO = {
  version: "0.17.0", written: HOY / 1000, since: Date.parse("2026-12-26T09:12:33Z") / 1000, up: true, fallback: true, setup_ms: 5400,
  echo: { t: HOY / 1000 - 600, service: "checkip.amazonaws.com", differs: true }, past_exits: [{ day: "2026-12-27", ip: "206.206.78.103" }, { day: "2026-12-28", ip: "85.155.188.114" }],
  direct: [{ t: Date.parse("2026-12-27T03:04:05Z") / 1000, flow: "bnb", why: "the mixnet had been down for 75 s" }, { t: HOY / 1000 - 60, flow: "near", why: "hoy" }],
  days: {
    "2026-12-26": { flows: { bnb: flujo(961), near: flujo(203), log: flujo(3) }, refused: 0, tunnels: 5, setups_ms: [5100, 7000, 6200], down_s: 0, round_trip_ms: 740, replies: 9000, replies_lost: 210 },
    "2026-12-27": { flows: { bnb: flujo(1440, 1), near: flujo(300), log: flujo(0), swap: flujo(7) }, refused: 0, tunnels: 7, down_s: 95 },
    "2026-12-28": { flows: { bnb: flujo(900), near: flujo(212) }, refused: 0, tunnels: 4, setups_ms: [99_000], down_s: 0, round_trip_ms: 9999, replies: 500, replies_lost: 25 },
  },
};

test("the public account has whole days: nothing of today, no clock and not the exit in use", () => {
  const s = salidaPublica(LIBRO, { red: { propia: false, dijo: "ENETUNREACH" }, ahora: HOY });
  assert.deepEqual(s.days, [
    { day: "2026-12-26", mixnet: 1200, direct: 0, failed: 3, tunnels: 5, downMinutes: 0, refused: 0 },
    { day: "2026-12-27", mixnet: 1700, direct: 1, failed: 4, tunnels: 7, downMinutes: 2, refused: 0 },
  ]);
  const de = (id) => (({ mixnet, direct, medianMs }) => ({ mixnet, direct, medianMs }))(s.flows.find((f) => f.id === id));
  assert.deepEqual([de("bnb"), de("near"), de("price")], [{ mixnet: 2400, direct: 1, medianMs: 800 }, { mixnet: 500, direct: 0, medianMs: 800 }, { mixnet: 0, direct: 0, medianMs: null }]);
  // what is only asked around a payment or a top-up has no count, on any day
  for (const id of ["log", "swap", "relay", "copilot"]) assert.equal(de(id).mixnet, undefined, id);
  assert.deepEqual([0, 7, 42, 144, 150, 1440, 1451, 98_765].map(redondo), [0, 7, 42, 140, 150, 1400, 1500, 99_000]);
  assert.deepEqual(s.straight, [{ day: "2026-12-27", flow: "bnb", why: "the mixnet had been down for 75 s" }]);
  assert.deepEqual([s.ownNetwork, s.echo, s.since], [{ open: false, system: "ENETUNREACH" }, { service: "checkip.amazonaws.com", differs: true, day: "2026-12-28" }, "2026-12-26"]);
  assert.deepEqual([s.setupMs, s.pastExits], [6200, ["206.206.78.103"]], "the exits left today are not told until tomorrow");
  assert.deepEqual([s.roundTripMs, s.lostPct], [740, 2.3]);
  const t = JSON.stringify(s);
  assert.ok(!/\d\d:\d\d/.test(t) && !t.includes("212") && !t.includes("hoy") && !t.includes(String(LIBRO.written)), t);
  // an hour later nothing has changed, so nothing is written again
  assert.equal(JSON.stringify(salidaPublica({ ...LIBRO, written: LIBRO.written + 3600, days: { ...LIBRO.days, "2026-12-28": { ...LIBRO.days["2026-12-28"], flows: { bnb: flujo(960) } } } }, { red: { propia: false, dijo: "ENETUNREACH" }, ahora: HOY + 3600_000 })), t);
  assert.equal(salidaPublica(null), null);
});

test("the defense says whether it could leave without the door, publishes the account, and changes node when reads fail", async () => {
  const datos = carpeta(), web = join(datos, "web"), dir = join(datos, "puerta");
  mkdirSync(web);
  mkdirSync(dir);
  writeFileSync(join(dir, "door.json"), JSON.stringify(LIBRO));
  const dicho = [];
  let red = { propia: false, dijo: "ENETUNREACH" }, ahora = HOY;
  const nodos = [];
  const antes = process.env.BSC_RPC_URL;
  const prisas = [];
  const d = new Defensa({ agente: { decir: (x) => dicho.push(x) }, keeper: { usarNodo: (u) => nodos.push(u) }, datos, web, puerta: dir, ahora: () => ahora, mirarRed: async () => red, apurar: (si) => prisas.push(si) });
  try {
    await d.mirarSalida();
    assert.match(dicho.join("\n"), /No network of its own \(the system says ENETUNREACH\)/);
    assert.equal(JSON.parse(readFileSync(join(web, "salida.json"), "utf8")).days.length, 2);
    // nothing new: nothing said and nothing written
    rmSync(join(web, "salida.json"));
    ahora += 10 * 60_000;
    await d.mirarSalida();
    assert.equal(dicho.length, 1);
    assert.ok(!existsSync(join(web, "salida.json")));
    red = { propia: true, dijo: "connected" };
    ahora += 60 * 60_000;
    await d.mirarSalida();
    assert.match(dicho.at(-1), /WARNING: this process reaches the Internet without the door/);
    assert.equal(JSON.parse(readFileSync(join(web, "salida.json"), "utf8")).ownNetwork.open, true);

    assert.equal(nodoPublico(datos), NODOS_PUBLICOS[0]);
    d.lecturaFallida();
    d.lecturaFallida();
    assert.equal(nodos.length, 0);
    assert.deepEqual(prisas, []);
    d.lecturaFallida();
    assert.deepEqual([nodos, nodoPublico(datos), process.env.BSC_RPC_URL], [[NODOS_PUBLICOS[1]], NODOS_PUBLICOS[1], NODOS_PUBLICOS[1]]);
    // and what saves the loan stops waiting for the mixnet, for ten minutes
    assert.match(dicho.at(-1), /for ten minutes, what saves the loan goes straight/);
    assert.deepEqual(prisas, [true]);
    d.mirarPrisa();
    ahora += 9 * 60_000;
    d.mirarPrisa();
    assert.deepEqual(prisas, [true]);
    ahora += 60_000;
    d.mirarPrisa();
    d.mirarPrisa();
    assert.deepEqual(prisas, [true, false]);
    // still slow: the first read that fails is enough
    d.lecturaFallida();
    assert.deepEqual(prisas, [true, false, true]);
    cambiarNodo(datos);
    cambiarNodo(datos);
    for (let i = 2; i < NODOS_PUBLICOS.length; i++) cambiarNodo(datos);
    assert.equal(cambiarNodo(datos), NODOS_PUBLICOS[0], "and round again");
  } finally {
    if (antes === undefined) delete process.env.BSC_RPC_URL;
    else process.env.BSC_RPC_URL = antes;
    rmSync(datos, { recursive: true });
  }
});

test("«door» tells its owner how today goes; «door report» is Nym's routing report, with nothing private in it", async () => {
  const libro = {
    ...LIBRO, days: { ...LIBRO.days, "2026-12-28": { ...LIBRO.days["2026-12-28"], refused: 2 } },
  };
  const red = { propia: false, dijo: "ENETUNREACH" };
  const t = textoPuerta(libro, red, { ahora: HOY }).join("\n");
  assert.match(t, /^The door: up, through the Nym mixnet\. With the mixnet down for a minute, what saves a loan goes straight/);
  assert.match(t, /none \(the system says ENETUNREACH\)/);
  assert.match(t, /BNB Chain nodes: 900 through the mixnet, 0 straight, 1 failed · 800 ms to connect/);
  assert.match(t, /Refused: 2 to hosts/);
  assert.match(t, /There and back in 10\.0 s, half of the time · 5\.0% of what comes back gets lost/);
  assert.match(t, /2026-12-27 03:04 BNB Chain nodes: the mixnet had been down for 75 s/);
  assert.match(textoPuerta({ ...libro, written: HOY / 1000 - 3600 }, red, { ahora: HOY })[0], /silent since 2026-12-28 14:00 UTC/);
  assert.match(textoPuerta({ ...libro, up: false, fallback: false }, { propia: true, dijo: "connected" }, { ahora: HOY }).join("\n"), /without a tunnel right now\. With the mixnet down, nothing leaves\.[^]*YES: something could go round the mixnet/);

  // every flow has a question, and each one goes to a host of its own list
  for (const f of FLUJOS) assert.ok(f.hosts.includes(new URL(PREGUNTAS[f.id].url).host), f.id);
  let n = 0;
  const pedir = async (url, init) => {
    n += 1;
    if (url.includes("near.ai")) throw Object.assign(new TypeError("fetch failed"), { cause: new Error("Proxy response (502) !== 200 when HTTP Tunneling") });
    assert.ok(init.signal instanceof AbortSignal);
    return new Response("{}");
  };
  const medidas = await medirFlujos({ fetch: pedir });
  assert.equal(n, (FLUJOS.length - 1) * 4 + 1);
  assert.deepEqual(medidas.map((m) => [m.flujo.id, m.veces, m.error]), FLUJOS.map((f) => (f.id === "copilot" ? [f.id, 0, "it could not be reached through the Nym mixnet"] : [f.id, 3, null])));
  const r = informeRutas({ libro, red, fuera: { rechazada: true, dijo: "" }, medidas, version: "0.17.0", donde: "inside its enclave", ahora: HOY });
  for (const parte of ["## 1. Outbound flows", "## 2. The address the Internet sees", "## 3. Bypass check", "## 4. Latency"]) assert.ok(r.includes(parte), parte);
  for (const f of FLUJOS) for (const h of f.hosts) assert.ok(r.includes(h), h);
  assert.match(r, /BNB Chain nodes \| .* \| mixnet \| Straight only while the mixnet is down or too slow, because a loan would be lost; 1 so far \|/);
  assert.match(r, /validator\.nymtech\.net, and a gateway that changes \| clearnet/);
  assert.match(r, /PASS, it saw two different addresses/);
  assert.match(r, /PASS, the system refuses: ENETUNREACH/);
  assert.match(r, /NEAR AI and NVIDIA \| GET \/v1\/models, cloud-api\.near\.ai \| - \| failed: it could not be reached through the Nym mixnet \|/);
  assert.ok(!r.includes("0xFcC4") && !/borrower/i.test(r));
  // and a read as heavy as the defense's own, which the small questions above say nothing about
  const lista = join(carpeta(), "cubierta.json"), pedidos = [];
  assert.equal(await medirLectura({ cubierta: lista, ejecutar: async () => assert.fail("no list, no read") }), null);
  writeFileSync(lista, JSON.stringify({ cuentas: [["0xaa", "0x01"], ["0xaa", "0x02"], ["0xbb", "0x03"]] }));
  const una = await medirLectura({ cubierta: lista, shield: "/s", ejecutar: async (...a) => void pedidos.push(a) });
  assert.deepEqual([una.cuentas, una.mercados, una.ms.length, una.error, pedidos.length], [3, 2, 3, null, 3]);
  assert.deepEqual(pedidos[0].slice(0, 2), ["/s", ["position", "--market", "0xaa", "--borrower", "0x01", "--json", "--cover", lista]]);
  const conLectura = (l) => informeRutas({ libro, red, fuera: { rechazada: true, dijo: "" }, medidas, lectura: l, version: "0.17.0", donde: "inside its enclave", ahora: HOY });
  assert.match(conLectura({ ...una, ms: [9000, 12_300, 15_000] }), /A whole read of a loan, as the defense does it every minute, among 3 borrowers of 2 markets: 12\.3 s, half of the time \(3\)\. It has 50 s to come back\./);
  const cortada = await medirLectura({ cubierta: lista, ejecutar: async () => { throw Object.assign(new Error("Command failed"), { killed: true }); } });
  assert.match(conLectura(cortada), /failed, nothing within 50 s/);
  // a failure gives its reason, and no address with it: the report is public
  const rota = await medirLectura({ cubierta: lista, ejecutar: async () => { throw Object.assign(new Error("Command failed: /s position --borrower 0xFcC4343f766Af57a157BCe775631eaC1736a3b38"), { code: 1, stderr: "a\nError: 0xFcC4343f766Af57a157BCe775631eaC1736a3b38 is not there\n" }); } });
  assert.match(conLectura(rota), /: failed, Error: 0x… is not there\. It has/);
  assert.equal((await medirLectura({ cubierta: lista, ejecutar: async () => { throw Object.assign(new Error("Command failed: 0xFcC4343f"), { code: 101 }); } })).error, "the watcher ended with 101");
  // without a door it is the baseline that the other is compared with
  const base = informeRutas({ libro: null, red: null, fuera: null, medidas, version: "0.17.0", donde: "on a server", ahora: HOY });
  assert.ok(!base.includes("## 1.") && base.includes("Later, direct, median"));
});

test("the door's refusal is told from any other failure", async () => {
  const no = (codigo) => async () => { throw Object.assign(new TypeError("fetch failed"), { cause: new Error(`Proxy response (${codigo}) !== 200 when HTTP Tunneling`) }); };
  assert.equal((await noDejaPasar({ fetch: no(403) })).rechazada, true);
  assert.equal((await noDejaPasar({ fetch: no(502) })).rechazada, false);
  assert.equal((await noDejaPasar({ fetch: async () => new Response("") })).rechazada, false);
});

test("in a hurry, the agent asks by the door's other socket", async () => {
  const dir = carpeta();
  const normal = await falsaPuerta(dir), apurada = await falsaPuerta(dir, "urgent.sock");
  try {
    await promisify(execFile)(process.execPath, ["--input-type=module", "-e", `
      import { conPrisa, porLaPuerta } from "./src/puerta.mjs";
      await porLaPuerta();
      const pedir = (h) => fetch("https://" + h).catch(() => {});
      await pedir("one.example"); conPrisa(true); await pedir("two.example"); conPrisa(false); await pedir("three.example");`],
    { cwd: join(RAIZ, "agente"), env: { ...process.env, SHIELD_PUERTA: dir, SHIELD_AGENTE_DATOS: dir, SHIELD_ENV: join(dir, "no-hay.env") }, timeout: 30_000 });
    const de = (p) => [...new Set(p.pedidos)];
    assert.deepEqual([de(normal), de(apurada)], [["CONNECT one.example:443 HTTP/1.1", "CONNECT three.example:443 HTTP/1.1"], ["CONNECT two.example:443 HTTP/1.1"]]);
  } finally {
    normal.cerrar();
    apurada.cerrar();
    rmSync(dir, { recursive: true });
  }
});
