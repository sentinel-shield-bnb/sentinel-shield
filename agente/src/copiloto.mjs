// El copiloto de riesgo de Shield, sobre la inferencia privada de NEAR AI Cloud.
//
// Que hace: reune con codigo los hechos de un prestamo (el plan del vigia a varias caidas del precio,
// los saltos de reapertura grabados, la reserva confidencial y las reglas actuales) y le pide a un
// modelo que corre dentro de un TEE (Intel TDX con GPU NVIDIA) que valore el riesgo y proponga reglas.
// Las cuentas las hace el codigo de Shield: la IA explica y propone, el dueno firma, la politica manda.
// El copiloto nunca toca dinero ni claves.
//
// Que comprueba de cada respuesta, como el verificador oficial de NEAR AI (nearai-cloud-verifier):
//   1. NEAR AI firma (ECDSA) sha256 de nuestra peticion y de la respuesta, byte a byte.
//   2. La clave que firma esta atestada ahora, con un nonce nuestro:
//      - Intel TDX: la cita va firmada por Intel (dcap-qvl, de Phala, con la coleccion de Intel) y su
//        report_data lleva esa clave y nuestro nonce, asi que la clave vive dentro de ese TEE.
//      - GPU NVIDIA: el servicio NRAS de NVIDIA da por buena la evidencia, con nuestro nonce.
// Si algo no cuadra, la respuesta se marca sin verificar y su propuesta no se puede aplicar.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { verifyMessage } from "ethers";
import { Aviso } from "./agente.mjs";
import { MODELO_COPILOTO, NEAR_AI_URL, NRAS_URL } from "./config.mjs";

const sha256 = (t) => createHash("sha256").update(t).digest("hex");
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Cita Intel TDX verificada con dcap-qvl: estado del TCB y report_data (64 bytes). */
export async function tdxConDcap(citaHex) {
  const { getCollateralAndVerify, INTEL_PCS_URL } = createRequire(import.meta.url)("@phala/dcap-qvl");
  const r = await getCollateralAndVerify(Buffer.from(citaHex, "hex"), INTEL_PCS_URL);
  // TDX 1.0 o 1.5 (la 1.5 lleva el informe de la 1.0 dentro)
  const td = r.report.asTd10() ?? r.report.asTd15()?.base ?? r.report.asTd15Ex?.()?.base ?? null;
  if (!td) throw new Error("la cita no es de Intel TDX");
  return { estado: r.status, reportData: Buffer.from(td.reportData) };
}

/** Lo que devuelve el modelo: JSON estricto. */
export const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: ["riesgo", "resumen", "explicacion", "propuesta", "motivo", "respuesta"],
  properties: {
    riesgo: { type: "string", enum: ["bajo", "medio", "alto"] },
    resumen: { type: "string" },
    explicacion: { type: "array", items: { type: "string" } },
    propuesta: {
      type: "object",
      additionalProperties: false,
      required: ["caida", "disparo", "objetivo"],
      properties: { caida: { type: "number" }, disparo: { type: "number" }, objetivo: { type: "number" } },
    },
    motivo: { type: "string" },
    respuesta: { type: "string" },
  },
};

export const SISTEMA = `Eres el copiloto de riesgo de Shield. Shield defiende prestamos de Lista Lending (BNB Chain) que tienen acciones tokenizadas (bStocks) como colateral. Mientras la accion esta cerrada (noches, fines de semana y festivos de Wall Street), Lista no deja liquidar, pedir prestado ni retirar colateral, pero si repagar; al reabrir, el precio puede saltar. Shield repaga parte de la deuda desde una reserva confidencial antes de que se pueda liquidar.
Las reglas de Shield se miden en puntos por debajo del LLTV del mercado: "disparo": si el LTV previsto pasa de LLTV menos disparo, se repaga; "objetivo": se repaga hasta dejar el LTV en LLTV menos objetivo; "caida": la bajada del precio, en %, que se supone mientras la accion esta cerrada.
Recibes hechos calculados por el codigo de Shield: el prestamo, escenarios de caida con el repago que haria falta en cada uno, la reserva confidencial disponible y los saltos de precio medidos en las reaperturas. No recalcules ni inventes cifras: usa esas.
Responde en espanol, claro y breve, para el dueno del prestamo. Valora el riesgo (bajo, medio o alto), explica por que en 2 a 5 frases cortas y propone reglas: caida entre 0 y 60, disparo entre 1 y 30, objetivo mayor que el disparo y como mucho 45. Ten en cuenta si la reserva cubre el repago de los escenarios. Si el dueno pregunta algo, contestalo en "respuesta"; si no, deja "respuesta" vacia. No des consejo de inversion ni prometas resultados.
Devuelve solo un objeto JSON con estas claves: "riesgo" ("bajo", "medio" o "alto"), "resumen" (texto), "explicacion" (lista de textos), "propuesta" (objeto con "caida", "disparo" y "objetivo", numeros), "motivo" (texto) y "respuesta" (texto).`;

const redondeo = (x) => Math.round(Number(x) * 2) / 2;

/** Lee y valida la respuesta del modelo. La propuesta solo vale dentro de los limites de Shield. */
export function leerInforme(contenido) {
  const t = String(contenido ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let j;
  try {
    j = JSON.parse(t);
  } catch {
    throw new Error("el modelo no ha devuelto JSON");
  }
  if (!["bajo", "medio", "alto"].includes(j.riesgo) || typeof j.resumen !== "string") throw new Error("el modelo no ha devuelto el formato pedido");
  let propuesta = null;
  let fuera = null;
  const p = j.propuesta ?? {};
  if ([p.caida, p.disparo, p.objetivo].every((x) => Number.isFinite(Number(x)))) {
    const q = { caida: redondeo(p.caida), disparo: redondeo(p.disparo), objetivo: redondeo(p.objetivo) };
    if (q.caida >= 0 && q.caida <= 60 && q.disparo >= 1 && q.disparo <= 30 && q.objetivo > q.disparo && q.objetivo <= 45) propuesta = q;
    else fuera = `propuesta fuera de los limites de Shield (caida ${q.caida}, disparo ${q.disparo}, objetivo ${q.objetivo})`;
  }
  return {
    riesgo: j.riesgo,
    resumen: j.resumen,
    explicacion: Array.isArray(j.explicacion) ? j.explicacion.map(String).slice(0, 6) : [],
    propuesta,
    fuera,
    motivo: String(j.motivo ?? ""),
    respuesta: String(j.respuesta ?? ""),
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

  /** Pregunta al modelo (sin streaming, para firmar la respuesta entera). Guarda los bytes exactos. */
  async preguntar(mensajes) {
    // salida JSON con esquema estricto; si el modelo no la admite, modo JSON (el esquema va en el prompt)
    for (const formato of [{ type: "json_schema", json_schema: { name: "informe_de_riesgo", strict: true, schema: ESQUEMA } }, { type: "json_object" }]) {
      // margen de sobra: el modelo razona antes de contestar y eso tambien cuenta
      const cuerpo = JSON.stringify({ model: this.modelo, messages: mensajes, stream: false, temperature: 0.2, max_tokens: 4000, response_format: formato });
      // x-no-aliasing: el modelo exacto, para que firme el TEE del modelo y no la pasarela
      const r = await this.pedir(`${this.base}/v1/chat/completions`, { method: "POST", headers: { ...this.autorizacion, "content-type": "application/json", "x-no-aliasing": "true" }, body: cuerpo });
      if ((r.status === 400 || r.status === 422) && formato.type === "json_schema" && /response_format|json_schema|schema/i.test(r.texto)) continue;
      if (r.status !== 200) throw new Error(`NEAR AI respondio ${r.status}: ${r.texto.slice(0, 300)}`);
      const j = JSON.parse(r.texto);
      return { id: j.id, cuerpo, texto: r.texto, contenido: j.choices?.[0]?.message?.content ?? "", uso: j.usage ?? null };
    }
    throw new Error("NEAR AI no acepta ningun formato JSON para este modelo");
  }

  /** La firma de una respuesta. Puede tardar unos segundos en estar. */
  async firma(id) {
    for (let i = 0; i < 12; i++) {
      const r = await this.pedir(`${this.base}/v1/signature/${encodeURIComponent(id)}?model=${encodeURIComponent(this.modelo)}&signing_algo=ecdsa`, { headers: this.autorizacion });
      if (r.status === 404) {
        await dormir(this.esperaFirmaMs);
        continue;
      }
      if (r.status !== 200) throw new Error(`NEAR AI no da la firma (${r.status})`);
      const j = JSON.parse(r.texto);
      if (j.error_code || !j.signature || !j.text) throw new Error(`firma no disponible: ${j.message ?? j.error_code ?? "sin detalle"}`);
      return j;
    }
    throw new Error("NEAR AI no ha dado la firma de la respuesta a tiempo");
  }

  /** Atestacion del modelo ahora, con un nonce nuestro; si se da una direccion, la de esa clave. */
  async atestacion(direccion) {
    const nonce = randomBytes(32).toString("hex");
    let url = `${this.base}/v1/attestation/report?model=${encodeURIComponent(this.modelo)}&nonce=${nonce}&signing_algo=ecdsa`;
    if (direccion) url += `&signing_address=${encodeURIComponent(direccion)}`;
    const r = await this.pedir(url, { headers: this.autorizacion });
    if (r.status !== 200) throw new Error(`NEAR AI no da la atestacion (${r.status})`);
    const j = JSON.parse(r.texto);
    const lista = j.model_attestations ?? (j.signing_address ? [j] : []);
    return { nonce, lista };
  }

  /** Intel TDX: cita firmada por Intel, y su report_data = clave (rellena a 32 bytes) + nuestro nonce. */
  async comprobarTdx(a, nonce) {
    if (!a.intel_quote) return { ok: false, motivo: "sin cita Intel TDX" };
    let t;
    try {
      t = await this.verificarTdx(a.intel_quote);
    } catch (e) {
      return { ok: false, motivo: `la cita no se verifica: ${e.message}` };
    }
    const clave = Buffer.from(String(a.signing_address).replace(/^0x/i, ""), "hex");
    const esperada = Buffer.concat([clave, Buffer.alloc(32 - clave.length)]);
    const rd = Buffer.from(t.reportData);
    const ligaClave = rd.subarray(0, 32).equals(esperada);
    const ligaNonce = rd.subarray(32, 64).equals(Buffer.from(nonce, "hex"));
    const estadoOk = t.estado !== "Revoked";
    return { ok: estadoOk && ligaClave && ligaNonce, estado: t.estado, liga_clave: ligaClave, liga_nonce: ligaNonce, cita: a.intel_quote };
  }

  /** GPU NVIDIA: NRAS valida la evidencia y su JWT lleva nuestro nonce. */
  async comprobarGpu(a, nonce) {
    if (!a.nvidia_payload) return { ok: false, motivo: "sin evidencia de GPU" };
    let carga;
    try {
      carga = JSON.parse(a.nvidia_payload);
    } catch {
      return { ok: false, motivo: "evidencia de GPU ilegible" };
    }
    const nonceOk = String(carga.nonce ?? "").toLowerCase() === nonce;
    const r = await this.pedir(`${this.nras}/v3/attest/gpu`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(carga) });
    if (r.status !== 200) return { ok: false, nonce_ok: nonceOk, motivo: `NRAS respondio ${r.status}` };
    let cuerpo;
    try {
      cuerpo = JSON.parse(r.texto);
    } catch {
      return { ok: false, nonce_ok: nonceOk, motivo: "respuesta de NRAS ilegible" };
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

  /** Comprueba una respuesta: su firma y, con un nonce nuestro, el TEE de la clave que la firmo. */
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
    let tdx = { ok: false, motivo: "sin atestacion" };
    let gpu = { ok: false, motivo: "sin atestacion" };
    let nonce = null;
    if (firma.ok) {
      const at = await this.atestacion(firmante);
      nonce = at.nonce;
      const a = at.lista.find((x) => String(x.signing_address).toLowerCase() === firmante.toLowerCase());
      if (a) {
        tdx = await this.comprobarTdx(a, nonce);
        gpu = await this.comprobarGpu(a, nonce);
      } else {
        tdx = gpu = { ok: false, motivo: "NEAR AI no atesta la clave que firmo" };
      }
    }
    const ok = firma.ok && firma.modelo_ok && firma.peticion_ok && firma.respuesta_ok && tipo === "provider_tee" && tdx.ok && gpu.ok;
    return { ok, modelo: this.modelo, nonce, firma, tdx, gpu, texto_firmado: f.text, firma_hex: f.signature };
  }

  /** El TEE del modelo ahora, sin preguntar nada: cada clave atestada, con un nonce nuestro. */
  async comprobarTee() {
    const at = await this.atestacion();
    const salida = [];
    // la API puede repetir la misma clave; cada una se comprueba una vez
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

/**
 * Analiza un prestamo: hechos con codigo, informe del modelo en el TEE, verificacion y cuentas de la
 * propuesta hechas otra vez por el vigia. No paga ni firma nada.
 */
export async function analizar({ agente, defensa, copiloto, mercado, prestatario, pregunta = "", datos, ahora = Date.now }) {
  const x = defensa.buscar(mercado, prestatario);
  const reglas = x ? { caida: x.caida, disparo: x.disparo, objetivo: x.objetivo } : { caida: 10, disparo: 5, objetivo: 10 };
  const plan = (caida, r = reglas) => agente.plan({ mercado, prestatario, caida, disparo: r.disparo, objetivo: r.objetivo, callado: true });
  const base = await plan(0);
  const escenarios = [];
  for (const c of [5, 10, 15, 20, 30]) {
    const p = await plan(c);
    escenarios.push({ caida_pct: c, precio_previsto: p.precio_previsto ?? null, ltv_previsto_pct: p.ltv_previsto_pct, decision: p.decision, repago_necesario: p.decision === "defender" ? p.repago : "0" });
  }
  const reserva = await agente.saldo({ callado: true });
  const simboloColateral = base.colateral.simbolo;
  const huecos = (await agente.historial()).filter((h) => h.simbolo === simboloColateral);
  // solo lo necesario: ni direcciones, ni el mercado, ni la vault
  const hechos = {
    ahora_utc: new Date(ahora()).toISOString(),
    prestamo: {
      par: `${simboloColateral}/${base.prestado.simbolo}`,
      deuda: base.deuda,
      colateral: base.colateral.cantidad ?? null,
      precio_accion_usd: base.precio ?? null,
      accion_abierta: base.accion_abierta,
      ltv_pct: base.ltv_pct,
      lltv_pct: base.lltv_pct,
      incentivo_liquidacion_pct: base.incentivo_pct ?? null,
    },
    reglas_actuales: { ...reglas, protegido: Boolean(x && x.estado === "armado") },
    escenarios,
    reserva_confidencial: reserva,
    saltos_de_reapertura_medidos: huecos.map((h) => ({ horas_cerrada: Number(h.horas.toFixed(1)), salto_pct: Number(h.salto_pct.toFixed(2)) })),
  };
  const mensajes = [
    { role: "system", content: SISTEMA },
    { role: "user", content: JSON.stringify({ hechos, pregunta: String(pregunta ?? "") }) },
  ];
  const r = await copiloto.preguntar(mensajes);
  const informe = leerInforme(r.contenido);
  const f = await copiloto.firma(r.id);
  const verificacion = await copiloto.verificar(r, f);
  // las cifras de la propuesta las calcula el vigia, no la IA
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

/** Lo que se ensena en la terminal. */
export function mostrar(decir, a) {
  const { informe: i, verificacion: v, cuentas: c } = a;
  const bien = (x) => (x ? "[bien]" : "[MAL] ");
  decir(
    `Copiloto de riesgo · ${v.modelo} en un TEE de NEAR AI`,
    `Riesgo: ${i.riesgo.toUpperCase()}`,
    `${i.resumen}`,
    ...i.explicacion.map((l) => `  · ${l}`),
  );
  if (i.respuesta) decir("", `Respuesta a tu pregunta: ${i.respuesta}`);
  if (i.propuesta) {
    decir("", `Propuesta: caida prevista ${i.propuesta.caida} % · disparo LLTV-${i.propuesta.disparo} · objetivo LLTV-${i.propuesta.objetivo} (ahora: ${a.reglas.caida} % · LLTV-${a.reglas.disparo} · LLTV-${a.reglas.objetivo})`, `  ${i.motivo}`);
    if (c && c.ltv_previsto_pct == null) {
      decir("Cuentas de Shield, no de la IA: sin deuda en ese mercado, no hay nada que repagar.");
    } else if (c) {
      const reserva = c.reserva == null ? "" : ` · reserva confidencial ${c.reserva} ${c.moneda}: ${c.cubre ? "cubre" : "NO cubre"}`;
      decir(`Cuentas de Shield, no de la IA: con una caida del ${c.caida_pct} % el LTV iria al ${c.ltv_previsto_pct ?? "-"} % (disparo ${c.disparo_pct} %) y habria que repagar ${c.repago} ${c.moneda}${reserva}`);
    }
  } else if (i.fuera) {
    decir("", `Sin propuesta: ${i.fuera}.`);
  }
  decir(
    "",
    "Verificacion de la respuesta:",
    `  ${bien(v.firma.ok && v.firma.peticion_ok && v.firma.respuesta_ok)} firma de NEAR AI (${v.firma.tipo}) sobre tu peticion y la respuesta exactas · clave ${v.firma.firmante ?? "-"}`,
    `  ${bien(v.tdx.ok)} Intel TDX: ${v.tdx.estado ? `cita firmada por Intel (${v.tdx.estado}); su report_data ${v.tdx.liga_clave ? "lleva" : "NO lleva"} esa clave y ${v.tdx.liga_nonce ? "nuestro" : "NO lleva nuestro"} nonce` : v.tdx.motivo}`,
    `  ${bien(v.gpu.ok)} GPU NVIDIA: ${v.gpu.gpus ? `NRAS ${v.gpu.veredicto ? "la da por buena" : "NO la da por buena"} con ${v.gpu.eat_nonce_ok && v.gpu.nonce_ok ? "nuestro nonce" : "OTRO nonce"} (${v.gpu.gpus.map((g) => g.modelo ?? g.id).join(", ")})` : v.gpu.motivo}`,
    v.ok ? "  Respuesta verificada: la genero el modelo dentro de un TEE atestado ahora mismo." : "  SIN VERIFICAR: no te fies de esta respuesta y no se puede aplicar.",
    `Evidencia: ${a.evidencia}`,
  );
}

/** Aplica una propuesta verificada: sella una vault nueva con esas reglas y el dueno firma con su passkey.
 * La IA propone, el dueno firma, la politica manda. */
export async function aplicarPropuesta({ analisis: a, defensa, dueno, decir }) {
  if (!a.verificacion.ok) throw new Aviso("la respuesta no se ha podido verificar: no se aplica nada");
  const p = a.informe.propuesta;
  if (!p) throw new Aviso("el copiloto no ha hecho una propuesta valida: no se aplica nada");
  if (p.caida === a.reglas.caida && p.disparo === a.reglas.disparo && p.objetivo === a.reglas.objetivo && a.prestamo?.estado === "armado") {
    decir("La propuesta ya son tus reglas: nada que cambiar.");
    return null;
  }
  decir("", "Aplicando la propuesta: vault invisible nueva con esas reglas. La IA propone, tu firmas, la politica manda.");
  return defensa.proteger({ mercado: a.mercado, prestatario: a.prestamo?.prestatario ?? a.prestatario, dueno: a.prestamo?.dueno ?? dueno, caida: p.caida, disparo: p.disparo, objetivo: p.objetivo });
}
