import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentCreateVerificationError, createAgentApi } from "@near-intents-agent-api/sdk";
import { Agente, Aviso, PASADO } from "../src/agente.mjs";
import { Defensa, cantidadAdelanto } from "../src/defensa.mjs";
import { ENVIO_PRIVADO, ORIGEN, USDC_BSC, USDT_BSC, rpcEnvio } from "../src/config.mjs";
import { leerFirma, leerRegistro } from "../src/dueno.mjs";
import { deInvitado, servidorEnclave } from "../src/enclave.mjs";
import { CODIGO, anotarAbierto, desinvitar, guardarPedido, invitar, pedidos } from "../src/invitados.mjs";
import { main } from "../src/cli.mjs";
import { aAtomico, construirPolitica, deAtomico } from "../src/politica.mjs";
import { estrategiaTexto, reglasDeReserva, sellar } from "../src/sello.mjs";
import { AAD_AUDITOR, datosPanel, descifrarPanel, nuevaClavePanel, nuevoAuditor, quitarAuditor } from "../src/panel.mjs";
import { NOTA } from "../src/decision.mjs";
import { referenciaDe } from "../src/recibo.mjs";
import { getAddress, keccak256 } from "ethers";
import * as web from "../../web/webauthn.js";
import { ApiFalsa, Autenticador, USDC_BASE, datosDeEnlace, firmarEnlace, registrar } from "./falso.mjs";

const VAULT = "0x1111111111111111111111111111111111111111";
const OTRA = "0x2222222222222222222222222222222222222222";
const E18 = 10n ** 18n;

/** Un agente contra la API falsa, con un dueno que firma lo que le llega en el ultimo enlace. */
function montar({ trampa, plan } = {}) {
  const falsa = new ApiFalsa({ trampa });
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const llave = new Autenticador();
  const salida = [];
  const io = {
    decir: (t) => salida.push(String(t)),
    preguntar: async () => {
      const enlace = [...salida].reverse().find((l) => l.startsWith(`${ORIGEN}/dueno.html#`));
      return enlace.endsWith("#registro") ? registrar(llave) : firmarEnlace(enlace, llave);
    },
  };
  const datos = mkdtempSync(join(tmpdir(), "shield-agente-"));
  const ejecutar = async (bin, args) => ({ stdout: JSON.stringify(plan(args)) });
  const ag = new Agente({ api, io, datos, shield: "/no/existe/shield", ejecutar, esperaMaxMs: 2000 });
  return { falsa, ag, salida, datos, llave };
}

async function creado(o = {}) {
  const m = montar(o);
  await m.ag.registrarDueno();
  await m.ag.crear({ destinos: [VAULT.toUpperCase().replace("0X", "0x")], presupuesto: "50", maximo: "100" });
  return m;
}

test("exact amounts in atomic units", () => {
  assert.equal(aAtomico("12.5"), 12_500_000_000_000_000_000n);
  assert.equal(aAtomico("0.000000000000000001"), 1n);
  assert.equal(deAtomico(8_875n * E18), "8875");
  assert.equal(deAtomico(aAtomico("3.14")), "3.14");
  assert.throws(() => aAtomico("1e3"));
  assert.throws(() => aAtomico("-1"));
  assert.throws(() => aAtomico("0.0000000000000000001"));
});

test("the policy only allows withdrawing BSC USDT and USDC to the vaults, with a budget and a max", () => {
  const p = construirPolitica({ destinos: ["0xABCDEFabcdef0123456789012345678901234567", VAULT], presupuestoDiarioUsd: "50", maximoPorPago: "100" });
  assert.deepEqual(p.actions, ["withdraw"]);
  assert.equal(p.confidential, true);
  assert.deepEqual(p.assets, [USDT_BSC, USDC_BSC]);
  assert.equal(p.limits.per_transaction[USDC_BSC], (100n * E18).toString());
  assert.deepEqual(construirPolitica({ destinos: [VAULT], presupuestoDiarioUsd: "5", maximoPorPago: "1", monedas: ["usdc"] }).assets, [USDC_BSC]);
  assert.throws(() => construirPolitica({ destinos: [VAULT], presupuestoDiarioUsd: "5", maximoPorPago: "1", monedas: ["usd1"] }), /unsupported currency/);
  assert.equal(p.destinations.mode, "only");
  assert.deepEqual(p.destinations.list.map((d) => [d.action, d.chain, d.address, d.memo]), [
    ["withdraw", "bsc", "0xabcdefabcdef0123456789012345678901234567", null],
    ["withdraw", "bsc", VAULT, null],
  ]);
  assert.equal(p.limits.per_transaction[USDT_BSC], (100n * E18).toString());
  assert.deepEqual(p.budget, { daily_usd: "50", weekly_usd: null, monthly_usd: null });
  assert.equal(p.timelock_ms, 0);
  assert.throws(() => construirPolitica({ destinos: [], presupuestoDiarioUsd: "50", maximoPorPago: "1" }), /destination/);
  assert.throws(() => construirPolitica({ destinos: ["0x123"], presupuestoDiarioUsd: "50", maximoPorPago: "1" }), /invalid/);
  assert.throws(() => construirPolitica({ destinos: [VAULT], presupuestoDiarioUsd: "50.123", maximoPorPago: "1" }), /budget/);
});

test("passkey: registration gives the same key with and without getPublicKey, and it is validated", () => {
  const llave = new Autenticador();
  const a = leerRegistro(registrar(llave, true));
  const b = leerRegistro(registrar(llave, false));
  assert.equal(a.public_key, b.public_key);
  assert.equal(Buffer.from(a.public_key, "base64url").toString("hex"), Buffer.from(llave.spki).toString("hex"));
  assert.deepEqual(Object.keys(a).sort(), ["credential_id", "origin", "public_key", "rp_id", "type"]);
  const otraWeb = web.empaquetar({ ...web.desempaquetar(registrar(llave)), origin: "https://evil.example", rp_id: "evil.example" });
  assert.throws(() => leerRegistro(otraWeb), /not to https:\/\/shield/);
  const malaClave = web.empaquetar({ ...web.desempaquetar(registrar(llave)), public_key: "AAAA" });
  assert.throws(() => leerRegistro(malaClave), /invalid/);
});

test("create: the owner signs with the passkey and the API accepts the signature (checked with @simplewebauthn/server)", async () => {
  const { falsa, ag, salida, datos } = await creado();
  assert.equal(falsa.firmasValidas, 1);
  const a = JSON.parse(readFileSync(join(datos, "agente.json"), "utf8"));
  assert.match(a.agent_id, /^agt_/);
  assert.deepEqual(a.destinos, [VAULT]);
  // the grant stays on the server with mode 600 and does not appear in the output
  const token = readFileSync(join(datos, "grant.token"), "utf8").trim();
  assert.match(token, /^ngt_/);
  assert.equal(statSync(join(datos, "grant.token")).mode & 0o777, 0o600);
  assert.ok(!salida.join("\n").includes(token), "the grant token is not shown");
  assert.ok(!salida.join("\n").includes("clave-de-prueba"), "the API key is not shown");
  // the link carries the summary of what is signed
  const enlace = salida.find((l) => l.includes("#z="));
  const datosEnlace = await datosDeEnlace(enlace);
  assert.equal(datosEnlace.t, "agent_create");
  assert.ok(datosEnlace.r.some((l) => l.includes(`withdraw on bsc to ${VAULT}`)));
  assert.ok(datosEnlace.r.some((l) => l.includes("50 USD per day")));
  // the API's notice reaches the page as is, and a record of what was shown and signed is kept
  assert.match(datosEnlace.s, /Risk notice: funds can be lost/);
  const constancia = JSON.parse(readFileSync(join(datos, "aceptaciones", `${datosEnlace.c}.json`), "utf8"));
  assert.equal(constancia.tipo, "agent_create");
  assert.match(constancia.aviso, /Owner Terms/);
  assert.equal(constancia.reto, datosEnlace.o.challenge);
  assert.ok(constancia.mostrado <= constancia.firmado);
  await assert.rejects(ag.crear({ destinos: [VAULT], presupuesto: "50", maximo: "100" }), /there already is an agent/);
});

test("create: if the API asks to sign a policy other than the one it shows, no link is shown", async () => {
  const m = montar({ trampa: "politica" });
  await m.ag.registrarDueno();
  await assert.rejects(m.ag.crear({ destinos: [VAULT], presupuesto: "50", maximo: "100" }), AgentCreateVerificationError);
  assert.ok(!m.salida.some((l) => l.includes("#z=")), "no signing link");
  assert.equal(m.falsa.firmasValidas, undefined);
  assert.ok(!existsSync(join(m.datos, "agente.json")));
});

test("a signature for another request or from another site is not sent", async () => {
  const llave = new Autenticador();
  const generado = {
    type: "agent_freeze", correlation_id: "op_1", expires_at: "x",
    intent: { standard: "webauthn", payload: { challenge: Buffer.alloc(32, 7).toString("base64url"), rpId: "shield.h10xindex.xyz", allowCredentials: [], userVerification: "required", timeout: 1 } },
  };
  const enlace = `${ORIGEN}/dueno.html#f=${web.empaquetar({ v: 1, t: "agent_freeze", c: "op_1", r: [], o: generado.intent.payload })}`;
  assert.ok(leerFirma(await firmarEnlace(enlace, llave), generado).credential);
  const otra = await firmarEnlace(enlace, llave);
  assert.throws(() => leerFirma(otra, { ...generado, correlation_id: "op_2" }), /another request/);
  const mala = await firmarEnlace(enlace, llave, "https://evil.example");
  assert.throws(() => leerFirma(mala, generado), /evil/);
  const otroReto = { ...generado, intent: { ...generado.intent, payload: { ...generado.intent.payload, challenge: Buffer.alloc(32, 8).toString("base64url") } } };
  const vieja = await firmarEnlace(enlace, llave);
  assert.throws(() => leerFirma(vieja, otroReto), /not for this request/);
  assert.throws(() => leerFirma("¿esto es un bloque?", generado), /not the block/);
  assert.throws(() => leerFirma("esto no es un bloque", generado), /cannot be read/);
});

test("pay: pays the exact amount to the vault from the confidential balance and saves the operation", async () => {
  const { falsa, ag, salida, datos } = await creado();
  falsa.saldo = 50n * E18;
  const s = await ag.defender({ destino: VAULT, cantidad: "10", motivo: "test\nwith a newline" });
  assert.equal(s.status, "SUCCESS");
  const r = falsa.retiradas[0];
  assert.equal(r.asset, USDT_BSC);
  assert.equal(r.chain, "bsc");
  assert.equal(r.recipient, VAULT);
  assert.equal(r.amount_out, (10n * E18).toString());
  assert.equal(BigInt(r.max_amount_in), (10n * E18 * 1002n / 1000n) * 101n / 100n);
  assert.equal(r.note, "test with a newline");
  assert.match(r.reference, /^shield-\d+$/, "the reference does not carry the address");
  assert.ok(salida.some((l) => l.includes("Received at the destination: 10 USDT")));
  assert.ok(salida.some((l) => l.includes("https://bscscan.com/tx/0xabab")));
  const ops = readdirSync(join(datos, "ops"));
  assert.equal(ops.length, 1);
  assert.equal(JSON.parse(readFileSync(join(datos, "ops", ops[0]), "utf8")).estado, "SUCCESS");
  // the saved idempotency key is the one that was sent
  const enviada = falsa.peticiones.filter((p) => p.ruta.endsWith("/withdraw") && !p.cuerpo.dry)[0];
  assert.equal(`${enviada.h["idempotency-key"]}.json`, ops[0]);
});

test("pay with --dry-run moves nothing, and with no balance nothing is paid", async () => {
  const { falsa, ag } = await creado();
  falsa.saldo = 1n * E18;
  const r = await ag.defender({ destino: VAULT, cantidad: "10", simular: true });
  assert.ok(r.vistaPrevia.warnings.some((w) => w.code === "insufficient_balance"));
  await assert.rejects(ag.defender({ destino: VAULT, cantidad: "10" }), /insufficient_balance/);
  assert.equal(falsa.retiradas.length, 0);
});

test("pay computes the repayment with the watcher's plan and pays nothing if no defense is due", async () => {
  let decision = "defender";
  const plan = (args) => ({
    prestado: { token: "0x55d398326f99059fF775485246999027B3197955", simbolo: "USDT" },
    colateral: { simbolo: "NVDAB" }, accion_abierta: false, deuda: "85000", ltv_pct: 58.62, ltv_previsto_pct: 70.3, caida_pct: Number(args[args.indexOf("--caida") + 1]),
    disparo_pct: 57.5, objetivo_pct: 52.5, lltv_pct: 62.5, decision, repago: "22000", repago_raw: (22_000n * E18).toString(),
  });
  const { falsa, ag } = await creado({ plan });
  falsa.saldo = 30_000n * E18;
  politicaDe(falsa).limits.per_transaction[USDT_BSC] = (25_000n * E18).toString();
  const s = await ag.defender({ destino: VAULT, mercado: "0x" + "aa".repeat(32), prestatario: OTRA, caida: 15 });
  assert.equal(s.status, "SUCCESS");
  assert.equal(falsa.retiradas[0].amount_out, (22_000n * E18).toString());
  assert.match(falsa.retiradas[0].note, /Forecast LTV 70.3% with a 15% drop/);
  decision = "vigilar";
  assert.equal(await ag.defender({ destino: VAULT, mercado: "0x" + "aa".repeat(32), prestatario: OTRA }), null);
  assert.equal(falsa.retiradas.length, 1);
});

test("a payment over the limit the owner signed is not even asked for, and one next to it asks for no more than the limit", async () => {
  const { falsa, ag } = await creado(); // 100 at once
  falsa.saldo = 500n * E18;
  // what NEAR said on mainnet, on 27 December 2026, to a rescue that was some cents over
  const cruda = await ag.asistente().withdraw(ag.agente().agent_id, { asset: USDT_BSC, amount_out: (99n * E18).toString(), chain: "bsc", recipient: VAULT, max_amount_in: (101n * E18).toString(), dry: true }).catch((e) => e);
  assert.equal(cruda.code, "policy_denied");
  const e = await ag.defender({ destino: VAULT, cantidad: "98.5" }).catch((x) => x);
  assert.match(e.message, /98.5 USDT and its fee are more than the signed rules let out in one payment \(100 USDT\)/);
  assert.deepEqual([e.codigo, e.cabe], [PASADO, 9803n * E18 / 100n]);
  assert.equal(falsa.retiradas.length, 0);
  await ag.defender({ destino: VAULT, cantidad: "98" });
  assert.equal(falsa.retiradas[0].amount_out, (98n * E18).toString());
  assert.ok(BigInt(falsa.retiradas[0].max_amount_in) <= 100n * E18);
});

test("a destination outside the policy: the agent does not try, and the API refuses it without moving anything", async () => {
  const { falsa, ag, salida } = await creado();
  falsa.saldo = 50n * E18;
  await assert.rejects(ag.defender({ destino: OTRA, cantidad: "1" }), (e) => e instanceof Aviso && /is not in the signed policy/.test(e.message));
  const r = await ag.probarDestino({ destino: OTRA });
  assert.equal(r.rechazado, true);
  assert.equal(r.codigo, "policy_destination_denied");
  assert.equal(falsa.saldo, 50n * E18);
  assert.ok(salida.some((l) => l.startsWith("Refused by the signed policy")));
});

test("freeze: the owner signs and the agent can no longer pay; unfreeze restores it", async () => {
  const { falsa, ag } = await creado();
  falsa.saldo = 50n * E18;
  assert.equal((await ag.congelar()).status, "SUCCESS");
  await assert.rejects(ag.defender({ destino: VAULT, cantidad: "1" }), (e) => e.code === "wallet_frozen");
  assert.equal((await ag.descongelar()).status, "SUCCESS");
  assert.equal((await ag.defender({ destino: VAULT, cantidad: "1" })).status, "SUCCESS");
  assert.equal(falsa.firmasValidas, 3);
});

test("if the passkey challenge does not match what is shown, no signature is requested", async () => {
  const { falsa, ag, salida } = await creado();
  falsa.trampa = "reto";
  const antes = salida.length;
  await assert.rejects(ag.congelar(), /nothing is signed/);
  assert.ok(!salida.slice(antes).some((l) => l.includes("#z=")));
});

test("deposit and balance", async () => {
  const { falsa, ag, salida } = await creado();
  await ag.deposito({ cantidad: "20" });
  const dep = falsa.peticiones.find((p) => p.ruta.endsWith("/deposit"));
  assert.deepEqual(dep.cuerpo, { origin_asset: USDT_BSC, amount: (20n * E18).toString() });
  assert.ok(salida.some((l) => l.includes("0xdddd")));
  falsa.saldo = 7n * E18 / 2n;
  await ag.saldo();
  assert.ok(salida.some((l) => l.includes("Confidential balance in USDT: 3.5 USDT")));
  assert.ok(salida.some((l) => l.includes("Confidential balance in USDC: 0 USDC")));
});

test("change the policy: the owner signs the new rules and the agent pays the new destination", async () => {
  const { falsa, ag, datos } = await creado();
  falsa.saldo = 50n * E18;
  await assert.rejects(ag.defender({ destino: OTRA, cantidad: "1" }), /is not in the signed policy/);
  await ag.cambiar({ destinos: [VAULT, OTRA], presupuesto: "60", maximo: "100" });
  assert.deepEqual(JSON.parse(readFileSync(join(datos, "agente.json"), "utf8")).destinos, [VAULT, OTRA]);
  assert.equal((await ag.defender({ destino: OTRA, cantidad: "1" })).status, "SUCCESS");
  falsa.trampa = "cambio";
  await assert.rejects(ag.cambiar({ destinos: [VAULT], presupuesto: "60", maximo: "100" }), /different policy/);
});

test("USDC deposit: arrives as USDC, and other tokens are not accepted", async () => {
  const { falsa, ag, salida } = await creado();
  await ag.deposito({ cantidad: "1", origen: "usdc" });
  const dep = falsa.peticiones.filter((p) => p.ruta.endsWith("/deposit")).at(-1);
  assert.deepEqual(dep.cuerpo, { origin_asset: USDC_BSC, amount: (1n * E18).toString() });
  assert.ok(salida.some((l) => l.startsWith("Send USDC on BNB Smart Chain")));
  assert.ok(salida.some((l) => l.includes("as USDC")));
  await assert.rejects(ag.deposito({ origen: "btc" }), /unsupported currency/);
});

test("deposit from another network: it lands as BSC USDC or USDT, with amounts in the origin token's decimals", async () => {
  const { falsa, ag, salida } = await creado();
  await ag.deposito({ cantidad: "3.5", origen: "usdc", red: "Base" });
  const dep = () => falsa.peticiones.filter((p) => p.ruta.endsWith("/deposit")).at(-1).cuerpo;
  assert.deepEqual(dep(), { origin_asset: USDC_BASE, destination_asset: USDC_BSC, amount: "3500000" });
  assert.ok(salida.some((l) => l === "Send USDC on base to this address, from a wallet or exchange account that has nothing to do with the loan:"));
  assert.ok(salida.some((l) => l.includes("Minimum: 1 USDC")), "the minimum in the origin token's decimals");
  assert.ok(salida.some((l) => l.includes("as USDC on BNB Chain, and nothing on BNB Chain ties it to the borrower")));
  await ag.deposito({ origen: "usdc", red: "base", destino: "usdt" });
  assert.deepEqual(dep(), { origin_asset: USDC_BASE, destination_asset: USDT_BSC });
  await assert.rejects(ag.deposito({ origen: "dai", red: "base" }), /takes no dai on base; it takes: USDC/);
  await assert.rejects(ag.deposito({ origen: "usdc", red: "marte" }), /knows no network called marte/);
  await assert.rejects(ag.deposito({ origen: "usdt", destino: "usdc" }), /stays in its own currency/);
});

test("pay with --defend: after the payment, the keeper calls defend on the vault", async () => {
  const { falsa, ag, salida } = await creado();
  falsa.saldo = 50n * E18;
  const llamadas = [];
  const keeper = {
    estadoVault: async (v) => (v === VAULT ? { vault: v, deuda: 100n * E18, saldo: 0n, token: "0x55d398326f99059fF775485246999027B3197955" } : null),
    esperarSaldo: async (v, minimo) => { llamadas.push(["esperar", v, minimo]); return minimo; },
    defend: async (v) => { llamadas.push(["defend", v]); return { tx: "0x" + "cd".repeat(32), repagado: 10n * E18, deudaAntes: 100n * E18, deudaDespues: 90n * E18 }; },
  };
  const s = await ag.defender({ destino: VAULT, cantidad: "10", keeper });
  assert.equal(s.defensa.repagado, 10n * E18);
  assert.deepEqual(llamadas, [["esperar", VAULT, 10n * E18], ["defend", VAULT]]);
  assert.ok(salida.some((l) => l.startsWith("Defend: 10 USDT repaid on Lista · debt 100 USDT -> 90 USDT")));
  // to a wallet that is not a vault: it is paid, but there is no defend
  keeper.estadoVault = async () => null;
  await assert.rejects(ag.defender({ destino: VAULT, cantidad: "1", keeper }), /is not a Shield vault/);
});

// --- automatic defense with invisible vaults -----------------------------------------------------

const MERCADO = "0x" + "aa".repeat(32);
const PRESTATARIO = "0x3333333333333333333333333333333333333333";
const USDT_TOKEN = "0x55d398326f99059fF775485246999027B3197955";

function planDe(o = {}) {
  return (args) => ({
    bloque: 1, prestado: { token: o.token ?? USDT_TOKEN, simbolo: o.simbolo ?? "USDT" }, colateral: { simbolo: "NVDAB" },
    accion_abierta: o.abierta ?? false, deuda: "85000", deuda_raw: (85_000n * E18).toString(), prestamo_minimo_raw: (15n * E18).toString(),
    ltv_pct: 58.62, ltv_previsto_pct: 70.3, caida_pct: Number(args[args.indexOf("--caida") + 1]),
    disparo_pct: 57.5, objetivo_pct: 52.5, lltv_pct: 62.5, decision: o.decision ?? "defender", repago: "22000", repago_raw: (22_000n * E18).toString(),
    broker: o.broker ?? null, args,
    senal: args.includes("--signal") && o.senal ? { mercado: "xyz:NVDA", precio_usd: 171.2, lista_usd: 180, diferencia_pct: -4.89, volumen_24h_usd: 9e6, usada: true, factor: 0.9511 } : null,
  });
}

/** Keeper de mentira: la direccion sellada sale del sello (como CREATE2, distinta para cada sello). */
function keeperFalso(o = {}) {
  const k = {
    saldos: new Map(), llamadas: [], desplegadas: new Set(),
    contratos: () => ({ fabrica: "0x" + "fa".repeat(20), fabrica_version: 2 }),
    direccionSellada: async ({ sello }) => getAddress("0x" + keccak256(sello).slice(-40)),
    tieneCodigo: async (v) => k.desplegadas.has(v.toLowerCase()),
    saldoEn: async (v) => k.saldos.get(v.toLowerCase()) ?? 0n,
    esperarSaldoEn: async (v, token, m) => { k.llamadas.push(["esperar", m]); k.saldos.set(v.toLowerCase(), (k.saldos.get(v.toLowerCase()) ?? 0n) + m); return m; },
    crearYDefender: async (x) => {
      k.llamadas.push(["crearYDefender", x]);
      const v = (await k.direccionSellada(x)).toLowerCase();
      const creada = !k.desplegadas.has(v);
      k.desplegadas.add(v);
      const saldo = k.saldos.get(v) ?? 0n;
      const repagado = saldo < x.maximo ? saldo : x.maximo;
      k.saldos.set(v, saldo - repagado);
      return { tx: "0x" + "ef".repeat(32), ruta: "private", bloque: 7, vault: getAddress(v), creada, repagado, deudaAntes: 85_000n * E18, deudaDespues: 85_000n * E18 - repagado };
    },
  };
  if (o.saldo) k.precargar = o.saldo;
  return k;
}

async function conDefensa({ plan = planDe(), keeper = keeperFalso(), web = true, monedas } = {}) {
  const m = montar({ plan });
  await m.ag.registrarDueno();
  await m.ag.crear({ destinos: [VAULT], presupuesto: "50000", maximo: "25000", monedas });
  const webDir = web ? mkdtempSync(join(tmpdir(), "shield-web-")) : null;
  let t = Date.parse("2026-12-19T15:00:00Z");
  const d = new Defensa({ agente: m.ag, keeper, datos: m.datos, web: webDir, ahora: () => t });
  return { ...m, d, keeper, webDir, avanzar: (ms) => (t += ms) };
}
const politicaDe = (falsa) => [...falsa.agentes.values()][0].politica;

test("protect seals an invisible vault: nothing on BSC, the owner signs its address and the seal is saved first", async () => {
  await assert.rejects((await conDefensa({ plan: planDe({ token: "0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d" }) })).d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO }), /pays USDT or USDC/);
  await assert.rejects((await conDefensa({ plan: planDe({ broker: "0x" + "b0".repeat(20) }) })).d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO }), /broker/);
  await assert.rejects((await conDefensa({ plan: planDe({ decision: "sin_deuda" }) })).d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO }), /has no debt/);
  const { d, falsa, keeper, datos, salida } = await conDefensa();
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, caida: 12 });
  assert.equal(p.estado, "armado");
  assert.equal(p.simbolo, "NVDAB/USDT");
  assert.equal(p.dueno, getAddress(PRESTATARIO), "without --owner, the owner is the borrower");
  // the seal binds the address to the rules: the nonce and rules published later are enough to check it
  assert.equal(sellar(p.nonce, p.estrategia), p.sello);
  assert.equal(p.estrategia, '{"v":1,"caida":12,"disparo":5,"objetivo":10}');
  assert.equal(p.vault, await keeper.direccionSellada({ sello: p.sello }));
  // nothing on BNB Chain: the keeper has sent no transaction
  assert.equal(keeper.llamadas.length, 0);
  // the signed policy now holds the sealed address, keeping what was there before
  const pol = politicaDe(falsa);
  assert.ok(pol.destinations.list.some((x) => x.address === p.vault.toLowerCase()));
  assert.ok(pol.destinations.list.some((x) => x.address === VAULT));
  assert.equal(pol.budget.daily_usd, "50000");
  assert.equal(pol.limits.per_transaction[USDT_BSC], (25_000n * E18).toString());
  assert.ok(salida.some((l) => l.includes("Protect the NVDAB/USDT loan") && l.includes("invisible vault")) || salida.some((l) => l.includes(`${ORIGEN}/dueno.html#`)));
  const guardado = JSON.parse(readFileSync(join(datos, "prestamos.json"), "utf8"));
  assert.deepEqual(guardado.map((x) => [x.vault, x.estado, x.caida]), [[p.vault, "armado", 12]]);
  assert.equal(statSync(join(datos, "prestamos.json")).mode & 0o777, 0o600);
  // protecting it again gives another seal and address; the old seal is kept aside
  const q = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  assert.notEqual(q.sello, p.sello);
  assert.notEqual(q.vault, p.vault);
  assert.deepEqual(d.prestamos().map((x) => x.vault), [q.vault]);
  const viejos = JSON.parse(readFileSync(join(datos, "prestamos-anteriores.json"), "utf8"));
  assert.deepEqual(viejos.map((x) => x.sello), [p.sello]);
  assert.equal(d.desproteger({ mercado: MERCADO, prestatario: PRESTATARIO }), 1);
  assert.deepEqual(d.prestamos(), []);
});

test("if the owner does not sign, the loan stays pending and the defense pays nothing", async () => {
  const { d, falsa, ag, keeper } = await conDefensa();
  ag.io = { ...ag.io, preguntar: async () => "this is not a signature" };
  await assert.rejects(d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO }));
  const [x] = d.prestamos();
  assert.equal(x.estado, "pendiente");
  assert.ok(x.sello && x.nonce, "the seal was already saved");
  d.ponerModo("real");
  const e = Object.values(await d.ciclo())[0];
  assert.equal(e.plan, undefined);
  assert.equal(falsa.retiradas.length + keeper.llamadas.length, 0);
  await assert.rejects(d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "1" }), /owner has not signed yet/);
});

test("a loan that is not being read is not shown as watched: not in the public data, nor in the owner's console", async () => {
  const { estadoEnclave } = await import("../src/enclave.mjs");
  const m = await conDefensa({ plan: planDe({ decision: "vigilar" }) });
  await m.d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  const pub = () => JSON.parse(readFileSync(join(m.webDir, "defensa.json"), "utf8")).generatedAt;
  const consola = () => estadoEnclave({ datos: m.datos, servicio: { hijo: {}, falta: () => [] } }).prestamos[0];
  await m.d.ciclo();
  assert.deepEqual([pub(), consola().leido, consola().error], ["2026-12-19T15:00:00.000Z", "2026-12-19T15:00:00.000Z", null]);
  const plan = m.ag.plan;
  m.ag.plan = async () => { throw new Error("the read of the loan did not come back within 50 seconds"); };
  m.avanzar(60_000);
  await m.d.ciclo();
  assert.equal(pub(), "2026-12-19T15:01:00.000Z", "one read that fails is nothing yet");
  m.avanzar(180_000);
  await m.d.ciclo();
  assert.equal(pub(), "2026-12-19T15:00:00.000Z", "the last pass that read the loan");
  assert.deepEqual([consola().leido, consola().error], ["2026-12-19T15:00:00.000Z", "the read of the loan did not come back within 50 seconds"]);
  m.ag.plan = plan;
  m.avanzar(60_000);
  await m.d.ciclo();
  assert.deepEqual([pub(), consola().leido, consola().error], ["2026-12-19T15:05:00.000Z", "2026-12-19T15:05:00.000Z", null]);
});

test("in simulation it computes and logs without paying, and the public data does not say which loan is protected", async () => {
  const { d, falsa, keeper, salida, webDir } = await conDefensa();
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, caida: 15 });
  assert.equal(d.modo(), "simulacion");
  const e = await d.ciclo();
  assert.equal(falsa.retiradas.length, 0);
  assert.equal(keeper.llamadas.length, 0);
  assert.ok(salida.some((l) => l.startsWith("[NVDAB/USDT] SIMULATION: would pay 22000 USDT to the invisible vault")));
  const x = Object.values(e)[0];
  assert.equal(x.plan.decision, "defender");
  assert.equal(x.plan.caida, 15);
  const texto = readFileSync(join(webDir, "defensa.json"), "utf8");
  const pub = JSON.parse(texto);
  assert.equal(pub.mode, "simulation");
  assert.deepEqual(Object.keys(pub).sort(), ["factory", "generatedAt", "loans", "mode", "version"], "not even how many loans are protected");
  assert.deepEqual(pub.loans, []);
  for (const secreto of [p.vault, p.vault.toLowerCase(), MERCADO, PRESTATARIO, p.sello, p.nonce]) assert.ok(!texto.includes(secreto), `does not publish ${secreto}`);
  assert.ok(!texto.toLowerCase().includes("balance") && !texto.includes("saldo"), "does not publish the reserve");
  assert.equal(statSync(join(webDir, "defensa.json")).mode & 0o777, 0o640);
  // the next simulated pass stays quiet for a while...
  const antes = salida.filter((l) => l.includes("SIMULATION")).length;
  await d.ciclo();
  assert.equal(salida.filter((l) => l.includes("SIMULATION")).length, antes);
  // ...but it does not hold back a real rescue: switched to live, it rescues on the next pass
  falsa.saldo = 30_000n * E18;
  d.ponerModo("real");
  const r = Object.values(await d.ciclo())[0];
  assert.ok(r.ultima?.tx_rescate, "rescued at once after the switch to live");
  assert.ok(!salida.some((l) => l.includes("there was one recently")));
});

test("off-hours the plan asks for the 24/7 market (Hyperliquid's xyz) and the rescue says when it moved first", async () => {
  const pedidos = [];
  const plan = planDe({ senal: true });
  const { d, falsa, salida } = await conDefensa({ plan: (args) => (pedidos.push(args), plan(args)) });
  falsa.saldo = 30_000n * E18;
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  d.ponerModo("real");
  const e = Object.values(await d.ciclo())[0];
  const ultimo = pedidos.at(-1);
  assert.equal(ultimo[ultimo.indexOf("--signal") + 1], "xyz", "the cycle asks for the xyz dex by default");
  assert.deepEqual(e.plan.senal, { mercado: "xyz:NVDA", precio: 171.2, diferencia: -4.89, usada: true });
  assert.ok(salida.some((l) => l.includes("RESCUE") && l.includes("from the 24/7 price of xyz:NVDA, 4.89% below Lista")), "this server's log says why");
  assert.equal(falsa.retiradas[0].note, NOTA, "NEAR is not told");
  assert.deepEqual(JSON.parse(e.ultima.decision).read.lower24hPrice, { market: "xyz:NVDA", usd: 171.2, factor: 0.9511 });
  // turned off, the plan is asked for without it
  const otra = await conDefensa({ plan: (args) => (pedidos.push(args), plan(args)) });
  otra.d.senal = "off";
  await otra.d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  await otra.d.ciclo();
  assert.ok(!pedidos.at(-1).includes("--signal"));
});

test("when the reserve holds less than a rescue needs, it pays what is left, says so, and the decision tells it", async () => {
  const keeper = keeperFalso();
  const { d, falsa, avanzar, webDir, salida } = await conDefensa({ keeper });
  falsa.saldo = 5_000n * E18;
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  keeper.saldos.set(p.vault.toLowerCase(), 2_000n * E18);
  d.ponerModo("real");
  let e = Object.values(await d.ciclo())[0];
  // 22,000 to repay, 2,000 already there, 5,000 in the reserve: all of it but the fee and the 1 % of room
  const [pago] = falsa.retiradas;
  assert.equal(falsa.retiradas.length, 1);
  assert.equal(pago.amount_out, (491_049n * E18 / 100n).toString(), "5,000 / 1.01 - 40 of fee, in whole cents");
  assert.ok(BigInt(pago.max_amount_in) <= 5_000n * E18, "it never asks for more than there is");
  assert.deepEqual([e.error, e.ultima.pagado, e.ultima.corto], [null, "4910.49", "15089.51"]);
  assert.equal(keeper.llamadas.find((x) => x[0] === "esperar")[1], 691_049n * E18 / 100n, "it waits for what it paid, not for the whole amount");
  const t = JSON.parse(e.ultima.decision);
  assert.deepEqual([t.plan.repay, t.vaultHeld, t.pay], [(22_000n * E18).toString(), (2_000n * E18).toString(), pago.amount_out]);
  assert.equal(pago.reference, referenciaDe(e.ultima.decision), "the hash NEAR got is of what was paid");
  assert.ok(salida.some((l) => l.includes("the reserve holds less than this rescue needs: paying 4910.49 of 20000 USDT")));
  // the owner is told until the reserve is back; the website never says it
  const panel = (disponible) => datosPanel({ version: "0", modo: "real", ahora: Date.now(), prestamos: d.prestamos(), estado: { x: 0, [`${p.mercado}:${p.prestatario.toLowerCase()}`]: e }, saldos: { disponible } }).avisos.map((v) => v.texto).join();
  assert.match(panel({ usdt: "49.5" }), /took what was left of the reserve and was 15089.51 USDT short/);
  assert.doesNotMatch(panel({ usdt: "20000" }), /short/);
  assert.doesNotMatch(readFileSync(join(webDir, "defensa.json"), "utf8"), /corto|short|15089/);
  // less than a dollar is not worth a vault
  falsa.saldo = E18;
  avanzar(11 * 60_000);
  e = Object.values(await d.ciclo())[0];
  assert.match(e.error, /insufficient_balance/);
  assert.equal(falsa.retiradas.length, 1);
  // an amount that the owner gives is paid whole or not at all
  falsa.saldo = 500n * E18;
  await assert.rejects(d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "1000" }), /insufficient_balance/);
  assert.equal(falsa.retiradas.length, 1);
});

test("a rescue that doesn't fit in one payment goes in two: what fits now, and the rest a minute later if it is still due", async () => {
  let repago = 60_000n;
  const { d, falsa, avanzar, salida } = await conDefensa({ keeper: keeperFalso(), plan: (args) => ({ ...planDe()(args), repago: String(repago), repago_raw: (repago * E18).toString(), decision: repago ? "defender" : "vigilar" }) });
  falsa.saldo = 500_000n * E18;
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, vaults: 4 });
  d.ponerModo("real");
  let e = Object.values(await d.ciclo())[0];
  // the owner's limit is 25,000 a payment, with its fee inside
  const cabe = 2_450_980n * E18 / 100n;
  assert.deepEqual(falsa.retiradas.map((r) => BigInt(r.amount_out)), [cabe]);
  assert.ok(BigInt(falsa.retiradas[0].max_amount_in) <= 25_000n * E18);
  assert.deepEqual([e.error, e.ultima.luego, e.ultima.corto], [null, "35490.2", null], "it isn't the reserve that was short");
  assert.equal(JSON.parse(e.ultima.decision).pay, cabe.toString(), "the decision tells what was paid");
  assert.ok(salida.some((l) => /takes 60000 USDT, more than your rules let out in one payment: 24509.8 go now/.test(l)));
  // the rest doesn't wait the ten minutes of another rescue, and goes from another vault
  repago = 35_490n;
  await d.ciclo();
  assert.equal(falsa.retiradas.length, 1, "nor does it go in the same minute");
  avanzar(60_000);
  await d.ciclo();
  repago = 10_000n;
  avanzar(60_000);
  e = Object.values(await d.ciclo())[0];
  assert.deepEqual(falsa.retiradas.map((r) => BigInt(r.amount_out)), [cabe, cabe, 10_000n * E18]);
  assert.equal(new Set(falsa.retiradas.map((r) => r.recipient)).size, 3);
  assert.equal(e.ultima.luego, null);
  // after a whole one, the usual pause
  repago = 5_000n;
  avanzar(60_000);
  await d.ciclo();
  assert.equal(falsa.retiradas.length, 3);
  // an amount that the owner gives is paid whole or not at all
  await assert.rejects(d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "30000" }), /more than the signed rules let out in one payment/);
  assert.equal(falsa.retiradas.length, 3);
});

test("what is left never takes the debt under Lista's minimum loan", async () => {
  const plan = (deuda) => (args) => ({ ...planDe()(args), deuda_raw: (deuda * E18 / 10n).toString(), repago_raw: (deuda * E18 / 10n).toString() });
  // it owes 18.5 and all of it is due, because the rest would be under the minimum of 15. With 10 left, 3.49 can go
  const uno = await conDefensa({ keeper: keeperFalso(), plan: plan(185n) });
  uno.falsa.saldo = 10n * E18;
  await uno.d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  uno.d.ponerModo("real");
  await uno.d.ciclo();
  assert.equal(BigInt(uno.falsa.retiradas[0].amount_out), 35n * E18 / 10n - 2n);
  // it owes 15.9: under a dollar of room, so nothing is paid
  const dos = await conDefensa({ keeper: keeperFalso(), plan: plan(159n) });
  dos.falsa.saldo = 10n * E18;
  await dos.d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  dos.d.ponerModo("real");
  const e = Object.values(await dos.d.ciclo())[0];
  assert.match(e.error, /insufficient_balance/);
  assert.equal(dos.falsa.retiradas.length, 0);
});

test("in live mode it pays the sealed address what is missing and the keeper deploys and repays in one transaction; then the seal is published and the loan moves to a reserve vault", async () => {
  const keeper = keeperFalso();
  const { d, falsa, avanzar, webDir, salida } = await conDefensa({ keeper });
  falsa.saldo = 30_000n * E18;
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  keeper.saldos.set(p.vault.toLowerCase(), 2_000n * E18); // the sealed address already held something
  d.ponerModo("real");
  let e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 1);
  assert.equal(falsa.retiradas[0].amount_out, (20_000n * E18).toString(), "only what is missing");
  assert.equal(falsa.retiradas[0].recipient, p.vault.toLowerCase());
  assert.ok(salida.some((l) => /Forecast LTV 70.3% \(drop 10%, stock switched off on Lista\)/.test(l)));
  // NEAR gets the hash of the decision, not the forecast or the rules
  assert.equal(falsa.retiradas[0].reference, referenciaDe(e.ultima.decision));
  assert.equal(falsa.retiradas[0].note, NOTA);
  const [, rescate] = keeper.llamadas.find((x) => x[0] === "crearYDefender");
  assert.deepEqual([rescate.mercado, rescate.prestatario, rescate.dueno, rescate.sello, rescate.maximo], [MERCADO, p.prestatario, p.dueno, p.sello, 22_000n * E18]);
  assert.equal(e.ultima.pagado, "20000");
  assert.equal(e.ultima.repagado, "22000");
  assert.equal(e.ultima.vault_creada, true);
  assert.equal(e.ultima.tx_rescate, "0x" + "ef".repeat(32));
  assert.equal(e.ultima.tx_pago, "0x" + "ab".repeat(32));
  // after the rescue the vault exists: everything needed to check it is published
  let pub = JSON.parse(readFileSync(join(webDir, "defensa.json"), "utf8"));
  assert.equal(pub.loans.length, 1);
  const l = pub.loans[0];
  assert.deepEqual([l.vault, l.seal, l.nonce, l.strategy, l.market, l.borrower], [p.vault, p.sello, p.nonce, p.estrategia, MERCADO, p.prestatario]);
  assert.equal(sellar(l.nonce, l.strategy), l.seal);
  assert.equal(l.lastRescue.rescueTx, "0x" + "ef".repeat(32));
  assert.equal(l.lastRescue.nearOperation, e.ultima.op);
  assert.equal(l.lastRescue.submission, "private", "the website says the rescue was sent privately");
  // and the loan has moved to its first reserve vault. The public data does not say so: the entry holds
  // only what proves this rescue
  const forma = Object.keys(l).sort();
  assert.deepEqual(forma, ["borrower", "factory", "lastRescue", "market", "nonce", "owner", "pair", "revealTx", "revealedAt", "seal", "strategy", "vault"]);
  const [x1] = d.prestamos();
  assert.equal(x1.revelado, null);
  assert.equal(x1.vault, p.reserva[0].vault);
  assert.equal(x1.gastados[0].vault, p.vault);
  assert.equal(x1.reserva.length, 1);
  const texto = readFileSync(join(webDir, "defensa.json"), "utf8");
  for (const v of p.reserva) assert.ok(!texto.includes(v.vault) && !texto.includes(v.sello) && !texto.includes(v.nonce), "reserve vaults stay private");
  // in the next 10 minutes it does not repeat even if the plan still says defend
  e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 1);
  // after the cooldown it pays again; with nothing left in the reserve it does not pay and records it
  falsa.saldo = E18;
  avanzar(11 * 60_000);
  e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 1);
  assert.match(e.error, /insufficient_balance/);
  falsa.saldo = 100_000n * E18;
  avanzar(11 * 60_000);
  e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 2);
  assert.equal(e.error, null);
  assert.equal(falsa.retiradas[1].recipient, p.reserva[0].vault.toLowerCase(), "the second rescue pays the reserve vault");
  assert.equal(e.ultima.vault_creada, true, "a new vault, deployed by its own rescue");
  pub = JSON.parse(readFileSync(join(webDir, "defensa.json"), "utf8"));
  assert.deepEqual(pub.loans.map((y) => y.vault), [p.vault, p.reserva[0].vault]);
  // a third rescue takes the last reserve vault; a fourth reuses it, already public, and says so
  avanzar(11 * 60_000);
  await d.ciclo();
  assert.equal(falsa.retiradas[2].recipient, p.reserva[1].vault.toLowerCase());
  assert.ok(d.prestamos()[0].revelado, "the last reserve vault is spent and there is no other");
  assert.ok(salida.some((l) => l.includes("no sealed vault left in reserve") && l.includes("«reseal»")));
  avanzar(11 * 60_000);
  e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas[3].recipient, p.reserva[1].vault.toLowerCase());
  assert.equal(e.ultima.vault_creada, false, "the same vault: no reserve left");
  assert.ok(d.prestamos()[0].revelado);
  pub = JSON.parse(readFileSync(join(webDir, "defensa.json"), "utf8"));
  assert.deepEqual(Object.keys(pub).sort(), ["factory", "generatedAt", "loans", "mode", "version"]);
  assert.equal(pub.loans.length, 3);
  for (const y of pub.loans) assert.deepEqual(Object.keys(y).sort(), forma, "with no vault left behind it, an entry looks the same as with one");
});

test("protect seals reserve vaults with rules moved toward an earlier defense; reseal adds more and moves a spent loan on", async () => {
  const keeper = keeperFalso();
  const { d, falsa, salida } = await conDefensa({ keeper });
  falsa.saldo = 100_000n * E18;
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, caida: 10, disparo: 5, objetivo: 10, vaults: 4 });
  assert.equal(p.estrategia, '{"v":1,"caida":10,"disparo":5,"objetivo":10}', "the first vault keeps the owner's rules");
  assert.equal(p.reserva.length, 3);
  for (const v of p.reserva) {
    assert.ok(v.disparo >= 5 && v.disparo <= 6 && v.objetivo - v.disparo === 5, "trigger up to 1 point earlier, same gap to target");
    assert.ok(v.caida >= 10 && v.caida <= 12, "forecast drop up to 2 points larger");
    assert.equal(sellar(v.nonce, v.estrategia), v.sello);
    assert.equal(v.estado, "armado");
  }
  // one signature for all four: all are destinations, and the phone got the four seals
  const lista = politicaDe(falsa).destinations.list.map((x) => x.address);
  for (const v of [p, ...p.reserva]) assert.ok(lista.includes(v.vault.toLowerCase()));
  const enlace = await datosDeEnlace([...salida].reverse().find((l) => l.includes("dueno.html#z=")));
  assert.deepEqual(enlace.vs.map((v) => v.v), [p.vault, ...p.reserva.map((v) => v.vault)]);
  assert.equal(new Set([p.vault, ...p.reserva.map((v) => v.vault)]).size, 4);
  // spend them all with manual rescues, then reseal: the loan moves to a new vault at once
  d.ponerModo("real");
  for (let i = 0; i < 4; i++) {
    await d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "1" });
  }
  let [x] = d.prestamos();
  assert.ok(x.revelado, "no reserve left: the current vault is spent");
  assert.equal(x.gastados.length, 3);
  const r = await d.resellar({ mercado: MERCADO, prestatario: PRESTATARIO, vaults: 2 });
  [x] = d.prestamos();
  assert.equal(x.revelado, null);
  assert.equal(x.vault, r.vault);
  assert.equal(x.gastados.length, 4);
  assert.equal(x.gastados.at(-1).ultima.repagado, "1", "the spent vault keeps its last rescue");
  assert.equal(x.reserva.filter((v) => v.estado === "armado").length, 1);
  assert.ok(politicaDe(falsa).destinations.list.some((y) => y.address === x.vault.toLowerCase()));
  const reglas = [...x.gastados, x, ...x.reserva].map((v) => v.estrategia);
  assert.equal(new Set(reglas).size, 6, "no vault takes the rules of another vault of the loan");
  await assert.rejects(d.resellar({ mercado: MERCADO, prestatario: "0x" + "12".repeat(20) }), /not protected/);
});

test("a reserve vault never takes the owner's exact rules, nor any that the loan has had", () => {
  const base = { caida: 10, disparo: 31, objetivo: 34 };
  const usadas = [];
  for (let i = 0; i < 24; i++) {
    const r = reglasDeReserva(base, { usadas });
    const texto = estrategiaTexto(r);
    assert.ok(r.disparo >= 31 && r.disparo <= 32 && r.objetivo - r.disparo === 3 && r.caida >= 10 && r.caida <= 12, texto);
    assert.ok(texto !== estrategiaTexto(base) && !usadas.includes(texto), `${texto} again`);
    usadas.push(texto);
  }
  // all the steps are taken: from here on, only the last one is left out
  for (let i = 0; i < 200; i++) assert.notEqual(estrategiaTexto(reglasDeReserva(base, { usadas })), usadas.at(-1));
  assert.ok(estrategiaTexto(reglasDeReserva({ caida: 89, disparo: 5, objetivo: 10 })) !== estrategiaTexto({ caida: 89, disparo: 5, objetivo: 10 }), "at the cap too");
});

test("if the sealed address already holds enough, it only deploys and repays; if the plan fails, it records it and goes on", async () => {
  const keeper = keeperFalso();
  let romper = false;
  const plan = planDe();
  const { d, falsa, avanzar } = await conDefensa({ keeper, plan: (args) => { if (romper) throw new Error("RPC down"); return plan(args); } });
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  keeper.saldos.set(p.vault.toLowerCase(), 25_000n * E18);
  d.ponerModo("real");
  let e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 0);
  assert.deepEqual(keeper.llamadas.map((x) => x[0]), ["crearYDefender"]);
  assert.equal(e.ultima.pagado, "0");
  romper = true;
  avanzar(11 * 60_000);
  e = Object.values(await d.ciclo())[0];
  assert.match(e.error, /RPC down/);
});

test("a read that fails does not hold back the rescue on the next pass; a transaction that fails does, for a minute", async () => {
  let romper = true;
  const plan = planDe();
  const { d, falsa, keeper, avanzar } = await conDefensa({ plan: (args) => { if (romper) throw new Error("RPC down"); return plan(args); } });
  romper = false;
  falsa.saldo = 100_000n * E18;
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  d.ponerModo("real");
  romper = true;
  let e = Object.values(await d.ciclo())[0];
  assert.match(e.error, /RPC down/);
  assert.equal(e.enfriamiento, undefined, "nothing was at stake");
  romper = false;
  avanzar(60_000);
  e = Object.values(await d.ciclo())[0];
  assert.equal(e.error, null);
  assert.equal(falsa.retiradas.length, 1);
  assert.deepEqual(keeper.llamadas.map((x) => x[0]), ["esperar", "crearYDefender"]);
  // now the money is in the vault and the transaction fails: the next pass tries again, without paying
  // again, and each failure waits twice as long as the one before
  const otra = await conDefensa();
  otra.falsa.saldo = 100_000n * E18;
  const v = await otra.d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  otra.d.ponerModo("real");
  const bien = otra.keeper.crearYDefender;
  otra.keeper.crearYDefender = async () => { throw new Error("no gas"); };
  const esperas = [];
  for (let i = 0; i < 6; i++) {
    const t = otra.d.ahora();
    e = Object.values(await otra.d.ciclo())[0];
    assert.match(e.error, /no gas/);
    esperas.push((Date.parse(e.enfriamiento) - t) / 1000);
    if (i === 0) otra.keeper.saldos.set(v.vault.toLowerCase(), 22_000n * E18);
    otra.avanzar(esperas.at(-1) * 1000);
  }
  assert.deepEqual(esperas, [55, 110, 220, 440, 600, 600]);
  assert.equal(otra.falsa.retiradas.length, 1, "it paid once");
  otra.keeper.crearYDefender = bien;
  e = Object.values(await otra.d.ciclo())[0];
  assert.deepEqual([e.error, e.fallos, otra.falsa.retiradas.length], [null, undefined, 1]);
});

test("a payment that never left is tried again on the next pass; one that may be on its way is given ten minutes", async () => {
  const puerta = (codigo) => Object.assign(new TypeError("fetch failed"), { cause: new Error(`Proxy response (${codigo}) !== 200 when HTTP Tunneling`) });
  const { d, falsa, ag, avanzar } = await conDefensa();
  falsa.saldo = 100_000n * E18;
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  d.ponerModo("real");
  const asistente = ag.asistente.bind(ag);
  let fallo = null, tras = false;
  ag.asistente = () => {
    const a = asistente();
    return { ...a, withdraw: async (id, q, o) => { if (q.dry || !fallo) return a.withdraw(id, q, o); if (tras) await a.withdraw(id, q, o); throw fallo; } };
  };
  const espera = async () => {
    const t = d.ahora();
    const e = Object.values(await d.ciclo())[0];
    return [e.error, (Date.parse(e.enfriamiento) - t) / 1000];
  };
  fallo = puerta(502);
  assert.deepEqual(await espera(), ["it could not be reached through the Nym mixnet", 55]);
  // the answer is lost after NEAR took the request: it may be paying
  fallo = new TypeError("fetch failed");
  tras = true;
  avanzar(60_000);
  assert.deepEqual(await espera(), ["fetch failed", 600]);
  assert.equal(falsa.retiradas.length, 1);
});

test("an answer that is lost while a payment is on its way is asked for again", async () => {
  const { d, falsa, ag } = await conDefensa();
  falsa.saldo = 100_000n * E18;
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  d.ponerModo("real");
  const api = ag.api;
  let n = 0;
  ag.api = new Proxy(api, { get: (o, k) => (k === "getStatus" ? async (...a) => { if (n++ === 0) throw new TypeError("fetch failed"); return api.getStatus(...a); } : typeof o[k] === "function" ? o[k].bind(o) : o[k]) });
  ag.esperaMaxMs = 5000;
  const e = Object.values(await d.ciclo())[0];
  assert.equal(e.error, null);
  assert.ok(n >= 2);
  assert.equal(falsa.retiradas.length, 1);
});

test("with the «watch» decision it does nothing", async () => {
  const { d, falsa, keeper } = await conDefensa({ plan: planDe({ decision: "vigilar", abierta: true }) });
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  d.ponerModo("real");
  const e = Object.values(await d.ciclo())[0];
  assert.equal(e.plan.decision, "vigilar");
  assert.equal(e.plan.abierta, true);
  assert.equal(falsa.retiradas.length + keeper.llamadas.length, 0);
  assert.throws(() => d.ponerModo("loco"), /live or simulation/);
});

test("a USDC loan with a USDT-only policy: protect adds USDC with the same max and pays USDC", async () => {
  const USDC = "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d";
  const keeper = keeperFalso();
  const { d, falsa, ag } = await conDefensa({ keeper, plan: planDe({ token: USDC, simbolo: "USDC" }), monedas: ["usdt"] });
  await assert.rejects(ag.defender({ destino: VAULT, cantidad: "1", moneda: "usdc" }), /does not allow paying USDC/);
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  assert.equal(p.moneda, "usdc");
  const pol = politicaDe(falsa);
  assert.deepEqual([...pol.assets].sort(), [USDC_BSC, USDT_BSC].sort());
  assert.equal(pol.limits.per_transaction[USDC_BSC], (25_000n * E18).toString());
  falsa.saldoUsdc = 30_000n * E18;
  d.ponerModo("real");
  const e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.at(-1).asset, USDC_BSC);
  assert.equal(falsa.retiradas.at(-1).amount_out, (22_000n * E18).toString());
  assert.equal(e.ultima.moneda, "USDC");
  assert.equal(falsa.saldo, 0n, "does not touch the USDT");
});

test("manual rescue: pays the requested amount to the invisible vault and respects Lista's minimum", async () => {
  const keeper = keeperFalso();
  const { d, falsa, webDir } = await conDefensa({ keeper, plan: planDe({ decision: "vigilar" }) });
  falsa.saldo = 30_000n * E18;
  await assert.rejects(d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO }), /not protected/);
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  await assert.rejects(d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO }), /no defense is due/);
  // 85,000 of debt and a minimum of 15: it cannot be left at 10
  await assert.rejects(d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "84990" }), /below Lista's minimum loan: at most 84984.99 USDT, or the whole debt \(85000\)/);
  const r = await d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "2.5" });
  assert.equal(falsa.retiradas.at(-1).amount_out, (25n * E18 / 10n).toString());
  assert.equal(falsa.retiradas.at(-1).recipient, p.vault.toLowerCase());
  assert.equal(keeper.llamadas.find((x) => x[0] === "crearYDefender")[1].maximo, 25n * E18 / 10n);
  assert.equal(r.repagado, "2.5");
  assert.equal(r.vault_creada, true);
  const pub = JSON.parse(readFileSync(join(webDir, "defensa.json"), "utf8"));
  assert.equal(pub.loans[0].seal, p.sello);
});

test("a loan protected before reserve vaults (one vault, already rescued) can be resealed and moves on", async () => {
  const { d, falsa, webDir } = await conDefensa();
  falsa.saldo = 100_000n * E18;
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, vaults: 1 });
  d.ponerModo("real");
  await d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "2" });
  // as saved by v0.10.1 and earlier: no base rules, no reserve, no spent list
  const [viejo] = d.prestamos();
  delete viejo.base; delete viejo.reserva; delete viejo.gastados;
  writeFileSync(join(d.datos, "prestamos.json"), JSON.stringify([viejo]));
  assert.ok(viejo.revelado);
  await d.resellar({ mercado: MERCADO, prestatario: PRESTATARIO, vaults: 2 });
  const [x] = d.prestamos();
  assert.equal(x.revelado, null);
  assert.notEqual(x.vault, viejo.vault);
  assert.deepEqual(x.gastados.map((v) => [v.vault, v.ultima.repagado]), [[viejo.vault, "2"]]);
  assert.equal(x.reserva.length, 1);
  assert.match(x.estrategia, /"disparo":(5|5\.25|5\.5|5\.75|6),/);
  await d.ciclo();
  const pub = JSON.parse(readFileSync(join(webDir, "defensa.json"), "utf8"));
  assert.deepEqual(pub.loans.map((l) => [l.vault, l.lastRescue.repaid]), [[viejo.vault, "2"]]);
});

test("protecting a rescued loan again keeps its rescues on the website, verifiable", async () => {
  const { d, falsa, webDir } = await conDefensa();
  falsa.saldo = 100_000n * E18;
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, vaults: 2 });
  d.ponerModo("real");
  await d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "2" });
  await d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "3" });
  // the same rules again: they are public now, so not even the first vault takes them
  const q = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, vaults: 2 });
  assert.equal(new Set([p, ...p.reserva, q, ...q.reserva].map((v) => v.estrategia)).size, 4);
  // new rules: a new protection replaces the record; its two deployed vaults stay published
  const r = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, disparo: 30, objetivo: 33, vaults: 2 });
  assert.equal(r.estrategia, estrategiaTexto({ caida: 10, disparo: 30, objetivo: 33 }), "new rules open with the owner's own");
  await d.ciclo();
  const pub = JSON.parse(readFileSync(join(webDir, "defensa.json"), "utf8"));
  assert.deepEqual(pub.loans.map((l) => [l.vault, l.lastRescue?.repaid]), [[p.vault, "2"], [p.reserva[0].vault, "3"]]);
  for (const l of pub.loans) assert.equal(sellar(l.nonce, l.strategy), l.seal);
});

test("rescues go through a private RPC by default; shield.env can change it or turn it off", () => {
  const dir = mkdtempSync(join(tmpdir(), "shield-env-"));
  const env = (t) => (writeFileSync(join(dir, "shield.env"), t), rpcEnvio(join(dir, "shield.env")));
  assert.equal(env("BSC_RPC_URL=https://x\n"), ENVIO_PRIVADO);
  assert.equal(ENVIO_PRIVADO, "https://bsc.blockrazor.xyz/fullprivacy");
  assert.equal(env("BSC_RPC_URL=https://x\nBSC_SEND_RPC_URL=public\n"), null);
  assert.equal(env("BSC_SEND_RPC_URL=https://otro.example/rpc\n"), "https://otro.example/rpc");
});

test("the keeper's gas: checked once an hour (every two minutes while it is short), a warning when it is low, and a prepared keeper takes over", async () => {
  const keeper = keeperFalso();
  let saldo = 3n * 10n ** 14n;
  let siguiente = null;
  Object.assign(keeper, {
    direccion: () => "0x" + "4b".repeat(20),
    saldo: async () => saldo,
    costeRescate: async () => 10n ** 14n,
    promover: async () => siguiente,
  });
  const { d, datos, salida, avanzar } = await conDefensa({ keeper });
  const g = await d.revisarGas();
  assert.equal(g.rescates, 3);
  assert.equal(g.saldo_bnb, "0.0003");
  assert.ok(salida.some((l) => /WARNING: the keeper has 0\.0003 BNB, gas for about 3 rescues.*keeper fund --chain base/.test(l)));
  assert.deepEqual(JSON.parse(readFileSync(join(datos, "keeper-gas.json"), "utf8")).rescates, 3);
  // short of gas, it looks again every two minutes, so a top-up shows at once; the warning waits an hour
  avanzar(60_000);
  assert.equal(await d.revisarGas(), null);
  avanzar(61_000);
  salida.length = 0;
  assert.equal((await d.revisarGas()).rescates, 3);
  assert.ok(!salida.some((l) => l.startsWith("WARNING")), "one warning an hour");
  avanzar(61 * 60_000);
  assert.equal((await d.revisarGas()).rescates, 3);
  assert.ok(salida.some((l) => l.startsWith("WARNING")));
  avanzar(3 * 60_000);
  saldo = 10n ** 16n;
  siguiente = { anterior: "0x" + "4b".repeat(20), nueva: "0x" + "5c".repeat(20) };
  salida.length = 0;
  const g2 = await d.revisarGas();
  assert.equal(g2.rescates, 100);
  assert.ok(salida.some((l) => l.startsWith("Keeper: the new keeper 0x5c5c") && l.includes("keeper retire")));
  assert.ok(!salida.some((l) => l.startsWith("WARNING")), "no warning with gas for 100 rescues");
  // with enough, not again within the hour
  avanzar(59 * 60_000);
  assert.equal(await d.revisarGas(), null);
  // a failure (RPC down) is logged, never thrown into the pass
  avanzar(61 * 60_000);
  keeper.saldo = async () => { throw new Error("RPC down"); };
  assert.equal(await d.revisarGas(), null);
  assert.ok(salida.some((l) => l.startsWith("Keeper gas check failed")));
  // before there is a keeper there is nothing to check, nor to complain about
  salida.length = 0;
  keeper.existe = () => false;
  avanzar(61 * 60_000);
  assert.equal(await d.revisarGas(), null);
  assert.deepEqual(salida, []);
});

test("prefund: the size comes from the rules, with a random extra, capped by Lista's minimum loan", () => {
  const p = { deuda_raw: (85_000n * E18).toString(), prestamo_minimo_raw: (15n * E18).toString(), disparo_pct: 57.5, objetivo_pct: 52.5 };
  // R = 85,000 × (1 − 52.5/57.5) = 7,391.30; plus 20 % (azar 0) to 50 % (azar 1)
  assert.equal(deAtomico(cantidadAdelanto(p, {}, 0)), "8869.61");
  assert.equal(deAtomico(cantidadAdelanto(p, {}, 1)), "11087.01");
  assert.equal(deAtomico(cantidadAdelanto(p, { cantidad: "1000" }, 0.7)), "1000", "an amount fixed by the owner is used as it is");
  // the demo loan after its rescue: 15.39 owed, 15 minimum, so at most 0.38 could be repaid in part
  const demo = { deuda_raw: (15_386_900n * 10n ** 12n).toString(), prestamo_minimo_raw: (15n * E18).toString(), disparo_pct: 44, objetivo_pct: 42 };
  assert.equal(deAtomico(cantidadAdelanto(demo, {}, 0.5)), "0.38");
  assert.equal(cantidadAdelanto({ ...p, objetivo_pct: 60 }, {}, 0.5), 0n, "nonsense rules give nothing");
});

test("prefund: the vault is paid at a random moment ahead of time, and the rescue then needs no payment right before it", async () => {
  const o = { decision: "vigilar" };
  const keeper = keeperFalso();
  // a defense right after the trigger: it repays less than was set aside
  const plan = (args) => ({ ...planDe(o)(args), repago: "9000", repago_raw: (9_000n * E18).toString() });
  const { d, falsa, salida, avanzar, webDir } = await conDefensa({ plan, keeper });
  d.azar = () => 0.5;
  falsa.saldo = 30_000n * E18;
  const x = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  await assert.rejects(async () => d.ponerAdelanto({ mercado: MERCADO, prestatario: "0x" + "99".repeat(20) }), /not protected/);
  d.ponerAdelanto({ mercado: MERCADO, prestatario: PRESTATARIO });
  // simulation: it schedules and, when due, only logs
  let e = Object.values(await d.ciclo())[0];
  const cuando = Date.parse(e.adelanto.cuando);
  assert.equal(cuando, Date.parse("2026-12-19T15:00:00Z") + 3600_000 + Math.floor(0.5 * 23 * 3600_000), "between 1 and 24 hours later");
  assert.equal(e.adelanto.vault, x.vault);
  avanzar(cuando - Date.parse("2026-12-19T15:00:00Z"));
  await d.ciclo();
  assert.equal(falsa.retiradas.length, 0);
  assert.ok(salida.some((l) => /SIMULATION: would set aside 9978\.\d+ USDT in the invisible vault/.test(l)), salida.join("\n"));
  // live: paid once, and never again for the same vault
  d.ponerModo("real");
  e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 1);
  assert.equal(getAddress(falsa.retiradas[0].recipient), x.vault);
  assert.match(e.adelanto.pagado.cantidad, /^9978\./);
  assert.ok(e.adelanto.pagado.op);
  keeper.saldos.set(x.vault.toLowerCase(), aAtomico(e.adelanto.pagado.cantidad, 18));
  await d.ciclo();
  assert.equal(falsa.retiradas.length, 1, "not paid twice");
  // the public data says nothing of it before a rescue
  let pub = readFileSync(join(webDir, "defensa.json"), "utf8");
  assert.ok(!pub.includes(x.vault) && !pub.includes(e.adelanto.pagado.op) && !pub.includes("9978"));
  // a defense becomes due: the keeper uses what was set aside, with no NEAR payment before it
  o.decision = "defender";
  e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 1, "no payment right before the rescue");
  const [, llamada] = keeper.llamadas.find(([n]) => n === "crearYDefender");
  assert.equal(llamada.maximo, aAtomico(e.ultima.adelanto.cantidad, 18), "everything set aside is used, nothing left in the spent vault");
  assert.equal(e.ultima.pagado, "0");
  assert.equal(e.ultima.resto, null);
  pub = JSON.parse(readFileSync(join(webDir, "defensa.json"), "utf8"));
  const r = pub.loans[0].lastRescue;
  assert.equal(r.paymentTx, null);
  assert.equal(r.prefunded.nearOperation, e.ultima.adelanto.op, "after the rescue, the prefund that paid for it is published");
  assert.equal(r.prefunded.at, "2026-12-20T03:30:00.000Z");
  // the loan moved to a reserve vault: a new prefund is scheduled for it, at a new random moment
  const [y] = d.prestamos();
  assert.notEqual(y.vault, x.vault);
  o.decision = "vigilar";
  avanzar(11 * 60_000);
  e = Object.values(await d.ciclo())[0];
  assert.equal(e.adelanto.vault, y.vault);
  assert.equal(e.adelanto.pagado, undefined);
  // off: nothing more is set aside
  d.ponerAdelanto({ mercado: MERCADO, prestatario: PRESTATARIO, activo: false });
  avanzar(25 * 3600_000);
  await d.ciclo();
  assert.equal(falsa.retiradas.length, 1);
});

test("prefund: too close to Lista's minimum loan it is skipped, and a failure never holds back a rescue", async () => {
  const o = { decision: "vigilar" };
  const keeper = keeperFalso();
  const { d, falsa, salida, avanzar } = await conDefensa({ plan: planDe(o), keeper });
  d.azar = () => 0;
  d.ponerModo("real");
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  d.ponerAdelanto({ mercado: MERCADO, prestatario: PRESTATARIO });
  await d.ciclo();
  avanzar(3600_000);
  // no money in the confidential balance: the payment fails, it is retried in an hour
  falsa.saldo = 0n;
  let e = Object.values(await d.ciclo())[0];
  assert.ok(e.adelanto.error);
  assert.ok(salida.some((l) => l.includes("prefund failed, trying again in an hour")));
  assert.equal(e.enfriamiento, undefined, "no pause on rescues");
  // a defense due right after the failure still goes ahead
  falsa.saldo = 30_000n * E18;
  o.decision = "defender";
  e = Object.values(await d.ciclo())[0];
  assert.ok(e.ultima?.tx_rescate);
  assert.equal(e.ultima.adelanto, null);
  // a loan at Lista's minimum: nothing useful to set aside
  const p2 = await conDefensa({ plan: (args) => ({ ...planDe({ decision: "vigilar" })(args), deuda_raw: (15_386_900n * 10n ** 12n).toString(), disparo_pct: 44, objetivo_pct: 42 }) });
  p2.d.ponerModo("real");
  p2.falsa.saldo = 30_000n * E18;
  await p2.d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  p2.d.ponerAdelanto({ mercado: MERCADO, prestatario: PRESTATARIO });
  await p2.d.ciclo();
  p2.avanzar(25 * 3600_000);
  const e2 = Object.values(await p2.d.ciclo())[0];
  assert.equal(p2.falsa.retiradas.length, 0);
  assert.match(e2.adelanto.nota, /minimum loan/);
  assert.ok(p2.salida.some((l) => l.includes("prefund skipped") && l.includes("at most 0.38")));
});

test("the auditor's view: written encrypted under its own key while the access lasts, then taken off the website", async () => {
  const { d, datos, webDir, ag, avanzar, salida } = await conDefensa();
  const x = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  ag.politicaActual = async () => ({ revision: 3, status: "active", policy: { actions: ["withdraw"], confidential: true, assets: [], budget: { daily_usd: "50" }, timelock_ms: 0, destinations: { mode: "allowlist", list: [{ action: "withdraw", chain: "bsc", address: x.vault }] } } });
  await d.ciclo();
  assert.ok(!existsSync(join(webDir, "auditor.enc")), "no access, no view");
  const a = nuevoAuditor(join(datos, "auditor.json"), { dias: 2, ahora: Date.parse("2026-12-19T15:00:00Z") });
  await d.ciclo();
  const ruta = join(webDir, "auditor.enc");
  assert.equal(statSync(ruta).mode & 0o777, 0o640);
  assert.ok(!existsSync(join(webDir, "panel.enc")), "the auditor's access does not create the owner's panel");
  const v = descifrarPanel(JSON.parse(readFileSync(ruta, "utf8")), a.clave, AAD_AUDITOR);
  assert.equal(v.prestamos[0].simbolo, "NVDAB/USDT");
  assert.equal(v.politica.revision, 3);
  assert.ok(!JSON.stringify(v).includes(x.vault), "the armed vault's address stays hidden");
  assert.ok(!JSON.stringify(v).includes('"plan"'), "no forecast or rules");
  // once it expires, the service removes it
  avanzar(3 * 24 * 3600_000);
  await d.ciclo();
  assert.ok(!existsSync(ruta), "expired: off the website");
  assert.ok(salida.some((l) => l.includes("The auditor's view is off")));
  // a new access, then removed with «auditor off»
  nuevoAuditor(join(datos, "auditor.json"), { dias: 1, ahora: Date.parse("2026-12-22T16:00:00Z") });
  await d.ciclo();
  assert.ok(existsSync(ruta));
  quitarAuditor(join(datos, "auditor.json"));
  await d.ciclo();
  assert.ok(!existsSync(ruta));
});

test("the owner's panel: written encrypted next to the public data on every pass, only once there is a key, never with secrets", async () => {
  const { d, datos, webDir, ag, avanzar } = await conDefensa();
  const x = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  await d.ciclo();
  assert.ok(!existsSync(join(webDir, "panel.enc")), "no key, no panel");
  const clave = nuevaClavePanel(join(datos, "panel.key"));
  // a key-bound credential on disk: its private key must never reach the panel
  writeFileSync(join(datos, "clave-grant.json"), JSON.stringify({ grantId: "g".repeat(64), privateJwk: { d: "SECRETO-PRIVADO" }, publicJwk: { x: "pub" }, huella: "PeL3viS1dBXS0_aSS35V", emitida: "2026-12-19T13:18:13Z" }));
  let lecturas = 0;
  const balance = ag.balance.bind(ag);
  ag.balance = async () => { lecturas += 1; return balance(); };
  await d.ciclo();
  const ruta = join(webDir, "panel.enc");
  assert.equal(statSync(ruta).mode & 0o777, 0o640);
  const texto = readFileSync(ruta, "utf8");
  for (const secreto of [x.vault, x.sello, MERCADO, "NVDAB", "PeL3viS1"]) assert.ok(!texto.includes(secreto), `the file shows nothing in clear: ${secreto}`);
  const p = descifrarPanel(JSON.parse(texto), clave);
  assert.equal(p.prestamos[0].vault, x.vault);
  assert.equal(p.prestamos[0].simbolo, "NVDAB/USDT");
  assert.equal(p.prestamos[0].plan.decision, "defender");
  assert.equal(p.credencial.tipo, "key");
  assert.equal(p.credencial.caduca, "2027-03-19T13:18:13.000Z", "90 days after it was issued");
  assert.ok(!JSON.stringify(p).includes("SECRETO-PRIVADO"), "never the agent's private key");
  assert.ok(p.saldos.disponible, "the confidential balance");
  // the balance is read at most every five minutes
  await d.ciclo();
  assert.equal(lecturas, 1);
  avanzar(5 * 60_000);
  await d.ciclo();
  assert.equal(lecturas, 2);
});

test("before a rescue is due, the defense asks the RPC nothing about a sealed vault; at the rescue it asks the private RPC first", async () => {
  const o = { decision: "vigilar" };
  const keeper = keeperFalso();
  const consultas = [];
  const saldoEn = keeper.saldoEn;
  keeper.saldoEn = async (v, token, opciones) => (consultas.push(["saldoEn", v.toLowerCase(), opciones?.privado ?? false]), saldoEn(v, token));
  keeper.tieneCodigo = async (v) => (consultas.push(["tieneCodigo", v.toLowerCase(), false]), false);
  const { d, falsa, avanzar, salida } = await conDefensa({ plan: planDe(o), keeper });
  d.azar = () => 0.5;
  falsa.saldo = 60_000n * E18;
  // protecting: the sealed addresses are computed, never checked on-chain
  const x = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, vaults: 3 });
  // a simulated defense: what would be paid comes from what was recorded, not from the vault
  o.decision = "defender";
  await d.ciclo();
  assert.ok(salida.some((l) => l.includes("SIMULATION: would pay 22000 USDT")));
  // prefund, scheduled and paid in live mode: without asking the vault's balance
  o.decision = "vigilar";
  d.ponerAdelanto({ mercado: MERCADO, prestatario: PRESTATARIO });
  await d.ciclo();
  avanzar(25 * 3600_000);
  d.ponerModo("real");
  let e = Object.values(await d.ciclo())[0];
  assert.ok(e.adelanto.pagado?.op, "the prefund was paid");
  assert.deepEqual(consultas, [], "no balance or code asked for a sealed vault before a rescue");
  // the simulation now counts what was set aside
  d.ponerModo("simulacion");
  o.decision = "defender";
  salida.length = 0;
  avanzar(11 * 60_000);
  await d.ciclo();
  const apartado = aAtomico(e.adelanto.pagado.cantidad, 18);
  assert.ok(salida.some((l) => l.includes(`SIMULATION: would pay ${deAtomico(22_000n * E18 - apartado)} USDT`)), salida.join("\n"));
  assert.deepEqual(consultas, []);
  // a rescue: the vault's balance is asked once, to the private RPC first
  keeper.saldos.set(x.vault.toLowerCase(), apartado);
  d.ponerModo("real");
  avanzar(11 * 60_000);
  e = Object.values(await d.ciclo())[0];
  assert.ok(e.ultima?.tx_rescate);
  assert.deepEqual(consultas, [["saldoEn", x.vault.toLowerCase(), true]]);
});

test("protect refuses a sealed address this server already used, without asking the chain", async () => {
  const keeper = keeperFalso();
  const { d } = await conDefensa({ keeper });
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, vaults: 2 });
  assert.ok(d.vaultsConocidos().has(p.vault.toLowerCase()));
  assert.ok(d.vaultsConocidos().has(p.reserva[0].vault.toLowerCase()));
  // a keeper that keeps returning the same address (as a reused seal would)
  keeper.direccionSellada = async () => p.vault;
  await assert.rejects(d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO }), /repeats one this server already used/);
});

test("the watcher reads each loan inside the radar's cover list, and says so when a read named the loan", async () => {
  const salida = [];
  const pedidos = [];
  let respuesta = { decision: "vigilar" };
  let viejo = false;
  const ejecutar = async (bin, args) => {
    pedidos.push(args);
    if (viejo && args.includes("--cover")) {
      const e = new Error("Command failed");
      e.stderr = "error: unexpected argument '--cover' found";
      throw e;
    }
    return { stdout: JSON.stringify(respuesta) };
  };
  const nuevo = () => new Agente({ api: null, io: { decir: (t) => salida.push(String(t)), preguntar: async () => "" }, datos: mkdtempSync(join(tmpdir(), "shield-cubierta-")), shield: "/no", ejecutar, cubierta: "/srv/x/cubierta.json" });
  const ag = nuevo();
  const leer = (a) => a.plan({ mercado: MERCADO, prestatario: PRESTATARIO, callado: true });
  await leer(ag);
  assert.deepEqual(pedidos.at(-1).slice(-2), ["--cover", "/srv/x/cubierta.json"]);
  assert.deepEqual(salida, [], "an older watcher's JSON (no cover data) gives no warning");
  // covered: nothing to say
  respuesta = { decision: "vigilar", cubierta: { cuentas: 40, mercados: 24, incluido: true, fichero: true } };
  await leer(ag);
  assert.deepEqual(salida, []);
  // the radar has not seen this borrower: one warning per loan, not one per minute
  respuesta = { decision: "vigilar", cubierta: { cuentas: 41, mercados: 24, incluido: false, fichero: true } };
  await leer(ag);
  await leer(ag);
  assert.equal(salida.filter((l) => l.includes("named the loan to the BSC RPC")).length, 1);
  assert.ok(salida.some((l) => l.includes("has not seen this borrower yet")));
  // no list at all
  const ag2 = nuevo();
  respuesta = { decision: "vigilar", cubierta: { cuentas: 1, mercados: 1, incluido: false, fichero: true } };
  await leer(ag2);
  assert.ok(salida.some((l) => l.includes("cover list is missing or empty (/srv/x/cubierta.json)")));
  // an older watcher that does not know --cover: asked again without it, with one warning
  viejo = true;
  const ag3 = nuevo();
  const p = await leer(ag3);
  await leer(ag3);
  assert.equal(p.decision, "vigilar");
  assert.ok(!pedidos.at(-1).includes("--cover"));
  assert.equal(salida.filter((l) => l.includes("older than the agent")).length, 1);
  // without a list configured (as in the other tests), the watcher is asked as before
  const sin = new Agente({ api: null, io: { decir: () => {}, preguntar: async () => "" }, datos: mkdtempSync(join(tmpdir(), "shield-cubierta-")), shield: "/no", ejecutar });
  viejo = false;
  await leer(sin);
  assert.ok(!pedidos.at(-1).includes("--cover"));
});

test("a read that does not come back says so, and an order of the owner's asks again", async () => {
  const dicho = [];
  let caidas = 2, veces = 0;
  // what execFile does with a program it has had to stop: there is no output to explain it
  const ejecutar = async (bin, args, o) => {
    veces += 1;
    assert.equal(o.timeout, 50_000);
    if (caidas-- > 0) throw Object.assign(new Error(`Command failed: ${bin} ${args.join(" ")}\n`), { killed: true, signal: "SIGTERM", code: null });
    return { stdout: '{"decision":"vigilar"}' };
  };
  const nuevo = (lecturas) => new Agente({ api: null, io: { decir: (t) => dicho.push(String(t)), preguntar: async () => "" }, datos: mkdtempSync(join(tmpdir(), "shield-lectura-")), shield: "/no", ejecutar, cubierta: "/srv/x/cubierta.json", lecturas });
  const leer = (a, mas = {}) => a.plan({ mercado: MERCADO, prestatario: PRESTATARIO, callado: true, ...mas });
  assert.equal((await leer(nuevo(3))).decision, "vigilar");
  assert.deepEqual([veces, dicho], [3, [
    "The read of the loan did not come back within 50 seconds: asking again (2 of 3)…",
    "The read of the loan did not come back within 50 seconds: asking again (3 of 3)…",
  ]]);
  // the defense does not insist: its next pass is a second away, and it has to know that this one failed
  caidas = 1;
  await assert.rejects(leer(nuevo()), /^Error: the read of the loan did not come back within 50 seconds$|did not come back within 50 seconds/);
  caidas = 3;
  await assert.rejects(leer(nuevo(3)), /did not come back/);
  caidas = 1;
  assert.equal((await leer(nuevo(1), { lecturas: 2 })).decision, "vigilar", "one question can ask for more");
  // a node that fails is asked again too, and its reason comes without the command, which holds the rules
  veces = 0;
  const caido = (stderr) => new Agente({ api: null, io: { decir: (x) => dicho.push(x), preguntar: async () => "" }, datos: mkdtempSync(join(tmpdir(), "shield-lectura-")), shield: "/no", ejecutar: async (b, args) => { veces += 1; throw Object.assign(new Error(`Command failed: ${b} ${args.join(" ")}\n${stderr}`), { code: 1, stderr }); }, lecturas: 2 });
  await assert.rejects(leer(caido("Error: Max retries exceeded HTTP error 503 with body: down\n\nCaused by:\n    HTTP error 503\n"), { disparo: 15 }), (e) => {
    assert.equal(e.message, "the read of the loan failed: Max retries exceeded HTTP error 503 with body: down");
    return true;
  });
  assert.equal(veces, 2);
  // any other failure is told at once
  veces = 0;
  const roto = new Agente({ api: null, io: { decir: () => {}, preguntar: async () => "" }, datos: mkdtempSync(join(tmpdir(), "shield-lectura-")), shield: "/no", ejecutar: async () => { veces += 1; throw Object.assign(new Error("Command failed: shield\nError: market 0x1 does not exist on Moolah"), { code: 1 }); }, lecturas: 3 });
  await assert.rejects(leer(roto), /does not exist on Moolah/);
  assert.equal(veces, 1);
});

test("a watcher that prints a warning before its answer does not stop the defense", async () => {
  // what a server printed with Hyperliquid unreachable: the loan could not be read, and nothing was defended
  const aviso = '2026-12-22T05:30:21.363425Z  WARN 24/7 signal not read (Hyperliquid does not answer: error sending request for url (https://api.hyperliquid.xyz/info)); the plan goes on without it\n';
  const respuestas = { posicion: { decision: "defender", repago: "1.5" }, report: { huecos: [{ a: 1 }], fuera_de_horario: [], bolsa_abierta: false } };
  const ejecutar = async (bin, args) => ({ stdout: `${aviso}${JSON.stringify(respuestas[args[0]])}\n` });
  const ag = new Agente({ api: null, io: { decir: () => {}, preguntar: async () => "" }, datos: mkdtempSync(join(tmpdir(), "shield-aviso-")), shield: "/no", ejecutar });
  assert.equal((await ag.plan({ mercado: MERCADO, prestatario: PRESTATARIO, senal: "xyz", callado: true })).repago, "1.5");
  assert.deepEqual(await ag.historial(), { huecos: [{ a: 1 }], fuera: [], bolsaAbierta: false });
  // something that is not JSON at all is still an error
  await assert.rejects(new Agente({ api: null, io: { decir: () => {}, preguntar: async () => "" }, datos: mkdtempSync(join(tmpdir(), "shield-aviso-")), shield: "/no", ejecutar: async () => ({ stdout: aviso }) }).plan({ mercado: MERCADO, prestatario: PRESTATARIO, callado: true }), SyntaxError);
});

// --- guests' links: small, real rescues from a browser ---------------------------------------------------
const SANO = { decision: "esperar" };
/** `hoy`: its clock starts now, for what looks at the real one too: the link would expire some day, and the test with it. */
async function conInvitado({ usos = 3, vaults = 4, plan = SANO, hoy = false } = {}) {
  const keeper = keeperFalso();
  const x = await conDefensa({ keeper, plan: planDe(plan) });
  if (hoy) x.avanzar(Date.now() - x.d.ahora());
  x.falsa.saldo = 100n * E18;
  await x.d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, vaults });
  x.d.ponerModo("real");
  const { codigo } = invitar({ datos: x.datos, nombre: "The judges", usos, mercado: MERCADO, prestatario: PRESTATARIO, ahora: x.d.ahora() });
  await x.d.ciclo();
  const pregunta = (m = {}) => deInvitado({ datos: x.datos, m: { code: codigo, ...m }, ahora: x.d.ahora() });
  const directo = () => JSON.parse(readFileSync(join(x.webDir, "live.json"), "utf8"));
  return { ...x, keeper, codigo, pregunta, directo };
}

test("a guest's link launches a real rescue, tells each step, and names no vault before it exists", async () => {
  const { d, falsa, keeper, webDir, datos, pregunta, directo, salida } = await conInvitado({ usos: 2 });
  assert.equal(existsSync(join(webDir, "live.json")), false, "no order, nothing to show");
  assert.equal(await d.atenderInvitado(), false);
  assert.deepEqual(pregunta(), { valid: true, name: "The judges", amount: "1", left: 2, reason: null, wait: 0, run: null });
  const vault = d.prestamos()[0].vault;
  const r = pregunta({ launch: true });
  assert.deepEqual([r.left, r.reason, r.run.state], [1, null, "asked"]);
  assert.deepEqual([pregunta({ launch: true }).reason, pregunta().left], ["busy", 1], "one at a time");
  // while it runs, the public file says how far it is and nothing that points to the vault
  const vistos = [];
  const mirar = (f) => async (...a) => { vistos.push(directo().run); return f(...a); };
  keeper.esperarSaldoEn = mirar(keeper.esperarSaldoEn);
  keeper.crearYDefender = mirar(keeper.crearYDefender);
  assert.equal(await d.atenderInvitado(), true);
  assert.deepEqual(vistos.map((v) => v.state), ["paying", "paid"]);
  for (const v of vistos) assert.deepEqual([v.vault, v.paymentTx, v.nearOperation, v.asset], [undefined, undefined, undefined, "USDT"]);
  const [pago] = falsa.retiradas;
  assert.deepEqual([falsa.retiradas.length, pago.amount_out, pago.recipient.toLowerCase()], [1, E18.toString(), vault.toLowerCase()]);
  const fin = directo().run;
  assert.deepEqual([fin.id, fin.state, fin.vault, fin.debtBefore, fin.debtAfter, fin.repaid], [r.run.id, "done", vault, "85000", "84999", "1"]);
  assert.deepEqual(Object.keys(fin.steps), ["reading", "paying", "paid", "done"]);
  // it is published like any rescue, with a decision that says who asked; the loan has moved on
  const e = Object.values(JSON.parse(readFileSync(join(datos, "defensa-estado.json"), "utf8")))[0];
  assert.equal(JSON.parse(e.ultima.decision).what, "guest");
  assert.equal(e.enfriamiento, undefined, "it holds back no real rescue");
  assert.notEqual(d.prestamos()[0].vault, vault);
  const publico = readFileSync(join(webDir, "defensa.json"), "utf8");
  assert.ok(publico.includes(vault));
  for (const t of [publico, JSON.stringify(directo())]) assert.doesNotMatch(t, /judges/i, "the link's name stays with the owner");
  assert.ok(salida.some((l) => l.includes("Guest's rescue of NVDAB/USDT, from «The judges»: repay 1 USDT")));
});

test("guests' limits: by link, by hour, and never what the loan needs", async () => {
  const { d, falsa, keeper, datos, avanzar, pregunta } = await conInvitado({ usos: 4, vaults: 7 });
  const lanzar = async () => {
    const r = pregunta({ launch: true });
    if (r.run) await d.atenderInvitado();
    await d.ciclo();
    return r.reason;
  };
  assert.deepEqual([await lanzar(), await lanzar(), await lanzar(), await lanzar()], [null, null, null, "wait"]);
  assert.equal(pregunta().wait, 60);
  avanzar(61 * 60_000);
  await d.ciclo();
  assert.deepEqual([await lanzar(), await lanzar()], [null, "used"]);
  assert.equal(falsa.retiradas.length, 4);
  // the same «closed» for every reason that would tell something, and it takes no turn away
  const casos = {
    "the last sealed vaults": async (y) => { const x = y.d.prestamos()[0]; x.reserva = x.reserva.slice(0, 1); y.d.guardarPrestamo(x, { mismo: true }); },
    "the last of the reserve": async (y) => { y.falsa.saldo = 5n * E18; },
    simulation: async (y) => { y.d.ponerModo("simulacion"); },
  };
  for (const [nombre, cambiar] of Object.entries(casos)) {
    const y = await conInvitado();
    await cambiar(y);
    // the change came after the last pass: the order is taken, and then turned down with nothing paid
    y.pregunta({ launch: true });
    await y.d.atenderInvitado();
    assert.deepEqual([y.falsa.retiradas.length, y.directo().run.state, y.pregunta().left], [0, "failed", 3], nombre);
    assert.deepEqual(Object.keys(y.directo().run).sort(), ["amount", "asked", "asset", "id", "state", "steps"], "the public file gives no reason");
    if (nombre !== "the last of the reserve") {
      await y.d.ciclo();
      assert.equal(y.pregunta({ launch: true }).reason, "closed", nombre);
    }
  }
  // a defense that is due comes first
  const z = await conInvitado({ plan: {} });
  assert.equal(z.pregunta({ launch: true }).reason, "closed");
  // a link that nobody has gone round with yet is only new, and it opens on the next pass
  {
    const { invitar, turno, anotarAbierto, estaAbierto } = await import("../src/invitados.mjs");
    const carpeta = mkdtempSync(join(tmpdir(), "shield-nuevo-")), T = Date.parse("2026-12-24T20:03:00Z");
    const hacer = (nombre, ahora) => invitar({ datos: carpeta, nombre, mercado: MERCADO, prestatario: PRESTATARIO, ahora }).codigo;
    const ver = (codigo, ahora) => turno({ datos: carpeta, codigo, abierto: estaAbierto(carpeta, ahora), ahora }).motivo;
    const uno = hacer("One", T);
    assert.equal(ver(uno, T + 10_000), "new");
    assert.equal(ver(uno, T + 6 * 60_000), "closed", "not for ever: then something is the matter");
    anotarAbierto(carpeta, true, T + 60_000);
    assert.equal(ver(uno, T + 61_000), null);
    anotarAbierto(carpeta, false, T + 120_000);
    assert.equal(ver(uno, T + 121_000), "closed");
    assert.equal(ver(hacer("Two", T + 130_000), T + 131_000), "new");
  }
  // a stale answer of the defense opens nothing
  const w = await conInvitado();
  w.avanzar(11 * 60_000);
  assert.equal(w.pregunta().reason, "closed");
  assert.equal(keeper.llamadas.filter((x) => x[0] === "crearYDefender").length, 4);
  assert.equal(existsSync(join(datos, "directo")), true);
});

test("a guest's code: only its hash is kept, and a link taken back, expired or made up opens nothing", async () => {
  const { d, datos, codigo, avanzar, pregunta } = await conInvitado({ hoy: true });
  assert.match(codigo, CODIGO);
  assert.ok(!readFileSync(join(datos, "invitados.json"), "utf8").includes(codigo));
  for (const code of ["", "x".repeat(22), `${codigo}x`, null, { a: 1 }]) assert.deepEqual(deInvitado({ datos, m: { code, launch: true }, ahora: d.ahora() }), { valid: false });
  assert.throws(() => invitar({ datos, nombre: "The judges", mercado: MERCADO, prestatario: PRESTATARIO }), /already a link/);
  for (const mal of [{ usos: 21 }, { cantidad: "6" }, { cantidad: "0.05" }, { dias: 0 }, { nombre: " " }]) assert.throws(() => invitar({ datos, nombre: "b", mercado: MERCADO, prestatario: PRESTATARIO, ...mal }));
  avanzar(46 * 24 * 3600_000);
  assert.deepEqual(pregunta({ launch: true }), { valid: false });
  avanzar(-46 * 24 * 3600_000);
  assert.equal(pregunta().valid, true);
  assert.equal(desinvitar({ datos }), 1);
  assert.deepEqual(pregunta({ launch: true }), { valid: false });
  // an order that was running when the process stopped is closed at the next start, and keeps its turn
  const { d: d2, datos: otros, pregunta: p2 } = await conInvitado();
  p2({ launch: true });
  const [orden] = pedidos(otros);
  guardarPedido(otros, { ...orden, estado: "paying", movido: orden.pedido });
  d2.cerrarPerdidos();
  assert.deepEqual([pedidos(otros)[0].estado, p2().left], ["failed", 2]);
});

test("the button for everyone: no code, its own share of the hour, and whoever has a code goes first", async () => {
  const { d, falsa, datos, codigo, avanzar, webDir } = await conInvitado({ usos: 10, vaults: 9 });
  const pregunta = (m = {}) => deInvitado({ datos, m, ahora: d.ahora() });
  for (const m of [{}, { launch: true }, { code: "" }]) assert.deepEqual(pregunta(m), { valid: false }, "nobody has opened it");
  invitar({ datos, publico: true, usos: 60, cantidad: "0.25", dias: 30, mercado: MERCADO, prestatario: PRESTATARIO, ahora: d.ahora() });
  assert.throws(() => invitar({ datos, publico: true, usos: 60, cantidad: "0.25", mercado: MERCADO, prestatario: PRESTATARIO, ahora: d.ahora() }), /already open/);
  assert.throws(() => invitar({ datos, nombre: "Everyone", mercado: MERCADO, prestatario: PRESTATARIO }), /a name for the link/);
  await d.ciclo();
  assert.deepEqual(pregunta(), { valid: true, open: true, name: "Everyone", amount: "0.25", left: 60, reason: null, wait: 0, run: null });
  assert.deepEqual(pregunta({ code: "x".repeat(22) }), { valid: false }, "a wrong code is not nobody's");
  const lanzar = async (m = {}) => {
    const r = pregunta({ ...m, launch: true });
    if (r.run) await d.atenderInvitado();
    await d.ciclo();
    return r.reason;
  };
  // six payments an hour in the signed rules: three for guests, and two of them for everyone
  assert.deepEqual([await lanzar(), await lanzar(), await lanzar(), await lanzar({ code: codigo }), await lanzar({ code: codigo })], [null, null, "wait", null, "wait"]);
  assert.deepEqual(falsa.retiradas.map((r) => r.amount_out), [E18 / 4n, E18 / 4n, E18].map(String));
  // the public file says how it went, and not who it was for
  assert.doesNotMatch(readFileSync(join(webDir, "live.json"), "utf8"), /Everyone|judges/i);
  // rules that allow more payments an hour open it more
  const agente = JSON.parse(readFileSync(join(datos, "agente.json"), "utf8"));
  assert.equal(agente.porHora, 6, "as signed");
  writeFileSync(join(datos, "agente.json"), JSON.stringify({ ...agente, porHora: 20 }));
  assert.deepEqual([await lanzar(), await lanzar({ code: codigo })], [null, null]);
  // closing it leaves the codes as they were
  assert.equal(desinvitar({ datos, nombre: "Everyone", ahora: d.ahora() }), 1);
  assert.deepEqual([pregunta(), pregunta({ code: codigo }).valid], [{ valid: false }, true]);
  // and it can be opened again
  avanzar(2 * 3600_000);
  invitar({ datos, publico: true, usos: 1, cantidad: "0.25", mercado: MERCADO, prestatario: PRESTATARIO, ahora: d.ahora() });
  await d.ciclo();
  assert.deepEqual([await lanzar(), await lanzar()], [null, "used"]);
});

test("«guest open»: one signature adds the vaults and the payments an hour, and NEAR is asked first if it makes payments that small", async () => {
  const { d, ag, falsa, keeper, datos } = await conInvitado({ vaults: 4 });
  const antes = { ...process.env };
  try {
    Object.assign(process.env, { SHIELD_AGENTE_DATOS: datos, SHIELD_ENCLAVE: "1" });
    let firmas = 0;
    const correr = async (...a) => {
      const l = [], io = { decir: (...x) => { l.push(...x); ag.io.decir(...x); }, preguntar: async (q) => { firmas += 1; return ag.io.preguntar(q); } };
      await main(a, { io, api: ag.api, keeper: () => keeper });
      return l.join("\n");
    };
    const dicho = await correr("guest", "open");
    assert.equal(firmas, 1);
    assert.match(dicho, /A rescue of 0\.25 USDT takes 0\.\d+ out of the reserve/);
    assert.match(dicho, /At most 20 payments an hour from now on \(they were 6\), inside the same daily budget/);
    assert.match(dicho, /open to everyone until \d{4}-\d\d-\d\d: 60 rescues of 0\.25 USDT/);
    assert.match(dicho, /guests get 10 an hour and 40 a day.*30 vaults wait now/);
    const p = politicaDe(falsa);
    assert.deepEqual([p.max_actions_per_hour, p.budget.daily_usd, d.prestamos()[0].reserva.length], [20, "50000", 30]);
    const pedido = { valid: true, open: true, name: "Everyone", amount: "0.25", left: 60 };
    assert.deepEqual(Object.fromEntries(Object.entries(deInvitado({ datos, m: {} })).filter(([k]) => k in pedido)), pedido);
    await assert.rejects(correr("guest", "open"), /already open to everyone/);
    assert.match(await correr("guest"), /Everyone · until .* · 0 of 60 rescues of 0\.25/);
    assert.match(await correr("guest", "close"), /only whoever has a link/);
    assert.match(await correr("guest", "close"), /was not open/);
    assert.equal(firmas, 1, "opening it again needs no signature: the vaults are there");
    await correr("guest", "open", "--uses", "5");
    assert.equal(firmas, 1);
    // NEAR says no to an amount: nothing is signed and nothing opens
    await correr("guest", "close");
    const cuesta = ag.constructor.prototype.cuesta;
    ag.constructor.prototype.cuesta = async () => { throw new Error("amount_too_small"); };
    try {
      await assert.rejects(correr("guest", "open", "--amount", "0.1"), /NEAR would not make a payment of 0\.1 .*--amount 0\.5/);
    } finally {
      ag.constructor.prototype.cuesta = cuesta;
    }
    assert.deepEqual(deInvitado({ datos, m: {} }), { valid: false });
  } finally {
    for (const k of ["SHIELD_AGENTE_DATOS", "SHIELD_ENCLAVE"]) if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k];
  }
});

test("the enclave's server takes a guest's order, and «guest» makes and takes back the links", async (t) => {
  // the server has the real clock
  const { d, datos, webDir, codigo, pregunta } = await conInvitado({ hoy: true });
  anotarAbierto(datos, true);
  const srv = servidorEnclave({ dstack: {}, datos, web: webDir, canal: {}, atender: async () => ({}) });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  t.after(() => srv.close());
  const u = `http://127.0.0.1:${srv.address().port}`;
  const post = async (m) => { const r = await fetch(`${u}/live`, { method: "POST", body: JSON.stringify(m) }); return [r.status, r.headers.get("access-control-allow-origin"), await r.json()]; };
  assert.deepEqual(await post({ code: "nope" }), [200, ORIGEN, { valid: false }]);
  const [, , r] = await post({ code: codigo, launch: true });
  assert.equal(r.run.state, "asked");
  await d.atenderInvitado();
  assert.equal((await (await fetch(`${u}/datos/live.json`)).json()).run.state, "done");
  for (let i = 0; i < 238; i++) await post({ code: "nope" });
  assert.equal((await post({ code: codigo }))[0], 429);
  assert.equal(pregunta().left, 2);

  const antes = { ...process.env };
  try {
    process.env.SHIELD_AGENTE_DATOS = datos;
    const correr = async (...a) => { const l = []; await main(a, { io: { decir: (...x) => l.push(...x), preguntar: async () => "" }, api: {}, keeper: () => ({}) }); return l.join("\n"); };
    await assert.rejects(correr("guest", "new", "--name", "NEAR"), /this agent isn't in one/);
    process.env.SHIELD_ENCLAVE = "1";
    const dicho = await correr("guest", "new", "--name", "NEAR", "--uses", "2");
    assert.match(dicho, /2 rescues of 1 USDT each, until \d{4}-\d\d-\d\d:\n {2}https:\/\/shield\.h10xindex\.xyz\/live\.html#[A-Za-z0-9_-]{22}\n/);
    assert.match(await correr("guest"), /The judges · until .* · 1 of 3 rescues of 1\n.*done https:\/\/bscscan\.com\/tx\/0x.*\nNEAR · until/s);
    assert.match(await correr("guest", "off", "--name", "NEAR"), /1 link taken back/);
    assert.match(await correr("guest"), /NEAR · taken back/);
  } finally {
    for (const k of ["SHIELD_AGENTE_DATOS", "SHIELD_ENCLAVE"]) if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k];
  }
});
