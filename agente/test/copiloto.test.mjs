// El copiloto contra un NEAR AI y un NRAS de mentira: firman y atestan como los de verdad, con una
// clave del "TEE" generada aqui. Se comprueba que solo una respuesta firmada por la clave atestada,
// sobre nuestra peticion y respuesta exactas y con nuestro nonce, cuenta como verificada.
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
  const s = { tee, peticiones: [], firmas: 0, informe: o.informe ?? { riesgo: "medio", resumen: "Riesgo moderado este fin de semana.", explicacion: ["El LTV esta en el 47,5 %.", "Una caida del 20 % lo llevaria al 59 %."], propuesta: { caida: 15, disparo: 6, objetivo: 12 }, motivo: "Mas margen para el salto del lunes.", respuesta: "" } };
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
    // LTV del 47,5 % hoy, LLTV del 75 %; el disparo y el objetivo en puntos bajo el LLTV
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
    historial: async () => [{ simbolo: "NVDAB", horas: 65.5, salto_pct: -3.21 }, { simbolo: "TSLAB", horas: 65.5, salto_pct: 5 }],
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
  const a = await analizar({ agente, defensa, copiloto: n.copiloto, mercado: MERCADO, prestatario: PRESTATARIO, pregunta: o.pregunta ?? "", datos, ahora: () => Date.parse("2026-12-18T15:00:00Z") });
  return { ...n, a, agente, defensa, datos };
}

test("una respuesta firmada por la clave atestada, con nuestro nonce, queda verificada", async () => {
  const { a, peticiones, agente } = await analisis({ pregunta: "¿aguanto el fin de semana?" });
  assert.equal(a.verificacion.ok, true);
  assert.equal(a.verificacion.firma.tipo, "provider_tee");
  assert.deepEqual([a.verificacion.firma.peticion_ok, a.verificacion.firma.respuesta_ok, a.verificacion.firma.modelo_ok], [true, true, true]);
  assert.deepEqual([a.verificacion.tdx.estado, a.verificacion.tdx.liga_clave, a.verificacion.tdx.liga_nonce], ["UpToDate", true, true]);
  assert.equal(a.verificacion.gpu.ok, true);
  assert.deepEqual(a.verificacion.gpu.gpus.map((g) => g.modelo), ["GH100 A01 GSP BROM"]);
  // la propuesta, y sus cuentas hechas por el vigia con las reglas propuestas, no por la IA
  assert.deepEqual(a.informe.propuesta, { caida: 15, disparo: 6, objetivo: 12 });
  assert.deepEqual(agente.llamadas.at(-1), { caida: 15, disparo: 6, objetivo: 12 });
  assert.equal(a.cuentas.ltv_previsto_pct, 55.88);
  assert.equal(a.cuentas.repago, "0");
  assert.equal(a.cuentas.cubre, true);
  // a NEAR AI solo van cifras: ni direcciones, ni el mercado, ni la vault; si la reserva y los saltos
  const enviado = peticiones[0];
  for (const secreto of [PRESTATARIO, PRESTATARIO.toLowerCase(), MERCADO, "ab".repeat(20)]) assert.ok(!enviado.includes(secreto), `no envia ${secreto}`);
  const hechos = JSON.parse(JSON.parse(enviado).messages[1].content);
  assert.equal(hechos.pregunta, "¿aguanto el fin de semana?");
  assert.deepEqual(hechos.hechos.reserva_confidencial, { usdt: "0.49", usdc: "4" });
  assert.deepEqual(hechos.hechos.saltos_de_reapertura_medidos, [{ horas_cerrada: 65.5, salto_pct: -3.21 }], "solo los de su accion");
  assert.equal(hechos.hechos.escenarios.length, 5);
  assert.equal(JSON.parse(enviado).response_format.json_schema.strict, true);
  // la evidencia queda en el servidor, solo para el usuario shield
  assert.equal(statSync(a.evidencia).mode & 0o777, 0o600);
  const ev = JSON.parse(readFileSync(a.evidencia, "utf8"));
  assert.equal(ev.peticion, enviado);
  assert.equal(ev.verificacion.ok, true);
  const salida = [];
  mostrar((...l) => salida.push(...l), a);
  assert.ok(salida.some((l) => l.includes("Respuesta verificada")));
  assert.ok(salida.some((l) => l.startsWith("Cuentas de Shield, no de la IA")));
});

test("si firma otra clave, si la respuesta cambia o si los nonces no son los nuestros, no se verifica", async () => {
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
  assert.ok(salida.some((l) => l.includes("SIN VERIFICAR")));
});

test("aplicar: solo una propuesta verificada, y la firma el dueno con una vault nueva", async () => {
  const decir = () => {};
  let { a, defensa } = await analisis({ firmaOtra: true });
  await assert.rejects(aplicarPropuesta({ analisis: a, defensa, decir }), /no se ha podido verificar/);
  assert.equal(defensa.protegidos.length, 0);
  ({ a, defensa } = await analisis({ informe: { riesgo: "alto", resumen: "x", explicacion: [], propuesta: { caida: 15, disparo: 20, objetivo: 10 }, motivo: "", respuesta: "" } }));
  assert.match(a.informe.fuera, /fuera de los limites/);
  await assert.rejects(aplicarPropuesta({ analisis: a, defensa, decir }), /no ha hecho una propuesta valida/);
  ({ a, defensa } = await analisis());
  await aplicarPropuesta({ analisis: a, defensa, decir });
  assert.deepEqual(defensa.protegidos, [{ mercado: MERCADO, prestatario: PRESTATARIO, dueno: PRESTATARIO, caida: 15, disparo: 6, objetivo: 12 }]);
});

test("si el modelo no admite el esquema estricto, pide JSON a secas y sigue verificando", async () => {
  const { a, peticiones } = await analisis({ sinEsquema: true });
  assert.equal(peticiones.length, 2);
  assert.equal(JSON.parse(peticiones[1]).response_format.type, "json_object");
  assert.equal(a.verificacion.ok, true, "la firma cubre la peticion que de verdad se envio");
});

test("leer el informe: JSON estricto, limites de Shield y redondeo a medio punto", () => {
  assert.throws(() => leerInforme("hola"), /no ha devuelto JSON/);
  assert.throws(() => leerInforme('{"riesgo":"enorme","resumen":"x"}'), /formato pedido/);
  const i = leerInforme('```json\n{"riesgo":"bajo","resumen":"ok","explicacion":["a"],"propuesta":{"caida":12.3,"disparo":4.8,"objetivo":9.6},"motivo":"m","respuesta":""}\n```');
  assert.deepEqual(i.propuesta, { caida: 12.5, disparo: 5, objetivo: 9.5 });
  assert.equal(leerInforme('{"riesgo":"bajo","resumen":"ok","explicacion":[],"propuesta":{"caida":80,"disparo":5,"objetivo":10},"motivo":"","respuesta":""}').propuesta, null);
});

test("comprobar el TEE sin preguntar nada", async () => {
  const n = nearFalso();
  const t = await n.copiloto.comprobarTee();
  assert.equal(t.claves.length, 1);
  assert.equal(t.claves[0].clave, n.tee.address);
  assert.equal(t.claves[0].tdx.ok && t.claves[0].gpu.ok, true);
});
