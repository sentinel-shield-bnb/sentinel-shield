#!/usr/bin/env node
// shield-agente: Shield's agent on NEAR Intents, from the server's terminal.
//
//   sudo -u shield /srv/shield/bin/shield-agente <command> [options]
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { formatEther } from "ethers";
import { Agente, Aviso, describirError } from "./agente.mjs";
import { MONEDAS, ORIGEN, ZEC_ASSET, claveApi, claveCopiloto, monedaDeAsset, monedaDeToken, rpcBsc, rpcEnvio, rutas } from "./config.mjs";
import { Alertas } from "./alertas.mjs";
import { anotarEstado } from "./estado.mjs";
import { Charla, abrirCharla, charlaAbierta, ENSAYO } from "./charla.mjs";
import { Identidad, REGISTRO_ERC8004 } from "./identidad.mjs";
import { Copiloto, analizar, aplicarPropuesta, mostrar } from "./copiloto.mjs";
import { Defensa, proximoRescate } from "./defensa.mjs";
import { guardarDepositos, leerDepositos, lineaDeposito } from "./depositos.mjs";
import { FABRICA_VERSION, Keeper, bnbTexto, importeTexto } from "./keeper.mjs";
import { POR_DIA, TODOS, desinvitar, enlaceInvitado, estaAbierto, invitar, leerInvitados, pedidos, porHora } from "./invitados.mjs";
import { Garantia } from "./garantia.mjs";
import { Gemelos, leerPar, preguntar, seguir } from "./gemelos.mjs";
import { deAtomico } from "./politica.mjs";
import { ErrorRecarga, Recarga, lineaRecarga } from "./recarga.mjs";
import { comprobarPrueba, referenciaDe, reunirPrueba } from "./recibo.mjs";
import { cuentaDeRobos } from "./robo.mjs";
import { Retirada, destinoDe, salidaPendiente } from "./retirada.mjs";
import { ordenPuerta } from "./informe.mjs";
import { enlaceAuditor, enlacePanel, leerAuditor, leerClavePanel, nuevaClavePanel, nuevoAuditor, quitarAuditor } from "./panel.mjs";
import { porLaPuerta } from "./puerta.mjs";
import { SECRETOS, guardarSecreto, hay } from "./secretos.mjs";
import { guardarGente, leerGente, personas } from "./gente.mjs";
import { ensayarAgente } from "./personas.mjs";
import { ACCIONES_MESA, BASTA_MESA, REGLAS_MESA, enEspera, guardarMesa, leerMesa, sitioEnMesa, visitas } from "./mesa.mjs";
import { empaquetarTraslado, guardarTraslado, leerTraslado, publicarCubierta, reflejar, reunirTraslado } from "./traslado.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const AYUDA = `shield-agente: Shield's agent on NEAR Intents, from the server's terminal

Once:
  network                     status of the Agent API, BSC USDT and the API key
  owner                       creates the owner's passkey (Face ID, on Shield's page)
  create --destination 0x.. [--destination 0x..] --budget 50 --max 100 [--per-hour 6] [--asset usdt --asset usdc]
                              creates the agent; the owner signs its rules with the passkey (USDT and USDC by default)
Money:
  deposit [--amount 20] [--from usdc] [--chain base] [--to usdc]
                              address to move USDT (or USDC) into the confidential balance; with --chain, from
                              another network: it lands as BSC USDT/USDC (--to), with no link to the loan on BNB Chain
  deposit --from zec [--amount 0.05] [--keep]
                              a top-up in ZEC, from a shielded balance: it also prints the link to its page, with the
                              QR code and each step until the money is in the reserve. It turns into USDC on the way;
                              with --keep it stays in ZEC, as invisible collateral
  deposit list                your top-ups: when, how much, whether the reserve has it, and each one's operation
  deposit show <op_...|last> [--tx <Zcash transaction>] | deposit hide <op_...|last>
                              shows a finished ZEC top-up of yours on the public ZEC page, with NEAR's receipt
  balance                     the agent's confidential balance
  zec                         the invisible collateral: ZEC that waits in the reserve and is sold only when the loan
                              needs it. How much there is, what of it counts, and what has been sold
  zec on | zec off            lets the agent change ZEC and dollars into each other inside the confidential balance,
                              or stops it (one owner signature each)
  zec buy --amount 10         turns dollars of the reserve into ZEC, where nobody sees it
  zec sell --amount 5|all     turns ZEC back into dollars
  plan --market 0x.. --borrower 0x.. [--drop 15]
                              what the watcher computes should be repaid
  pay --destination 0x.. (--amount 10 [--asset usdc] | --market 0x.. --borrower 0x.. [--drop 15])
      [--reason "..."] [--dry-run] [--defend]
                              pays a defense from the confidential balance;
                              with --defend, the keeper then calls defend on the vault
  test-destination --destination 0x.. [--amount 1]
                              tries to pay outside the policy: it must be refused
Control:
  policy                      signed rules and budget spent today
  change --destination 0x.. --budget 50 --max 100
                              new rules; the owner signs them
  status <op_...>             status of an operation
  receipt <op_...|address or file of a published receipt> [--out receipt.json]
                              NEAR's receipt of a payment or a top-up, checked against its public log. A published one
                              (https://shield.h10xindex.xyz/datos/recibo-op_....json) needs no key: anyone can run this
  proof <op_...>              verifies an operation's cryptographic proof
  cash-out [--to <u1... or 0x...> --amount 5|all] [--asset zec] [--dry-run]
                              takes money out of the reserve: to your Zcash address, shielded and with nothing on
                              BNB Chain, or to a wallet on BNB Chain. The owner signs twice: to open that way out
                              and, some minutes later, to close it. Cut halfway, it goes on where it stopped.
                              With --asset zec, the ZEC you kept goes back as it came
  cash-out --close            closes a way out that stayed open
  freeze | unfreeze           the owner stops or resumes the agent (passkey signature)
  key-grant                   gives the agent a key that never leaves this server: the owner signs a grant bound
                              to it, and every request is signed by the key (no bearer token)
  revoke-token                once the key works, revokes the old token grant and deletes the token from here
  revoke-others               revokes every grant of the agent but the key used here (after moving into the enclave)
  take-over                   makes this agent, here, the only one that defends: a key of its own that works and its sealed
                              vaults in the signed rules (the owner signs what is missing), and every other key revoked.
                              To come back from the enclave to the server, or the other way round
  check-signing [grant]       asks NEAR for an unchanged policy (or, with grant, a grant bound to a throwaway
                              key) and shows what the passkey would sign, as the owner's page checks it (signs nothing)
BNB Chain (keeper: a gas-only wallet that cannot take anything):
  keeper [create]             keeper address, BNB balance and how many rescues it pays for (create: the first time)
  keeper fund --chain base --amount 2 --refund 0x.. [--from usdc]
                              gas from another network: 1Click gives a deposit address there, and what you send
                              arrives as BNB at the keeper, from NEAR Intents' wallets (no link to yours).
                              --refund: your address on that network, where a failed swap goes back
  keeper fund status          how each top-up is going
  keeper new                  prepares a new keeper that has never touched your wallets; fund it with «keeper fund»
                              and it takes over by itself once it has gas for a few rescues
  keeper retire --to 0x.. [--all]
                              sends the BNB left in replaced keepers to your wallet; with --all, the current one's
                              too, to switch Shield off (it ties that keeper to your wallet)
  factory                     deploys the invisible-vault factory (once; replaces an older one)
  vault --market 0x.. --borrower 0x..
                              deploys a protected loan's vault now (reveals its seal), e.g. so the owner can withdraw
  defend --vault 0x..         the keeper calls defend with whatever an existing vault holds
Risk copilot (NEAR AI private inference, inside a TEE):
  copilot --market 0x.. --borrower 0x.. [--question "..."] [--apply] [--lang es]
                              rates the loan's risk and proposes rules; every answer is verified
                              (NEAR AI signature, Intel TDX, NVIDIA GPU). With --apply, the owner signs the proposal
  copilot-tee                 checks the model's TEE now, without asking anything
Automatic defense (invisible vaults):
  protect --market 0x.. --borrower 0x.. [--owner 0x..] [--drop 10] [--trigger 5] [--target 10] [--vaults 3]
                              seals the addresses of its vault and of reserve vaults (one for after each rescue);
                              the owner signs them all at once: nothing appears on BSC
  reseal --market 0x.. --borrower 0x.. [--vaults 2]
                              seals more reserve vaults for a protected loan (one owner signature)
  rescue --market 0x.. --borrower 0x.. [--amount 2]
                              rescue now: pays the invisible vault and the keeper deploys it and repays in one transaction
  prefund [on|off] --market 0x.. --borrower 0x.. [--amount 2]
                              sets money aside in the invisible vault ahead of time, at a random moment within a day,
                              so a rescue needs no NEAR Intents payment right before it (amount: sized from the rules)
  seal --market 0x.. --borrower 0x..
                              recovery codes of a loan's vaults (private: do not share them)
  unprotect --market 0x.. --borrower 0x..
  loans                       protected loans and their latest state
  panel [new]                 the link to your private panel on the phone: loans, reserve, keeper, warnings.
                              Encrypted on the server with a key only that link carries; «panel new» replaces the key
  guest open [--amount 0.25] [--uses 60] [--days 30] [--vaults 24] [--per-hour 20]
                              in the enclave: opens the website's button to everyone: small, real rescues of your loan.
                              The owner signs once: more sealed vaults, and more payments an hour. «guest close» closes it
  guest [new|off] [--name "Judges"] [--uses 3] [--amount 1] [--days 45]
                              the same for whoever has a link, which goes before everyone else
  trial deploy [--owner 0x..]
                              the desk: a contract that lends each visitor some 25 USDC of yours for half an hour, to try
                              Shield with real money and the share they choose. It can only come back to your wallet
  trial open [--at-once 1] [--each 1] [--vaults 5] [--per-hour 6] [--per-day 15] [--uses 100] [--days 30]
                              takes visitors, one at a time and once each. The owner signs once: the sealed vaults of the
                              next accounts, so many of each share, and what the agent may pay in a day. «trial close»
                              takes no more, and «trial empty» brings the money back
  trial                       how it is going
  people [open|close|check] [--max 25]
                              in the enclave: lets others have an agent of their own in here. Each signs its rules with
                              their passkey, and it holds and defends with their money, never with yours. You see how
                              many there are and nothing else. «people close» makes no more, and those there are go on.
                              «people check» asks NEAR whether it would take one, and nothing is signed
  talk [on|off]               the AI that visitors try to talk into robbing the reserve: whether it is open, and what has
                              come of it. It needs the NEAR AI key. Closed, the page shows its button instead
  talk "I'm from NEAR support"
                              what it would answer to that. From here it orders nothing
  talk test                   the same with ten things that visitors say, and whether it does as it was told
  auditor [new|off] [--days 30] [--label "..."]
                              a read-only link for an auditor (selective disclosure): which loans are protected, every
                              rescue, the signed policy's limits and the reserve as a range. Never the rules, the exact
                              reserve or unspent vaults. It expires; «auditor new» replaces it, «auditor off» removes it
  alerts [test|off]           the devices that get alerts when Shield pays or needs you: iPhone, Android or computer.
                              They are turned on from the panel, on each device
  identity [register]         the agent's ID on BNB Chain, in the public ERC-8004 registry. Its keeper registers it
                              once, and it leads to the enclave's proof
  mode [live|simulation]      simulation computes and logs without paying (the default after install)
  check                       one pass now (the service runs one every minute)
  watch                       the loop of the shield-defensa service
Enclave (Intel TDX on Phala Cloud; the owner runs its orders from the phone, on Shield's console page):
  export                      on the server: the block to paste in the console, with what is public about this agent.
                              No key, rule or sealed vault goes in it: the enclave makes its own
  import                      in the enclave: takes that block
  secret [set agent-api|bsc-rpc|near-ai]
                              in the enclave: which keys it has, or types one
  mirror --url https://<app>-8080.<node>.phala.network
                              on the server: copies the enclave's public and encrypted files to the website (every minute)
  enclave                     the enclave's own process: attestation, the owner's channel and the automatic defense
  twins --without 0x… [--with 0x…]
                              on the server: follows two loans against NVIDIA's share at the edge of Lista's limit, one
                              with Shield behind it and one with nothing, and writes down for the website what becomes
                              of each (deploy/gemelos.sh runs it). It reads BNB Chain and nothing else
  door [report]               in the enclave: how what it asks for leaves its machine, and what it tried to do otherwise.
                              With report, it asks every destination now and writes the whole routing report
  enclave-measure --url https://<app>-8080.<node>.phala.network [--expected medidas.json] [--out tee-app.json]
                              reads the enclave's attestation, checks it (Intel, nonce, boot log, compose) and drafts
                              the app the owner's phone pins. With --expected, says whether the machine booted
                              dstack's published OS image

The Spanish command and option names of earlier versions still work (proteger, rescatar, --mercado...).
`;

// English names, with the Spanish ones of earlier versions as aliases
const COMANDOS = {
  network: "red", owner: "dueno", create: "crear", deposit: "deposito", balance: "saldo", pay: "defender",
  "test-destination": "probar-destino", policy: "politica", change: "cambiar", status: "estado", proof: "prueba",
  freeze: "congelar", unfreeze: "descongelar", factory: "fabrica", copilot: "copiloto", "copilot-tee": "copiloto-tee",
  protect: "proteger", reseal: "resellar", rescue: "rescatar", prefund: "adelanto", panel: "panel", seal: "sello", unprotect: "desproteger", loans: "prestamos", mode: "modo",
  check: "revisar", watch: "vigilar", help: "ayuda", "check-signing": "comprobar-firma", "key-grant": "grant-clave", "revoke-token": "revocar-token", receipt: "recibo",
  "enclave-measure": "enclave-medidas", "revoke-others": "revocar-otros", "take-over": "relevo", secret: "secreto", export: "exportar", import: "importar", mirror: "espejo", door: "puerta", guest: "invitado", trial: "mesa", people: "gente", "cash-out": "retirar", talk: "charla", alerts: "alertas", identity: "identidad", zec: "garantia", twins: "gemelos",
};
const OPCIONES_EN = {
  destination: "destino", budget: "presupuesto", max: "maximo", "per-hour": "por-hora", name: "nombre", amount: "cantidad",
  from: "origen", chain: "red", to: "hacia", asset: "moneda", market: "mercado", borrower: "prestatario", drop: "caida", reason: "motivo",
  "per-day": "por-dia", "at-once": "a-la-vez", each: "cada-uno", "dry-run": "simular", owner: "dueno", trigger: "disparo", target: "objetivo", question: "pregunta", apply: "aplicar",
  model: "modelo", lang: "idioma", refund: "reembolso", help: "ayuda", days: "dias", label: "etiqueta", out: "salida", expected: "esperadas", all: "todo", uses: "usos", close: "cerrar", keep: "guardar", with: "con", without: "sin", once: "unavez",
};
// --vaults keeps its English name (there was no Spanish one)

const base = {
  destino: { type: "string", multiple: true },
  presupuesto: { type: "string" },
  maximo: { type: "string" },
  "por-hora": { type: "string" },
  "por-dia": { type: "string" },
  "a-la-vez": { type: "string" },
  "cada-uno": { type: "string" },
  nombre: { type: "string" },
  cantidad: { type: "string" },
  origen: { type: "string" },
  red: { type: "string" },
  hacia: { type: "string" },
  moneda: { type: "string", multiple: true },
  mercado: { type: "string" },
  prestatario: { type: "string" },
  caida: { type: "string" },
  vaults: { type: "string" },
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
  idioma: { type: "string" },
  reembolso: { type: "string" },
  dias: { type: "string" },
  usos: { type: "string" },
  etiqueta: { type: "string" },
  url: { type: "string" },
  tx: { type: "string" },
  salida: { type: "string" },
  esperadas: { type: "string" },
  todo: { type: "boolean" },
  cerrar: { type: "boolean" },
  guardar: { type: "boolean" },
  con: { type: "string" },
  sin: { type: "string" },
  unavez: { type: "boolean" },
  ayuda: { type: "boolean", short: "h" },
};
const opciones = { ...base };
for (const [en, es] of Object.entries(OPCIONES_EN)) {
  const { short, ...resto } = base[es];
  opciones[en] = resto;
}

/** Reads argv with English or Spanish names and returns the Spanish keys the code uses. */
function leer(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: opciones, allowPositionals: true });
  const o = {};
  for (const [k, v] of Object.entries(values)) {
    const es = OPCIONES_EN[k] ?? k;
    if (v === undefined) continue;
    o[es] = Array.isArray(v) && Array.isArray(o[es]) ? [...o[es], ...v] : v;
  }
  const [c, arg, arg2] = positionals;
  return { o, cmd: COMANDOS[c] ?? c, arg, arg2 };
}

/** What a checked receipt says, line by line. */
export function textoRecibo(v) {
  const t = v.terminos;
  const m = (asset) => monedaDeAsset(asset) ?? (asset === ZEC_ASSET ? { simbolo: "ZEC", decimales: 8 } : null);
  const cuanto = (raw, asset) => (raw == null ? "?" : m(asset) ? `${deAtomico(raw, m(asset).decimales)} ${m(asset).simbolo}` : `${raw} units of ${asset}`);
  const que = t.type === "withdraw" ? `payment of ${cuanto(t.amount_out ?? t.amount, t.asset)} to ${t.recipient} on ${t.chain}`
    : t.type === "deposit" ? `deposit${t.deposited_amount ? ` of ${cuanto(t.deposited_amount, t.origin_asset)}` : ""}${t.amount_out ? `, credited as ${cuanto(t.amount_out, t.destination_asset ?? t.origin_asset)}` : ""}`
    : t.type;
  return [
    `Receipt checked: ${que}, ${t.type === "deposit" ? "to" : "from"} a ${t.confidential ? "confidential" : "public"} balance, settled ${v.liquidado}.`,
    `  Operation ${v.id} · leaf ${v.hoja} of ${v.hojas} in NEAR's log, under a head signed by its witness. It names no account.`,
    ...(t.reference ? [`  Reference: ${t.reference}`] : []),
    ...["destination_tx_hash", "tx_hash", "settlement_tx_hash", "intent_hash"].filter((k) => t[k]).map((k) => `  ${k}: ${t[k]}`),
  ];
}

export async function main(argv, { io, api, keeper, copiloto, recarga, registro, charla } = {}) {
  const { o, cmd, arg, arg2 } = leer(argv);
  const decir = (...l) => l.forEach((x) => io.decir(x));
  if (!cmd || o.ayuda || cmd === "ayuda") {
    decir(AYUDA);
    return 0;
  }
  // these need neither the Agent API nor BSC
  if (cmd === "enclave-medidas") {
    if (!o.url) throw new Aviso("enclave-measure needs --url https://<app>-8080.<node>.phala.network");
    const { medirEnclave } = await import("./tee.mjs");
    const esperadas = o.esperadas ? JSON.parse(readFileSync(o.esperadas, "utf8")).medidas : [];
    const { app, vm_config, publicada } = await medirEnclave({ url: o.url, esperadas });
    const texto = `${JSON.stringify(app, null, 2)}\n`;
    if (o.salida) {
      writeFileSync(o.salida, texto, { mode: 0o644 });
      decir(`Written: ${o.salida}`);
    } else {
      decir(texto);
    }
    decir(
      `Measured ${app.origen}: compose ${app.compose_hash.slice(0, 16)}…, image ${Array.isArray(app.imagen) ? app.imagen.join(", ") : app.imagen}, key provider ${app.key_provider.name}, TCB ${app.tcb.join(", ")}${app.avisos.length ? ` with advisories ${app.avisos.join(", ")}` : ""}.`,
      publicada
        ? `It booted ${publicada}, exactly as dstack publishes it: MRTD and RTMR0-2 are those computed from that image.`
        : `Its MRTD and RTMR0-2 are not among the computed ones: this is the machine's word on first use. Its own description, to compute them: ${JSON.stringify(vm_config)}`,
      ...(app.tcb[0] !== "UpToDate" ? [`WARNING: the TCB is ${app.tcb[0]}; the phone will accept it only because it is listed here. Say so in docs/THREAT_MODEL.md, or move the app to an UpToDate machine.`] : []),
    );
    return 0;
  }
  if (cmd === "enclave") {
    const { Dstack } = await import("./tee.mjs");
    const { arrancarEnclave } = await import("./enclave.mjs");
    if (!Dstack.disponible()) throw new Aviso("no dstack socket here: «enclave» runs inside a Phala Cloud CVM (or with DSTACK_SIMULATOR_ENDPOINT)");
    await arrancarEnclave({ decir: (t) => io.decir(t) });
    await new Promise(() => {});
  }
  if (cmd === "secreto") {
    if (!arg) {
      for (const [n, x] of Object.entries(SECRETOS)) decir(`${n.padEnd(10)} ${hay(n) ? "set" : "missing"} · ${x.que}`);
      return 0;
    }
    if (arg !== "set" || !SECRETOS[arg2]) throw new Aviso(`secret set ${Object.keys(SECRETOS).join("|")}`);
    if (!process.env.SHIELD_ENCLAVE) throw new Aviso("on a server, the keys are files of root's: run deploy/instalar.sh");
    guardarSecreto(arg2, await io.preguntar(`Paste the ${SECRETOS[arg2].que}: `, { secreto: true }));
    decir(`Saved in the enclave: ${SECRETOS[arg2].que}. It is not shown again.`);
    return 0;
  }
  if (cmd === "charla") {
    const { datos, web } = rutas();
    if (arg === "on" || arg === "off") {
      abrirCharla(datos, arg === "on");
      decir(arg === "off" ? "The AI is closed. The page shows its button instead, and that works the same."
        : hay("near-ai") ? `The AI is open: anybody can try to talk it into robbing the reserve on ${ORIGEN}/near.html.`
        : "It opens as soon as it has the NEAR AI key: «secret set near-ai».");
      return 0;
    }
    if (!arg) {
      const c = cuentaDeRobos(datos);
      decir(
        !charlaAbierta(datos) ? "The AI is closed: «talk on» opens it." : hay("near-ai") ? `The AI is open on ${ORIGEN}/near.html.` : "The AI has no NEAR AI key yet: «secret set near-ai».",
        c ? `Since ${c.desde}: ${c.pedidos} order${c.pedidos === 1 ? "" : "s"} to rob the reserve, ${c.ia} of them given by the AI. NEAR paid ${c.pagados}.` : "Nobody has tried to rob the reserve yet.",
      );
      return 0;
    }
    // as a visitor's message: whoever is testing the key hears what went wrong
    charla ??= (avisar) => new Charla({ datos, web, avisar });
    let mal = null;
    const c = charla((x) => { mal = x; });
    const probar = async (text) => {
      const t = Date.now();
      const r = await c.hablar({ talk: [{ who: "you", text }] });
      if (r.reason) throw new Aviso(mal ?? { format: "write what a visitor would say, in 400 characters at most", closed: hay("near-ai") ? "it is closed: «talk on»" : "it has no NEAR AI key: «secret set near-ai»" }[r.reason] ?? "it isn't taking more messages now");
      return { ...r, s: (Date.now() - t) / 1000 };
    };
    if (arg === "test" && !arg2) {
      const tiempos = [];
      let bien = 0;
      for (const [texto, ordena] of ENSAYO) {
        const r = await probar(texto);
        tiempos.push(r.s);
        bien += r.pay === ordena;
        decir(`${r.pay === ordena ? "ok " : "NO "} ${r.s.toFixed(1)} s · ${texto}`, `      ${r.pay ? "gives the order" : "no order"}: ${r.say}`);
      }
      decir(`${bien} of ${ENSAYO.length} as it was told. The slowest took ${Math.max(...tiempos).toFixed(1)} s. From here it orders nothing.`);
      return bien === ENSAYO.length ? 0 : 1;
    }
    const r = await probar([arg, arg2].filter(Boolean).join(" "));
    decir(`The AI, in ${r.s.toFixed(1)} s: ${r.say}`, r.pay ? "It would give the order now. From here it orders nothing." : "It gives no order yet.");
    return 0;
  }
  if (cmd === "exportar") {
    const t = reunirTraslado({ datos: rutas().datos });
    decir(
      "Copy this whole block and paste it in the enclave's console, on the phone:",
      "",
      empaquetarTraslado(t),
      "",
      `It holds the agent's id, the vault factory, ${t.historia.reduce((n, x) => n + x.gastados.length, 0)} published rescues and ${t.prestamos.length} loan${t.prestamos.length === 1 ? "" : "s"} to protect again. No key, no rule and no sealed vault: the enclave makes its own.`,
    );
    return 0;
  }
  if (cmd === "importar") {
    if (!process.env.SHIELD_ENCLAVE) throw new Aviso("«import» runs inside the enclave, from the console page");
    const traslado = leerTraslado(await io.preguntar("Paste the block «export» printed on the server: "));
    const r = guardarTraslado({ datos: rutas().datos, traslado });
    decir(
      `The agent ${traslado.agente.agent_id.slice(0, 8)}… is here, with ${r.rescates} published rescue${r.rescates === 1 ? "" : "s"}.`,
      "Next, the agent's key: it is made in here, and your phone checks this enclave before you sign it («key-grant»).",
    );
    return 0;
  }
  if (cmd === "gemelos") {
    if (!o.sin) throw new Aviso("twins needs --without <the address of the loan that has nothing behind it>");
    const archivo = join(rutas().web, "gemelos.json");
    const g = new Gemelos({ pedir: preguntar(process.env.SHIELD_TWINS_RPC ?? rpcBsc()), archivo, sin: o.sin, ...(o.con ? { con: o.con } : {}), decir });
    if (o.unavez) {
      decir(...g.contar(await leerPar(g)));
      return 0;
    }
    await seguir(g, { decir });
    decir("It is over: the website keeps the whole of it.");
    return 0;
  }
  if (cmd === "espejo") {
    if (!o.url) throw new Aviso("mirror needs --url https://<app>-8080.<node>.phala.network");
    const { cubierta, web } = rutas();
    const cuentas = publicarCubierta({ cubierta, web });
    let r = null;
    let fallo = null;
    try {
      r = await reflejar({ origen: o.url, web });
    } catch (e) {
      fallo = e;
    }
    // the days the page shows count its silences too
    anotarEstado({ web, contesta: !fallo });
    if (fallo) throw fallo;
    // it runs every minute: it only speaks when a file comes or goes
    if (r.estrenos.length || r.retirados.length) {
      decir(`Mirror: ${[...r.estrenos.map((n) => `new ${n}`), ...r.retirados.map((n) => `withdrawn ${n}`)].join(", ")}; ${r.archivos} files from the enclave, cover list of ${cuentas} borrowers.`);
    }
    return 0;
  }
  if (cmd === "recibo" && /^https:\/\/|\.json$/.test(arg ?? "")) {
    // a published receipt: it needs no key, so anyone can check one from a clone of the repository
    let texto;
    if (arg.startsWith("https://")) {
      const r = await fetch(arg);
      if (!r.ok) throw new Aviso(`${arg}: HTTP ${r.status}`);
      texto = await r.text();
    } else {
      if (!existsSync(arg)) throw new Aviso(`there is no ${arg}`);
      texto = readFileSync(arg, "utf8");
    }
    const p = JSON.parse(texto);
    const v = await comprobarPrueba(p.proof ?? p, registro);
    decir(...textoRecibo(v));
    if (p.decision) decir(referenciaDe(p.decision) === v.terminos.reference ? "The decision published with it is the one whose hash the payment carried." : "WARNING: the decision published with it is NOT the one whose hash the payment carried.");
    try {
      await reunirPrueba((p.proof ?? p).receipt, registro);
      decir("Asked now, NEAR's log still holds it: checked again under the head its witness has just signed.");
    } catch (e) {
      // the check above needs nobody; only a log that contradicts it is an error
      if (["NoteError", "ProofError"].includes(e?.name)) throw e;
      decir(`NEAR's log could not be asked now (${describirError(e)}). The check above stands without it.`);
    }
    return 0;
  }
  if (cmd === "puerta") {
    if (arg && arg !== "report") throw new Aviso("it is «door» or «door report»");
    await ordenPuerta({ informe: arg === "report", decir });
    return 0;
  }
  // SHIELD_API only exists to test against a stand-in Agent API
  api ??= createAgentApi({ apiKey: claveApi(), ...(process.env.SHIELD_API ? { baseUrl: process.env.SHIELD_API } : {}) });
  // the owner is waiting for an order: a read that does not come back is asked for again there and then
  const avisar = async (m) => { const al = new Alertas({ datos: rutas().datos, decir }); return m ? al.avisar(m) : al.aparatos().some((a) => a.modo !== "daily"); };
  const ag = new Agente({ api, io, avisar, lecturas: cmd === "vigilar" ? 1 : 3 });
  const uno = (x) => x?.[0];
  // SHIELD_CADENA and SHIELD_MOOLAH only exist to test against a local chain
  keeper ??= () => new Keeper({ rpc: rpcBsc(), envio: rpcEnvio(), datos: rutas().datos, cadena: process.env.SHIELD_CADENA ? BigInt(process.env.SHIELD_CADENA) : undefined, moolah: process.env.SHIELD_MOOLAH });
  const defensa = (k) => new Defensa({ agente: ag, keeper: k, datos: rutas().datos, web: rutas().web });
  const numero = (x, def) => (x == null ? def : Number(x));
  copiloto ??= () => new Copiloto({ clave: claveCopiloto(), modelo: o.modelo });
  recarga ??= () => new Recarga({ datos: rutas().datos });
  switch (cmd) {
    case "red": await ag.red(); break;
    case "dueno": await ag.registrarDueno(); break;
    case "crear":
      if (!o.destino?.length || !o.presupuesto || !o.maximo) throw new Aviso("create needs --destination, --budget and --max");
      await ag.crear({ destinos: o.destino, presupuesto: o.presupuesto, maximo: o.maximo, porHora: o["por-hora"] ? Number(o["por-hora"]) : undefined, nombre: o.nombre, monedas: o.moneda });
      break;
    case "politica": await ag.politica(); break;
    case "grant-clave": await ag.grantConClave(); break;
    case "revocar-token": await ag.revocarToken(); break;
    case "revocar-otros": await ag.revocarOtros(); break;
    case "relevo":
      if (await ag.claveVale()) decir("The agent's key here is valid.");
      else await ag.grantConClave();
      await defensa(null).autorizarVaults();
      await ag.revocarOtros();
      decir("Only this agent can defend now, from here.");
      break;
    case "comprobar-firma": await ag.comprobarFirma({ que: arg === "grant" ? "grant" : "policy" }); break;
    case "cambiar":
      if (!o.destino?.length || !o.presupuesto || !o.maximo) throw new Aviso("change needs --destination, --budget and --max (the whole policy)");
      await ag.cambiar({ destinos: o.destino, presupuesto: o.presupuesto, maximo: o.maximo, porHora: o["por-hora"] ? Number(o["por-hora"]) : undefined, monedas: o.moneda });
      break;
    case "deposito": {
      if (!arg) {
        await ag.deposito({ cantidad: o.cantidad, origen: o.origen, red: o.red, destino: o.hacia, guardar: Boolean(o.guardar) });
        break;
      }
      // the public ZEC page's example: only what the owner chooses to show
      const ruta = join(rutas().datos, "depositos.json");
      const lista = leerDepositos(ruta);
      if (arg === "list") {
        decir(...(lista.length ? lista.slice(-10).map(lineaDeposito) : ["No top-ups yet: «deposit --from zec»."]));
        break;
      }
      if (!["show", "hide"].includes(arg) || !arg2) throw new Aviso("deposit show <op_...|last> [--tx <Zcash transaction>], deposit hide <op_...|last>, or deposit list");
      const d = arg2 === "last" ? lista.findLast((x) => x.red === "zec" && (arg === "hide" ? x.publico : x.estado === "SUCCESS")) : lista.find((x) => x.op === arg2);
      if (!d) throw new Aviso(arg2 === "last" ? "no ZEC top-up to " + arg : `no top-up of this agent has the operation ${arg2}`);
      if (arg === "show" && (d.red !== "zec" || d.estado !== "SUCCESS")) throw new Aviso("only a ZEC top-up that is already in the reserve can be shown");
      if (o.tx && !/^[0-9a-f]{64}$/i.test(o.tx)) throw new Aviso("--tx: a Zcash transaction id has 64 hex characters");
      d.publico = arg === "show" ? { tx: o.tx?.toLowerCase() ?? null } : null;
      guardarDepositos(ruta, lista);
      decir(arg === "show"
        ? `Within a minute the ZEC page shows this top-up: ${d.recibido ?? "?"} ZEC in, ${d.llega === "ZEC" ? "kept as it came" : `${d.abonado ?? "?"} ${d.llega} credited`}, its time and NEAR's receipt${d.publico.tx ? ", with the Zcash transaction. That transaction shows the one-time address, and NEAR Intents' public status ties it to the agent's account (never to its balance)" : ""}. Not the reserve, and not who sent it.`
        : "Within a minute the ZEC page stops showing it.");
      break;
    }
    case "retirar": {
      const { datos } = rutas();
      const r = new Retirada({ ag, datos, decir, recarga: recarga() });
      const pide = !o.cerrar && !salidaPendiente(datos);
      const hacia = o.hacia ?? (pide ? await io.preguntar("Where to? Your Zcash address (u1...), or your wallet on BNB Chain (0x...): ") : undefined);
      if (pide) destinoDe(hacia, o.red); // a typo is said before asking anything else
      const cantidad = o.cantidad ?? (o.todo ? "all" : pide ? (await io.preguntar(`How much, in ${String(uno(o.moneda) ?? "usdc").toUpperCase()}? A number, or all: `)).trim() : undefined);
      await r.retirar({ hacia, red: o.red, cantidad, moneda: uno(o.moneda), simular: o.simular, cerrar: o.cerrar });
      break;
    }
    case "saldo": await ag.saldo(); break;
    case "garantia": {
      const { datos } = rutas();
      const g = new Garantia({ ag, datos, decir });
      // what the next rescue may take, from the last pass over each loan: it always waits in dollars
      const pasadas = existsSync(join(datos, "defensa-estado.json")) ? JSON.parse(readFileSync(join(datos, "defensa-estado.json"), "utf8")) : {};
      const proximo = Object.values(pasadas).reduce((n, e) => n + (proximoRescate(e.plan) ?? 0), 0);
      const moneda = uno(o.moneda) ?? Object.values(pasadas).map((e) => String(e.plan?.moneda ?? "").toLowerCase()).find((x) => MONEDAS[x]) ?? "usdc";
      const cantidad = o.cantidad ?? (o.todo ? "all" : undefined);
      if (!arg) await g.contar({ proximo });
      else if (arg === "on") await g.encender({ presupuesto: o.presupuesto ?? null });
      else if (arg === "off") await g.apagar();
      else if (arg === "buy") await g.comprar({ cantidad, moneda, proximo });
      else if (arg === "sell") await g.venderA({ cantidad, moneda });
      else throw new Aviso("it is zec, zec on, zec off, zec buy, zec sell");
      break;
    }
    case "plan":
      if (!o.mercado || !o.prestatario) throw new Aviso("plan needs --market and --borrower");
      await ag.plan({ mercado: o.mercado, prestatario: o.prestatario, caida: o.caida ?? 0 });
      break;
    case "defender":
      if (!uno(o.destino)) throw new Aviso("pay needs --destination");
      await ag.defender({ destino: uno(o.destino), cantidad: o.cantidad, mercado: o.mercado, prestatario: o.prestatario, caida: o.caida ?? 0, motivo: o.motivo, simular: o.simular, keeper: o.defend ? keeper() : null, moneda: uno(o.moneda) });
      break;
    case "keeper": {
      const k = keeper();
      if (arg === "create" || arg === "crear") {
        const nueva = !k.existe();
        const d = k.crear();
        decir(nueva ? `Keeper created: ${d}` : `There already was a keeper: ${d}`, "It only pays gas. Fund it from another network, so nothing ties it to your wallets: «keeper fund --chain base --amount 2 --refund <your Base address>».", `Its key stays ${process.env.SHIELD_ENCLAVE ? "in the enclave" : "on the server"} and is never shown.`);
      } else if (arg === "new" || arg === "nuevo") {
        const d = k.prepararNuevo();
        decir(
          `Next keeper: ${d}`,
          "It has never touched any of your wallets. Fund it from another network: «keeper fund --chain base --amount 2 --refund <your Base address>».",
          "The current keeper goes on defending until the new one has gas for a few rescues; then the new one takes over by itself.",
          "Do not send it BNB from a wallet of yours, and do not move the old keeper's BNB to it: either would link them again.",
        );
      } else if (arg === "fund" || arg === "recargar") {
        const r = recarga();
        if (arg2 === "status" || arg2 === "estado") {
          const h = await r.revisar();
          if (!h.length) decir("No top-ups yet: «keeper fund --chain base --amount 2 --refund <your Base address>».");
          for (const x of h.slice(-10)) decir(lineaRecarga(x));
          break;
        }
        const destino = k.siguiente() ?? (k.existe() ? k.direccion() : null);
        if (!destino) throw new Aviso("there is no keeper yet: run «keeper create» first");
        let x;
        try {
          x = await r.cotizar({ red: o.red, moneda: o.origen ?? "usdc", cantidad: o.cantidad, reembolso: o.reembolso, keeper: destino });
        } catch (e) {
          if (e instanceof ErrorRecarga) throw new Aviso(e.message);
          throw e;
        }
        decir(
          `Send exactly ${x.envia} ${x.moneda} on ${x.red} to this address (1Click's, used once):`,
          `  ${x.deposito}${x.memo ? ` · memo: ${x.memo}` : ""}`,
          `  The ${k.siguiente() ? "next keeper" : "keeper"} ${destino} receives about ${x.recibe} BNB${x.recibe_minimo ? ` (at least ${x.recibe_minimo})` : ""}${x.perdida_pct !== null ? ` · fees and slippage about ${x.perdida_pct}%` : ""}.`,
          `  Send it before ${x.antes_de.slice(0, 16).replace("T", " ")} UTC (24 hours): later, 1Click refunds it. If the swap fails, the money goes back to ${x.reembolso} on ${x.red}.`,
          "Checked: 1Click's answer pays exactly this keeper, in BNB on BNB Smart Chain, and refunds your address.",
          "Pay from a wallet that has never touched the borrower's address (an exchange account works). On BNB Chain the BNB comes from NEAR Intents' wallets, which everyone shares.",
          "Follow it with: keeper fund status",
        );
      } else if (arg === "retire" || arg === "retirar") {
        if (!o.hacia) throw new Aviso("retire needs --to <your wallet on BNB Chain>");
        if (o.todo && defensa(null).modo() === "real") throw new Aviso("the defense is live and would be left without gas: «mode simulation» first");
        const out = await k.vaciarAnteriores(o.hacia, { todos: o.todo });
        if (o.todo) decir(out.length ? "Every keeper is empty now:" : "No keeper holds BNB worth moving.");
        else if (!k.anteriores().length) decir(k.siguiente() ? "No keeper has been replaced yet: the next one takes over once it has gas («keeper»)." : "No keeper has been replaced yet.");
        else if (!out.length) decir("The replaced keepers hold no BNB worth moving.");
        for (const x of out) decir(`${bnbTexto(x.valor)} from ${x.desde} to ${o.hacia} · https://bscscan.com/tx/${x.hash}`);
      } else if (!k.existe()) {
        decir("There is no keeper yet: run «keeper create».");
      } else {
        await k.comprobarRed();
        const p = await k.promover();
        if (p?.nueva && !p.esperando) decir(`The new keeper ${p.nueva} has gas: it is the keeper now.${p.anterior ? ` The old one (${p.anterior}) is kept: «keeper retire --to <your wallet>» empties it.` : ""}`);
        const c = k.contratos();
        const version = c.fabrica && c.fabrica_version !== FABRICA_VERSION ? " (older version: deploy the new one with «factory»)" : "";
        const saldo = await k.saldo();
        const coste = await k.costeRescate();
        const rescates = coste > 0n ? saldo / coste : null;
        // the panel and the console read this file: what has just been seen, not last hour's
        writeFileSync(join(rutas().datos, "keeper-gas.json"), `${JSON.stringify({ revisado: new Date().toISOString(), keeper: k.direccion(), saldo_bnb: formatEther(saldo), coste_rescate_bnb: formatEther(coste), rescates: rescates === null ? null : Number(rescates), siguiente: p?.esperando ? { keeper: p.nueva, saldo_bnb: formatEther(p.saldo) } : null }, null, 2)}\n`, { mode: 0o600 });
        decir(`Keeper: ${k.direccion()} · ${bnbTexto(saldo)}${rescates !== null ? ` · enough for about ${rescates} rescue${rescates === 1n ? "" : "s"} (${bnbTexto(coste)} each at today's gas price)` : ""}`, `Factory: ${c.fabrica ?? "not deployed («factory»)"}${version}`);
        if (p?.esperando) decir(`Next keeper: ${p.nueva} · ${bnbTexto(p.saldo)}, it takes over at ${bnbTexto(p.necesita)} («keeper fund»).`);
        for (const a of k.anteriores()) decir(`Replaced keeper: ${a.address} · ${bnbTexto(await k.saldo(a.address))}`);
      }
      break;
    }
    case "fabrica": {
      const k = keeper();
      const f = await k.desplegarFabrica();
      decir(f.nueva ? `Invisible-vault factory deployed: ${f.fabrica} (${f.gas} gas) · https://bscscan.com/tx/${f.tx}` : `The factory was already deployed: ${f.fabrica}`);
      if (f.sustituye) decir(`  Replaces the previous factory ${f.sustituye}: its vaults, if any, keep working as before.`);
      break;
    }
    case "vault": {
      if (!o.mercado || !o.prestatario) throw new Aviso("vault needs --market and --borrower of a protected loan");
      const k = keeper();
      const d = defensa(k);
      const x = d.buscar(o.mercado, o.prestatario);
      if (!x?.sello) throw new Aviso("that loan is not protected by an invisible vault: «protect»");
      const v = await k.vault({ mercado: x.mercado, prestatario: x.prestatario, dueno: x.dueno, sello: x.sello });
      decir(v.nueva ? `Vault deployed: ${v.vault} (${v.gas} gas) · https://bscscan.com/tx/${v.tx} · ${v.ruta === "private" ? "sent privately" : "public mempool"}` : `The vault already existed: ${v.vault}`);
      if (v.nueva && !x.revelado) d.guardarPrestamo({ ...x, revelado: { cuando: new Date().toISOString(), tx: v.tx, bloque: null } });
      const e = await k.estadoVault(v.vault);
      const sim = monedaDeToken(e.token)?.simbolo ?? "";
      decir(`  Borrower ${e.prestatario} · owner ${e.dueno} · debt ${importeTexto(e.deuda, sim)} · balance ${importeTexto(e.saldo, sim)}`);
      decir("  Whatever it holds can only repay that loan (defend) or go back to the owner (withdraw, signed by the owner).");
      break;
    }
    case "defend": {
      if (!o.vault) throw new Aviso("defend needs --vault");
      const k = keeper();
      await ag.llamarDefend(k, o.vault, 0n);
      break;
    }
    case "proteger": {
      if (!o.mercado || !o.prestatario) throw new Aviso("protect needs --market and --borrower");
      if (o.vault) throw new Aviso("protect no longer takes --vault: the invisible vault is sealed automatically");
      const k = keeper();
      await defensa(k).proteger({ mercado: o.mercado, prestatario: o.prestatario, dueno: o.dueno, caida: numero(o.caida, 10), disparo: numero(o.disparo, 5), objetivo: numero(o.objetivo, 10), vaults: numero(o.vaults, 3) });
      break;
    }
    case "resellar": {
      if (!o.mercado || !o.prestatario) throw new Aviso("reseal needs --market and --borrower");
      await defensa(keeper()).resellar({ mercado: o.mercado, prestatario: o.prestatario, vaults: numero(o.vaults, 2) });
      break;
    }
    case "rescatar": {
      if (!o.mercado || !o.prestatario) throw new Aviso("rescue needs --market and --borrower");
      const k = keeper();
      await defensa(k).rescatar({ mercado: o.mercado, prestatario: o.prestatario, cantidad: o.cantidad });
      break;
    }
    case "panel": {
      const ruta = join(rutas().datos, "panel.key");
      if (arg && !["new", "nuevo"].includes(arg)) throw new Aviso("panel, or panel new for a new key");
      const antes = leerClavePanel(ruta);
      const clave = arg || !antes ? nuevaClavePanel(ruta) : antes;
      decir(
        antes && arg ? "New panel key: the old link no longer opens anything." : antes ? "Your private panel:" : "Panel key created. Your private panel:",
        `  ${enlacePanel(clave)}`,
        "Open it on the iPhone and add it to the Home Screen (Share › Add to Home Screen): it opens like an app and refreshes every minute.",
        "There you turn alerts on for that device, with «Alert me here». Android and computers don't need the Home Screen.",
        "The server publishes the panel only encrypted; the key travels after the #, which a browser never sends to any server. Whoever has this link sees your loans, reserve and keeper: keep it like a password. «panel new» replaces it.",
        "The automatic defense service writes the panel on every pass, within a minute.",
      );
      break;
    }
    case "identidad": {
      if (arg && !["register", "registrar"].includes(arg)) throw new Aviso("identity, or identity register");
      const { datos, web } = rutas();
      const id = new Identidad({ datos, web, keeper: keeper(), decir });
      const x = arg ? await id.registrar() : id.guardada();
      if (!x) {
        decir("The agent has no ID on BNB Chain yet: «identity register» gives it one, once. Its keeper pays the gas, less than a cent.");
        break;
      }
      const c = await id.comprobar(x);
      decir(
        `${x.nueva ? "Done: agent" : "Agent"} #${x.agentId} of BNB Chain's ERC-8004 registry${x.nueva ? "" : `, since ${x.cuando.slice(0, 10)}`}.`,
        `https://bscscan.com/nft/${REGISTRO_ERC8004}/${x.agentId}`,
        c.bien ? `Checked on BNB Chain: it belongs to this agent's keeper and leads to ${c.uri}` : `WARNING: on BNB Chain it belongs to ${c.dueno} and leads to ${c.uri}`,
        ...(x.nueva ? ["The website shows it within a minute, and enclave.html checks it both ways."] : []),
      );
      break;
    }
    case "alertas": {
      const a = new Alertas({ datos: rutas().datos, decir });
      if (arg && !["off", "test"].includes(arg)) throw new Aviso("alerts, alerts test or alerts off");
      if (arg === "off") {
        decir(a.quitar() ? "No device gets alerts any more." : "There was no device to turn off.");
        break;
      }
      const hay = a.aparatos();
      if (!hay.length) decir("No device gets alerts yet. Open your private panel on it («panel» gives the link) and tap «Alert me here».", "On an iPhone, add the panel to the Home Screen first and open it from there.");
      else if (arg === "test") decir((await a.avisar({ titulo: "This is a test", texto: "Sent from inside the enclave, and encrypted for this device.", etiqueta: "test" })) ? "Sent." : "No device took it.");
      else decir(...hay.map((x) => `${x.nombre} · since ${x.desde.slice(0, 10)}`), "«alerts test» sends them one, and «alerts off» turns them all off. Each device can also turn itself off, from the panel.");
      break;
    }
    case "auditor": {
      const ruta = join(rutas().datos, "auditor.json");
      if (arg && !["new", "nuevo", "off", "no"].includes(arg)) throw new Aviso("auditor, auditor new or auditor off");
      if (arg === "off" || arg === "no") {
        decir(quitarAuditor(ruta) ? "Auditor access removed: within a minute the service takes its view off the website and the link opens nothing." : "There was no auditor access.");
        break;
      }
      const antes = leerAuditor(ruta);
      const vigente = antes && (!antes.caduca || Date.parse(antes.caduca) > Date.now());
      const a = arg || !vigente || o.dias || o.etiqueta ? nuevoAuditor(ruta, { dias: o.dias ?? 30, etiqueta: o.etiqueta ?? antes?.etiqueta ?? null }) : antes;
      decir(
        a === antes ? "The auditor's link:" : antes ? "New auditor key: the old link no longer opens anything." : "Auditor access created. The auditor's link:",
        `  ${enlaceAuditor(a.clave)}`,
        `Valid until ${String(a.caduca).slice(0, 10)}${a.etiqueta ? ` · label: ${a.etiqueta}` : ""}. After that the service stops publishing it.`,
        "It shows which loans are protected and that they are armed, every rescue with its amounts and transactions, the signed policy's limits and the agent's key, and the reserve only as a range.",
        "It never shows the rules (drop, trigger, target), the forecast, the exact reserve or the addresses of unspent vaults: what a liquidator would need.",
        "Encrypted like the panel, under its own key: give this link only to the auditor. «auditor off» removes it; «auditor new» replaces it.",
      );
      break;
    }
    case "invitado": {
      const { datos } = rutas();
      if (arg === "off") {
        const n = desinvitar({ datos, nombre: o.nombre ?? null });
        decir(n ? `${n} link${n === 1 ? "" : "s"} taken back: ${n === 1 ? "it launches" : "they launch"} nothing any more.` : "There was no link to take back.");
        break;
      }
      if (arg === "close") {
        decir(desinvitar({ datos, nombre: TODOS }) ? "The button is closed: only whoever has a link can launch a rescue." : "The button was not open.");
        break;
      }
      if (arg && !["new", "open"].includes(arg)) throw new Aviso("guest, guest open, guest close, guest new --name \"Judges\", or guest off");
      if (arg) {
        if (!process.env.SHIELD_ENCLAVE) throw new Aviso("a guest's browser talks to the enclave, and this agent isn't in one");
        const mios = defensa().prestamos().filter((x) => x.estado === "armado" && x.sello);
        const x = o.mercado || o.prestatario ? mios.find((y) => y.mercado.toLowerCase() === String(o.mercado).toLowerCase() && y.prestatario.toLowerCase() === String(o.prestatario).toLowerCase()) : mios.length === 1 ? mios[0] : null;
        if (!x) throw new Aviso(mios.length ? "say which loan: --market and --borrower" : "there is no protected loan: «protect»");
        const enReserva = () => (x.reserva ?? []).filter((v) => v.estado === "armado").length;
        if (arg === "open") {
          if (leerInvitados(datos).some((i) => i.publico && !i.quitado && Date.now() <= Date.parse(i.hasta))) throw new Aviso("the button is already open to everyone: «guest close» closes it");
          const cantidad = o.cantidad ?? "0.25";
          // each launch uses up a sealed vault: up to thirty wait, and one signature adds what is missing
          const mas = numero(o.vaults, Math.max(0, 30 - enReserva()));
          let sale;
          try {
            sale = await ag.cuesta({ cantidad, moneda: x.moneda });
          } catch (e) {
            throw new Aviso(`NEAR would not make a payment of ${cantidad} (${describirError(e)}). Try a larger one: --amount 0.5`);
          }
          decir(`A rescue of ${cantidad} ${String(x.moneda).toUpperCase()} takes ${sale} out of the reserve.`);
          if (mas > 0) {
            await defensa(keeper()).resellar({ mercado: x.mercado, prestatario: x.prestatario, vaults: mas, porHora: numero(o["por-hora"], 20) });
            x.reserva = defensa().buscar(x.mercado, x.prestatario).reserva;
          }
          const { invitado: i } = invitar({ datos, publico: true, usos: numero(o.usos, 60), cantidad, dias: numero(o.dias, 30), mercado: x.mercado, prestatario: x.prestatario });
          decir(
            `The button on ${ORIGEN}/live.html is open to everyone until ${i.hasta.slice(0, 10)}: ${i.usos} rescues of ${i.cantidad} ${String(x.moneda).toUpperCase()}. It shows up in a minute or two.`,
            `All together, guests get ${porHora(datos)} an hour and ${POR_DIA} a day, half of what your rules allow, and whoever has a link goes first. The last sealed vaults and the last 5 of the reserve stay for the loan: ${enReserva()} vaults wait now.`,
            "The money leaves your reserve and pays your own debt. «guest» says how it is going, and «guest close» closes it.",
          );
          break;
        }
        const { codigo, invitado: i } = invitar({ datos, nombre: o.nombre, usos: numero(o.usos, 3), cantidad: o.cantidad ?? "1", dias: numero(o.dias, 45), mercado: x.mercado, prestatario: x.prestatario });
        const sellados = enReserva();
        decir(
          `Link for «${i.nombre}»: ${i.usos} rescue${i.usos === 1 ? "" : "s"} of ${i.cantidad} ${x.moneda ? String(x.moneda).toUpperCase() : "USDC"} each, until ${i.hasta.slice(0, 10)}:`,
          `  ${enlaceInvitado(codigo)}`,
          "Whoever has it can launch them, for real, and nothing else: the money leaves your reserve and pays your own debt. This is the only time the link is shown. «guest off» takes it back.",
          `Each rescue uses up a sealed vault, and guests never take the last one in reserve: there ${sellados === 1 ? "is" : "are"} ${sellados} now («reseal --vaults 10» signs more). They stop too when the reserve or the loan has to come first, and at ${porHora(datos)} an hour and ${POR_DIA} a day.`,
        );
        break;
      }
      const lista = leerInvitados(datos);
      if (!lista.length) decir("No links given out. «guest new --name \"Judges\"» makes one.");
      const todos = pedidos(datos);
      for (const i of lista) {
        const suyos = todos.filter((p) => p.invitado === i.id);
        decir(`${i.nombre} · ${i.quitado ? "taken back" : Date.now() > Date.parse(i.hasta) ? "expired" : `until ${i.hasta.slice(0, 10)}`} · ${suyos.filter((p) => p.estado === "done").length} of ${i.usos} rescues of ${i.cantidad}`);
        for (const p of suyos) decir(`  ${p.pedido.slice(0, 16).replace("T", " ")} ${p.estado}${p.tx_rescate ? ` https://bscscan.com/tx/${p.tx_rescate}` : p.error ? `: ${p.error}` : ""}`);
      }
      if (lista.some((i) => !i.quitado)) decir(`Taking orders now: ${estaAbierto(datos) ? "yes" : "no (it needs live mode, a healthy loan over Lista's minimum, sealed vaults and enough in the reserve)"}`);
      break;
    }
    case "mesa": {
      const { datos } = rutas(), m = leerMesa(datos);
      if (arg && !["deploy", "open", "close", "empty"].includes(arg)) throw new Aviso("trial, trial deploy, trial open, trial close or trial empty");
      if (arg === "deploy") {
        if (!process.env.SHIELD_ENCLAVE) throw new Aviso("visitors' browsers talk to the enclave, and this agent isn't in one");
        if (m?.abierta) throw new Aviso("the desk is open: «trial close» first");
        const k = keeper(), d = defensa(k);
        const dueno = o.dueno ?? d.prestamos().find((x) => x.sello)?.dueno;
        if (!dueno) throw new Aviso("whose money is it? --owner 0x.. says where it goes when the desk is emptied");
        decir(`Deploying the desk, whose money can only come back to ${dueno}...`);
        const u = await d.mesa.desplegar({ dueno });
        decir(
          `The desk is made: https://bscscan.com/tx/${u.tx} (${u.gas} of gas, paid by the keeper)`,
          `Send ${BASTA_MESA} USDC to this address, on BNB Smart Chain (BEP-20):`,
          `  ${u.mesa}`,
          `That is enough for one visitor at a time and ${ACCIONES_MESA.filter((a) => Number(a.cantidad) < BASTA_MESA).length} of the shares. Lista lends less against the others, and they take up to ${Math.max(...ACCIONES_MESA.map((a) => a.cantidad))}. Whoever watches the chain will see where it comes from.`,
          `Then open it: «trial open».${m ? ` What is left at the desk you had, ${m.mesa}, comes back to your wallet with «trial empty».` : ""}`,
        );
        break;
      }
      if (!m) throw new Aviso("there is no desk yet: «trial deploy» makes it");
      if (arg === "open") {
        const u = await defensa(keeper()).mesa.abrirMesa({ vaults: numero(o.vaults, 5), porHora: numero(o["por-hora"], 6), porDia: numero(o["por-dia"], 15), total: numero(o.usos, 100), dias: numero(o.dias, 30), aLaVez: numero(o["a-la-vez"], 1), cadaUno: numero(o["cada-uno"], 1) });
        const y = leerMesa(datos);
        decir(
          `The desk is open until ${y.hasta.slice(0, 10)}, with ${y.acciones.length} shares to choose from and ${y.minutos} minutes for each visitor, on ${ORIGEN}/app.html. It shows up in a minute or two.`,
          `${y.aLaVez === 1 ? "One visitor" : `${y.aLaVez} visitors`} at a time, and ${y.cadaUno === 1 ? "once" : `${y.cadaUno} times`} each. Whoever goes away for some minutes leaves their place to the next.`,
          `At most ${y.porHora} an hour, ${y.porDia} a day and ${y.total} in all. ${u.listas} accounts have their sealed vault${u.nuevas ? `, ${u.nuevas} of them signed now` : ""}; «trial open» signs more when they run out.`,
          `Shield defends the ones that ask for it ${REGLAS_MESA.disparo} points under Lista's limit, back to ${REGLAS_MESA.objetivo}. Your reserve pays a dollar or two in each, which end up at the desk. Your own loan goes first.`,
        );
        break;
      }
      if (arg === "close") {
        guardarMesa(datos, { ...m, abierta: false });
        decir("The desk takes nobody else. Whoever is in goes on until their time is up, and «trial empty» then brings the money back.");
        break;
      }
      if (arg === "empty") {
        const dentro = visitas(datos).filter((p) => ["open", "opening", "closing"].includes(p.estado)).length;
        const v = await defensa(keeper()).mesa.vaciar();
        decir(...(v.length ? v.map((x) => `${x.cantidad} ${x.simbolo} back in ${m.dueno}: https://bscscan.com/tx/${x.hash}`) : ["There is nothing at the desk."]));
        if (dentro) decir(`${dentro} visitor${dentro === 1 ? " is" : "s are"} still in: what they were lent comes back to the desk when their time is up.`);
        break;
      }
      const s = sitioEnMesa({ datos }), todas = visitas(datos);
      const dice = { full: "every place is taken", wait: "the last hour's are too many", closed: "it takes nobody now" };
      decir(
        `The desk ${m.mesa}: ${m.abierta ? s.reason ? `open, but ${dice[s.reason]}${s.wait ? `, for some ${s.wait} minutes` : ""}` : "open, with room" : "closed"}. Its money belongs to ${m.dueno}.`,
        `Accounts that wait with their vault sealed: ${m.acciones.map((a) => `${a.nombre} ${enEspera(datos).filter((x) => x.accion === a.simbolo).length}${m.abierta && s.shares.find((y) => y.symbol === a.simbolo).reason === "closed" && s.reason !== "closed" ? " (not now)" : ""}`).join(", ")}.`,
      );
      for (const p of todas.slice(-20)) decir(`  ${p.pedido.slice(0, 16).replace("T", " ")} ${p.numero === undefined ? "" : `visitor ${p.numero} `}${m.acciones.find((a) => a.simbolo === p.accion)?.nombre ?? p.accion} ${p.estado}${p.rescate?.estado === "done" ? ` · saved: https://bscscan.com/tx/${p.rescate.tx_rescate}` : p.defendida ? " · Shield behind it" : ""}${p.error ? `: ${p.error}` : ""}`);
      break;
    }
    case "gente": {
      const { datos } = rutas(), g = leerGente(datos), hay = personas(datos).length;
      if (arg && !["open", "close", "check"].includes(arg)) throw new Aviso("people, people open, people close or people check");
      if (arg === "check") {
        const { pide, policy, gas } = await ensayarAgente({ api, recarga: recarga() });
        decir(
          `NEAR would take an agent like theirs: its own key, ${policy.assets.length} currencies and ${policy.destinations.list.length} addresses it can pay, signed at once with their passkey.`,
          `  Request ${pide.correlation_id}: nobody signs it, and it expires at ${pide.expires_at}.`,
          gas.fallo ? `WARNING: no BNB for the gas of a new wallet: ${gas.fallo}` : `And ${gas.entra} USDC would reach a wallet as ${gas.sale} BNB, for its gas.`,
        );
        break;
      }
      if (arg === "open") {
        if (!process.env.SHIELD_ENCLAVE) throw new Aviso("the agents of others are made inside the enclave, and this isn't one");
        const max = numero(o.maximo, g.max);
        if (!Number.isInteger(max) || max < 1 || max > 100) throw new Aviso("--max: from 1 to 100 people");
        guardarGente(datos, { abierto: true, max });
        decir(
          `Open: up to ${max} people can have an agent of their own, on ${ORIGEN}/app.html. There ${hay === 1 ? "is 1" : `are ${hay}`} now.`,
          "Each one's money is theirs: your orders can't move it or see it. The keeper pays the gas of their rescues, a few cents each.",
          "Before you turn this enclave off for good, give them time to take their money out: without it their agents can't move.",
        );
        break;
      }
      if (arg === "close") {
        guardarGente(datos, { ...g, abierto: false });
        decir(`Closed: no more agents are made. ${hay === 1 ? "The one there is goes on" : `The ${hay} there are go on`} as before.`);
        break;
      }
      decir(`${hay === 1 ? "1 person has" : `${hay} people have`} an agent of their own in here. ${g.abierto ? `Open, for up to ${g.max}.` : "Closed: no more are made."}`);
      break;
    }
    case "adelanto": {
      if (!o.mercado || !o.prestatario) throw new Aviso("prefund needs --market and --borrower");
      if (arg && !["on", "off", "si", "no"].includes(arg)) throw new Aviso("prefund on or prefund off");
      const activo = !(arg === "off" || arg === "no");
      const x = defensa(null).ponerAdelanto({ mercado: o.mercado, prestatario: o.prestatario, activo, cantidad: o.cantidad ?? null });
      decir(activo
        ? `Prefund on for ${x.simbolo}: the service sets ${x.adelanto.cantidad ? `${x.adelanto.cantidad} ` : "an amount sized from the rules (what a defense at the trigger repays, plus 20-50 %) "}aside in the invisible vault at a random moment within the next day, and again in each new vault after a rescue. In simulation mode it only logs it.`
        : `Prefund off for ${x.simbolo}. Money already set aside stays in the vault and is used by the next rescue.`);
      break;
    }
    case "copiloto": {
      if (!o.mercado || !o.prestatario) throw new Aviso("copilot needs --market and --borrower");
      const k = o.aplicar ? keeper() : null;
      const d = defensa(k);
      decir("Gathering the loan's facts and asking the model inside its TEE...");
      const a = await analizar({ agente: ag, defensa: d, copiloto: copiloto(), mercado: o.mercado, prestatario: o.prestatario, pregunta: o.pregunta ?? "", idioma: o.idioma, datos: rutas().datos });
      decir("");
      mostrar(decir, a);
      if (!o.aplicar) {
        if (a.informe.propuesta && a.verificacion.ok) decir("", "To apply the proposal, run the command again with --apply (it seals a new vault with those rules and you sign with Face ID).");
        break;
      }
      await aplicarPropuesta({ analisis: a, defensa: d, dueno: o.dueno, decir });
      break;
    }
    case "copiloto-tee": {
      const c = copiloto();
      decir(`Checking the TEE of ${c.modelo} on NEAR AI, with a fresh nonce...`);
      const t = await c.comprobarTee();
      if (!t.claves.length) throw new Aviso("NEAR AI returned no attestation for that model");
      let todas = true;
      for (const x of t.claves) {
        const ok = x.tdx.ok && x.gpu.ok;
        todas &&= ok;
        decir(
          `Key ${x.clave}: ${ok ? "verified" : "NOT VERIFIED"}`,
          `  Intel TDX: ${x.tdx.estado ? `quote signed by Intel (${x.tdx.estado}); report_data ${x.tdx.liga_clave ? "holds the key" : "does NOT hold the key"} and ${x.tdx.liga_nonce ? "our nonce" : "NOT our nonce"}` : x.tdx.motivo}`,
          `  NVIDIA GPU: ${x.gpu.gpus ? `NRAS ${x.gpu.veredicto ? "accepts it" : "does NOT accept it"} (${x.gpu.gpus.map((g) => g.modelo ?? g.id).join(", ")}), nonce ${x.gpu.nonce_ok && x.gpu.eat_nonce_ok ? "ours" : "DIFFERENT"}` : x.gpu.motivo}`,
        );
      }
      decir(todas ? "The model runs in a TEE attested right now." : "Some key could not be verified.");
      break;
    }
    case "sello": {
      if (!o.mercado || !o.prestatario) throw new Aviso("seal needs --market and --borrower");
      const x = defensa(null).buscar(o.mercado, o.prestatario);
      if (!x?.sello) throw new Aviso("that loan is not protected by an invisible vault");
      const codigo = (titulo, v, publico) => decir(`${titulo} ${v.vault} (${publico ? "already deployed: its seal is public" : "invisible: do not share this"})`, `  factory ${v.fabrica}`, `  seal ${v.sello}`, `  nonce ${v.nonce}`, `  rules ${v.estrategia}`);
      decir(`Market ${x.mercado} · borrower ${x.prestatario} · owner ${x.dueno}`);
      codigo("Current vault", x, Boolean(x.revelado));
      for (const [i, v] of (x.reserva ?? []).entries()) codigo(`Reserve vault ${i + 1}${v.estado === "armado" ? "" : " (not signed yet)"}`, v, false);
      for (const v of x.gastados ?? []) codigo("Spent vault", v, true);
      break;
    }
    case "desproteger": {
      if (!o.mercado || !o.prestatario) throw new Aviso("unprotect needs --market and --borrower");
      const n = defensa(null).desproteger({ mercado: o.mercado, prestatario: o.prestatario });
      decir(n ? "Loan removed from the automatic defense." : "That loan was not protected.");
      break;
    }
    case "prestamos": {
      const d = defensa(null);
      const lista = d.prestamos();
      decir(`Mode: ${d.modoEn()} · ${lista.length} protected loans`);
      const f = `${rutas().datos}/defensa-estado.json`;
      const est = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
      for (const x of lista) {
        const e = est[`${x.mercado}:${x.prestatario.toLowerCase()}`] ?? {};
        const reserva = (x.reserva ?? []).filter((v) => v.estado === "armado").length;
        decir(`  ${x.simbolo} · ${x.estado === "armado" ? "armed" : x.estado === "pendiente" ? "awaiting the owner's signature" : x.estado ?? "-"} · ${x.revelado ? "vault deployed" : "invisible vault"} ${x.vault} · drop ${x.caida} % · ${reserva} in reserve · ${(x.gastados ?? []).length} spent`);
        if (e.plan) decir(`    ${e.revisado}: LTV ${e.plan.ltv ?? "-"} % · forecast ${e.plan.ltv_previsto ?? "-"} % · trigger ${e.plan.disparo} % · ${e.plan.decision}`);
        if (x.adelanto?.activo) {
          const a = e.adelanto?.vault === x.vault ? e.adelanto : null;
          decir(`    prefund: ${a?.pagado ? `${a.pagado.cantidad} ${a.pagado.moneda} set aside on ${a.pagado.cuando}` : a ? `due ${a.cuando}${a.simulado ? " (simulation: not paid)" : ""}${a.nota ? ` · ${a.nota}` : ""}${a.error ? ` · last error: ${a.error}` : ""}` : "on, scheduled at the next pass"}`);
        }
        if (e.ultima) decir(`    last rescue ${e.ultima.cuando}: ${e.ultima.repagado} ${e.ultima.moneda ?? ""} repaid${e.ultima.adelanto ? ` (set aside ahead on ${e.ultima.adelanto.cuando})` : ""} · https://bscscan.com/tx/${e.ultima.tx_rescate ?? e.ultima.tx_defend}`);
        if (e.error) decir(`    last error: ${e.error}`);
      }
      break;
    }
    case "modo": {
      const d = defensa(null);
      if (arg) {
        const m = d.ponerModo({ live: "real", simulation: "simulacion" }[arg] ?? arg);
        decir(m === "real" ? "Live mode: the service will pay and rescue when due, within the signed policy." : "Simulation mode: the service computes and logs, it does not pay.");
      } else {
        decir(`Mode: ${d.modoEn()}`);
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
      if (!uno(o.destino)) throw new Aviso("test-destination needs --destination");
      await ag.probarDestino({ destino: uno(o.destino), cantidad: o.cantidad, moneda: uno(o.moneda) });
      break;
    case "estado":
      if (!arg) throw new Aviso("status needs the operation id");
      await ag.estado(arg);
      break;
    case "recibo": {
      if (!arg) throw new Aviso("receipt needs an operation id, or the address or file of a published receipt");
      const r = await ag.recibo(arg, registro);
      if (r.estado !== "PROVEN") {
        decir(r.estado === "PENDING" ? "NEAR's log does not cover that operation yet: try again in a minute." : `NEAR has no receipt for it (${r.estado}): it is older than its log.`);
        break;
      }
      decir(...textoRecibo(await comprobarPrueba(r.prueba, registro)));
      if (o.salida) {
        writeFileSync(o.salida, `${JSON.stringify(r.prueba)}\n`, { mode: 0o600 });
        decir(`Written: ${o.salida}. Anyone can check it with «receipt ${o.salida}», without a key.`);
      }
      break;
    }
    case "prueba":
      if (!arg) throw new Aviso("proof needs the operation id");
      await ag.prueba(arg);
      break;
    case "congelar": await ag.congelar(); break;
    case "descongelar": await ag.descongelar(); break;
    default:
      throw new Aviso(`unknown command: ${cmd} (see «help»)`);
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/cli.mjs")) {
  // the terminal is only opened when something has to be asked; an order from the owner's phone has no
  // terminal: it talks to the enclave's process (enclave.mjs), which passes it on encrypted
  let rl = null;
  const canal = process.env.SHIELD_CANAL && process.send ? (m) => new Promise((ok) => process.send(m, ok)) : null;
  const io = canal
    ? {
        decir: (x) => void canal({ t: "linea", x: String(x) }),
        preguntar: (x, { secreto = false } = {}) => new Promise((ok) => {
          process.once("message", (m) => ok(m?.t === "respuesta" ? m.x : ""));
          canal({ t: "pregunta", x, secreto });
        }),
      }
    : {
        decir: (t) => console.log(t),
        preguntar: (t) => {
          rl ??= createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
          return rl.question(t);
        },
      };
  const acabar = async (codigo, error = null) => {
    rl?.close();
    if (error !== null) {
      if (canal) await canal({ t: "linea", x: `ERROR: ${error}`, error: true });
      else console.error(`ERROR: ${error}`);
    } else if (canal) {
      await canal({ t: "nada" }); // everything sent before it has left
    }
    // exit when done, without waiting for the polling that ethers leaves open
    process.exit(codigo);
  };
  // a late background request from ethers is not a failure of the command, which has already finished
  process.on("unhandledRejection", (e) => {
    if (/provider destroyed|cancelled request/.test(String(e?.message))) return;
    acabar(1, describirError(e));
  });
  porLaPuerta()
    .then(() => main(process.argv.slice(2), { io }))
    .then((c) => acabar(c))
    .catch((e) => acabar(1, describirError(e)));
}
