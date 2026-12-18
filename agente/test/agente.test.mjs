import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentCreateVerificationError, createAgentApi } from "@near-intents-agent-api/sdk";
import { Agente, Aviso } from "../src/agente.mjs";
import { ORIGEN, USDT_BSC } from "../src/config.mjs";
import { leerFirma, leerRegistro } from "../src/dueno.mjs";
import { aAtomico, construirPolitica, deAtomico } from "../src/politica.mjs";
import * as web from "../../web/webauthn.js";
import { ApiFalsa, Autenticador, firmarEnlace, registrar } from "./falso.mjs";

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

test("cantidades exactas en unidades atomicas", () => {
  assert.equal(aAtomico("12.5"), 12_500_000_000_000_000_000n);
  assert.equal(aAtomico("0.000000000000000001"), 1n);
  assert.equal(deAtomico(8_875n * E18), "8875");
  assert.equal(deAtomico(aAtomico("3.14")), "3.14");
  assert.throws(() => aAtomico("1e3"));
  assert.throws(() => aAtomico("-1"));
  assert.throws(() => aAtomico("0.0000000000000000001"));
});

test("la politica solo deja retirar USDT de BSC a las vaults, con presupuesto y maximo", () => {
  const p = construirPolitica({ destinos: ["0xABCDEFabcdef0123456789012345678901234567", VAULT], presupuestoDiarioUsd: "50", maximoPorPago: "100" });
  assert.deepEqual(p.actions, ["withdraw"]);
  assert.equal(p.confidential, true);
  assert.deepEqual(p.assets, [USDT_BSC]);
  assert.equal(p.destinations.mode, "only");
  assert.deepEqual(p.destinations.list.map((d) => [d.action, d.chain, d.address, d.memo]), [
    ["withdraw", "bsc", "0xabcdefabcdef0123456789012345678901234567", null],
    ["withdraw", "bsc", VAULT, null],
  ]);
  assert.equal(p.limits.per_transaction[USDT_BSC], (100n * E18).toString());
  assert.deepEqual(p.budget, { daily_usd: "50", weekly_usd: null, monthly_usd: null });
  assert.equal(p.timelock_ms, 0);
  assert.throws(() => construirPolitica({ destinos: [], presupuestoDiarioUsd: "50", maximoPorPago: "1" }), /destino/);
  assert.throws(() => construirPolitica({ destinos: ["0x123"], presupuestoDiarioUsd: "50", maximoPorPago: "1" }), /no valida/);
  assert.throws(() => construirPolitica({ destinos: [VAULT], presupuestoDiarioUsd: "50.123", maximoPorPago: "1" }), /presupuesto/);
});

test("la passkey: el registro da la misma clave con y sin getPublicKey, y se valida", () => {
  const llave = new Autenticador();
  const a = leerRegistro(registrar(llave, true));
  const b = leerRegistro(registrar(llave, false));
  assert.equal(a.public_key, b.public_key);
  assert.equal(Buffer.from(a.public_key, "base64url").toString("hex"), Buffer.from(llave.spki).toString("hex"));
  assert.deepEqual(Object.keys(a).sort(), ["credential_id", "origin", "public_key", "rp_id", "type"]);
  const otraWeb = web.empaquetar({ ...web.desempaquetar(registrar(llave)), origin: "https://evil.example", rp_id: "evil.example" });
  assert.throws(() => leerRegistro(otraWeb), /no de https:\/\/shield/);
  const malaClave = web.empaquetar({ ...web.desempaquetar(registrar(llave)), public_key: "AAAA" });
  assert.throws(() => leerRegistro(malaClave), /no es valida/);
});

test("crear: el dueno firma con la passkey y la API acepta la firma (verificada con @simplewebauthn/server)", async () => {
  const { falsa, ag, salida, datos } = await creado();
  assert.equal(falsa.firmasValidas, 1);
  const a = JSON.parse(readFileSync(join(datos, "agente.json"), "utf8"));
  assert.match(a.agent_id, /^agt_/);
  assert.deepEqual(a.destinos, [VAULT]);
  // la concesion queda en el servidor con permisos 600 y no aparece en la salida
  const token = readFileSync(join(datos, "grant.token"), "utf8").trim();
  assert.match(token, /^ngt_/);
  assert.equal(statSync(join(datos, "grant.token")).mode & 0o777, 0o600);
  assert.ok(!salida.join("\n").includes(token), "el token de la concesion no se muestra");
  assert.ok(!salida.join("\n").includes("clave-de-prueba"), "la clave de la API no se muestra");
  // el enlace lleva el resumen de lo que se firma
  const enlace = salida.find((l) => l.includes("#f="));
  const datosEnlace = web.desempaquetar(new URL(enlace).hash.slice(3));
  assert.equal(datosEnlace.t, "agent_create");
  assert.ok(datosEnlace.r.some((l) => l.includes(`withdraw on bsc to ${VAULT}`)));
  assert.ok(datosEnlace.r.some((l) => l.includes("50 USD per day")));
  // el aviso de la API llega a la pagina tal cual, y queda constancia de lo mostrado y firmado
  assert.match(datosEnlace.s, /Risk notice: funds can be lost/);
  const constancia = JSON.parse(readFileSync(join(datos, "aceptaciones", `${datosEnlace.c}.json`), "utf8"));
  assert.equal(constancia.tipo, "agent_create");
  assert.match(constancia.aviso, /Owner Terms/);
  assert.equal(constancia.reto, datosEnlace.o.challenge);
  assert.ok(constancia.mostrado <= constancia.firmado);
  await assert.rejects(ag.crear({ destinos: [VAULT], presupuesto: "50", maximo: "100" }), /ya hay un agente/);
});

test("crear: si la API pide firmar otra politica distinta de la que muestra, no se muestra el enlace", async () => {
  const m = montar({ trampa: "politica" });
  await m.ag.registrarDueno();
  await assert.rejects(m.ag.crear({ destinos: [VAULT], presupuesto: "50", maximo: "100" }), AgentCreateVerificationError);
  assert.ok(!m.salida.some((l) => l.includes("#f=")), "no hay enlace de firma");
  assert.equal(m.falsa.firmasValidas, undefined);
  assert.ok(!existsSync(join(m.datos, "agente.json")));
});

test("una firma de otra peticion o de otra web no se envia", async () => {
  const llave = new Autenticador();
  const generado = {
    type: "agent_freeze", correlation_id: "op_1", expires_at: "x",
    intent: { standard: "webauthn", payload: { challenge: Buffer.alloc(32, 7).toString("base64url"), rpId: "shield.h10xindex.xyz", allowCredentials: [], userVerification: "required", timeout: 1 } },
  };
  const enlace = `${ORIGEN}/dueno.html#f=${web.empaquetar({ v: 1, t: "agent_freeze", c: "op_1", r: [], o: generado.intent.payload })}`;
  assert.ok(leerFirma(firmarEnlace(enlace, llave), generado).credential);
  assert.throws(() => leerFirma(firmarEnlace(enlace, llave), { ...generado, correlation_id: "op_2" }), /otra peticion/);
  assert.throws(() => leerFirma(firmarEnlace(enlace, llave, "https://evil.example"), generado), /evil/);
  const otroReto = { ...generado, intent: { ...generado.intent, payload: { ...generado.intent.payload, challenge: Buffer.alloc(32, 8).toString("base64url") } } };
  assert.throws(() => leerFirma(firmarEnlace(enlace, llave), otroReto), /no es de esta peticion/);
  assert.throws(() => leerFirma("¿esto es un bloque?", generado), /no es el bloque/);
  assert.throws(() => leerFirma("esto no es un bloque", generado), /no se puede leer/);
});

test("defender: paga la cantidad exacta a la vault desde el saldo confidencial y guarda la operacion", async () => {
  const { falsa, ag, salida, datos } = await creado();
  falsa.saldo = 50n * E18;
  const s = await ag.defender({ destino: VAULT, cantidad: "10", motivo: "prueba\ncon salto" });
  assert.equal(s.status, "SUCCESS");
  const r = falsa.retiradas[0];
  assert.equal(r.asset, USDT_BSC);
  assert.equal(r.chain, "bsc");
  assert.equal(r.recipient, VAULT);
  assert.equal(r.amount_out, (10n * E18).toString());
  assert.equal(BigInt(r.max_amount_in), (10n * E18 * 1002n / 1000n) * 101n / 100n);
  assert.equal(r.note, "prueba con salto");
  assert.match(r.reference, /^shield-11111111-\d+$/);
  assert.ok(salida.some((l) => l.includes("Recibido en la vault: 10 USDT")));
  assert.ok(salida.some((l) => l.includes("https://bscscan.com/tx/0xabab")));
  const ops = readdirSync(join(datos, "ops"));
  assert.equal(ops.length, 1);
  assert.equal(JSON.parse(readFileSync(join(datos, "ops", ops[0]), "utf8")).estado, "SUCCESS");
  // la clave de idempotencia guardada es la que se envio
  const enviada = falsa.peticiones.filter((p) => p.ruta.endsWith("/withdraw") && !p.cuerpo.dry)[0];
  assert.equal(`${enviada.h["idempotency-key"]}.json`, ops[0]);
});

test("defender con --simular no mueve nada, y sin saldo no se paga", async () => {
  const { falsa, ag } = await creado();
  falsa.saldo = 1n * E18;
  const r = await ag.defender({ destino: VAULT, cantidad: "10", simular: true });
  assert.ok(r.vistaPrevia.warnings.some((w) => w.code === "insufficient_balance"));
  await assert.rejects(ag.defender({ destino: VAULT, cantidad: "10" }), /insufficient_balance/);
  assert.equal(falsa.retiradas.length, 0);
});

test("defender calcula el repago con el plan del vigia y no paga si no toca", async () => {
  let decision = "defender";
  const plan = (args) => ({
    prestado: { token: "0x55d398326f99059fF775485246999027B3197955", simbolo: "USDT" },
    colateral: { simbolo: "NVDAB" }, accion_abierta: false, deuda: "85000", ltv_pct: 58.62, ltv_previsto_pct: 70.3, caida_pct: Number(args[args.indexOf("--caida") + 1]),
    disparo_pct: 57.5, objetivo_pct: 52.5, lltv_pct: 62.5, decision, repago: "22000", repago_raw: (22_000n * E18).toString(),
  });
  const { falsa, ag } = await creado({ plan });
  falsa.saldo = 30_000n * E18;
  const s = await ag.defender({ destino: VAULT, mercado: "0x" + "aa".repeat(32), prestatario: OTRA, caida: 15 });
  assert.equal(s.status, "SUCCESS");
  assert.equal(falsa.retiradas[0].amount_out, (22_000n * E18).toString());
  assert.match(falsa.retiradas[0].note, /LTV previsto 70.3% con una caida del 15%/);
  decision = "vigilar";
  assert.equal(await ag.defender({ destino: VAULT, mercado: "0x" + "aa".repeat(32), prestatario: OTRA }), null);
  assert.equal(falsa.retiradas.length, 1);
});

test("un destino fuera de la politica: el agente no lo intenta, y la API lo rechaza sin mover nada", async () => {
  const { falsa, ag, salida } = await creado();
  falsa.saldo = 50n * E18;
  await assert.rejects(ag.defender({ destino: OTRA, cantidad: "1" }), (e) => e instanceof Aviso && /no esta en la politica/.test(e.message));
  const r = await ag.probarDestino({ destino: OTRA });
  assert.equal(r.rechazado, true);
  assert.equal(r.codigo, "policy_destination_denied");
  assert.equal(falsa.saldo, 50n * E18);
  assert.ok(salida.some((l) => l.startsWith("Rechazado por la politica firmada")));
});

test("congelar: el dueno firma y el agente ya no puede pagar; descongelar lo devuelve", async () => {
  const { falsa, ag } = await creado();
  falsa.saldo = 50n * E18;
  assert.equal((await ag.congelar()).status, "SUCCESS");
  await assert.rejects(ag.defender({ destino: VAULT, cantidad: "1" }), (e) => e.code === "wallet_frozen");
  assert.equal((await ag.descongelar()).status, "SUCCESS");
  assert.equal((await ag.defender({ destino: VAULT, cantidad: "1" })).status, "SUCCESS");
  assert.equal(falsa.firmasValidas, 3);
});

test("si el reto de la passkey no corresponde a lo que se muestra, no se pide firmar", async () => {
  const { falsa, ag, salida } = await creado();
  falsa.trampa = "reto";
  const antes = salida.length;
  await assert.rejects(ag.congelar(), /no se firma nada/);
  assert.ok(!salida.slice(antes).some((l) => l.includes("#f=")));
});

test("deposito y saldo", async () => {
  const { falsa, ag, salida } = await creado();
  await ag.deposito({ cantidad: "20" });
  const dep = falsa.peticiones.find((p) => p.ruta.endsWith("/deposit"));
  assert.deepEqual(dep.cuerpo, { origin_asset: USDT_BSC, amount: (20n * E18).toString() });
  assert.ok(salida.some((l) => l.includes("0xdddd")));
  falsa.saldo = 7n * E18 / 2n;
  await ag.saldo();
  assert.ok(salida.some((l) => l.includes("Saldo confidencial: 3.5 USDT")));
});

test("cambiar la politica: el dueno firma las reglas nuevas y el agente paga al nuevo destino", async () => {
  const { falsa, ag, datos } = await creado();
  falsa.saldo = 50n * E18;
  await assert.rejects(ag.defender({ destino: OTRA, cantidad: "1" }), /no esta en la politica/);
  await ag.cambiar({ destinos: [VAULT, OTRA], presupuesto: "60", maximo: "100" });
  assert.deepEqual(JSON.parse(readFileSync(join(datos, "agente.json"), "utf8")).destinos, [VAULT, OTRA]);
  assert.equal((await ag.defender({ destino: OTRA, cantidad: "1" })).status, "SUCCESS");
  falsa.trampa = "cambio";
  await assert.rejects(ag.cambiar({ destinos: [VAULT], presupuesto: "60", maximo: "100" }), /otra politica distinta/);
});

test("deposito en USDC: llega convertido a USDT, y otros tokens no se admiten", async () => {
  const { falsa, ag, salida } = await creado();
  await ag.deposito({ cantidad: "1", origen: "usdc" });
  const dep = falsa.peticiones.filter((p) => p.ruta.endsWith("/deposit")).at(-1);
  assert.deepEqual(dep.cuerpo, {
    origin_asset: "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near",
    destination_asset: USDT_BSC,
    amount: (1n * E18).toString(),
  });
  assert.ok(salida.some((l) => l.startsWith("Envia USDC por BNB Smart Chain")));
  assert.ok(salida.some((l) => l.includes("convertido a USDT")));
  await assert.rejects(ag.deposito({ origen: "btc" }), /origen no admitido/);
});
