// «door»: how what the agent asks for leaves its machine. It reads the door's book and tries things
// for itself, live: to get out without the door, to reach a host that is not on its list, and one
// real question to each destination, timed. «door report» writes it as Nym's Routing Report asks:
// every flow and its road, the address the Internet sees, what stops a bypass, and the latency.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import { Dstack } from "./tee.mjs";
import { API_URL, ENVIO_PRIVADO, LOG_URL, NEAR_AI_URL, ORIGEN, rutas } from "./config.mjs";
import { LECTURA_MS, describirError } from "./agente.mjs";
import { FLUJOS, NODOS_PUBLICOS, carpetaPuerta, libroPuerta, mediana, redPropia } from "./puerta.mjs";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const json = (cuerpo) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) });
const rpc = (method, params = []) => json({ jsonrpc: "2.0", id: 1, method, params });
// Lista's own market of the demo, read whole: it names no borrower
const MERCADO = "0x5c60e39a0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a";
const MOOLAH = "0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C";

/** One harmless question to each destination: public data, no key, nothing of the owner's loan. */
export const PREGUNTAS = {
  bnb: { que: "eth_call, a market on Lista", url: NODOS_PUBLICOS[0], init: rpc("eth_call", [{ to: MOOLAH, data: MERCADO }, "latest"]) },
  relay: { que: "eth_chainId", url: ENVIO_PRIVADO, init: rpc("eth_chainId") },
  near: { que: "GET /v1/network", url: new URL("/v1/network", API_URL).href },
  log: { que: "GET its first tile", url: new URL("tile/0/000", LOG_URL).href },
  swap: { que: "GET /v0/tokens", url: "https://1click.chaindefuser.com/v0/tokens" },
  price: { que: "metaAndAssetCtxs", url: "https://api.hyperliquid.xyz/info", init: json({ type: "metaAndAssetCtxs", dex: "xyz" }) },
  copilot: { que: "GET /v1/models", url: `${NEAR_AI_URL}/v1/models` },
  intel: { que: "GET Intel's root CRL", url: "https://pccs.phala.network/sgx/certification/v4/rootcacrl" },
  push: { que: "GET its front door", url: "https://web.push.apple.com/" },
  site: { que: "GET datos/shield.json", url: `${ORIGEN}/datos/shield.json` },
};

/**
 * Asks each destination `veces` + 1 times, one after another, as the agent does. The first one opens
 * the connection; the rest go through it. Any HTTP answer counts: what is timed is the road.
 */
export async function medirFlujos({ veces = 3, flujos = FLUJOS, preguntas = PREGUNTAS, fetch: pedir = fetch, al = () => {} } = {}) {
  const r = [];
  for (const f of flujos) {
    const p = preguntas[f.id], ms = [];
    let error = null;
    for (let i = 0; i <= veces && error === null; i++) {
      const t = performance.now();
      try {
        const x = await pedir(p.url, { ...p.init, signal: AbortSignal.timeout(60_000) });
        await x.arrayBuffer();
        ms.push(performance.now() - t);
      } catch (e) {
        error = describirError(e);
      }
    }
    const x = { flujo: f, que: p.que, host: new URL(p.url).host, primera: ms[0] ?? null, luego: mediana(ms.slice(1)), veces: Math.max(0, ms.length - 1), error };
    r.push(x);
    al(x);
  }
  return r;
}

/**
 * A whole read of a loan, as the defense does it every minute: among the borrowers of the cover list, by
 * far the heaviest thing that goes through the door. Which of them it asks for changes nothing in the
 * question, so it takes the first. null if there is no list yet.
 */
export async function medirLectura({ shield = rutas().shield, cubierta = rutas().cubierta, ejecutar = promisify(execFile), veces = 3 } = {}) {
  const lista = existsSync(cubierta) ? JSON.parse(readFileSync(cubierta, "utf8")).cuentas ?? [] : [];
  if (!lista.length) return null;
  const ms = [];
  let error = null;
  for (let i = 0; i < veces && error === null; i++) {
    const t = performance.now();
    try {
      await ejecutar(shield, ["position", "--market", lista[0][0], "--borrower", lista[0][1], "--json", "--cover", cubierta], { timeout: LECTURA_MS, maxBuffer: 1 << 20 });
      ms.push(performance.now() - t);
    } catch (e) {
      // the report is public: neither the command nor its answer may leave a borrower's address in it
      const dijo = String(e?.stderr ?? "").trim().split("\n").at(-1).replace(/0x[0-9a-f]{8,}/gi, "0x…").slice(0, 160);
      error = e?.killed ? `nothing within ${LECTURA_MS / 1000} s` : dijo || `the watcher ended with ${e?.code ?? "an error"}`;
    }
  }
  return { cuentas: lista.length, mercados: new Set(lista.map((x) => x[0])).size, ms, error };
}

/** A host that is not on the list: the door must refuse it. null if there is no door to ask. */
export async function noDejaPasar({ url = "https://not-on-the-list.example/", fetch: pedir = fetch } = {}) {
  try {
    await pedir(url, { signal: AbortSignal.timeout(30_000) });
    return { rechazada: false, dijo: "it answered" };
  } catch (e) {
    const dijo = describirError(e);
    return { rechazada: /not in puerta\/flujos\.json/.test(dijo), dijo };
  }
}

const seg = (ms) => (ms === null ? "-" : ms < 950 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const num = (n) => Number(n ?? 0).toLocaleString("en-US");
const perdido = (d) => `${((100 * (d.replies_lost ?? 0)) / Math.max(1, d.replies ?? 0)).toFixed(1)}%`;
const hora = (t) => new Date(t).toISOString().slice(0, 16).replace("T", " ");

/** The door now, for its owner: today by the minute, which the website never shows. */
export function textoPuerta(libro, red, { ahora = Date.now() } = {}) {
  if (!libro) return ["The door has written nothing yet: either it is not running or it has just started."];
  const vieja = ahora / 1000 - libro.written > 120;
  const hoy = libro.days?.[new Date(ahora).toISOString().slice(0, 10)];
  const l = [
    `The door: ${vieja ? `silent since ${hora(libro.written * 1000)} UTC` : libro.up ? "up, through the Nym mixnet" : "without a tunnel right now"}. ${libro.fallback ? "With the mixnet down for a minute, what saves a loan goes straight, and the rest waits." : "With the mixnet down, nothing leaves."}`,
    `  Last tunnel ready in ${seg(libro.setup_ms ?? null)} · ${hoy?.tunnels ?? 0} opened today · ${num(libro.past_exits?.length)} exits used and left`,
    ...(hoy?.round_trip_ms ? [`  There and back in ${seg(hoy.round_trip_ms)}, half of the time · ${perdido(hoy)} of what comes back gets lost and is asked for again`] : []),
    `  A network of its own: ${red.propia === false ? `none (the system says ${red.dijo})` : red.propia ? "YES: something could go round the mixnet" : `no answer (${red.dijo})`}`,
    libro.echo ? `  ${libro.echo.service}, asked by both roads at ${hora(libro.echo.t * 1000)} UTC: ${libro.echo.differs ? "two different addresses" : "THE SAME address, so that tunnel hid nothing"}` : "  The echo check has not run yet",
  ];
  if (hoy) {
    l.push("Connections today (UTC):");
    for (const f of FLUJOS) {
      const c = hoy.flows?.[f.id] ?? {};
      l.push(`  ${f.name}: ${num(c.mixnet)} through the mixnet, ${num(c.direct)} straight, ${num(c.failed)} failed${c.median_ms ? ` · ${seg(c.median_ms)} to connect, half of the time` : ""}`);
    }
    if (hoy.refused) l.push(`  Refused: ${num(hoy.refused)} to hosts that are not on the list`);
  }
  const directas = (libro.direct ?? []).slice(-10);
  if (directas.length) l.push("Straight, and why:", ...directas.map((x) => `  ${hora(x.t * 1000)} ${FLUJOS.find((f) => f.id === x.flow)?.name ?? x.flow}: ${x.why}`));
  return l;
}

/** The routing report, in Markdown. No address of this machine, no exit in use and nothing of a loan. */
export function informeRutas({ libro, red, fuera, medidas, lectura = null, donde, version, ahora = Date.now() }) {
  const conPuerta = Boolean(libro);
  const fila = (...c) => `| ${c.join(" | ")} |`;
  const directas = (id) => (libro?.direct ?? []).filter((x) => x.flow === id).length;
  const l = [`# Routing report: Shield's agent`, "", `${hora(ahora)} UTC. Shield ${version}, ${donde}. ${conPuerta ? `Tunnel ready in ${seg(libro.setup_ms ?? null)}.` : "No door here: this is the direct baseline."}`, ""];
  if (conPuerta) {
    l.push("## 1. Outbound flows", "", fila("Flow", "Where", "Road", "Reason, if it can leave by another"), fila("---", "---", "---", "---"));
    for (const f of FLUJOS) l.push(fila(f.name, f.hosts.join(", "), "mixnet", f.critical ? (libro.fallback ? `Straight only while the mixnet is down or too slow, because a loan would be lost; ${num(directas(f.id))} so far` : "Never") : "Never"));
    l.push(
      fila("Nym's directory and the entry gateway", "validator.nymtech.net, and a gateway that changes", "clearnet", "The tunnel itself: the client must reach the mixnet"),
      fila("The direct half of the echo check", "checkip.amazonaws.com, icanhazip.com or api.ipify.org, port 80", "clearnet", "Part 2 needs both roads to compare them"),
      "", "## 2. The address the Internet sees", "",
      libro.echo ? `${libro.echo.service}, asked by both roads on ${hora(libro.echo.t * 1000)} UTC: ${libro.echo.differs ? "PASS, it saw two different addresses" : "FAIL, it saw the same address"}. The door repeats it every half hour and leaves a tunnel that fails. ${num(libro.past_exits?.length)} exits used and left so far${libro.past_exits?.length ? `: ${libro.past_exits.slice(-6).map((x) => x.ip).join(", ")}` : ""}.` : "The echo check has not run yet.",
      "", "## 3. Bypass check", "", fila("Try", "Result"), fila("---", "---"),
      fila("The agent opens a connection by itself, to 1.1.1.1:443 and 9.9.9.9:443", red.propia === false ? `PASS, the system refuses: ${red.dijo}` : red.propia ? `FAIL: ${red.dijo}` : `no answer (${red.dijo})`),
      fila("The agent asks the door for a host that is not on the list", fuera.rechazada ? "PASS, the door refuses: HTTP 403" : `FAIL: ${fuera.dijo}`),
      "", "Mechanism: the agent has no network interface but its loopback (`network_mode: none`), so this is not a detector that could miss something: there is no other road, for TCP, UDP or DNS, for the agent or for any library or child process of its. Limits: the door has a network, and what keeps it to the mixnet is its own code (`puerta/src/gestor.rs`), measured with the image.",
      "", "## 4. Latency", "");
  }
  l.push(fila("Flow", "Question", conPuerta ? "First, with a new connection" : "First, direct", conPuerta ? "Later, median" : "Later, direct, median"), fila("---", "---", "---", "---"));
  for (const m of medidas) l.push(fila(m.flujo.name, `${m.que}, ${m.host}`, seg(m.primera), m.error ? `failed: ${m.error}` : `${seg(m.luego)} (${m.veces})`));
  if (lectura) l.push("", `A whole read of a loan, as the defense does it every minute, among ${num(lectura.cuentas)} borrowers of ${num(lectura.mercados)} markets: ${lectura.error ? `failed, ${lectura.error}` : `${seg(mediana(lectura.ms))}, half of the time (${lectura.ms.length})`}. It has ${LECTURA_MS / 1000} s to come back.`);
  return l.join("\n");
}

/** «door» and «door report». */
export async function ordenPuerta({ informe = false, decir, dir = carpetaPuerta(), medir = medirFlujos, mirarRed = redPropia, probar = noDejaPasar, leer = medirLectura }) {
  const libro = libroPuerta(dir);
  if (!dir && !informe) {
    decir("This agent has a network of its own and no door: what it asks for goes straight. In the enclave, everything leaves through the Nym mixnet.");
    return null;
  }
  const red = dir ? await mirarRed() : null;
  if (!informe) {
    for (const x of textoPuerta(libro, red)) decir(x);
    decir("«door report» asks every destination now and writes the routing report.");
    return null;
  }
  decir(dir ? "Asking every destination through the door, four times each. It takes a minute or two…" : "Asking every destination straight from here, for the baseline…");
  const fuera = dir ? await probar() : null;
  const medidas = await medir({ al: (m) => decir(`  ${m.flujo.name}: ${m.error ? `failed, ${m.error}` : `${seg(m.primera)}, then ${seg(m.luego)}`}`) });
  const lectura = await leer();
  if (lectura) decir(`  A whole read of a loan: ${lectura.error ? `failed, ${lectura.error}` : seg(mediana(lectura.ms))}`);
  const texto = informeRutas({ lectura, libro: dir ? (libroPuerta(dir) ?? { days: {}, direct: [], past_exits: [] }) : null, red, fuera, medidas, version: VERSION, donde: !process.env.SHIELD_ENCLAVE ? "on a server" : Dstack.disponible() ? "inside its enclave (Intel TDX, Phala Cloud)" : "the enclave's image, outside any enclave" });
  decir("");
  for (const x of texto.split("\n")) decir(x);
  return texto;
}
