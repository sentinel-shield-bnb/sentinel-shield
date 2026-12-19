// The copilot against fake NEAR AI and NRAS servers: they sign and attest like the real ones, with a
// "TEE" key generated here. It checks that only an answer signed by the attested key, over our exact
// request and response and with our nonce, counts as verified.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Wallet } from "ethers";
import { Copiloto, aplicarPropuesta, analizar, leerInforme, mostrar } from "../src/copiloto.mjs";

const BASE = "https://ia.prueba";
const NRAS = "https://nras.prueba";
const MODELO = "z-ai/glm-5.3-flash";
const MERCADO = "0x" + "0f".repeat(32);
const PRESTATARIO = "0xFcC4343f766Af57a157BCe775631eaC1736a3b38";
const sha = (t) => createHash("sha256").update(t).digest("hex");
const jwt = (c) => `eyJhbGciOiJFUzM4NCJ9.${Buffer.from(JSON.stringify(c)).toString("base64url")}.firma`;

/** Cita TDX de mentira: solo importa su report_data, en el sitio de una cita v4 (byte 568). */
function cita(direccion, nonce) {
  const b = Buffer.alloc(1024);
  Buffer.from(direccion.slice(2), "hex").copy(b, 568);
  Buffer.from(nonce, "hex").copy(b, 600);
  return b.toString("hex");
}
const tdxFalso = async (hex) => ({ estado: "UpToDate", reportData: Buffer.from(hex, "hex").subarray(568, 632) });

function nearFalso(o = {}) {
  const tee = Wallet.createRandom();
  const otra = Wallet.createRandom();
  const s = { tee, peticiones: [], firmas: 0, informe: o.informe ?? { risk: "medium", summary: "Moderate risk this weekend.", explanation: ["The LTV is at 47.5 %.", "A 20 % drop would take it to 59 %."], proposal: { drop: 15, trigger: 6, target: 12 }, reason: "More room for Monday's gap.", answer: "" } };
  s.fetch = async (url, op = {}) => {
    const u = new URL(url);
    const responder = (status, cuerpo) => ({ status, text: async () => (typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo)) });
    if (u.origin === BASE && u.pathname === "/v1/chat/completions") {
      assert.equal(op.headers["x-no-aliasing"], "true");
      assert.match(op.headers.authorization, /^Bearer clave-ia$/);
      s.peticiones.push(op.body);
      if (o.sinEsquema && JSON.parse(op.body).response_format.type === "json_schema") return responder(400, { error: { message: "response_format json_schema is not supported" } });
      s.cuerpo = op.body;
      s.texto = JSON.stringify({ id: "chatcmpl-1", object: "chat.completion", model: MODELO, choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(s.informe) } }], usage: { prompt_tokens: 900, completion_tokens: 200 } });
      return responder(200, s.texto);
    }
    if (u.origin === BASE && u.pathname === "/v1/signature/chatcmpl-1") {
      if (s.firmas++ === 0) return responder(404, { error: "aun no" });
      const texto = `${MODELO}:${sha(s.cuerpo)}:${sha(o.respuestaAlterada ? s.texto + " " : s.texto)}`;
      const quien = o.firmaOtra ? otra : tee;
      return responder(200, { text: texto, signature: quien.signMessageSync(texto), signing_address: tee.address, signing_algo: "ecdsa", signature_kind: "provider_tee" });
    }
    if (u.origin === BASE && u.pathname === "/v1/attestation/report") {
      const nonce = u.searchParams.get("nonce");
      assert.match(nonce, /^[0-9a-f]{64}$/);
      const enCita = o.citaOtraClave ? otra.address : tee.address;
      return responder(200, { model_attestations: [{ signing_address: tee.address, signing_algo: "ecdsa", intel_quote: cita(enCita, nonce), nvidia_payload: JSON.stringify({ nonce, arch: "HOPPER", evidence_list: [] }) }] });
    }
    if (u.origin === NRAS && u.pathname === "/v3/attest/gpu") {
      const { nonce } = JSON.parse(op.body);
      const eat = o.nonceGpuMalo ? "00".repeat(32) : nonce;
      return responder(200, [["JWT", jwt({ "x-nvidia-overall-att-result": true, eat_nonce: eat })], { "GPU-0": jwt({ measres: "success", secboot: true, dbgstat: "disabled", hwmodel: "GH100 A01 GSP BROM", eat_nonce: eat }) }]);
    }
    return responder(404, { error: url });
  };
  s.copiloto = new Copiloto({ clave: "clave-ia", base: BASE, nras: NRAS, modelo: MODELO, fetch: s.fetch, verificarTdx: tdxFalso, esperaFirmaMs: 1 });
  return s;
}

function agenteFalso() {
  const llamadas = [];
  return {
    llamadas,
    // LTV 47.5 % today, LLTV 75 %; trigger and target in points below the LLTV
    plan: async ({ caida = 0, disparo = 5, objetivo = 10 }) => {
      llamadas.push({ caida, disparo, objetivo });
      const ltv = 47.5 / (1 - caida / 100);
      const decision = ltv > 75 - disparo ? "defender" : "vigilar";
      return {
        bloque: 1, prestado: { token: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", simbolo: "USDC" }, colateral: { simbolo: "NVDAB", cantidad: "0.293" },
        deuda: "19", precio: 136.5, precio_previsto: 136.5 * (1 - caida / 100), accion_abierta: false, ltv_pct: 47.5, ltv_previsto_pct: Number(ltv.toFixed(2)),
        lltv_pct: 75, disparo_pct: 75 - disparo, objetivo_pct: 75 - objetivo, incentivo_pct: 6.5, decision, repago: decision === "defender" ? "3.1" : "0",
      };
    },
    saldo: async ({ callado }) => (assert.equal(callado, true), { usdt: "0.49", usdc: "4" }),
    historial: async () => ({
      huecos: [{ simbolo: "NVDAB", horas: 65.5, salto_pct: -3.21 }, { simbolo: "TSLAB", horas: 65.5, salto_pct: 5 }],
      fuera: [
        { simbolo: "NVDAB", horas: 65.5, terminado: true, caida_max_pct: -2.456, subida_max_pct: 3.104, apertura_pct: 1.5 },
        { simbolo: "NVDAB", horas: 17.5, terminado: false, caida_max_pct: -0.5, subida_max_pct: 0, apertura_pct: null },
        { simbolo: "TSLAB", horas: 65.5, terminado: true, caida_max_pct: -9, subida_max_pct: 0, apertura_pct: -4 },
      ],
      bolsaAbierta: false,
    }),
  };
}

const defensaFalsa = (prestamo = { mercado: MERCADO, prestatario: PRESTATARIO, dueno: PRESTATARIO, estado: "armado", caida: 10, disparo: 5, objetivo: 10, vault: "0x" + "ab".repeat(20) }) => {
  const d = { protegidos: [], buscar: () => prestamo, proteger: async (x) => (d.protegidos.push(x), x) };
  return d;
};

async function analisis(o = {}) {
  const n = nearFalso(o);
  const datos = mkdtempSync(join(tmpdir(), "shield-copiloto-"));
  const agente = agenteFalso();
  const defensa = defensaFalsa();
  const a = await analizar({ agente, defensa, copiloto: n.copiloto, mercado: MERCADO, prestatario: PRESTATARIO, pregunta: o.pregunta ?? "", idioma: o.idioma, datos, ahora: () => Date.parse("2026-12-18T15:00:00Z") });
  return { ...n, a, agente, defensa, datos };
}

test("an answer signed by the attested key, with our nonce, is verified", async () => {
  const { a, peticiones, agente } = await analisis({ pregunta: "will I make it through the weekend?" });
  assert.equal(a.verificacion.ok, true);
  assert.equal(a.verificacion.firma.tipo, "provider_tee");
  assert.deepEqual([a.verificacion.firma.peticion_ok, a.verificacion.firma.respuesta_ok, a.verificacion.firma.modelo_ok], [true, true, true]);
  assert.deepEqual([a.verificacion.tdx.estado, a.verificacion.tdx.liga_clave, a.verificacion.tdx.liga_nonce], ["UpToDate", true, true]);
  assert.equal(a.verificacion.gpu.ok, true);
  assert.deepEqual(a.verificacion.gpu.gpus.map((g) => g.modelo), ["GH100 A01 GSP BROM"]);
  // the proposal, and its numbers computed by the watcher with the proposed rules, not by the AI
  assert.deepEqual(a.informe.propuesta, { caida: 15, disparo: 6, objetivo: 12 });
  assert.deepEqual(agente.llamadas.at(-1), { caida: 15, disparo: 6, objetivo: 12 });
  assert.equal(a.cuentas.ltv_previsto_pct, 55.88);
  assert.equal(a.cuentas.repago, "0");
  assert.equal(a.cuentas.cubre, true);
  // only numbers go to NEAR AI: no addresses, no market, no vault; but the reserve and the gaps do
  const enviado = peticiones[0];
  for (const secreto of [PRESTATARIO, PRESTATARIO.toLowerCase(), MERCADO, "ab".repeat(20)]) assert.ok(!enviado.includes(secreto), `does not send ${secreto}`);
  const mensajes = JSON.parse(enviado).messages;
  assert.ok(mensajes[0].content.startsWith("You are Shield's risk copilot") && !mensajes[0].content.includes("Spanish"), "English by default");
  const hechos = JSON.parse(mensajes[1].content);
  assert.equal(hechos.question, "will I make it through the weekend?");
  assert.deepEqual(hechos.facts.confidential_reserve, { usdt: "0.49", usdc: "4" });
  assert.deepEqual(hechos.facts.measured_reopening_gaps, [{ hours_closed: 65.5, gap_pct: -3.21 }], "only its own stock's gaps");
  assert.deepEqual(hechos.facts.measured_off_hours_moves, [
    { hours: 65.5, finished: true, deepest_drop_pct: -2.46, highest_rise_pct: 3.1, close_to_open_pct: 1.5 },
    { hours: 17.5, finished: false, deepest_drop_pct: -0.5, highest_rise_pct: 0, close_to_open_pct: null },
  ], "only its own stock's off-hours moves");
  assert.equal(hechos.facts.loan.wall_street_open, false);
  assert.match(mensajes[0].content, /around the clock/);
  assert.equal(hechos.facts.scenarios.length, 5);
  assert.deepEqual(hechos.facts.scenarios.map((e) => e.decision), ["watch", "watch", "watch", "watch", "watch"], "decisions in English");
  assert.equal(JSON.parse(enviado).response_format.json_schema.strict, true);
  // the evidence stays on the server, readable only by the shield user
  assert.equal(statSync(a.evidencia).mode & 0o777, 0o600);
  const ev = JSON.parse(readFileSync(a.evidencia, "utf8"));
  assert.equal(ev.peticion, enviado);
  assert.equal(ev.verificacion.ok, true);
  const salida = [];
  mostrar((...l) => salida.push(...l), a);
  assert.ok(salida.some((l) => l.includes("Verified answer")));
  assert.ok(salida.some((l) => l.startsWith("Shield's numbers, not the AI's")));
});

test("if another key signs, the answer changes or the nonces are not ours, it is not verified", async () => {
  let { a } = await analisis({ firmaOtra: true });
  assert.equal(a.verificacion.firma.ok, false);
  assert.equal(a.verificacion.ok, false);
  ({ a } = await analisis({ respuestaAlterada: true }));
  assert.equal(a.verificacion.firma.respuesta_ok, false);
  assert.equal(a.verificacion.ok, false);
  ({ a } = await analisis({ nonceGpuMalo: true }));
  assert.equal(a.verificacion.gpu.eat_nonce_ok, false);
  assert.equal(a.verificacion.ok, false);
  ({ a } = await analisis({ citaOtraClave: true }));
  assert.equal(a.verificacion.tdx.liga_clave, false);
  assert.equal(a.verificacion.ok, false);
  const salida = [];
  mostrar((...l) => salida.push(...l), a);
  assert.ok(salida.some((l) => l.includes("NOT VERIFIED")));
});

test("apply: only a verified proposal, and the owner signs it with a new vault", async () => {
  const decir = () => {};
  let { a, defensa } = await analisis({ firmaOtra: true });
  await assert.rejects(aplicarPropuesta({ analisis: a, defensa, decir }), /could not be verified/);
  assert.equal(defensa.protegidos.length, 0);
  ({ a, defensa } = await analisis({ informe: { risk: "high", summary: "x", explanation: [], proposal: { drop: 15, trigger: 20, target: 10 }, reason: "", answer: "" } }));
  assert.match(a.informe.fuera, /outside Shield's limits/);
  await assert.rejects(aplicarPropuesta({ analisis: a, defensa, decir }), /no valid proposal/);
  ({ a, defensa } = await analisis());
  await aplicarPropuesta({ analisis: a, defensa, decir });
  assert.deepEqual(defensa.protegidos, [{ mercado: MERCADO, prestatario: PRESTATARIO, dueno: PRESTATARIO, caida: 15, disparo: 6, objetivo: 12 }]);
});

test("if the model does not support the strict schema, it asks for plain JSON and still verifies", async () => {
  const { a, peticiones } = await analisis({ sinEsquema: true });
  assert.equal(peticiones.length, 2);
  assert.equal(JSON.parse(peticiones[1]).response_format.type, "json_object");
  assert.equal(a.verificacion.ok, true, "the signature covers the request actually sent");
});

test("reading the report: strict JSON, Shield's limits and rounding to half a point", () => {
  assert.throws(() => leerInforme("hola"), /did not return JSON/);
  assert.throws(() => leerInforme('{"risk":"huge","summary":"x"}'), /requested format/);
  const i = leerInforme('```json\n{"risk":"low","summary":"ok","explanation":["a"],"proposal":{"drop":12.3,"trigger":4.8,"target":9.6},"reason":"m","answer":""}\n```');
  assert.deepEqual(i.propuesta, { caida: 12.5, disparo: 5, objetivo: 9.5 });
  assert.equal(leerInforme('{"risk":"low","summary":"ok","explanation":[],"proposal":{"drop":80,"trigger":5,"target":10},"reason":"","answer":""}').propuesta, null);
});

test("in Spanish with --lang es: same facts and keys, Spanish text", async () => {
  const { peticiones } = await analisis({ idioma: "es" });
  const mensajes = JSON.parse(peticiones[0]).messages;
  assert.ok(mensajes[0].content.endsWith("Write every text value in Spanish."));
  assert.ok(JSON.parse(mensajes[1].content).facts.confidential_reserve);
  await assert.rejects(analisis({ idioma: "fr" }), /language/);
});

test("checking the TEE without asking anything", async () => {
  const n = nearFalso();
  const t = await n.copiloto.comprobarTee();
  assert.equal(t.claves.length, 1);
  assert.equal(t.claves[0].clave, n.tee.address);
  assert.equal(t.claves[0].tdx.ok && t.claves[0].gpu.ok, true);
});
