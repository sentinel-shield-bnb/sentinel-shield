// Automatic defense with invisible vaults: every minute, for each protected loan, the watcher computes
// the plan and, when due, the agent pays from the confidential balance to the sealed address of the
// loan's vault and the keeper deploys it and repays in the same transaction.
//
// Private before, provable after:
//   - Protecting a loan leaves nothing on BNB Chain. Its vault's address depends on a secret seal
//     (sello.mjs), known only to this server and to the policy the owner signs.
//   - The public data (datos/defensa.json) does not say which loans are protected, only how many.
//   - After a rescue the vault exists and its transaction reveals the seal. Then everything needed to
//     check it is published: seal, nonce, rules, transactions and the NEAR Intents operation.
//
// It starts in simulation mode: it computes and logs without paying. Going live is an explicit step
// («mode live»). In both modes the owner's signed policy rules: the Agent API, not this code, enforces
// the destinations, the per-payment limit and the daily budget.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress } from "ethers";
import { monedaDeToken } from "./config.mjs";
import { Aviso, describirError } from "./agente.mjs";
import { aAtomico, deAtomico, direccion } from "./politica.mjs";
import { nuevoSello } from "./sello.mjs";

const ENFRIAMIENTO_MS = 10 * 60_000;
const VERSION = "0.10.1";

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

  /** Saves a loan in place of any existing one. The old one, with its seal, moves to
   * prestamos-anteriores.json: if money reached its address, the seal is needed to deploy the vault
   * and return the money to the owner. */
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

  /** The mode as shown to people: live or simulation. */
  modoEn() {
    return this.modo() === "real" ? "live" : "simulation";
  }

  ponerModo(m) {
    if (!["real", "simulacion"].includes(m)) throw new Aviso("mode: live or simulation");
    writeFileSync(this.ruta("modo"), `${m}\n`, { mode: 0o600 });
    return m;
  }

  /** Protects a loan with an invisible vault: seals its address, saves it, and the owner signs the
   * policy with that address as a destination. Nothing appears on BNB Chain until a rescue. */
  async proteger({ mercado, prestatario, dueno, caida = 10, disparo = 5, objetivo = 10 }) {
    if (!(caida >= 0 && caida < 90) || !(disparo > 0) || !(objetivo > disparo)) throw new Aviso("invalid rules: drop 0-90, target > trigger > 0 (points below the LLTV)");
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(mercado))) throw new Aviso(`invalid market: ${mercado}`);
    const pr = getAddress(direccion(prestatario));
    const du = getAddress(direccion(dueno ?? prestatario));
    const p = await this.agente.plan({ mercado, prestatario: pr, callado: true });
    const m = monedaDeToken(p.prestado.token);
    if (!m) throw new Aviso(`the loan is in ${p.prestado.simbolo}; the agent pays USDT or USDC`);
    if (p.broker) throw new Aviso("the market has a broker: only the broker can repay, so a vault cannot help");
    if (p.decision === "sin_deuda") throw new Aviso("that borrower has no debt in that market");
    const s = nuevoSello({ caida, disparo, objetivo });
    const vault = await this.keeper.direccionSellada({ mercado, prestatario: pr, dueno: du, sello: s.sello });
    if (await this.keeper.tieneCodigo(vault)) throw new Error("the sealed address already has code: not protecting");
    const simbolo = `${p.colateral.simbolo}/${p.prestado.simbolo}`;
    const nuevo = {
      mercado, prestatario: pr, dueno: du, vault, fabrica: this.keeper.contratos().fabrica,
      sello: s.sello, nonce: s.nonce, estrategia: s.texto,
      moneda: m.clave, caida: Number(caida), disparo: Number(disparo), objetivo: Number(objetivo), simbolo,
      estado: "pendiente", desde: new Date(this.ahora()).toISOString(),
    };
    // saved before asking for the signature, so the seal is not lost if something breaks
    this.guardarPrestamo(nuevo);
    this.agente.decir(
      `Invisible vault for ${simbolo} of ${corta(pr)}: ${vault}`,
      "  It does not exist on BNB Chain and, without its seal, nothing links it to the loan. Now the owner signs it as a destination.",
    );
    const r = await this.agente.agregarDestino({
      destino: vault,
      moneda: m.clave,
      vault: { v: vault, mercado, prestatario: pr, dueno: du, nonce: s.nonce, reglas: s.texto, fabrica: nuevo.fabrica },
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
      `Protected: ${simbolo} of ${corta(pr)} · owner ${corta(du)}`,
      `  Trigger ${p.lltv_pct - nuevo.disparo} % · target ${p.lltv_pct - nuevo.objetivo} % · forecast drop ${nuevo.caida} % while the stock is closed · LTV now ${p.ltv_pct ?? "-"} %`,
      `  Recovery code (keep it: with it the vault can be deployed and withdrawn from if the server is lost):`,
      `    seal ${s.sello} · nonce ${s.nonce} · rules ${s.texto}`,
      `  Mode: ${this.modoEn()}${this.modo() === "simulacion" ? " (computes and logs, does not pay: «mode live» to pay)" : ""}`,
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

  /** Pays whatever the sealed address is missing, then deploys and repays in one transaction. Returns the record. */
  async rescate(x, { repago, token, m, motivo }) {
    const saldo = await this.keeper.saldoEn(x.vault, token);
    const falta = repago > saldo ? repago - saldo : 0n;
    let pago = null;
    if (falta > 0n) {
      pago = await this.agente.defender({ destino: x.vault, cantidad: deAtomico(falta, m.decimales), moneda: m.clave, motivo });
      if (pago?.status !== "SUCCESS") throw new Error(`the payment ended in ${pago?.status ?? "?"}${pago?.failure_code ? ` (${pago.failure_code})` : ""}`);
      const llegado = await this.keeper.esperarSaldoEn(x.vault, token, repago);
      if (llegado < repago) this.agente.decir(`WARNING: the sealed address holds ${deAtomico(llegado, m.decimales)} ${m.simbolo}, less than expected; the rescue uses what is there.`);
    }
    const d = await this.keeper.crearYDefender({ mercado: x.mercado, prestatario: x.prestatario, dueno: x.dueno, sello: x.sello, maximo: repago });
    this.agente.decir(
      `Rescue: ${d.creada ? "vault deployed and " : ""}${deAtomico(d.repagado, m.decimales)} ${m.simbolo} repaid on Lista in one transaction · debt ${deAtomico(d.deudaAntes, m.decimales)} -> ${deAtomico(d.deudaDespues, m.decimales)}`,
      `  BSC transaction: https://bscscan.com/tx/${d.tx}`,
    );
    // the vault now exists and its seal is public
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

  /** Manual rescue of a protected loan: the plan's amount if a defense is due, or the amount given. */
  async rescatar({ mercado, prestatario, cantidad }) {
    const x = this.buscar(mercado, prestatario);
    if (!x) throw new Aviso("that loan is not protected: «protect»");
    if (x.estado !== "armado") throw new Aviso("the owner has not signed yet: run «protect» again");
    const p = await this.agente.plan({ mercado: x.mercado, prestatario: x.prestatario, caida: x.caida, soloCerrada: true, disparo: x.disparo, objetivo: x.objetivo, callado: true });
    const m = monedaDeToken(p.prestado.token);
    if (!m) throw new Aviso(`the loan is in ${p.prestado.simbolo}; the agent pays USDT or USDC`);
    let repago;
    if (cantidad) {
      repago = aAtomico(cantidad, m.decimales);
      const deuda = BigInt(p.deuda_raw);
      const minimo = BigInt(p.prestamo_minimo_raw ?? 0);
      if (repago < deuda && deuda - repago < minimo + 2n) {
        // the cap, rounded down to cents so it reads well
        const centimo = 10n ** BigInt(Math.max(0, m.decimales - 2));
        const tope = deuda > minimo + 2n ? ((deuda - minimo - 2n) / centimo) * centimo : 0n;
        throw new Aviso(`repaying ${cantidad} would leave the debt below Lista's minimum loan: at most ${deAtomico(tope, m.decimales)} ${m.simbolo}, or the whole debt (${deAtomico(deuda, m.decimales)})`);
      }
    } else if (p.decision === "defender") {
      repago = BigInt(p.repago_raw);
    } else {
      throw new Aviso(`no defense is due now (${p.decision}): give --amount for a manual rescue`);
    }
    if (repago <= 0n) throw new Aviso("nothing to repay");
    const motivo = `Manual rescue of ${x.simbolo}: repay ${deAtomico(repago, m.decimales)} ${m.simbolo} (LTV ${p.ltv_pct ?? "-"} %)`;
    this.agente.decir(motivo);
    const estado = leer(this.ruta("defensa-estado.json"), {});
    const e = (estado[claveDe(x)] ??= {});
    e.ultima = await this.rescate(x, { repago, token: p.prestado.token, m, motivo });
    e.enfriamiento = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
    guardar(this.ruta("defensa-estado.json"), estado);
    // from the terminal the website folder is out of reach by design; the service publishes it
    this.publicar(estado, this.modo(), { desdeCli: true });
    return e.ultima;
  }

  /** One pass over every loan. It never throws: each failure is recorded in its loan's state. */
  async ciclo() {
    const estado = leer(this.ruta("defensa-estado.json"), {});
    const modo = this.modo();
    for (const x of this.prestamos()) {
      const e = (estado[claveDe(x)] ??= {});
      e.revisado = new Date(this.ahora()).toISOString();
      if (x.estado !== "armado" || !x.sello) {
        e.error = x.sello ? null : "no seal: protect it again with «protect»";
        continue; // awaiting the owner's signature: nothing is paid
      }
      try {
        const p = await this.agente.plan({ mercado: x.mercado, prestatario: x.prestatario, caida: x.caida, soloCerrada: true, disparo: x.disparo, objetivo: x.objetivo, callado: true });
        e.plan = { abierta: p.accion_abierta, fuera_de_horario: p.fuera_de_horario ?? null, ltv: p.ltv_pct, ltv_previsto: p.ltv_previsto_pct, caida: p.caida_pct, disparo: p.disparo_pct, objetivo: p.objetivo_pct, decision: p.decision, repago: p.repago, bloque: p.bloque };
        e.error = null;
        if (p.decision !== "defender") continue;
        if (e.enfriamiento && this.ahora() < Date.parse(e.enfriamiento)) {
          this.agente.decir(`[${x.simbolo}] a defense is due, but there was one recently: waiting until ${e.enfriamiento}`);
          continue;
        }
        const m = monedaDeToken(p.prestado.token);
        if (!m) throw new Error(`the loan is in ${p.prestado.simbolo}; the agent pays USDT or USDC`);
        const repago = BigInt(p.repago_raw);
        const motivo = `Forecast LTV ${p.ltv_previsto_pct}% (drop ${p.caida_pct}%, ${p.accion_abierta === false ? "stock switched off on Lista" : p.fuera_de_horario ? "New York closed" : "New York open"}) above the ${p.disparo_pct}% trigger: repay ${p.repago} to get back to ${p.objetivo_pct}%`;
        if (modo !== "real") {
          const saldo = await this.keeper.saldoEn(x.vault, p.prestado.token);
          const falta = repago > saldo ? repago - saldo : 0n;
          this.agente.decir(`[${x.simbolo}] SIMULATION: would pay ${deAtomico(falta, m.decimales)} ${m.simbolo} to the invisible vault, then deploy it and repay in one transaction. ${motivo}`);
          e.simulada = { cuando: e.revisado, pagaria: deAtomico(falta, m.decimales), moneda: m.simbolo, motivo };
          e.enfriamiento = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
          continue;
        }
        this.agente.decir(`[${x.simbolo}] RESCUE: ${motivo}`);
        e.ultima = await this.rescate(x, { repago, token: p.prestado.token, m, motivo });
        e.enfriamiento = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
      } catch (err) {
        e.error = describirError(err);
        // after a failure with money at stake, do not retry straight away
        e.enfriamiento = new Date(this.ahora() + ENFRIAMIENTO_MS).toISOString();
        this.agente.decir(`[${x.simbolo}] ERROR: ${e.error}`);
      }
    }
    guardar(this.ruta("defensa-estado.json"), estado);
    this.publicar(estado, modo);
    return estado;
  }

  /** The public data. Before a rescue, only how many loans are protected: not which, nor their vaults.
   * After it, everything needed to check the rescue. Never the reserve's balance, never keys. */
  publicar(estado, modo, { desdeCli = false } = {}) {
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
      if (desdeCli && e.code === "EACCES") this.agente.decir("The website shows this within a minute: the shield-defensa service publishes it on its next pass.");
      else this.agente.decir(`WARNING: cannot write ${this.web}/defensa.json (${e.code ?? e.message}); the defense keeps running`);
    }
  }

  async bucle({ cadaMs = 60_000, parar = () => false } = {}) {
    this.agente.decir(`Shield automatic defense: ${this.prestamos().length} loans, ${this.modoEn()} mode, one pass every ${cadaMs / 1000} s`);
    while (!parar()) {
      const t0 = this.ahora();
      try {
        await this.ciclo();
      } catch (err) {
        this.agente.decir(`ERROR in the pass: ${describirError(err)}`);
      }
      const espera = Math.max(1000, cadaMs - (this.ahora() - t0));
      await new Promise((r) => setTimeout(r, espera));
    }
  }
}
