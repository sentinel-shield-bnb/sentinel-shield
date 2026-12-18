// Defensa automatica con vaults invisibles: cada minuto, para cada prestamo protegido, el vigia calcula
// el plan y, si toca, el agente paga desde el saldo confidencial a la direccion sellada de su vault y
// el keeper la crea y repaga en la misma transaccion.
//
// Privado antes, demostrable despues:
//   - Proteger un prestamo no deja nada en BNB Chain. La direccion de su vault depende de un sello
//     secreto (sello.mjs) y solo la conocen este servidor y la politica que firma el dueno.
//   - Lo publico (datos/defensa.json) no dice que prestamos estan protegidos, solo cuantos.
//   - Tras un rescate la vault existe y su transaccion revela el sello. Entonces se publica lo que hace
//     falta para comprobarlo todo: sello, nonce, reglas, transacciones y operacion de NEAR Intents.
//
// Empieza en modo simulacion: calcula y lo cuenta, sin pagar. Pasar a real es un paso explicito
// («modo real»). En los dos modos, la politica firmada por el dueno sigue mandando: destino, maximo
// por pago y presupuesto diario los impone la Agent API, no este codigo.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress } from "ethers";
import { monedaDeToken } from "./config.mjs";
import { Aviso, describirError } from "./agente.mjs";
import { aAtomico, deAtomico, direccion } from "./politica.mjs";
import { nuevoSello } from "./sello.mjs";

const ENFRIAMIENTO_MS = 10 * 60_000;
const VERSION = "0.7.1";

function guardar(ruta, valor, modo = 0o600) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: modo });
  renameSync(`${ruta}.tmp`, ruta);
}
const leer = (ruta, porDefecto) => (existsSync(ruta) ? JSON.parse(readFileSync(ruta, "utf8")) : porDefecto);
const corta = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const claveDe = (x) => `${x.mercado}:${x.prestatario.toLowerCase()}`;
const mismo = (x, mercado, prestatario) => x.mercado.toLowerCase() === String(mercado).toLowerCase() && x.prestatario.toLowerCase() === String(prestatario).toLowerCase();

export class Defensa {
  /** @param {{agente: import("./agente.mjs").Agente, keeper: import("./keeper.mjs").Keeper|null, datos: string, web?: string|null, ahora?: () => number}} o */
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

  buscar(mercado, prestatario) {
    return this.prestamos().find((x) => mismo(x, mercado, prestatario)) ?? null;
  }

  /** Guarda un prestamo en el lugar del que hubiera; el anterior, con su sello, pasa a prestamos-anteriores.json
   * (si llego dinero a su direccion, el sello hace falta para crear la vault y devolverlo al dueno). */
  guardarPrestamo(nuevo) {
    const lista = this.prestamos();
    const anterior = lista.find((x) => mismo(x, nuevo.mercado, nuevo.prestatario));
    if (anterior && anterior.sello !== nuevo.sello) this.retirar(anterior);
    guardar(this.ruta("prestamos.json"), [...lista.filter((x) => !mismo(x, nuevo.mercado, nuevo.prestatario)), nuevo]);
  }

  retirar(x) {
    const viejos = leer(this.ruta("prestamos-anteriores.json"), []);
    viejos.push({ ...x, retirado: new Date(this.ahora()).toISOString() });
    guardar(this.ruta("prestamos-anteriores.json"), viejos);
  }

  modo() {
    return existsSync(this.ruta("modo")) ? readFileSync(this.ruta("modo"), "utf8").trim() : "simulacion";
  }

  ponerModo(m) {
    if (!["real", "simulacion"].includes(m)) throw new Aviso("modo: real o simulacion");
    writeFileSync(this.ruta("modo"), `${m}\n`, { mode: 0o600 });
    return m;
  }

  /** Protege un prestamo con una vault invisible: sella su direccion, la guarda y el dueno firma la
   * politica con esa direccion como destino. En BNB Chain no aparece nada hasta un rescate. */
  async proteger({ mercado, prestatario, dueno, caida = 10, disparo = 5, objetivo = 10 }) {
    if (!(caida >= 0 && caida < 90) || !(disparo > 0) || !(objetivo > disparo)) throw new Aviso("parametros no validos: caida 0-90, objetivo > disparo > 0 (puntos bajo el LLTV)");
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(mercado))) throw new Aviso(`mercado no valido: ${mercado}`);
    const pr = getAddress(direccion(prestatario));
    const du = getAddress(direccion(dueno ?? prestatario));
    const p = await this.agente.plan({ mercado, prestatario: pr, callado: true });
    const m = monedaDeToken(p.prestado.token);
    if (!m) throw new Aviso(`el prestamo es en ${p.prestado.simbolo}; el agente paga USDT o USDC`);
    if (p.broker) throw new Aviso("el mercado tiene broker: solo el broker puede repagar, una vault no sirve");
    if (p.decision === "sin_deuda") throw new Aviso("ese prestatario no tiene deuda en ese mercado");
    const s = nuevoSello({ caida, disparo, objetivo });
    const vault = await this.keeper.direccionSellada({ mercado, prestatario: pr, dueno: du, sello: s.sello });
    if (await this.keeper.tieneCodigo(vault)) throw new Error("la direccion sellada ya tiene codigo: no se protege");
    const simbolo = `${p.colateral.simbolo}/${p.prestado.simbolo}`;
    const nuevo = {
      mercado, prestatario: pr, dueno: du, vault, fabrica: this.keeper.contratos().fabrica,
      sello: s.sello, nonce: s.nonce, estrategia: s.texto,
      moneda: m.clave, caida: Number(caida), disparo: Number(disparo), objetivo: Number(objetivo), simbolo,
      estado: "pendiente", desde: new Date(this.ahora()).toISOString(),
    };
    // se guarda antes de pedir la firma: el sello no se pierde aunque algo se corte
    this.guardarPrestamo(nuevo);
    this.agente.decir(
      `Vault invisible para ${simbolo} de ${corta(pr)}: ${vault}`,
      "  No existe en BNB Chain y, sin su sello, nada la liga al prestamo. Ahora el dueno la firma como destino.",
    );
    const r = await this.agente.agregarDestino({
      destino: vault,
      moneda: m.clave,
      lineas: [
        `Protect the ${simbolo} loan of ${pr} with an invisible vault:`,
        `  ${vault}`,
        "It will not exist on BNB Chain until a rescue, and without its secret seal nothing links it to the loan.",
      ],
    });
    nuevo.estado = "armado";
    nuevo.armado = new Date(this.ahora()).toISOString();
    nuevo.firma = r?.correlation_id ?? null;
    this.guardarPrestamo(nuevo);
    this.agente.decir(
      `Protegido: ${simbolo} de ${corta(pr)} · dueno ${corta(du)}`,
      `  Disparo ${p.lltv_pct - nuevo.disparo} % · objetivo ${p.lltv_pct - nuevo.objetivo} % · caida prevista ${nuevo.caida} % con la accion cerrada · LTV ahora ${p.ltv_pct ?? "-"} %`,
      `  Codigo de recuperacion (guardalo; con el se puede crear la vault y retirar si se pierde el servidor):`,
      `    sello ${s.sello} · nonce ${s.nonce} · reglas ${s.texto}`,
      `  Modo: ${this.modo()}${this.modo() === "simulacion" ? " (calcula y avisa, no paga: «modo real» para pagar)" : ""}`,
    );
    return nuevo;
  }

  desproteger({ mercado, prestatario }) {
    const antes = this.prestamos();
    const fuera = antes.filter((x) => mismo(x, mercado, prestatario));
    for (const x of fuera) this.retirar(x);
    guardar(this.ruta("prestamos.json"), antes.filter((x) => !mismo(x, mercado, prestatario)));
    return fuera.length;
  }

  /** Paga lo que falte a la direccion sellada y crea y repaga en una transaccion. Devuelve el registro. */
  async rescate(x, { repago, token, m, motivo }) {
    const saldo = await this.keeper.saldoEn(x.vault, token);
    const falta = repago > saldo ? repago - saldo : 0n;
    let pago = null;
    if (falta > 0n) {
      pago = await this.agente.defender({ destino: x.vault, cantidad: deAtomico(falta, m.decimales), moneda: m.clave, motivo });
      if (pago?.status !== "SUCCESS") throw new Error(`el pago termino en ${pago?.status ?? "?"}${pago?.failure_code ? ` (${pago.failure_code})` : ""}`);
      const llegado = await this.keeper.esperarSaldoEn(x.vault, token, repago);
      if (llegado < repago) this.agente.decir(`AVISO: en la direccion sellada hay ${deAtomico(llegado, m.decimales)} ${m.simbolo}, menos de lo previsto; el rescate usa lo que haya.`);
    }
    const d = await this.keeper.crearYDefender({ mercado: x.mercado, prestatario: x.prestatario, dueno: x.dueno, sello: x.sello, maximo: repago });
    this.agente.decir(
      `Rescate: ${d.creada ? "vault creada y " : ""}${deAtomico(d.repagado, m.decimales)} ${m.simbolo} repagados en Lista en una transaccion · deuda ${deAtomico(d.deudaAntes, m.decimales)} -> ${deAtomico(d.deudaDespues, m.decimales)}`,
      `  Transaccion en BSC: https://bscscan.com/tx/${d.tx}`,
    );
    // la vault ya existe y su sello es publico
    if (!x.revelado) {
      x.revelado = { cuando: new Date(this.ahora()).toISOString(), tx: d.tx, bloque: d.bloque };
      this.guardarPrestamo(x);
    }
    return {
      cuando: new Date(this.ahora()).toISOString(),
      moneda: m.simbolo,
      pagado: deAtomico(falta, m.decimales),
      repagado: deAtomico(d.repagado, m.decimales),
      deuda_antes: deAtomico(d.deudaAntes, m.decimales),
      deuda_despues: deAtomico(d.deudaDespues, m.decimales),
      tx_rescate: d.tx,
      vault_creada: d.creada,
      tx_pago: pago?.details?.destination_tx_hash ?? null,
      op: pago?.correlation_id ?? null,
    };
  }

  /** Rescate a mano de un prestamo protegido: el plan si toca defender, o la cantidad indicada. */
  async rescatar({ mercado, prestatario, cantidad }) {
    const x = this.buscar(mercado, prestatario);
    if (!x) throw new Aviso("ese prestamo no esta protegido: «proteger»");
    if (x.estado !== "armado") throw new Aviso("falta la firma del dueno: repite «proteger»");
    const p = await this.agente.plan({ mercado: x.mercado, prestatario: x.prestatario, caida: x.caida, soloCerrada: true, disparo: x.disparo, objetivo: x.objetivo, callado: true });
    const m = monedaDeToken(p.prestado.token);
    if (!m) throw new Aviso(`el prestamo es en ${p.prestado.simbolo}; el agente paga USDT o USDC`);
    let repago;
    if (cantidad) {
      repago = aAtomico(cantidad, m.decimales);
      const deuda = BigInt(p.deuda_raw);
      const minimo = BigInt(p.prestamo_minimo_raw ?? 0);
      if (repago < deuda && deuda - repago < minimo + 2n) {
        // el tope, redondeado hacia abajo a centimos para leerlo
        const centimo = 10n ** BigInt(Math.max(0, m.decimales - 2));
        const tope = deuda > minimo + 2n ? ((deuda - minimo - 2n) / centimo) * centimo : 0n;
        throw new Aviso(`repagar ${cantidad} dejaria la deuda por debajo del minimo de Lista: como mucho ${deAtomico(tope, m.decimales)} ${m.simbolo}, o la deuda entera (${deAtomico(deuda, m.decimales)})`);
      }
    } else if (p.decision === "defender") {
      repago = BigInt(p.repago_raw);
    } else {
      throw new Aviso(`ahora no toca defender (${p.decision}): indica --cantidad para un rescate a mano`);
    }
    if (repago <= 0n) throw new Aviso("nada que repagar");
    const motivo = `Rescate a mano de ${x.simbolo}: repagar ${deAtomico(repago, m.decimales)} ${m.simbolo} (LTV ${p.ltv_pct ?? "-"} %)`;
    this.agente.decir(motivo);
    const estado = leer(this.ruta("defensa-estado.json"), {});
    const e = (estado[claveDe(x)] ??= {});
    e.ultima = await this.rescate(x, { repago, token: p.prestado.token, m, motivo });
    e.enfriamiento = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
    guardar(this.ruta("defensa-estado.json"), estado);
    this.publicar(estado, this.modo());
    return e.ultima;
  }

  /** Una pasada por todos los prestamos. Nunca lanza: cada fallo queda en el estado de su prestamo. */
  async ciclo() {
    const estado = leer(this.ruta("defensa-estado.json"), {});
    const modo = this.modo();
    for (const x of this.prestamos()) {
      const e = (estado[claveDe(x)] ??= {});
      e.revisado = new Date(this.ahora()).toISOString();
      if (x.estado !== "armado" || !x.sello) {
        e.error = x.sello ? null : "sin sello: protegelo de nuevo con «proteger»";
        continue; // pendiente de la firma del dueno: no se paga nada
      }
      try {
        const p = await this.agente.plan({ mercado: x.mercado, prestatario: x.prestatario, caida: x.caida, soloCerrada: true, disparo: x.disparo, objetivo: x.objetivo, callado: true });
        e.plan = { abierta: p.accion_abierta, ltv: p.ltv_pct, ltv_previsto: p.ltv_previsto_pct, caida: p.caida_pct, disparo: p.disparo_pct, objetivo: p.objetivo_pct, decision: p.decision, repago: p.repago, bloque: p.bloque };
        e.error = null;
        if (p.decision !== "defender") continue;
        if (e.enfriamiento && this.ahora() < Date.parse(e.enfriamiento)) {
          this.agente.decir(`[${x.simbolo}] toca defender, pero hubo una defensa hace poco: espero hasta ${e.enfriamiento}`);
          continue;
        }
        const m = monedaDeToken(p.prestado.token);
        if (!m) throw new Error(`el prestamo es en ${p.prestado.simbolo}; el agente paga USDT o USDC`);
        const repago = BigInt(p.repago_raw);
        const motivo = `LTV previsto ${p.ltv_previsto_pct}% (caida ${p.caida_pct}%, accion ${p.accion_abierta === false ? "cerrada" : "abierta"}) sobre el disparo ${p.disparo_pct}%: repagar ${p.repago} para volver al ${p.objetivo_pct}%`;
        if (modo !== "real") {
          const saldo = await this.keeper.saldoEn(x.vault, p.prestado.token);
          const falta = repago > saldo ? repago - saldo : 0n;
          this.agente.decir(`[${x.simbolo}] SIMULACION: pagaria ${deAtomico(falta, m.decimales)} ${m.simbolo} a la vault invisible y la crearia y repagaria en una transaccion. ${motivo}`);
          e.simulada = { cuando: e.revisado, pagaria: deAtomico(falta, m.decimales), moneda: m.simbolo, motivo };
          e.enfriamiento = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
          continue;
        }
        this.agente.decir(`[${x.simbolo}] RESCATE: ${motivo}`);
        e.ultima = await this.rescate(x, { repago, token: p.prestado.token, m, motivo });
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

  /** Lo publico. Antes de un rescate, solo cuantos prestamos hay protegidos: ni cuales, ni sus vaults.
   * Despues, todo lo que hace falta para comprobar el rescate. Nunca el saldo de la reserva ni claves. */
  publicar(estado, modo) {
    if (!this.web) return;
    const lista = this.prestamos();
    const rescatados = lista.filter((x) => x.revelado).map((x) => {
      const e = estado[claveDe(x)] ?? {};
      return {
        pair: x.simbolo,
        market: x.mercado,
        borrower: x.prestatario,
        owner: x.dueno,
        vault: x.vault,
        factory: x.fabrica,
        seal: x.sello,
        nonce: x.nonce,
        strategy: x.estrategia,
        protectedSince: x.armado ?? x.desde,
        revealedAt: x.revelado.cuando,
        revealTx: x.revelado.tx,
        checkedAt: e.revisado ?? null,
        stockOpen: e.plan?.abierta ?? null,
        ltvPct: e.plan?.ltv ?? null,
        forecastLtvPct: e.plan?.ltv_previsto ?? null,
        triggerPct: e.plan?.disparo ?? null,
        targetPct: e.plan?.objetivo ?? null,
        decision: e.plan?.decision ?? null,
        lastRescue: e.ultima ? { at: e.ultima.cuando, asset: e.ultima.moneda ?? null, paid: e.ultima.pagado ?? null, repaid: e.ultima.repagado, debtBefore: e.ultima.deuda_antes, debtAfter: e.ultima.deuda_despues, rescueTx: e.ultima.tx_rescate ?? e.ultima.tx_defend ?? null, paymentTx: e.ultima.tx_pago, nearOperation: e.ultima.op ?? null } : null,
        error: e.error ? "check failed" : null,
      };
    });
    const sellados = lista.filter((x) => x.estado === "armado" && !x.revelado).length;
    const fabrica = this.keeper?.contratos?.().fabrica ?? lista.find((x) => x.fabrica)?.fabrica ?? null;
    try {
      guardar(join(this.web, "defensa.json"), { version: VERSION, generatedAt: new Date(this.ahora()).toISOString(), mode: modo === "real" ? "live" : "simulation", factory: fabrica, sealedLoans: sellados, loans: rescatados }, 0o640);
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
