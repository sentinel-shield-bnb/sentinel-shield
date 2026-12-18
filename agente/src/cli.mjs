#!/usr/bin/env node
// shield-agente: el agente de Shield en NEAR Intents, desde la terminal del VPS.
//
//   sudo -u shield /srv/shield/bin/shield-agente <comando> [opciones]
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { Agente, Aviso, describirError } from "./agente.mjs";
import { claveApi } from "./config.mjs";

const AYUDA = `shield-agente: el agente de Shield en NEAR Intents

Una vez:
  red                         estado de la Agent API, del USDT de BSC y de la clave
  dueno                       crea la passkey del dueno (Face ID, en la pagina de Shield)
  crear --destino 0x.. [--destino 0x..] --presupuesto 50 --maximo 100 [--por-hora 6]
                              crea el agente; el dueno firma sus reglas con la passkey
Dinero:
  deposito [--cantidad 20] [--origen usdc]
                              direccion para meter USDT (o USDC, que se convierte) de BSC en el saldo confidencial
  saldo                       saldo confidencial del agente
  plan --mercado 0x.. --prestatario 0x.. [--caida 15]
                              lo que el vigia calcula que hay que repagar
  defender --destino 0x.. (--cantidad 10 | --mercado 0x.. --prestatario 0x.. [--caida 15])
           [--motivo "..."] [--simular]
                              paga la defensa desde el saldo confidencial a la vault
  probar-destino --destino 0x.. [--cantidad 1]
                              intenta pagar fuera de la politica: debe rechazarse
Control:
  politica                    reglas firmadas y presupuesto gastado hoy
  cambiar --destino 0x.. --presupuesto 50 --maximo 100
                              reglas nuevas (por ejemplo, la vault); el dueno las firma
  estado <op_...>             estado de una operacion
  prueba <op_...>             verifica la prueba criptografica de una operacion
  congelar | descongelar      el dueno para o reanuda el agente (firma con la passkey)
`;

const opciones = {
  destino: { type: "string", multiple: true },
  presupuesto: { type: "string" },
  maximo: { type: "string" },
  "por-hora": { type: "string" },
  nombre: { type: "string" },
  cantidad: { type: "string" },
  origen: { type: "string" },
  mercado: { type: "string" },
  prestatario: { type: "string" },
  caida: { type: "string" },
  motivo: { type: "string" },
  simular: { type: "boolean" },
  ayuda: { type: "boolean", short: "h" },
};

export async function main(argv, { io, api } = {}) {
  const { values: o, positionals } = parseArgs({ args: argv, options: opciones, allowPositionals: true });
  const [cmd, arg] = positionals;
  if (!cmd || o.ayuda || cmd === "ayuda") {
    io.decir(AYUDA);
    return 0;
  }
  api ??= createAgentApi({ apiKey: claveApi() });
  const ag = new Agente({ api, io });
  const uno = (x) => x?.[0];
  switch (cmd) {
    case "red": await ag.red(); break;
    case "dueno": await ag.registrarDueno(); break;
    case "crear":
      if (!o.destino?.length || !o.presupuesto || !o.maximo) throw new Aviso("crear necesita --destino, --presupuesto y --maximo");
      await ag.crear({ destinos: o.destino, presupuesto: o.presupuesto, maximo: o.maximo, porHora: o["por-hora"] ? Number(o["por-hora"]) : undefined, nombre: o.nombre });
      break;
    case "politica": await ag.politica(); break;
    case "cambiar":
      if (!o.destino?.length || !o.presupuesto || !o.maximo) throw new Aviso("cambiar necesita --destino, --presupuesto y --maximo (la politica entera)");
      await ag.cambiar({ destinos: o.destino, presupuesto: o.presupuesto, maximo: o.maximo, porHora: o["por-hora"] ? Number(o["por-hora"]) : undefined });
      break;
    case "deposito": await ag.deposito({ cantidad: o.cantidad, origen: o.origen }); break;
    case "saldo": await ag.saldo(); break;
    case "plan":
      if (!o.mercado || !o.prestatario) throw new Aviso("plan necesita --mercado y --prestatario");
      await ag.plan({ mercado: o.mercado, prestatario: o.prestatario, caida: o.caida ?? 0 });
      break;
    case "defender":
      if (!uno(o.destino)) throw new Aviso("defender necesita --destino (la vault)");
      await ag.defender({ destino: uno(o.destino), cantidad: o.cantidad, mercado: o.mercado, prestatario: o.prestatario, caida: o.caida ?? 0, motivo: o.motivo, simular: o.simular });
      break;
    case "probar-destino":
      if (!uno(o.destino)) throw new Aviso("probar-destino necesita --destino");
      await ag.probarDestino({ destino: uno(o.destino), cantidad: o.cantidad });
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
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  const io = { decir: (t) => console.log(t), preguntar: (t) => rl.question(t) };
  main(process.argv.slice(2), { io })
    .then((c) => {
      rl.close();
      process.exitCode = c;
    })
    .catch((e) => {
      rl.close();
      console.error(`ERROR: ${describirError(e)}`);
      process.exitCode = 1;
    });
}
