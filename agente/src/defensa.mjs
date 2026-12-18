// Defensa automatica: cada minuto, para cada prestamo protegido, el vigia calcula el plan y, si toca,
// el agente paga desde el saldo confidencial a la vault y el keeper llama a defend.
//
// Empieza en modo simulacion: calcula y lo cuenta, sin pagar. Pasar a real es un paso explicito
// («modo real»). En los dos modos, la politica firmada por el dueno sigue mandando: destino, maximo
// por pago y presupuesto diario los impone la Agent API, no este codigo.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { monedaDeToken } from "./config.mjs";
import { Aviso, describirError } from "./agente.mjs";
import { activosDe, deAtomico, direccion, destinosDe } from "./politica.mjs";

const ENFRIAMIENTO_MS = 10 * 60_000;
const VERSION = "0.5.3";

function guardar(ruta, valor, modo = 0o600) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: modo });
  renameSync(`${ruta}.tmp`, ruta);
}
const leer = (ruta, porDefecto) => (existsSync(ruta) ? JSON.parse(readFileSync(ruta, "utf8")) : porDefecto);
const corta = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export class Defensa {
  /** @param {{agente: import("./agente.mjs").Agente, keeper: import("./keeper.mjs").Keeper, datos: string, web?: string|null, ahora?: () => number}} o */
  constructor(o) {
    this.agente = o.agente;
    this.keeper = o.keeper;
    this.datos = o.datos;
    this.web = o.web ?? null;
    this.ahora = o.ahora ?? Date.now;
  }

  ruta(n) {
    return join(this.datos, n);
  }

  prestamos() {
    return leer(this.ruta("prestamos.json"), []);
  }

  modo() {
    return existsSync(this.ruta("modo")) ? readFileSync(this.ruta("modo"), "utf8").trim() : "simulacion";
  }

  ponerModo(m) {
    if (!["real", "simulacion"].includes(m)) throw new Aviso("modo: real o simulacion");
    writeFileSync(this.ruta("modo"), `${m}\n`, { mode: 0o600 });
    return m;
  }

  /** Protege un prestamo: comprueba el mercado, la vault y la politica antes de guardarlo. */
  async proteger({ mercado, prestatario, vault, caida = 10, disparo = 5, objetivo = 10 }) {
    const v = direccion(vault);
    const p = await this.agente.plan({ mercado, prestatario, callado: true });
    const m = monedaDeToken(p.prestado.token);
    if (!m) throw new Aviso(`el prestamo es en ${p.prestado.simbolo}; el agente paga USDT o USDC`);
    if (p.broker) throw new Aviso("el mercado tiene broker: solo el broker puede repagar, una vault no sirve");
    const e = await this.keeper.estadoVault(v);
    if (!e) throw new Aviso(`${v} no es una vault de Shield: creala con «vault»`);
    if (e.mercado.toLowerCase() !== mercado.toLowerCase() || e.prestatario.toLowerCase() !== prestatario.toLowerCase()) {
      throw new Aviso("esa vault es de otro prestamo (mercado o prestatario distintos)");
    }
    const { agent_id } = this.agente.agente();
    const politica = (await this.agente.api.getPolicy(agent_id)).policy;
    if (!destinosDe(politica).includes(v)) throw new Aviso(`la politica firmada no deja pagar a ${v}: anadela con «cambiar» (el dueno firma)`);
    if (!activosDe(politica).includes(m.asset)) throw new Aviso(`la politica firmada no deja pagar ${m.simbolo}: cambiala con «cambiar» (el dueno firma)`);
    if (!(caida >= 0 && caida < 90) || !(disparo > 0) || !(objetivo > disparo)) throw new Aviso("parametros no validos: caida 0-90, objetivo > disparo > 0 (puntos bajo el LLTV)");
    const lista = this.prestamos().filter((x) => !(x.mercado === mercado && x.prestatario.toLowerCase() === prestatario.toLowerCase()));
    const nuevo = { mercado, prestatario, vault: v, moneda: m.clave, caida: Number(caida), disparo: Number(disparo), objetivo: Number(objetivo), simbolo: `${p.colateral.simbolo}/${p.prestado.simbolo}`, desde: new Date(this.ahora()).toISOString() };
    lista.push(nuevo);
    guardar(this.ruta("prestamos.json"), lista);
    this.agente.decir(
      `Protegido: ${nuevo.simbolo} de ${corta(prestatario)} con la vault ${v}`,
      `  Disparo ${p.lltv_pct - nuevo.disparo} % · objetivo ${p.lltv_pct - nuevo.objetivo} % · caida prevista ${nuevo.caida} % con la accion cerrada · LTV ahora ${p.ltv_pct ?? "-"} %`,
      `  Modo: ${this.modo()}${this.modo() === "simulacion" ? " (calcula y avisa, no paga: «modo real» para pagar)" : ""}`,
    );
    return nuevo;
  }

  desproteger({ mercado, prestatario }) {
    const antes = this.prestamos();
    const lista = antes.filter((x) => !(x.mercado === mercado && x.prestatario.toLowerCase() === prestatario.toLowerCase()));
    guardar(this.ruta("prestamos.json"), lista);
    return antes.length - lista.length;
  }

  /** Una pasada por todos los prestamos. Nunca lanza: cada fallo queda en el estado de su prestamo. */
  async ciclo() {
    const estado = leer(this.ruta("defensa-estado.json"), {});
    const modo = this.modo();
    for (const x of this.prestamos()) {
      const clave = `${x.mercado}:${x.prestatario.toLowerCase()}`;
      const e = (estado[clave] ??= {});
      e.revisado = new Date(this.ahora()).toISOString();
      try {
        const p = await this.agente.plan({ mercado: x.mercado, prestatario: x.prestatario, caida: x.caida, soloCerrada: true, disparo: x.disparo, objetivo: x.objetivo, callado: true });
        e.plan = { abierta: p.accion_abierta, ltv: p.ltv_pct, ltv_previsto: p.ltv_previsto_pct, caida: p.caida_pct, disparo: p.disparo_pct, objetivo: p.objetivo_pct, decision: p.decision, repago: p.repago, bloque: p.bloque };
        e.error = null;
        if (p.decision !== "defender") continue;
        if (e.enfriamiento && this.ahora() < Date.parse(e.enfriamiento)) {
          this.agente.decir(`[${x.simbolo}] toca defender, pero hubo una defensa hace poco: espero hasta ${e.enfriamiento}`);
          continue;
        }
        const v = await this.keeper.estadoVault(x.vault);
        if (!v) throw new Error(`${x.vault} ya no es una vault de Shield`);
        const m = monedaDeToken(p.prestado.token);
        if (!m) throw new Error(`el prestamo es en ${p.prestado.simbolo}; el agente paga USDT o USDC`);
        const t = (raw) => deAtomico(raw, m.decimales);
        const repago = BigInt(p.repago_raw);
        const falta = repago > v.saldo ? repago - v.saldo : 0n;
        const motivo = `LTV previsto ${p.ltv_previsto_pct}% (caida ${p.caida_pct}%, accion ${p.accion_abierta === false ? "cerrada" : "abierta"}) sobre el disparo ${p.disparo_pct}%: repagar ${p.repago} para volver al ${p.objetivo_pct}%`;
        if (modo !== "real") {
          this.agente.decir(`[${x.simbolo}] SIMULACION: pagaria ${t(falta)} ${m.simbolo} a la vault (ya tiene ${t(v.saldo)}) y llamaria a defend. ${motivo}`);
          e.simulada = { cuando: e.revisado, pagaria: t(falta), moneda: m.simbolo, motivo };
          e.enfriamiento = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
          continue;
        }
        this.agente.decir(`[${x.simbolo}] DEFENSA: ${motivo}`);
        let pago = null;
        let d;
        if (falta > 0n) {
          pago = await this.agente.defender({ destino: x.vault, cantidad: t(falta), moneda: m.clave, motivo, keeper: this.keeper });
          if (pago?.status !== "SUCCESS") throw new Error(`el pago termino en ${pago?.status ?? "?"}${pago?.failure_code ? ` (${pago.failure_code})` : ""}`);
          d = pago.defensa;
        } else {
          d = await this.agente.llamarDefend(this.keeper, x.vault, repago);
        }
        e.ultima = {
          cuando: new Date(this.ahora()).toISOString(),
          moneda: m.simbolo,
          pagado: t(falta),
          repagado: t(d.repagado),
          deuda_antes: t(d.deudaAntes),
          deuda_despues: t(d.deudaDespues),
          tx_defend: d.tx,
          tx_pago: pago?.details?.destination_tx_hash ?? null,
          op: pago?.correlation_id ?? null,
        };
        e.enfriamiento = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
      } catch (err) {
        e.error = describirError(err);
        // tras un fallo con dinero en juego, no reintentar enseguida
        e.enfriamiento = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
        this.agente.decir(`[${x.simbolo}] ERROR: ${e.error}`);
      }
    }
    guardar(this.ruta("defensa-estado.json"), estado);
    this.publicar(estado, modo);
    return estado;
  }

  /** Lo publico: prestamos, LTV y defensas hechas. Nunca el saldo de la reserva ni claves. */
  publicar(estado, modo) {
    if (!this.web) return;
    const prestamos = this.prestamos().map((x) => {
      const e = estado[`${x.mercado}:${x.prestatario.toLowerCase()}`] ?? {};
      return {
        pair: x.simbolo,
        market: x.mercado,
        vault: x.vault,
        protectedSince: x.desde,
        checkedAt: e.revisado ?? null,
        stockOpen: e.plan?.abierta ?? null,
        ltvPct: e.plan?.ltv ?? null,
        forecastLtvPct: e.plan?.ltv_previsto ?? null,
        forecastDropPct: e.plan?.caida ?? null,
        triggerPct: e.plan?.disparo ?? null,
        targetPct: e.plan?.objetivo ?? null,
        decision: e.plan?.decision ?? null,
        lastDefense: e.ultima ? { at: e.ultima.cuando, asset: e.ultima.moneda ?? null, repaid: e.ultima.repagado, debtBefore: e.ultima.deuda_antes, debtAfter: e.ultima.deuda_despues, defendTx: e.ultima.tx_defend, paymentTx: e.ultima.tx_pago } : null,
        error: e.error ? "check failed" : null,
      };
    });
    try {
      guardar(join(this.web, "defensa.json"), { version: VERSION, generatedAt: new Date(this.ahora()).toISOString(), mode: modo === "real" ? "live" : "simulation", loans: prestamos }, 0o640);
    } catch (e) {
      this.agente.decir(`AVISO: no puedo escribir ${this.web}/defensa.json (${e.code ?? e.message}); la defensa sigue`);
    }
  }

  async bucle({ cadaMs = 60_000, parar = () => false } = {}) {
    this.agente.decir(`Defensa automatica de Shield: ${this.prestamos().length} prestamos, modo ${this.modo()}, una pasada cada ${cadaMs / 1000} s`);
    while (!parar()) {
      const t0 = this.ahora();
      try {
        await this.ciclo();
      } catch (err) {
        this.agente.decir(`ERROR en la pasada: ${describirError(err)}`);
      }
      const espera = Math.max(1000, cadaMs - (this.ahora() - t0));
      await new Promise((r) => setTimeout(r, espera));
    }
  }
}
