#!/usr/bin/env node
// shield-agente: el agente de Shield en NEAR Intents, desde la terminal del VPS.
//
//   sudo -u shield /srv/shield/bin/shield-agente <comando> [opciones]
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { Agente, Aviso, describirError } from "./agente.mjs";
import { claveApi, claveCopiloto, monedaDeToken, rpcBsc, rutas } from "./config.mjs";
import { Copiloto, analizar, aplicarPropuesta, mostrar } from "./copiloto.mjs";
import { Defensa } from "./defensa.mjs";
import { FABRICA_VERSION, Keeper, bnbTexto, importeTexto } from "./keeper.mjs";
import { existsSync, readFileSync } from "node:fs";

const AYUDA = `shield-agente: el agente de Shield en NEAR Intents

Una vez:
  red                         estado de la Agent API, del USDT de BSC y de la clave
  dueno                       crea la passkey del dueno (Face ID, en la pagina de Shield)
  crear --destino 0x.. [--destino 0x..] --presupuesto 50 --maximo 100 [--por-hora 6] [--moneda usdt --moneda usdc]
                              crea el agente; el dueno firma sus reglas con la passkey (por defecto, USDT y USDC)
Dinero:
  deposito [--cantidad 20] [--origen usdc]
                              direccion para meter USDT (o USDC) de BSC en el saldo confidencial
  saldo                       saldo confidencial del agente
  plan --mercado 0x.. --prestatario 0x.. [--caida 15]
                              lo que el vigia calcula que hay que repagar
  defender --destino 0x.. (--cantidad 10 [--moneda usdc] | --mercado 0x.. --prestatario 0x.. [--caida 15])
           [--motivo "..."] [--simular] [--defend]
                              paga la defensa desde el saldo confidencial a la vault;
                              con --defend, el keeper llama despues a defend en la vault
  probar-destino --destino 0x.. [--cantidad 1]
                              intenta pagar fuera de la politica: debe rechazarse
Control:
  politica                    reglas firmadas y presupuesto gastado hoy
  cambiar --destino 0x.. --presupuesto 50 --maximo 100
                              reglas nuevas (por ejemplo, la vault); el dueno las firma
  estado <op_...>             estado de una operacion
  prueba <op_...>             verifica la prueba criptografica de una operacion
  congelar | descongelar      el dueno para o reanuda el agente (firma con la passkey)
BNB Chain (keeper: cartera solo para gas, no puede llevarse nada):
  keeper [crear]              direccion y saldo de BNB del keeper (crear: la primera vez)
  fabrica                     despliega la fabrica de vaults invisibles (una vez; sustituye a una anterior)
  vault --mercado 0x.. --prestatario 0x..
                              crea ya la vault de un prestamo protegido (revela su sello); p. ej. para que el dueno retire
  defend --vault 0x..         el keeper llama a defend con lo que haya en una vault ya creada
Copiloto de riesgo (IA privada de NEAR AI, dentro de un TEE):
  copiloto --mercado 0x.. --prestatario 0x.. [--pregunta "..."] [--aplicar]
                              valora el riesgo del prestamo y propone reglas; cada respuesta se verifica
                              (firma de NEAR AI, Intel TDX y GPU NVIDIA). Con --aplicar, el dueno firma la propuesta
  copiloto-tee                comprueba ahora el TEE del modelo, sin preguntar nada
Defensa automatica (vaults invisibles):
  proteger --mercado 0x.. --prestatario 0x.. [--dueno 0x..] [--caida 10] [--disparo 5] [--objetivo 10]
                              sella la direccion de su vault y el dueno la firma como destino: en BSC no aparece nada
  rescatar --mercado 0x.. --prestatario 0x.. [--cantidad 2]
                              rescate ahora: paga a la vault invisible y el keeper la crea y repaga en una transaccion
  sello --mercado 0x.. --prestatario 0x..
                              codigo de recuperacion de la vault de un prestamo (privado: no lo compartas)
  desproteger --mercado 0x.. --prestatario 0x..
  prestamos                   prestamos protegidos y su ultimo estado
  modo [real|simulacion]      en simulacion calcula y avisa, no paga (es lo que hay al instalar)
  revisar                     una pasada ahora (la hace el servicio cada minuto)
  vigilar                     el bucle del servicio shield-defensa
`;

const opciones = {
  destino: { type: "string", multiple: true },
  presupuesto: { type: "string" },
  maximo: { type: "string" },
  "por-hora": { type: "string" },
  nombre: { type: "string" },
  cantidad: { type: "string" },
  origen: { type: "string" },
  moneda: { type: "string", multiple: true },
  mercado: { type: "string" },
  prestatario: { type: "string" },
  caida: { type: "string" },
  motivo: { type: "string" },
  simular: { type: "boolean" },
  defend: { type: "boolean" },
  dueno: { type: "string" },
  vault: { type: "string" },
  disparo: { type: "string" },
  objetivo: { type: "string" },
  pregunta: { type: "string" },
  aplicar: { type: "boolean" },
  modelo: { type: "string" },
  ayuda: { type: "boolean", short: "h" },
};

export async function main(argv, { io, api, keeper, copiloto } = {}) {
  const { values: o, positionals } = parseArgs({ args: argv, options: opciones, allowPositionals: true });
  const [cmd, arg] = positionals;
  const decir = (...l) => l.forEach((x) => io.decir(x));
  if (!cmd || o.ayuda || cmd === "ayuda") {
    decir(AYUDA);
    return 0;
  }
  api ??= createAgentApi({ apiKey: claveApi() });
  const ag = new Agente({ api, io });
  const uno = (x) => x?.[0];
  // SHIELD_CADENA y SHIELD_MOOLAH solo sirven para probar contra una cadena local
  keeper ??= () => new Keeper({ rpc: rpcBsc(), datos: rutas().datos, cadena: process.env.SHIELD_CADENA ? BigInt(process.env.SHIELD_CADENA) : undefined, moolah: process.env.SHIELD_MOOLAH });
  const defensa = (k) => new Defensa({ agente: ag, keeper: k, datos: rutas().datos, web: rutas().web });
  const numero = (x, def) => (x == null ? def : Number(x));
  copiloto ??= () => new Copiloto({ clave: claveCopiloto(), modelo: o.modelo });
  switch (cmd) {
    case "red": await ag.red(); break;
    case "dueno": await ag.registrarDueno(); break;
    case "crear":
      if (!o.destino?.length || !o.presupuesto || !o.maximo) throw new Aviso("crear necesita --destino, --presupuesto y --maximo");
      await ag.crear({ destinos: o.destino, presupuesto: o.presupuesto, maximo: o.maximo, porHora: o["por-hora"] ? Number(o["por-hora"]) : undefined, nombre: o.nombre, monedas: o.moneda });
      break;
    case "politica": await ag.politica(); break;
    case "cambiar":
      if (!o.destino?.length || !o.presupuesto || !o.maximo) throw new Aviso("cambiar necesita --destino, --presupuesto y --maximo (la politica entera)");
      await ag.cambiar({ destinos: o.destino, presupuesto: o.presupuesto, maximo: o.maximo, porHora: o["por-hora"] ? Number(o["por-hora"]) : undefined, monedas: o.moneda });
      break;
    case "deposito": await ag.deposito({ cantidad: o.cantidad, origen: o.origen }); break;
    case "saldo": await ag.saldo(); break;
    case "plan":
      if (!o.mercado || !o.prestatario) throw new Aviso("plan necesita --mercado y --prestatario");
      await ag.plan({ mercado: o.mercado, prestatario: o.prestatario, caida: o.caida ?? 0 });
      break;
    case "defender":
      if (!uno(o.destino)) throw new Aviso("defender necesita --destino (la vault)");
      await ag.defender({ destino: uno(o.destino), cantidad: o.cantidad, mercado: o.mercado, prestatario: o.prestatario, caida: o.caida ?? 0, motivo: o.motivo, simular: o.simular, keeper: o.defend ? keeper() : null, moneda: uno(o.moneda) });
      break;
    case "keeper": {
      const k = keeper();
      if (arg === "crear") {
        const nueva = !k.existe();
        const d = k.crear();
        decir(nueva ? `Keeper creado: ${d}` : `Ya habia keeper: ${d}`, "Envia a esa direccion unos 0,003 BNB por BNB Smart Chain, solo para gas. Su clave queda en el servidor y no se muestra.");
      } else if (!k.existe()) {
        decir("Todavia no hay keeper: «keeper crear».");
      } else {
        await k.comprobarRed();
        const c = k.contratos();
        const version = c.fabrica && c.fabrica_version !== FABRICA_VERSION ? " (version anterior: despliega la nueva con «fabrica»)" : "";
        decir(`Keeper: ${k.direccion()} · ${bnbTexto(await k.saldo())}`, `Fabrica: ${c.fabrica ?? "sin desplegar («fabrica»)"}${version}`);
      }
      break;
    }
    case "fabrica": {
      const k = keeper();
      const f = await k.desplegarFabrica();
      decir(f.nueva ? `Fabrica de vaults invisibles desplegada: ${f.fabrica} (${f.gas} de gas) · https://bscscan.com/tx/${f.tx}` : `La fabrica ya estaba: ${f.fabrica}`);
      if (f.sustituye) decir(`  Sustituye a la fabrica anterior ${f.sustituye}: sus vaults, si las hay, siguen funcionando igual.`);
      break;
    }
    case "vault": {
      if (!o.mercado || !o.prestatario) throw new Aviso("vault necesita --mercado y --prestatario de un prestamo protegido");
      const k = keeper();
      const d = defensa(k);
      const x = d.buscar(o.mercado, o.prestatario);
      if (!x?.sello) throw new Aviso("ese prestamo no esta protegido con una vault invisible: «proteger»");
      const v = await k.vault({ mercado: x.mercado, prestatario: x.prestatario, dueno: x.dueno, sello: x.sello });
      decir(v.nueva ? `Vault creada: ${v.vault} (${v.gas} de gas) · https://bscscan.com/tx/${v.tx}` : `La vault ya existia: ${v.vault}`);
      if (v.nueva && !x.revelado) d.guardarPrestamo({ ...x, revelado: { cuando: new Date().toISOString(), tx: v.tx, bloque: null } });
      const e = await k.estadoVault(v.vault);
      const sim = monedaDeToken(e.token)?.simbolo ?? "";
      decir(`  Prestatario ${e.prestatario} · dueno ${e.dueno} · deuda ${importeTexto(e.deuda, sim)} · saldo ${importeTexto(e.saldo, sim)}`);
      decir("  Lo que haya en ella solo puede repagar ese prestamo (defend) o volver al dueno (withdraw, firmado por el dueno).");
      break;
    }
    case "defend": {
      if (!o.vault) throw new Aviso("defend necesita --vault");
      const k = keeper();
      await ag.llamarDefend(k, o.vault, 0n);
      break;
    }
    case "proteger": {
      if (!o.mercado || !o.prestatario) throw new Aviso("proteger necesita --mercado y --prestatario");
      if (o.vault) throw new Aviso("proteger ya no lleva --vault: la vault invisible se sella sola");
      const k = keeper();
      await defensa(k).proteger({ mercado: o.mercado, prestatario: o.prestatario, dueno: o.dueno, caida: numero(o.caida, 10), disparo: numero(o.disparo, 5), objetivo: numero(o.objetivo, 10) });
      break;
    }
    case "rescatar": {
      if (!o.mercado || !o.prestatario) throw new Aviso("rescatar necesita --mercado y --prestatario");
      const k = keeper();
      await defensa(k).rescatar({ mercado: o.mercado, prestatario: o.prestatario, cantidad: o.cantidad });
      break;
    }
    case "copiloto": {
      if (!o.mercado || !o.prestatario) throw new Aviso("copiloto necesita --mercado y --prestatario");
      const k = o.aplicar ? keeper() : null;
      const d = defensa(k);
      decir("Reuniendo los hechos del prestamo y preguntando al modelo en su TEE...");
      const a = await analizar({ agente: ag, defensa: d, copiloto: copiloto(), mercado: o.mercado, prestatario: o.prestatario, pregunta: o.pregunta ?? "", datos: rutas().datos });
      decir("");
      mostrar(decir, a);
      if (!o.aplicar) {
        if (a.informe.propuesta && a.verificacion.ok) decir("", "Para aplicar la propuesta: repite la orden con --aplicar (sellara una vault nueva con esas reglas y firmaras con Face ID).");
        break;
      }
      await aplicarPropuesta({ analisis: a, defensa: d, dueno: o.dueno, decir });
      break;
    }
    case "copiloto-tee": {
      const c = copiloto();
      decir(`Comprobando el TEE de ${c.modelo} en NEAR AI, con un nonce nuevo...`);
      const t = await c.comprobarTee();
      if (!t.claves.length) throw new Aviso("NEAR AI no ha dado ninguna atestacion para ese modelo");
      let todas = true;
      for (const x of t.claves) {
        const ok = x.tdx.ok && x.gpu.ok;
        todas &&= ok;
        decir(
          `Clave ${x.clave}: ${ok ? "verificada" : "SIN VERIFICAR"}`,
          `  Intel TDX: ${x.tdx.estado ? `cita firmada por Intel (${x.tdx.estado}); report_data ${x.tdx.liga_clave ? "lleva la clave" : "NO lleva la clave"} y ${x.tdx.liga_nonce ? "nuestro nonce" : "NO nuestro nonce"}` : x.tdx.motivo}`,
          `  GPU NVIDIA: ${x.gpu.gpus ? `NRAS ${x.gpu.veredicto ? "la da por buena" : "NO la da por buena"} (${x.gpu.gpus.map((g) => g.modelo ?? g.id).join(", ")}), nonce ${x.gpu.nonce_ok && x.gpu.eat_nonce_ok ? "nuestro" : "DISTINTO"}` : x.gpu.motivo}`,
        );
      }
      decir(todas ? "El modelo corre en un TEE atestado ahora mismo." : "Alguna clave no se ha podido verificar.");
      break;
    }
    case "sello": {
      if (!o.mercado || !o.prestatario) throw new Aviso("sello necesita --mercado y --prestatario");
      const x = defensa(null).buscar(o.mercado, o.prestatario);
      if (!x?.sello) throw new Aviso("ese prestamo no esta protegido con una vault invisible");
      decir(`Vault ${x.vault} (${x.revelado ? "ya creada: su sello es publico" : "invisible: no lo compartas"})`, `  fabrica ${x.fabrica}`, `  mercado ${x.mercado}`, `  prestatario ${x.prestatario} · dueno ${x.dueno}`, `  sello ${x.sello}`, `  nonce ${x.nonce}`, `  reglas ${x.estrategia}`);
      break;
    }
    case "desproteger": {
      if (!o.mercado || !o.prestatario) throw new Aviso("desproteger necesita --mercado y --prestatario");
      const n = defensa(null).desproteger({ mercado: o.mercado, prestatario: o.prestatario });
      decir(n ? "Prestamo quitado de la defensa automatica." : "Ese prestamo no estaba protegido.");
      break;
    }
    case "prestamos": {
      const d = defensa(null);
      const lista = d.prestamos();
      decir(`Modo: ${d.modo()} · ${lista.length} prestamos protegidos`);
      const f = `${rutas().datos}/defensa-estado.json`;
      const est = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
      for (const x of lista) {
        const e = est[`${x.mercado}:${x.prestatario.toLowerCase()}`] ?? {};
        decir(`  ${x.simbolo} · ${x.estado ?? "-"} · ${x.revelado ? "vault creada" : "vault invisible"} ${x.vault} · caida ${x.caida} %`);
        if (e.plan) decir(`    ${e.revisado}: LTV ${e.plan.ltv ?? "-"} % · previsto ${e.plan.ltv_previsto ?? "-"} % · disparo ${e.plan.disparo} % · ${e.plan.decision}`);
        if (e.ultima) decir(`    ultimo rescate ${e.ultima.cuando}: ${e.ultima.repagado} ${e.ultima.moneda ?? ""} repagados · https://bscscan.com/tx/${e.ultima.tx_rescate ?? e.ultima.tx_defend}`);
        if (e.error) decir(`    ultimo error: ${e.error}`);
      }
      break;
    }
    case "modo": {
      const d = defensa(null);
      if (arg) {
        d.ponerModo(arg);
        decir(arg === "real" ? "Modo real: el servicio pagara y llamara a defend cuando toque, dentro de la politica firmada." : "Modo simulacion: el servicio calcula y avisa, no paga.");
      } else {
        decir(`Modo: ${d.modo()}`);
      }
      break;
    }
    case "revisar": {
      const k = keeper();
      await defensa(k).ciclo();
      break;
    }
    case "vigilar": {
      const k = keeper();
      await defensa(k).bucle();
      break;
    }
    case "probar-destino":
      if (!uno(o.destino)) throw new Aviso("probar-destino necesita --destino");
      await ag.probarDestino({ destino: uno(o.destino), cantidad: o.cantidad, moneda: uno(o.moneda) });
      break;
    case "estado":
      if (!arg) throw new Aviso("estado necesita el id de la operacion");
      await ag.estado(arg);
      break;
    case "prueba":
      if (!arg) throw new Aviso("prueba necesita el id de la operacion");
      await ag.prueba(arg);
      break;
    case "congelar": await ag.congelar(); break;
    case "descongelar": await ag.descongelar(); break;
    default:
      throw new Aviso(`comando desconocido: ${cmd} (ver «ayuda»)`);
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/cli.mjs")) {
  // la terminal solo se abre si hay que preguntar algo (sin el «>» suelto de antes)
  let rl = null;
  const io = {
    decir: (t) => console.log(t),
    preguntar: (t) => {
      rl ??= createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
      return rl.question(t);
    },
  };
  // una peticion de fondo de ethers que llega tarde no es un fallo de la orden: la orden ya termino
  process.on("unhandledRejection", (e) => {
    if (/provider destroyed|cancelled request/.test(String(e?.message))) return;
    console.error(`ERROR: ${describirError(e)}`);
    process.exit(1);
  });
  main(process.argv.slice(2), { io })
    .then((c) => {
      rl?.close();
      // sale al acabar, sin esperar a las consultas periodicas que ethers deja abiertas
      process.exit(c);
    })
    .catch((e) => {
      rl?.close();
      console.error(`ERROR: ${describirError(e)}`);
      process.exit(1);
    });
}
