import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentCreateVerificationError, createAgentApi } from "@near-intents-agent-api/sdk";
import { Agente, Aviso } from "../src/agente.mjs";
import { Defensa } from "../src/defensa.mjs";
import { ORIGEN, USDC_BSC, USDT_BSC } from "../src/config.mjs";
import { leerFirma, leerRegistro } from "../src/dueno.mjs";
import { aAtomico, construirPolitica, deAtomico } from "../src/politica.mjs";
import { sellar } from "../src/sello.mjs";
import { getAddress, keccak256 } from "ethers";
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

test("la politica solo deja retirar USDT y USDC de BSC a las vaults, con presupuesto y maximo", () => {
  const p = construirPolitica({ destinos: ["0xABCDEFabcdef0123456789012345678901234567", VAULT], presupuestoDiarioUsd: "50", maximoPorPago: "100" });
  assert.deepEqual(p.actions, ["withdraw"]);
  assert.equal(p.confidential, true);
  assert.deepEqual(p.assets, [USDT_BSC, USDC_BSC]);
  assert.equal(p.limits.per_transaction[USDC_BSC], (100n * E18).toString());
  assert.deepEqual(construirPolitica({ destinos: [VAULT], presupuestoDiarioUsd: "5", maximoPorPago: "1", monedas: ["usdc"] }).assets, [USDC_BSC]);
  assert.throws(() => construirPolitica({ destinos: [VAULT], presupuestoDiarioUsd: "5", maximoPorPago: "1", monedas: ["usd1"] }), /moneda no admitida/);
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
  assert.match(r.reference, /^shield-\d+$/, "la referencia no lleva la direccion");
  assert.ok(salida.some((l) => l.includes("Recibido en el destino: 10 USDT")));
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
  assert.ok(salida.some((l) => l.includes("Saldo confidencial en USDT: 3.5 USDT")));
  assert.ok(salida.some((l) => l.includes("Saldo confidencial en USDC: 0 USDC")));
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

test("deposito en USDC: llega como USDC, y otros tokens no se admiten", async () => {
  const { falsa, ag, salida } = await creado();
  await ag.deposito({ cantidad: "1", origen: "usdc" });
  const dep = falsa.peticiones.filter((p) => p.ruta.endsWith("/deposit")).at(-1);
  assert.deepEqual(dep.cuerpo, { origin_asset: USDC_BSC, amount: (1n * E18).toString() });
  assert.ok(salida.some((l) => l.startsWith("Envia USDC por BNB Smart Chain")));
  assert.ok(salida.some((l) => l.includes("como USDC")));
  await assert.rejects(ag.deposito({ origen: "btc" }), /moneda no admitida/);
});

test("defender con --defend: tras el pago, el keeper llama a defend en la vault", async () => {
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
  assert.ok(salida.some((l) => l.startsWith("Defend: 10 USDT repagados en Lista · deuda 100 USDT -> 90 USDT")));
  // a una cartera que no es vault: se paga, pero no hay defend
  keeper.estadoVault = async () => null;
  await assert.rejects(ag.defender({ destino: VAULT, cantidad: "1", keeper }), /no es una vault de Shield/);
});

// --- defensa automatica con vaults invisibles ----------------------------------------------------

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
      return { tx: "0x" + "ef".repeat(32), bloque: 7, vault: getAddress(v), creada, repagado, deudaAntes: 85_000n * E18, deudaDespues: 85_000n * E18 - repagado };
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

test("proteger sella una vault invisible: nada en BSC, el dueno firma su direccion y el sello se guarda antes", async () => {
  await assert.rejects((await conDefensa({ plan: planDe({ token: "0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d" }) })).d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO }), /paga USDT o USDC/);
  await assert.rejects((await conDefensa({ plan: planDe({ broker: "0x" + "b0".repeat(20) }) })).d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO }), /broker/);
  await assert.rejects((await conDefensa({ plan: planDe({ decision: "sin_deuda" }) })).d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO }), /no tiene deuda/);
  const { d, falsa, keeper, datos, salida } = await conDefensa();
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, caida: 12 });
  assert.equal(p.estado, "armado");
  assert.equal(p.simbolo, "NVDAB/USDT");
  assert.equal(p.dueno, getAddress(PRESTATARIO), "sin --dueno, el dueno es el prestatario");
  // el sello liga la direccion a las reglas: nonce y reglas publicados despues bastan para comprobarlo
  assert.equal(sellar(p.nonce, p.estrategia), p.sello);
  assert.equal(p.estrategia, '{"v":1,"caida":12,"disparo":5,"objetivo":10}');
  assert.equal(p.vault, await keeper.direccionSellada({ sello: p.sello }));
  // nada en BNB Chain: el keeper no ha hecho ninguna transaccion
  assert.equal(keeper.llamadas.length, 0);
  // la politica firmada tiene ahora la direccion sellada, sin perder lo de antes
  const pol = politicaDe(falsa);
  assert.ok(pol.destinations.list.some((x) => x.address === p.vault.toLowerCase()));
  assert.ok(pol.destinations.list.some((x) => x.address === VAULT));
  assert.equal(pol.budget.daily_usd, "50000");
  assert.equal(pol.limits.per_transaction[USDT_BSC], (25_000n * E18).toString());
  assert.ok(salida.some((l) => l.includes("Protect the NVDAB/USDT loan") && l.includes("invisible vault")) || salida.some((l) => l.includes(`${ORIGEN}/dueno.html#`)));
  const guardado = JSON.parse(readFileSync(join(datos, "prestamos.json"), "utf8"));
  assert.deepEqual(guardado.map((x) => [x.vault, x.estado, x.caida]), [[p.vault, "armado", 12]]);
  assert.equal(statSync(join(datos, "prestamos.json")).mode & 0o777, 0o600);
  // protegerlo otra vez da otro sello y otra direccion; el sello viejo se guarda aparte
  const q = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  assert.notEqual(q.sello, p.sello);
  assert.notEqual(q.vault, p.vault);
  assert.deepEqual(d.prestamos().map((x) => x.vault), [q.vault]);
  const viejos = JSON.parse(readFileSync(join(datos, "prestamos-anteriores.json"), "utf8"));
  assert.deepEqual(viejos.map((x) => x.sello), [p.sello]);
  assert.equal(d.desproteger({ mercado: MERCADO, prestatario: PRESTATARIO }), 1);
  assert.deepEqual(d.prestamos(), []);
});

test("si el dueno no firma, el prestamo queda pendiente y la defensa no paga nada", async () => {
  const { d, falsa, ag, keeper } = await conDefensa();
  ag.io = { ...ag.io, preguntar: async () => "esto no es una firma" };
  await assert.rejects(d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO }));
  const [x] = d.prestamos();
  assert.equal(x.estado, "pendiente");
  assert.ok(x.sello && x.nonce, "el sello ya estaba guardado");
  d.ponerModo("real");
  const e = Object.values(await d.ciclo())[0];
  assert.equal(e.plan, undefined);
  assert.equal(falsa.retiradas.length + keeper.llamadas.length, 0);
  await assert.rejects(d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "1" }), /falta la firma del dueno/);
});

test("en simulacion calcula y avisa sin pagar, y lo publico no dice que prestamo esta protegido", async () => {
  const { d, falsa, keeper, salida, webDir } = await conDefensa();
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO, caida: 15 });
  assert.equal(d.modo(), "simulacion");
  const e = await d.ciclo();
  assert.equal(falsa.retiradas.length, 0);
  assert.equal(keeper.llamadas.length, 0);
  assert.ok(salida.some((l) => l.startsWith("[NVDAB/USDT] SIMULACION: pagaria 22000 USDT a la vault invisible")));
  const x = Object.values(e)[0];
  assert.equal(x.plan.decision, "defender");
  assert.equal(x.plan.caida, 15);
  const texto = readFileSync(join(webDir, "defensa.json"), "utf8");
  const pub = JSON.parse(texto);
  assert.equal(pub.mode, "simulation");
  assert.equal(pub.sealedLoans, 1);
  assert.deepEqual(pub.loans, []);
  for (const secreto of [p.vault, p.vault.toLowerCase(), MERCADO, PRESTATARIO, p.sello, p.nonce]) assert.ok(!texto.includes(secreto), `no publica ${secreto}`);
  assert.ok(!texto.toLowerCase().includes("balance") && !texto.includes("saldo"), "no publica la reserva");
  assert.equal(statSync(join(webDir, "defensa.json")).mode & 0o777, 0o640);
});

test("en modo real paga a la direccion sellada lo que falta y el keeper crea y repaga en una transaccion; luego se publica el sello", async () => {
  const keeper = keeperFalso();
  const { d, falsa, avanzar, webDir } = await conDefensa({ keeper });
  falsa.saldo = 30_000n * E18;
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  keeper.saldos.set(p.vault.toLowerCase(), 2_000n * E18); // ya habia algo en la direccion sellada
  d.ponerModo("real");
  let e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 1);
  assert.equal(falsa.retiradas[0].amount_out, (20_000n * E18).toString(), "solo lo que falta");
  assert.equal(falsa.retiradas[0].recipient, p.vault.toLowerCase());
  assert.match(falsa.retiradas[0].note, /LTV previsto 70.3% \(caida 10%, accion cerrada\)/);
  const [, rescate] = keeper.llamadas.find((x) => x[0] === "crearYDefender");
  assert.deepEqual([rescate.mercado, rescate.prestatario, rescate.dueno, rescate.sello, rescate.maximo], [MERCADO, p.prestatario, p.dueno, p.sello, 22_000n * E18]);
  assert.equal(e.ultima.pagado, "20000");
  assert.equal(e.ultima.repagado, "22000");
  assert.equal(e.ultima.vault_creada, true);
  assert.equal(e.ultima.tx_rescate, "0x" + "ef".repeat(32));
  assert.equal(e.ultima.tx_pago, "0x" + "ab".repeat(32));
  // tras el rescate la vault existe: se publica todo lo que hace falta para comprobarlo
  const pub = JSON.parse(readFileSync(join(webDir, "defensa.json"), "utf8"));
  assert.equal(pub.sealedLoans, 0);
  assert.equal(pub.loans.length, 1);
  const l = pub.loans[0];
  assert.deepEqual([l.vault, l.seal, l.nonce, l.strategy, l.market, l.borrower], [p.vault, p.sello, p.nonce, p.estrategia, MERCADO, p.prestatario]);
  assert.equal(sellar(l.nonce, l.strategy), l.seal);
  assert.equal(l.lastRescue.rescueTx, "0x" + "ef".repeat(32));
  assert.equal(l.lastRescue.nearOperation, e.ultima.op);
  assert.ok(d.prestamos()[0].revelado);
  // en los 10 minutos siguientes no repite aunque el plan siga diciendo defender
  e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 1);
  // pasado el enfriamiento vuelve a pagar; sin saldo suficiente no paga y lo apunta
  avanzar(11 * 60_000);
  e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 1);
  assert.match(e.error, /insufficient_balance/);
  falsa.saldo = 100_000n * E18;
  avanzar(11 * 60_000);
  e = Object.values(await d.ciclo())[0];
  assert.equal(falsa.retiradas.length, 2);
  assert.equal(e.error, null);
  assert.equal(e.ultima.vault_creada, false, "la segunda vez la vault ya existia");
});

test("si la direccion sellada ya tiene bastante, solo crea y repaga; si el plan falla, lo apunta y sigue", async () => {
  const keeper = keeperFalso();
  let romper = false;
  const plan = planDe();
  const { d, falsa, avanzar } = await conDefensa({ keeper, plan: (args) => { if (romper) throw new Error("RPC caido"); return plan(args); } });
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
  assert.match(e.error, /RPC caido/);
});

test("con la decision «vigilar» no hace nada", async () => {
  const { d, falsa, keeper } = await conDefensa({ plan: planDe({ decision: "vigilar", abierta: true }) });
  await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  d.ponerModo("real");
  const e = Object.values(await d.ciclo())[0];
  assert.equal(e.plan.decision, "vigilar");
  assert.equal(e.plan.abierta, true);
  assert.equal(falsa.retiradas.length + keeper.llamadas.length, 0);
  assert.throws(() => d.ponerModo("loco"), /real o simulacion/);
});

test("un prestamo en USDC con una politica solo de USDT: proteger anade USDC con el mismo maximo y paga USDC", async () => {
  const USDC = "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d";
  const keeper = keeperFalso();
  const { d, falsa, ag } = await conDefensa({ keeper, plan: planDe({ token: USDC, simbolo: "USDC" }), monedas: ["usdt"] });
  await assert.rejects(ag.defender({ destino: VAULT, cantidad: "1", moneda: "usdc" }), /no deja pagar USDC/);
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
  assert.equal(falsa.saldo, 0n, "no toca el USDT");
});

test("rescatar a mano: paga la cantidad pedida a la vault invisible y respeta el minimo de Lista", async () => {
  const keeper = keeperFalso();
  const { d, falsa, webDir } = await conDefensa({ keeper, plan: planDe({ decision: "vigilar" }) });
  falsa.saldo = 30_000n * E18;
  await assert.rejects(d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO }), /no esta protegido/);
  const p = await d.proteger({ mercado: MERCADO, prestatario: PRESTATARIO });
  await assert.rejects(d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO }), /no toca defender/);
  // 85.000 de deuda y 15 de minimo: no se puede dejar en 10
  await assert.rejects(d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "84990" }), /por debajo del minimo de Lista: como mucho 84984.99 USDT, o la deuda entera \(85000\)/);
  const r = await d.rescatar({ mercado: MERCADO, prestatario: PRESTATARIO, cantidad: "2.5" });
  assert.equal(falsa.retiradas.at(-1).amount_out, (25n * E18 / 10n).toString());
  assert.equal(falsa.retiradas.at(-1).recipient, p.vault.toLowerCase());
  assert.equal(keeper.llamadas.find((x) => x[0] === "crearYDefender")[1].maximo, 25n * E18 / 10n);
  assert.equal(r.repagado, "2.5");
  assert.equal(r.vault_creada, true);
  const pub = JSON.parse(readFileSync(join(webDir, "defensa.json"), "utf8"));
  assert.equal(pub.loans[0].seal, p.sello);
});
