// Shield's risk copilot, on NEAR AI Cloud private inference.
//
// What it does: gathers a loan's facts with code (the watcher's plan at several price drops, the
// recorded reopening gaps, the confidential reserve and the current rules) and asks a model running
// inside a TEE (Intel TDX with NVIDIA GPUs) to rate the risk and propose rules. Shield's code does the
// math: the AI explains and proposes, the owner signs, the policy rules. The copilot never touches
// money or keys.
//
// What it checks on every answer, as NEAR AI's own verifier (nearai-cloud-verifier) does:
//   1. NEAR AI signs (ECDSA) the SHA-256 of our exact request and of the response, byte for byte.
//   2. The signing key is attested right now, with a nonce of ours:
//      - Intel TDX: the quote is signed by Intel (dcap-qvl, from Phala, with Intel's collateral) and its
//        report_data holds that key and our nonce, so the key lives inside that TEE.
//      - NVIDIA GPU: NVIDIA's NRAS service accepts the evidence, with our nonce.
// If anything does not match, the answer is marked unverified and its proposal cannot be applied.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { verifyMessage } from "ethers";
import { Aviso } from "./agente.mjs";
import { MODELO_COPILOTO, NEAR_AI_URL, NRAS_URL } from "./config.mjs";

const sha256 = (t) => createHash("sha256").update(t).digest("hex");
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** An Intel TDX quote verified with dcap-qvl: TCB status and report_data (64 bytes). Intel signs its
 * certificates, so Phala's copy of them serves when Intel does not answer. */
export async function tdxConDcap(citaHex, dcap = createRequire(import.meta.url)("@phala/dcap-qvl")) {
  const cita = Buffer.from(citaHex, "hex");
  const r = await dcap.getCollateralAndVerify(cita, dcap.INTEL_PCS_URL).catch(() => dcap.getCollateralAndVerify(cita, dcap.PHALA_PCCS_URL));
  // TDX 1.0 or 1.5 (1.5 carries the 1.0 report inside)
  const td = r.report.asTd10() ?? r.report.asTd15()?.base ?? r.report.asTd15Ex?.()?.base ?? null;
  if (!td) throw new Error("the quote is not an Intel TDX quote");
  return { estado: r.status, reportData: Buffer.from(td.reportData) };
}

/** What the model returns: strict JSON. */
export const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: ["risk", "summary", "explanation", "proposal", "reason", "answer"],
  properties: {
    risk: { type: "string", enum: ["low", "medium", "high"] },
    summary: { type: "string" },
    explanation: { type: "array", items: { type: "string" } },
    proposal: {
      type: "object",
      additionalProperties: false,
      required: ["drop", "trigger", "target"],
      properties: { drop: { type: "number" }, trigger: { type: "number" }, target: { type: "number" } },
    },
    reason: { type: "string" },
    answer: { type: "string" },
  },
};

export const SISTEMA = `You are Shield's risk copilot. Shield defends Lista Lending loans (BNB Chain) that use tokenized stocks (bStocks) as collateral. Lista prices bStocks around the clock, also while the New York market is closed (nights, weekends and holidays): then the price comes from thin off-hours trading and can move sharply before the next open, and a loan can be liquidated at that price. Lista can also switch a stock off, which blocks liquidations, borrowing and collateral withdrawals, but not repayments. Shield repays part of the debt from a confidential reserve before the loan can be liquidated.
Shield's rules are measured in points below the market's LLTV: "trigger": if the forecast LTV goes above LLTV minus trigger, Shield repays; "target": it repays until the LTV is back at LLTV minus target; "drop": the price drop, in %, assumed while the New York market is closed or the stock is switched off.
You receive facts computed by Shield's code: the loan, whether the New York market is open, drop scenarios with the repayment each would need, the available confidential reserve, the price moves measured while the New York market was closed (the deepest drop below the closing price, and the move from the close to the next open) and the price gaps measured when Lista reopened a switched-off stock. Do not recompute or invent numbers: use those.
Answer clearly and briefly for the loan's owner. Rate the risk (low, medium or high), explain why in 2 to 5 short sentences and propose rules: drop between 0 and 60, trigger between 1 and 30, target greater than the trigger and at most 45. Take into account whether the reserve covers the scenarios' repayments. If the owner asks something, answer it in "answer"; otherwise leave "answer" empty. Do not give investment advice or promise outcomes.
Return only a JSON object with these keys: "risk" ("low", "medium" or "high"), "summary" (text), "explanation" (list of texts), "proposal" (object with "drop", "trigger" and "target", numbers), "reason" (text) and "answer" (text).`;

/** Languages the copilot can answer in (the prompt and the keys stay in English). */
const IDIOMAS = { en: "", es: "\nWrite every text value in Spanish." };

const redondeo = (x) => Math.round(Number(x) * 2) / 2;

/** Reads and validates the model's answer. The proposal only counts inside Shield's limits.
 * Returns Spanish keys, the ones the rest of the code uses: riesgo, resumen, propuesta {caida, disparo, objetivo}... */
export function leerInforme(contenido) {
  const t = String(contenido ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let j;
  try {
    j = JSON.parse(t);
  } catch {
    throw new Error("the model did not return JSON");
  }
  if (!["low", "medium", "high"].includes(j.risk) || typeof j.summary !== "string") throw new Error("the model did not return the requested format");
  let propuesta = null;
  let fuera = null;
  const p = j.proposal ?? {};
  if ([p.drop, p.trigger, p.target].every((x) => Number.isFinite(Number(x)))) {
    const q = { caida: redondeo(p.drop), disparo: redondeo(p.trigger), objetivo: redondeo(p.target) };
    if (q.caida >= 0 && q.caida <= 60 && q.disparo >= 1 && q.disparo <= 30 && q.objetivo > q.disparo && q.objetivo <= 45) propuesta = q;
    else fuera = `proposal outside Shield's limits (drop ${q.caida}, trigger ${q.disparo}, target ${q.objetivo})`;
  }
  return {
    riesgo: j.risk,
    resumen: j.summary,
    explicacion: Array.isArray(j.explanation) ? j.explanation.map(String).slice(0, 6) : [],
    propuesta,
    fuera,
    motivo: String(j.reason ?? ""),
    respuesta: String(j.answer ?? ""),
  };
}

function claims(jwt) {
  const p = String(jwt ?? "").split(".")[1];
  if (!p) return {};
  try {
    return JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

export class Copiloto {
  /** @param {{clave: string, base?: string, nras?: string, modelo?: string, fetch?: typeof fetch, verificarTdx?: (cita: string) => Promise<{estado: string, reportData: Buffer}>, esperaFirmaMs?: number}} o */
  constructor(o) {
    this.clave = o.clave;
    this.base = o.base ?? NEAR_AI_URL;
    this.nras = o.nras ?? NRAS_URL;
    this.modelo = o.modelo ?? MODELO_COPILOTO;
    this.fetch = o.fetch ?? globalThis.fetch;
    this.verificarTdx = o.verificarTdx ?? tdxConDcap;
    this.esperaFirmaMs = o.esperaFirmaMs ?? 1500;
  }

  async pedir(url, { method = "GET", headers = {}, body } = {}) {
    const r = await this.fetch(url, { method, headers, body, signal: AbortSignal.timeout(90_000) });
    return { status: r.status, texto: await r.text() };
  }

  get autorizacion() {
    return { authorization: `Bearer ${this.clave}` };
  }

  /** Asks the model (no streaming, so the whole answer is signed). Keeps the exact bytes. */
  async preguntar(mensajes) {
    // JSON output with a strict schema; if the model does not support it, JSON mode (the schema is in the prompt)
    for (const formato of [{ type: "json_schema", json_schema: { name: "informe_de_riesgo", strict: true, schema: ESQUEMA } }, { type: "json_object" }]) {
      // plenty of room: the model reasons before answering and that counts too
      const cuerpo = JSON.stringify({ model: this.modelo, messages: mensajes, stream: false, temperature: 0.2, max_tokens: 4000, response_format: formato });
      // x-no-aliasing: the exact model, so the model's TEE signs and not the gateway
      const r = await this.pedir(`${this.base}/v1/chat/completions`, { method: "POST", headers: { ...this.autorizacion, "content-type": "application/json", "x-no-aliasing": "true" }, body: cuerpo });
      if ((r.status === 400 || r.status === 422) && formato.type === "json_schema" && /response_format|json_schema|schema/i.test(r.texto)) continue;
      if (r.status !== 200) throw new Error(`NEAR AI answered ${r.status}: ${r.texto.slice(0, 300)}`);
      const j = JSON.parse(r.texto);
      return { id: j.id, cuerpo, texto: r.texto, contenido: j.choices?.[0]?.message?.content ?? "", uso: j.usage ?? null };
    }
    throw new Error("NEAR AI accepts no JSON format for this model");
  }

  /** The signature of an answer. It may take a few seconds to be available. */
  async firma(id) {
    for (let i = 0; i < 12; i++) {
      const r = await this.pedir(`${this.base}/v1/signature/${encodeURIComponent(id)}?model=${encodeURIComponent(this.modelo)}&signing_algo=ecdsa`, { headers: this.autorizacion });
      if (r.status === 404) {
        await dormir(this.esperaFirmaMs);
        continue;
      }
      if (r.status !== 200) throw new Error(`NEAR AI gives no signature (${r.status})`);
      const j = JSON.parse(r.texto);
      if (j.error_code || !j.signature || !j.text) throw new Error(`signature not available: ${j.message ?? j.error_code ?? "no detail"}`);
      return j;
    }
    throw new Error("NEAR AI did not give the answer's signature in time");
  }

  /** The model's attestation now, with a nonce of ours; given an address, that key's attestation. */
  async atestacion(direccion) {
    const nonce = randomBytes(32).toString("hex");
    let url = `${this.base}/v1/attestation/report?model=${encodeURIComponent(this.modelo)}&nonce=${nonce}&signing_algo=ecdsa`;
    if (direccion) url += `&signing_address=${encodeURIComponent(direccion)}`;
    const r = await this.pedir(url, { headers: this.autorizacion });
    if (r.status !== 200) throw new Error(`NEAR AI gives no attestation (${r.status})`);
    const j = JSON.parse(r.texto);
    const lista = j.model_attestations ?? (j.signing_address ? [j] : []);
    return { nonce, lista };
  }

  /** Intel TDX: a quote signed by Intel whose report_data = key (padded to 32 bytes) + our nonce. */
  async comprobarTdx(a, nonce) {
    if (!a.intel_quote) return { ok: false, motivo: "no Intel TDX quote" };
    let t;
    try {
      t = await this.verificarTdx(a.intel_quote);
    } catch (e) {
      return { ok: false, motivo: `the quote does not verify: ${e.message}` };
    }
    const clave = Buffer.from(String(a.signing_address).replace(/^0x/i, ""), "hex");
    const esperada = Buffer.concat([clave, Buffer.alloc(32 - clave.length)]);
    const rd = Buffer.from(t.reportData);
    const ligaClave = rd.subarray(0, 32).equals(esperada);
    const ligaNonce = rd.subarray(32, 64).equals(Buffer.from(nonce, "hex"));
    const estadoOk = t.estado !== "Revoked";
    return { ok: estadoOk && ligaClave && ligaNonce, estado: t.estado, liga_clave: ligaClave, liga_nonce: ligaNonce, cita: a.intel_quote };
  }

  /** NVIDIA GPU: NRAS validates the evidence and its JWT carries our nonce. */
  async comprobarGpu(a, nonce) {
    if (!a.nvidia_payload) return { ok: false, motivo: "no GPU evidence" };
    let carga;
    try {
      carga = JSON.parse(a.nvidia_payload);
    } catch {
      return { ok: false, motivo: "unreadable GPU evidence" };
    }
    const nonceOk = String(carga.nonce ?? "").toLowerCase() === nonce;
    const r = await this.pedir(`${this.nras}/v3/attest/gpu`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(carga) });
    if (r.status !== 200) return { ok: false, nonce_ok: nonceOk, motivo: `NRAS answered ${r.status}` };
    let cuerpo;
    try {
      cuerpo = JSON.parse(r.texto);
    } catch {
      return { ok: false, nonce_ok: nonceOk, motivo: "unreadable NRAS answer" };
    }
    const jwt = cuerpo?.[0]?.[1];
    const c = claims(jwt);
    const veredicto = c["x-nvidia-overall-att-result"] === true;
    const eatOk = String(c.eat_nonce ?? "").toLowerCase() === nonce;
    const gpus = Object.entries(cuerpo?.[1] ?? {}).map(([id, t]) => {
      const g = claims(t);
      return { id, modelo: g.hwmodel ?? null, ok: g.measres === "success" && g.secboot === true && g.dbgstat === "disabled" };
    });
    const gpusOk = gpus.length > 0 && gpus.every((g) => g.ok);
    return { ok: nonceOk && veredicto && eatOk && gpusOk, nonce_ok: nonceOk, veredicto, eat_nonce_ok: eatOk, gpus, jwt, jwts_gpu: cuerpo?.[1] ?? {} };
  }

  /** Checks an answer: its signature and, with a nonce of ours, the TEE of the key that signed it. */
  async verificar(r, f) {
    const partes = String(f.text).split(":");
    const [peticion, respuesta] = partes.length === 3 ? partes.slice(1) : partes;
    const tipo = f.signature_kind ?? (partes.length === 3 ? "provider_tee" : "gateway");
    let firmante = null;
    try {
      firmante = verifyMessage(f.text, f.signature);
    } catch {}
    const firma = {
      tipo,
      firmante,
      ok: Boolean(firmante) && firmante.toLowerCase() === String(f.signing_address).toLowerCase(),
      modelo_ok: partes.length !== 3 || partes[0] === this.modelo,
      peticion_ok: peticion === sha256(r.cuerpo),
      respuesta_ok: respuesta === sha256(r.texto),
    };
    let tdx = { ok: false, motivo: "no attestation" };
    let gpu = { ok: false, motivo: "no attestation" };
    let nonce = null;
    if (firma.ok) {
      const at = await this.atestacion(firmante);
      nonce = at.nonce;
      const a = at.lista.find((x) => String(x.signing_address).toLowerCase() === firmante.toLowerCase());
      if (a) {
        tdx = await this.comprobarTdx(a, nonce);
        gpu = await this.comprobarGpu(a, nonce);
      } else {
        tdx = gpu = { ok: false, motivo: "NEAR AI does not attest the key that signed" };
      }
    }
    const ok = firma.ok && firma.modelo_ok && firma.peticion_ok && firma.respuesta_ok && tipo === "provider_tee" && tdx.ok && gpu.ok;
    return { ok, modelo: this.modelo, nonce, firma, tdx, gpu, texto_firmado: f.text, firma_hex: f.signature };
  }

  /** The model's TEE now, without asking anything: each attested key, with a nonce of ours. */
  async comprobarTee() {
    const at = await this.atestacion();
    const salida = [];
    // the API may repeat a key; each one is checked once
    const vistas = new Set();
    const unicas = at.lista.filter((a) => !vistas.has(String(a.signing_address).toLowerCase()) && vistas.add(String(a.signing_address).toLowerCase()));
    for (const a of unicas.slice(0, 4)) {
      salida.push({ clave: a.signing_address, tdx: await this.comprobarTdx(a, at.nonce), gpu: await this.comprobarGpu(a, at.nonce) });
    }
    return { nonce: at.nonce, modelo: this.modelo, claves: salida };
  }
}

function guardar(ruta, valor) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${ruta}.tmp`, ruta);
}

// the watcher's decisions, in English for the model
const DECISIONES = { defender: "defend", vigilar: "watch", sin_deuda: "no_debt", sin_precio: "no_price", con_broker: "has_broker" };

/**
 * Analyzes a loan: facts from code, the model's report from inside its TEE, verification, and the
 * proposal's numbers computed again by the watcher. It neither pays nor signs anything.
 */
export async function analizar({ agente, defensa, copiloto, mercado, prestatario, pregunta = "", idioma = "en", datos, ahora = Date.now }) {
  if (!(idioma in IDIOMAS)) throw new Aviso(`language: ${Object.keys(IDIOMAS).join(" or ")}`);
  const x = defensa.buscar(mercado, prestatario);
  const reglas = x ? { caida: x.caida, disparo: x.disparo, objetivo: x.objetivo } : { caida: 10, disparo: 5, objetivo: 10 };
  const plan = (caida, r = reglas) => agente.plan({ mercado, prestatario, caida, disparo: r.disparo, objetivo: r.objetivo, callado: true });
  const base = await plan(0);
  const escenarios = [];
  for (const c of [5, 10, 15, 20, 30]) {
    const p = await plan(c);
    escenarios.push({ drop_pct: c, forecast_price: p.precio_previsto ?? null, forecast_ltv_pct: p.ltv_previsto_pct, decision: DECISIONES[p.decision] ?? p.decision, repay_needed: p.decision === "defender" ? p.repago : "0" });
  }
  const reserva = await agente.saldo({ callado: true });
  const simboloColateral = base.colateral.simbolo;
  const medido = await agente.historial();
  const huecos = medido.huecos.filter((h) => h.simbolo === simboloColateral);
  const fuera = medido.fuera.filter((h) => h.simbolo === simboloColateral);
  // only what is needed: no addresses, no market id, no vault
  const hechos = {
    now_utc: new Date(ahora()).toISOString(),
    loan: {
      pair: `${simboloColateral}/${base.prestado.simbolo}`,
      debt: base.deuda,
      collateral: base.colateral.cantidad ?? null,
      stock_price_usd: base.precio ?? null,
      stock_open: base.accion_abierta,
      wall_street_open: medido.bolsaAbierta ?? (base.fuera_de_horario == null ? null : !base.fuera_de_horario),
      ltv_pct: base.ltv_pct,
      lltv_pct: base.lltv_pct,
      liquidation_incentive_pct: base.incentivo_pct ?? null,
    },
    current_rules: { drop: reglas.caida, trigger: reglas.disparo, target: reglas.objetivo, protected: Boolean(x && x.estado === "armado") },
    scenarios: escenarios,
    confidential_reserve: reserva,
    measured_off_hours_moves: fuera.map((h) => ({
      hours: Number(h.horas.toFixed(1)),
      finished: h.terminado,
      deepest_drop_pct: Number(h.caida_max_pct.toFixed(2)),
      highest_rise_pct: Number(h.subida_max_pct.toFixed(2)),
      close_to_open_pct: h.apertura_pct == null ? null : Number(h.apertura_pct.toFixed(2)),
    })),
    measured_reopening_gaps: huecos.map((h) => ({ hours_closed: Number(h.horas.toFixed(1)), gap_pct: Number(h.salto_pct.toFixed(2)) })),
  };
  const mensajes = [
    { role: "system", content: SISTEMA + IDIOMAS[idioma] },
    { role: "user", content: JSON.stringify({ facts: hechos, question: String(pregunta ?? "") }) },
  ];
  const r = await copiloto.preguntar(mensajes);
  const informe = leerInforme(r.contenido);
  const f = await copiloto.firma(r.id);
  const verificacion = await copiloto.verificar(r, f);
  // the proposal's numbers come from the watcher, not from the AI
  let cuentas = null;
  if (informe.propuesta) {
    const p = await plan(informe.propuesta.caida, informe.propuesta);
    const moneda = base.prestado.simbolo.toLowerCase();
    cuentas = {
      caida_pct: informe.propuesta.caida,
      ltv_previsto_pct: p.ltv_previsto_pct,
      disparo_pct: p.disparo_pct,
      objetivo_pct: p.objetivo_pct,
      decision: p.decision,
      repago: p.decision === "defender" ? p.repago : "0",
      moneda: base.prestado.simbolo,
      reserva: reserva[moneda] ?? null,
      cubre: reserva[moneda] == null ? null : Number(reserva[moneda]) >= Number(p.decision === "defender" ? p.repago : 0),
    };
  }
  mkdirSync(join(datos, "copiloto"), { recursive: true, mode: 0o700 });
  const ruta = join(datos, "copiloto", `${new Date(ahora()).toISOString().replace(/[:.]/g, "-")}.json`);
  guardar(ruta, {
    cuando: new Date(ahora()).toISOString(), modelo: copiloto.modelo, id: r.id, uso: r.uso,
    peticion: r.cuerpo, respuesta: r.texto, firma: f, verificacion: { ...verificacion, gpu: { ...verificacion.gpu } },
    informe, cuentas,
  });
  return { informe, verificacion, cuentas, hechos, evidencia: ruta, prestamo: x, reglas, mercado, prestatario };
}

/** What is shown in the terminal. */
export function mostrar(decir, a) {
  const { informe: i, verificacion: v, cuentas: c } = a;
  const bien = (x) => (x ? "[ok]  " : "[FAIL]");
  decir(
    `Risk copilot · ${v.modelo} in a NEAR AI TEE`,
    `Risk: ${i.riesgo.toUpperCase()}`,
    `${i.resumen}`,
    ...i.explicacion.map((l) => `  · ${l}`),
  );
  if (i.respuesta) decir("", `Answer to your question: ${i.respuesta}`);
  if (i.propuesta) {
    decir("", `Proposal: forecast drop ${i.propuesta.caida} % · trigger LLTV-${i.propuesta.disparo} · target LLTV-${i.propuesta.objetivo} (now: ${a.reglas.caida} % · LLTV-${a.reglas.disparo} · LLTV-${a.reglas.objetivo})`, `  ${i.motivo}`);
    if (c && c.ltv_previsto_pct == null) {
      decir("Shield's numbers, not the AI's: no debt in that market, nothing to repay.");
    } else if (c) {
      const reserva = c.reserva == null ? "" : ` · confidential reserve ${c.reserva} ${c.moneda}: ${c.cubre ? "covers it" : "does NOT cover it"}`;
      decir(`Shield's numbers, not the AI's: with a ${c.caida_pct} % drop the LTV would go to ${c.ltv_previsto_pct} % (trigger ${c.disparo_pct} %) and ${c.repago} ${c.moneda} would need repaying${reserva}`);
    }
  } else if (i.fuera) {
    decir("", `No proposal: ${i.fuera}.`);
  }
  decir(
    "",
    "Verification of the answer:",
    `  ${bien(v.firma.ok && v.firma.peticion_ok && v.firma.respuesta_ok)} NEAR AI signature (${v.firma.tipo}) over your exact request and response · key ${v.firma.firmante ?? "-"}`,
    `  ${bien(v.tdx.ok)} Intel TDX: ${v.tdx.estado ? `quote signed by Intel (${v.tdx.estado}); its report_data ${v.tdx.liga_clave ? "holds" : "does NOT hold"} that key and ${v.tdx.liga_nonce ? "our" : "NOT our"} nonce` : v.tdx.motivo}`,
    `  ${bien(v.gpu.ok)} NVIDIA GPU: ${v.gpu.gpus ? `NRAS ${v.gpu.veredicto ? "accepts it" : "does NOT accept it"} with ${v.gpu.eat_nonce_ok && v.gpu.nonce_ok ? "our nonce" : "ANOTHER nonce"} (${v.gpu.gpus.map((g) => g.modelo ?? g.id).join(", ")})` : v.gpu.motivo}`,
    v.ok ? "  Verified answer: the model produced it inside a TEE attested right now." : "  NOT VERIFIED: do not trust this answer; it cannot be applied.",
    `Evidence: ${a.evidencia}`,
  );
}

/** Applies a verified proposal: seals a new vault with those rules and the owner signs with the passkey.
 * The AI proposes, the owner signs, the policy rules. */
export async function aplicarPropuesta({ analisis: a, defensa, dueno, decir }) {
  if (!a.verificacion.ok) throw new Aviso("the answer could not be verified: nothing is applied");
  const p = a.informe.propuesta;
  if (!p) throw new Aviso("the copilot made no valid proposal: nothing is applied");
  if (p.caida === a.reglas.caida && p.disparo === a.reglas.disparo && p.objetivo === a.reglas.objetivo && a.prestamo?.estado === "armado") {
    decir("The proposal already matches your rules: nothing to change.");
    return null;
  }
  decir("", "Applying the proposal: a new invisible vault with those rules. The AI proposes, you sign, the policy rules.");
  return defensa.proteger({ mercado: a.mercado, prestatario: a.prestamo?.prestatario ?? a.prestatario, dueno: a.prestamo?.dueno ?? dueno, caida: p.caida, disparo: p.disparo, objetivo: p.objetivo });
}
