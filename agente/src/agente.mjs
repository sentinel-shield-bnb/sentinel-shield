// El agente de Shield sobre la Agent API de NEAR Intents.
//
// Lo que puede hacer el servidor: leer, pedir direcciones de deposito y, con su concesion (grant),
// retirar USDT o USDC a las direcciones que el dueno firmo en la politica. Lo que solo puede hacer el
// dueno, con su passkey: crear el agente, cambiar sus reglas, congelarlo y descongelarlo.
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  AgentApiError,
  createGrantCredential,
  createIdempotencyKey,
  fetchWitnessCheckpoint,
  verifyAgentCreateIntent,
  verifyOperationProof,
  verifyPasskeyChallenge,
} from "@near-intents-agent-api/sdk";
import { API_URL, CADENA, LOG_ORIGEN, MONEDAS, TESTIGO_CLAVE, moneda, monedaDeAsset, monedaDeToken, rutas } from "./config.mjs";
import { enlaceFirma, enlaceRegistro, leerFirma, leerRegistro } from "./dueno.mjs";
import { aAtomico, activosDe, construirPolitica, deAtomico, destinosDe, direccion, resumir } from "./politica.mjs";

const EN_CURSO = new Set(["PROCESSING", "QUEUED"]);

/** Error para el usuario: se muestra su mensaje sin traza. */
export class Aviso extends Error {}

export function describirError(e) {
  if (e instanceof AgentApiError) {
    const extra = [e.layer && `capa ${e.layer}`, e.availableAmount && `disponible ${deAtomico(e.availableAmount)}`, e.minAmount && `minimo ${deAtomico(e.minAmount)}`]
      .filter(Boolean)
      .join(", ");
    return `${e.code}${extra ? ` (${extra})` : ""}: ${e.detail ?? e.title ?? e.message}`;
  }
  const causa = e?.cause?.code ?? e?.cause?.message;
  return `${e?.message ?? String(e)}${causa && causa !== e?.message ? ` (${causa})` : ""}`;
}

function escribirJson(ruta, valor) {
  const tmp = `${ruta}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(valor, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, ruta);
}

const leerJson = (ruta) => JSON.parse(readFileSync(ruta, "utf8"));
/** JSON con las claves ordenadas, para comparar politicas. */
const canonico = (v) =>
  Array.isArray(v) ? `[${v.map(canonico).join(",")}]`
  : v !== null && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(",")}}`
  : JSON.stringify(v ?? null);
const unaLinea = (t, max) => String(t).replace(/\s+/g, " ").trim().slice(0, max);
/** Importe legible en una moneda (por defecto USDT). */
const importeDe = (raw, m = MONEDAS.usdt) => `${deAtomico(raw, m.decimales)} ${m.simbolo}`;

export class Agente {
  /**
   * @param {{api: import("@near-intents-agent-api/sdk").AgentApi, io: {decir: (t: string) => void, preguntar: (t: string) => Promise<string>},
   *          datos?: string, shield?: string, ejecutar?: Function, esperaMaxMs?: number}} o
   */
  constructor(o) {
    this.api = o.api;
    this.io = o.io;
    this.datos = o.datos ?? rutas().datos;
    this.shield = o.shield ?? rutas().shield;
    this.ejecutar = o.ejecutar ?? promisify(execFile);
    this.esperaMaxMs = o.esperaMaxMs ?? 15 * 60_000;
    mkdirSync(join(this.datos, "ops"), { recursive: true, mode: 0o700 });
  }

  decir(...l) {
    for (const x of l) this.io.decir(x);
  }

  ruta(n) {
    return join(this.datos, n);
  }

  agente() {
    if (!existsSync(this.ruta("agente.json"))) throw new Aviso("todavia no hay agente: crealo con «crear»");
    return leerJson(this.ruta("agente.json"));
  }

  asistente() {
    const r = this.ruta("grant.token");
    if (!existsSync(r)) throw new Aviso("no hay concesion (grant) para actuar: crea el agente con «crear»");
    return this.api.forGrant(readFileSync(r, "utf8").trim());
  }

  async esperar(id) {
    const fin = Date.now() + this.esperaMaxMs;
    let s = await this.api.getStatus(id);
    while (EN_CURSO.has(s.status) && Date.now() < fin) s = await this.api.getStatus(id, { waitMs: 30_000 });
    return s;
  }

  /** Muestra el enlace de firma, recoge la firma de la passkey y la envia. */
  async firmarComoDueno(generado, lineas) {
    if (!verifyPasskeyChallenge(generado)) {
      throw new Aviso("el reto de la passkey no corresponde a lo que la API dice que se firma: no se firma nada");
    }
    const aviso = generado.preview?.summary;
    if (aviso) this.decir("", "Lo que dice NEAR Intents de esta firma (la pagina lo muestra antes del boton):", ...String(aviso).split("\n").map((l) => `  ${l}`));
    const mostrado = new Date().toISOString();
    this.decir("", `Abre este enlace en el iPhone y firma con Face ID (${generado.type}, valido hasta ${generado.expires_at}):`, "", enlaceFirma(generado, lineas), "");
    const pegado = await this.io.preguntar("Pega aqui el bloque que te da la pagina: ");
    const firmado = leerFirma(pegado, generado);
    await this.api.submitIntent({ type: generado.type, correlation_id: generado.correlation_id, signed_data: firmado });
    // constancia de lo que se enseno al dueno y de que lo firmo (las condiciones de la API piden guardarla)
    mkdirSync(this.ruta("aceptaciones"), { recursive: true, mode: 0o700 });
    escribirJson(this.ruta(join("aceptaciones", `${generado.correlation_id}.json`)), {
      tipo: generado.type, correlation_id: generado.correlation_id, agent_id: generado.agent_id, aviso: aviso ?? null, lineas,
      reto: generado.intent.payload.challenge, credencial: firmado.credential.id, mostrado, firmado: new Date().toISOString(),
    });
    this.decir("Firma enviada. Esperando a que se aplique en NEAR...");
    return this.esperar(generado.correlation_id);
  }

  // --- comandos ----------------------------------------------------------------------------

  async red() {
    const n = await this.api.getNetwork();
    this.decir(`Agent API: ${n.status.overall} · red ${n.network} · duenos admitidos: ${n.supported_owner_types.join(", ")}`);
    for (const c of n.status.components ?? []) if (c.status !== "operational") this.decir(`  ${c.id}: ${c.status}${c.reason ? ` (${c.reason})` : ""}`);
    const tokens = await this.api.getTokens();
    for (const m of Object.values(MONEDAS)) {
      const t = tokens.find((x) => x.asset_id === m.asset);
      this.decir(t ? `${m.simbolo} de BSC: ${t.asset_id} · ${t.decimals} decimales · precio ${t.price ?? "-"}` : `AVISO: ${m.asset} ya no esta en /v1/tokens`);
    }
    const w = await this.api.whoami();
    this.decir(`Clave de la API: valida (id ${String(w.api_key_id).slice(0, 12)}…)`);
    if (existsSync(this.ruta("agente.json"))) {
      const a = this.agente();
      const v = await this.api.getAgent(a.agent_id);
      this.decir(`Agente ${a.agent_id}: ${v.status ?? "?"}`);
    } else {
      this.decir("Agente: todavia no creado");
    }
  }

  async registrarDueno() {
    this.decir(
      "Paso 1: crea la passkey del dueno.",
      "Abre este enlace en el iPhone (Safari) y pulsa «Create passkey»:",
      "",
      enlaceRegistro(),
      "",
    );
    const dueno = leerRegistro(await this.io.preguntar("Pega aqui el bloque que te da la pagina: "));
    escribirJson(this.ruta("dueno.json"), dueno);
    this.decir(`Passkey del dueno guardada (id ${dueno.credential_id.slice(0, 10)}…, ${dueno.rp_id}). Solo es su clave publica.`);
    return dueno;
  }

  async crear({ destinos, presupuesto, maximo, porHora, nombre = "Shield", diasGrant = 90, monedas }) {
    if (existsSync(this.ruta("agente.json"))) throw new Aviso(`ya hay un agente: ${this.agente().agent_id}`);
    if (!existsSync(this.ruta("dueno.json"))) throw new Aviso("primero la passkey del dueno: «dueno»");
    const dueno = leerJson(this.ruta("dueno.json"));
    const politica = construirPolitica({ destinos, presupuestoDiarioUsd: presupuesto, maximoPorPago: maximo, accionesPorHora: porHora, monedas });
    // la concesion del agente: el token se queda aqui; el dueno firma solo su huella
    const { token, commitment } = createGrantCredential();
    writeFileSync(this.ruta("grant.pendiente"), `${token}\n`, { mode: 0o600 });
    const grant = {
      label: "shield-defensa",
      credential: commitment,
      expires_at: new Date(Date.now() + diasGrant * 86_400_000).toISOString(),
    };
    const generado = await this.api.generateIntent({ type: "agent_create", name: nombre, owner: dueno, policy: politica, grant });
    // la huella que firma la passkey tiene que ser exactamente esta politica y esta concesion
    verifyAgentCreateIntent(generado, { grant });
    const lineas = [...resumir(generado.preview.policy ?? politica), `Key for the Shield server ("${grant.label}") valid until ${grant.expires_at.slice(0, 10)}`];
    this.decir("Reglas que vas a firmar:", ...lineas.map((l) => `  ${l}`));
    const s = await this.firmarComoDueno(generado, lineas);
    if (s.status !== "SUCCESS") throw new Aviso(`la creacion termino en ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`);
    const instalado = s.details?.grant_install;
    if (instalado !== "installed") throw new Aviso(`agente creado, pero la concesion no: ${instalado ?? "sin dato"}`);
    renameSync(this.ruta("grant.pendiente"), this.ruta("grant.token"));
    const a = { agent_id: generado.agent_id, nombre, creado: new Date().toISOString(), destinos: destinosDe(politica), grant: { label: grant.label, expires_at: grant.expires_at } };
    escribirJson(this.ruta("agente.json"), a);
    this.decir(`Agente creado: ${a.agent_id}. La concesion para actuar queda en el servidor; la politica solo la cambia tu passkey.`);
    return a;
  }

  async politica() {
    const { agent_id } = this.agente();
    const p = await this.api.getPolicy(agent_id);
    this.decir(`Politica: revision ${p.revision ?? "-"} · ${p.status ?? "-"} · sincronizada: ${p.provider_policy_synced ? "si" : "no"}`);
    if (p.policy) this.decir(...resumir(p.policy).map((l) => `  ${l}`));
    const dia = p.usage?.budget?.daily;
    if (dia?.limit_usd) this.decir(`Presupuesto de hoy: gastados ${dia.spent_usd ?? "0"} de ${dia.limit_usd} USD (quedan ${dia.remaining_usd ?? "-"}, se renueva ${dia.resets_at ?? "-"})`);
    return p;
  }

  async deposito({ cantidad, origen = "usdt" } = {}) {
    const { agent_id } = this.agente();
    const m = moneda(origen);
    const pet = { origin_asset: m.asset };
    if (cantidad) pet.amount = aAtomico(cantidad, m.decimales).toString();
    const r = await this.api.deposit(agent_id, pet, { idempotencyKey: createIdempotencyKey() });
    const d = r.details ?? {};
    if (!d.deposit_address) throw new Aviso("la API no ha dado direccion de deposito: no envies nada");
    this.decir(
      `Envia ${m.simbolo} por BNB Smart Chain (BEP-20) a esta direccion, desde tu cartera:`,
      `  ${d.deposit_address}`,
      `  Minimo: ${d.min_amount ? importeDe(d.min_amount, m) : "-"}${d.memo ? ` · memo: ${d.memo}` : ""} · antes de ${d.expires_at ?? "-"}`,
      `Llega al saldo confidencial del agente como ${m.simbolo}. Seguimiento: estado ${r.correlation_id}`,
      "Si envias menos del minimo, o despues de esa hora, el dinero vuelve al saldo del agente, no a tu cartera.",
    );
    return r;
  }

  /** Saldo confidencial disponible. Con `callado`, solo lo devuelve: { usdt: "0.49", usdc: "4" }. */
  async saldo({ callado = false } = {}) {
    const { agent_id } = this.agente();
    const b = await this.api.getBalances(agent_id);
    const filas = b.balances ?? b.data ?? [];
    const out = {};
    const disponible = {};
    for (const m of Object.values(MONEDAS)) {
      const u = filas.find((x) => x.asset_id === m.asset || x.asset === m.asset);
      out[m.clave] = u ?? null;
      disponible[m.clave] = deAtomico(u?.available_raw ?? u?.balance_raw ?? "0", m.decimales);
      if (!callado) this.decir(`Saldo confidencial en ${m.simbolo}: ${importeDe(u?.balance_raw ?? "0", m)} · disponible ${importeDe(u?.available_raw ?? u?.balance_raw ?? "0", m)}`);
    }
    return callado ? disponible : out;
  }

  /** Los saltos de precio de las reaperturas que ha grabado el vigia (`shield informe --json`). */
  async historial() {
    try {
      const { stdout } = await this.ejecutar(this.shield, ["informe", "--json"], { timeout: 60_000, maxBuffer: 4 << 20 });
      const j = JSON.parse(stdout);
      return Array.isArray(j.huecos) ? j.huecos : [];
    } catch {
      return [];
    }
  }

  /** Lee el plan de defensa que calcula el vigia (`shield posicion --json`). */
  async plan({ mercado, prestatario, caida = 0, soloCerrada = false, disparo, objetivo, callado = false }) {
    const args = ["posicion", "--mercado", mercado, "--prestatario", prestatario, "--caida", String(caida), "--json"];
    if (soloCerrada) args.push("--solo-cerrada");
    if (disparo != null) args.push("--disparo-puntos", String(disparo));
    if (objetivo != null) args.push("--objetivo-puntos", String(objetivo));
    const { stdout } = await this.ejecutar(this.shield, args, { timeout: 60_000, maxBuffer: 1 << 20 });
    const p = JSON.parse(stdout);
    if (callado) return p;
    this.decir(
      `Prestamo ${p.colateral.simbolo}/${p.prestado.simbolo} · accion ${p.accion_abierta === false ? "CERRADA" : p.accion_abierta ? "abierta" : "?"} · deuda ${p.deuda} ${p.prestado.simbolo}`,
      `LTV ${p.ltv_pct ?? "-"} % · previsto ${p.ltv_previsto_pct ?? "-"} % (caida ${p.caida_pct} %) · disparo ${p.disparo_pct} % · objetivo ${p.objetivo_pct} % · LLTV ${p.lltv_pct} %`,
      `Decision: ${p.decision}${p.decision === "defender" ? ` · repagar ${p.repago} ${p.prestado.simbolo}` : ""}`,
    );
    return p;
  }

  async defender({ destino, cantidad, mercado, prestatario, caida, motivo, simular = false, keeper = null, moneda: monedaPedida = "usdt" }) {
    const { agent_id } = this.agente();
    const a = direccion(destino);
    let importe;
    let razon = motivo;
    let m;
    if (cantidad) {
      m = moneda(monedaPedida);
      importe = aAtomico(cantidad, m.decimales);
    } else {
      if (!mercado || !prestatario) throw new Aviso("indica --cantidad, o --mercado y --prestatario para calcularla");
      const p = await this.plan({ mercado, prestatario, caida });
      m = monedaDeToken(p.prestado.token);
      if (!m) throw new Aviso(`el prestamo es en ${p.prestado.simbolo}; el agente paga USDT o USDC`);
      if (p.decision !== "defender") {
        this.decir("No hay que defender: nada que pagar.");
        return null;
      }
      importe = BigInt(p.repago_raw);
      razon ??= `LTV previsto ${p.ltv_previsto_pct}% con una caida del ${p.caida_pct}% (disparo ${p.disparo_pct}%): repagar ${p.repago} para volver al ${p.objetivo_pct}%`;
    }
    if (importe <= 0n) throw new Aviso("nada que pagar");
    const politica = (await this.api.getPolicy(agent_id)).policy;
    const permitidos = destinosDe(politica);
    if (!permitidos.includes(a)) throw new Aviso(`${a} no esta en la politica firmada (${permitidos.join(", ") || "ninguno"})`);
    if (!activosDe(politica).includes(m.asset)) throw new Aviso(`la politica firmada no deja pagar ${m.simbolo}: cambiala con «cambiar» (el dueno firma)`);

    const asistente = this.asistente();
    const base = { asset: m.asset, amount_out: importe.toString(), chain: CADENA, recipient: a };
    // vista previa: comision, presupuesto y avisos de la politica, sin mover nada
    const q = await asistente.withdraw(agent_id, { ...base, max_amount_in: ((importe * 105n) / 100n).toString(), dry: true });
    const entra = BigInt(q.quote?.amount_in ?? (importe * 103n) / 100n);
    this.decir(
      `Pago: ${importeDe(importe, m)} a ${a} en BSC · sale del saldo ${importeDe(entra, m)} · comision ${q.fee ? `${q.fee.amount_usd} USD (${q.fee.percent} %)` : "-"}`,
      `Gasto en USD: ${q.spend?.amount_usd ?? "-"}${q.owner_approval ? " · ESPERA LA APROBACION DEL DUENO" : ""}`,
    );
    for (const w of q.warnings ?? []) this.decir(`  aviso ${w.code}: ${w.detail}`);
    const bloqueo = (q.warnings ?? []).find((w) => w.code.startsWith("policy_") || w.code.startsWith("spend_") || w.code === "insufficient_balance");
    if (simular) return { vistaPrevia: q };
    if (bloqueo) throw new Aviso(`no se paga: ${bloqueo.code}`);

    const peticion = {
      ...base,
      max_amount_in: ((entra * 101n) / 100n).toString(),
      // sin la direccion: la de una vault invisible no debe aparecer en ningun registro
      reference: `shield-${Date.now()}`,
      ...(razon ? { note: unaLinea(razon, 500) } : {}),
    };
    // la clave se guarda antes de enviar: si se corta, se reintenta con la misma y no se paga dos veces
    const clave = createIdempotencyKey();
    const op = this.ruta(join("ops", `${clave}.json`));
    escribirJson(op, { clave, peticion, estado: "enviando", creado: new Date().toISOString() });
    const r = await asistente.withdraw(agent_id, peticion, { idempotencyKey: clave });
    escribirJson(op, { clave, peticion, correlation_id: r.correlation_id, estado: r.status, creado: new Date().toISOString() });
    this.decir(`Enviado: ${r.correlation_id} (${r.status}). Esperando a que llegue a BSC...`);
    const s = await this.esperar(r.correlation_id);
    escribirJson(op, { clave, peticion, correlation_id: r.correlation_id, estado: s.status, fallo: s.failure_code, detalles: s.details, actualizado: new Date().toISOString() });
    const d = s.details ?? {};
    this.decir(
      `Resultado: ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`,
      ...(d.amount_out ? [`  Recibido en el destino: ${importeDe(d.amount_out, m)}`] : []),
      ...(d.amount_in ? [`  Salido del saldo confidencial: ${importeDe(d.amount_in, m)}`] : []),
      ...(d.destination_tx_hash ? [`  Transaccion en BSC: https://bscscan.com/tx/${d.destination_tx_hash}`] : []),
    );
    if (EN_CURSO.has(s.status)) this.decir(`Sigue en curso: «estado ${r.correlation_id}».`);
    if (keeper && s.status === "SUCCESS") s.defensa = await this.llamarDefend(keeper, a, importe);
    return s;
  }

  /** Con el dinero ya en la vault, el keeper llama a defend: repaga la deuda en Lista. */
  async llamarDefend(keeper, vault, importe) {
    const antes = await keeper.estadoVault(vault);
    if (!antes) throw new Aviso(`${vault} no es una vault de Shield: el dinero esta alli, pero no hay defend que llamar`);
    const m = monedaDeToken(antes.token) ?? { simbolo: "", decimales: 18 };
    const saldo = await keeper.esperarSaldo(vault, importe);
    if (saldo < importe) this.decir(`AVISO: la vault tiene ${importeDe(saldo, m)}, menos de lo pagado; defend usa lo que haya.`);
    const d = await keeper.defend(vault);
    this.decir(
      `Defend: ${importeDe(d.repagado, m)} repagados en Lista · deuda ${importeDe(d.deudaAntes, m)} -> ${importeDe(d.deudaDespues, m)}`,
      `  Transaccion en BSC: https://bscscan.com/tx/${d.tx}`,
    );
    return d;
  }

  /** Para la demo: intenta pagar a una direccion que la politica no permite. Debe rechazarse sin mover nada. */
  async probarDestino({ destino, cantidad = "1", moneda: clave = "usdt" }) {
    const { agent_id } = this.agente();
    const a = direccion(destino);
    const m = moneda(clave);
    try {
      const r = await this.asistente().withdraw(
        agent_id,
        { asset: m.asset, amount: aAtomico(cantidad, m.decimales).toString(), chain: CADENA, recipient: a, note: "prueba: destino fuera de la politica" },
        { idempotencyKey: createIdempotencyKey() },
      );
      this.decir(`AVISO: la API ha aceptado el pago a ${a} (${r.correlation_id}, ${r.status}). Revisa la politica y congela el agente.`);
      return { rechazado: false, r };
    } catch (e) {
      if (e instanceof AgentApiError && e.code === "policy_destination_denied") {
        this.decir(`Rechazado por la politica firmada, sin mover nada: ${describirError(e)}`);
        return { rechazado: true, codigo: e.code };
      }
      throw e;
    }
  }

  async estado(id) {
    const s = await this.api.getStatus(id);
    this.decir(`${s.correlation_id}: ${s.type} · ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""} · actualizado ${s.updated_at}`);
    const d = s.details ?? {};
    for (const k of ["deposit_address", "amount_in", "amount_out", "expected_amount_out", "tx_hash", "destination_tx_hash", "intent_hash", "grant_install", "transaction_hash"]) {
      if (d[k] != null) this.decir(`  ${k}: ${/amount/.test(k) ? deAtomico(d[k], 18) : d[k]}`);
    }
    return s;
  }

  /** Prueba criptografica del rastro de una operacion, contra el testigo fijado aqui. */
  async prueba(id) {
    const { agent_id } = this.agente();
    const confiable = await fetchWitnessCheckpoint(API_URL, LOG_ORIGEN, TESTIGO_CLAVE);
    const doc = await this.api.getOperationProof(agent_id, id, { from_size: String(confiable.size) });
    const v = verifyOperationProof(doc, LOG_ORIGEN, confiable);
    this.decir(`Prueba verificada: ${v.proven.length} eventos en el registro de transparencia (arbol de ${v.checkpoint.size}).`);
    const texto = (x) => JSON.stringify(x, (_, y) => (typeof y === "bigint" ? y.toString() : y));
    for (const e of v.proven) {
      const campos = Object.entries(e.fields ?? {}).filter(([, y]) => y != null).slice(0, 4).map(([k, y]) => `${k}=${y}`).join(" ");
      this.decir(`  #${e.index} ${campos}${e.evidence ? ` · ${texto(e.evidence).slice(0, 160)}` : ""}`);
    }
    return v;
  }

  /** Nuevas reglas (por ejemplo, la direccion de la vault ya desplegada). El dueno firma la politica entera. */
  /** El dueno firma una politica entera nueva (la ve antes de firmar, linea a linea). */
  async firmarPolitica(politica, extra = []) {
    const a = this.agente();
    const actual = await this.api.getPolicy(a.agent_id);
    if (actual.policy === null || actual.revision === null) throw new Aviso("la politica actual aun no esta lista (policy_not_ready)");
    const g = await this.api.generateIntent({ type: "policy_update", agent_id: a.agent_id, expected_revision: actual.revision, policy: politica });
    // lo que se muestra al dueno tiene que ser exactamente lo que se ha pedido
    if (canonico(g.preview?.policy) !== canonico(politica)) throw new Aviso("la API propone otra politica distinta de la pedida: no se firma nada");
    const lineas = [...extra, `Revision ${actual.revision} -> ${g.preview?.revision ?? actual.revision + 1}`, ...resumir(politica)];
    this.decir("Reglas nuevas que vas a firmar:", ...lineas.map((l) => `  ${l}`));
    const s = await this.firmarComoDueno(g, lineas);
    if (s.status !== "SUCCESS") throw new Aviso(`el cambio termino en ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`);
    escribirJson(this.ruta("agente.json"), { ...a, destinos: destinosDe(politica), cambiado: new Date().toISOString() });
    return s;
  }

  async cambiar({ destinos, presupuesto, maximo, porHora, monedas }) {
    const politica = construirPolitica({ destinos, presupuestoDiarioUsd: presupuesto, maximoPorPago: maximo, accionesPorHora: porHora, monedas });
    const s = await this.firmarPolitica(politica);
    this.decir("Politica cambiada.");
    return s;
  }

  /** Anade un destino, y su moneda si falta, a la politica firmada sin tocar lo demas
   * (presupuesto, maximo por pago, acciones por hora). El dueno firma. */
  async agregarDestino({ destino, moneda: clave, lineas = [] }) {
    const a = this.agente();
    const actual = (await this.api.getPolicy(a.agent_id)).policy;
    if (!actual) throw new Aviso("la politica actual aun no esta lista (policy_not_ready)");
    const d = direccion(destino);
    const m = moneda(clave);
    const destinos = destinosDe(actual);
    const claves = activosDe(actual).map((x) => monedaDeAsset(x)?.clave).filter(Boolean);
    if (destinos.includes(d) && claves.includes(m.clave)) return { status: "SUCCESS", sinCambios: true };
    const maximos = Object.values(actual.limits?.per_transaction ?? {}).map((x) => BigInt(x));
    if (!maximos.length) throw new Aviso("la politica actual no tiene maximo por pago: usa «cambiar»");
    const maximo = maximos.reduce((x, y) => (y > x ? y : x));
    const politica = construirPolitica({
      destinos: [...destinos, d],
      presupuestoDiarioUsd: actual.budget?.daily_usd,
      maximoPorPago: deAtomico(maximo, m.decimales),
      accionesPorHora: actual.max_actions_per_hour ?? undefined,
      monedas: [...new Set([...claves, m.clave])],
    });
    return this.firmarPolitica(politica, lineas);
  }

  async congelar() {
    const { agent_id } = this.agente();
    const g = await this.api.generateIntent({ type: "agent_freeze", agent_id });
    const s = await this.firmarComoDueno(g, ["Freeze the agent: every action is refused until the owner unfreezes it."]);
    this.decir(`Congelar: ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`);
    return s;
  }

  async descongelar() {
    const { agent_id } = this.agente();
    const g = await this.api.generateIntent({ type: "agent_unfreeze", agent_id });
    const s = await this.firmarComoDueno(g, ["Unfreeze the agent: it can act again inside its signed policy."]);
    this.decir(`Descongelar: ${s.status}${s.failure_code ? ` (${s.failure_code})` : ""}`);
    return s;
  }
}
