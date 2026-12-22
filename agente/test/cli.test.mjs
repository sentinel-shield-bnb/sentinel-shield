import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { main } from "../src/cli.mjs";
import { claveApi } from "../src/config.mjs";
import { ApiFalsa } from "./falso.mjs";

test("the API key is read from the config file", () => {
  const d = mkdtempSync(join(tmpdir(), "shield-env-"));
  writeFileSync(join(d, "a.env"), "# comment\nNEAR_INTENTS_AGENT_API_KEY=abc123\n");
  assert.equal(claveApi(join(d, "a.env")), "abc123");
  writeFileSync(join(d, "b.env"), "OTRA=1\n");
  assert.throws(() => claveApi(join(d, "b.env")), /has no NEAR_INTENTS_AGENT_API_KEY/);
  assert.throws(() => claveApi(join(d, "no.env")), /cannot read/);
});

test("the terminal: help, network and usage errors", async () => {
  process.env.SHIELD_AGENTE_DATOS = mkdtempSync(join(tmpdir(), "shield-cli-"));
  const falsa = new ApiFalsa();
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const salida = [];
  const io = { decir: (t) => salida.push(t), preguntar: async () => "" };
  assert.equal(await main(["help"], { io, api }), 0);
  assert.match(salida[0], /pay --destination/);
  salida.length = 0;
  // the Spanish names keep working
  assert.equal(await main(["ayuda"], { io, api }), 0);
  assert.match(salida[0], /pay --destination/);
  salida.length = 0;
  await main(["network"], { io, api });
  assert.match(salida[0], /operational/);
  assert.ok(salida.some((l) => l.startsWith("BSC USDT: nep141:bnb-0x55d3")));
  assert.ok(salida.some((l) => l.startsWith("API key: valid")));
  assert.ok(salida.some((l) => l === "Agent: not created yet"));
  await assert.rejects(main(["create", "--destination", "0x1111111111111111111111111111111111111111"], { io, api }), /--budget/);
  await assert.rejects(main(["crear", "--destino", "0x1111111111111111111111111111111111111111"], { io, api }), /--budget/);
  await assert.rejects(main(["pay"], { io, api }), /--destination/);
  await assert.rejects(main(["balance"], { io, api }), /there is no agent yet/);
  await assert.rejects(main(["saldo"], { io, api }), /there is no agent yet/);
  await assert.rejects(main(["made-up"], { io, api }), /unknown command/);
});

test("keeper fund, new and status from the terminal", async () => {
  process.env.SHIELD_AGENTE_DATOS = mkdtempSync(join(tmpdir(), "shield-cli-"));
  const falsa = new ApiFalsa();
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const salida = [];
  const io = { decir: (t) => salida.push(t), preguntar: async () => "" };
  const ACTUAL = "0x" + "4b".repeat(20);
  const SIGUIENTE = "0x" + "5c".repeat(20);
  let siguiente = null;
  const k = {
    existe: () => true, direccion: () => ACTUAL, siguiente: () => siguiente,
    prepararNuevo: () => (siguiente = SIGUIENTE), anteriores: () => [],
    comprobarRed: async () => {}, contratos: () => ({ fabrica: "0x" + "fa".repeat(20), fabrica_version: 2 }),
    promover: async () => (siguiente ? { esperando: true, saldo: 0n, necesita: 3n * 10n ** 14n, nueva: siguiente } : null),
    saldo: async () => 10n ** 15n, costeRescate: async () => 10n ** 14n,
  };
  const pedidos = [];
  const recarga = () => ({
    cotizar: async (x) => { pedidos.push(x); return { envia: "2", moneda: "USDC", red: "base", deposito: "0x" + "de".repeat(20), memo: null, recibe: "0.00285", recibe_minimo: "0.0028", perdida_pct: 1.5, antes_de: "2026-12-19T17:00:00Z", reembolso: x.reembolso }; },
    revisar: async () => [{ creada: "2026-12-19T15:00:00Z", envia: "2", moneda: "USDC", red: "base", recibe: "0.00285", keeper: ACTUAL, estado: "SUCCESS", recibido: "0.00284", tx_bsc: "0x" + "b5".repeat(32) }],
  });
  const ctx = { io, api, keeper: () => k, recarga };
  await main(["keeper"], ctx);
  assert.ok(salida.some((l) => /0\.001 BNB · enough for about 10 rescues \(0\.0001 BNB each/.test(l)), salida.join("\n"));
  salida.length = 0;
  await main(["keeper", "fund", "--chain", "base", "--amount", "2", "--refund", "0x" + "a1".repeat(20)], ctx);
  assert.equal(pedidos[0].keeper, ACTUAL);
  assert.equal(pedidos[0].moneda, "usdc");
  assert.ok(salida.some((l) => l.includes("Send exactly 2 USDC on base")));
  assert.ok(salida.some((l) => l.includes("0x" + "de".repeat(20))));
  assert.ok(salida.some((l) => l.startsWith("Checked: 1Click's answer pays exactly this keeper")));
  salida.length = 0;
  // a new keeper: prepared, then funded instead of the current one, which goes on until it has gas
  await main(["keeper", "new"], ctx);
  assert.ok(salida.some((l) => l === `Next keeper: ${SIGUIENTE}`));
  assert.ok(salida.some((l) => /takes over by itself/.test(l)));
  await main(["keeper", "fund", "--chain", "base", "--amount", "2", "--refund", "0x" + "a1".repeat(20)], ctx);
  assert.equal(pedidos[1].keeper, SIGUIENTE, "the prepared keeper is the one funded");
  salida.length = 0;
  await main(["keeper"], ctx);
  assert.ok(salida.some((l) => l.startsWith(`Next keeper: ${SIGUIENTE} · 0.0 BNB, it takes over at 0.0003 BNB`)), salida.join("\n"));
  salida.length = 0;
  await main(["keeper", "fund", "status"], ctx);
  assert.match(salida[0], /done · 0\.00284 BNB arrived/);
  await assert.rejects(main(["keeper", "retire"], ctx), /--to/);
  // switching Shield off: the current keeper too, but never while the defense may need its gas
  const vaciados = [];
  k.vaciarAnteriores = async (a, o) => (vaciados.push([a, o]), [{ desde: ACTUAL, valor: 10n ** 15n, hash: "0x" + "c7".repeat(32) }]);
  const mio = "0x" + "a1".repeat(20);
  await main(["mode", "live"], ctx);
  await assert.rejects(main(["keeper", "retire", "--all", "--to", mio], ctx), /would be left without gas/);
  assert.deepEqual(vaciados, []);
  await main(["mode", "simulation"], ctx);
  salida.length = 0;
  await main(["keeper", "retire", "--all", "--to", mio], ctx);
  assert.deepEqual(vaciados, [[mio, { todos: true }]]);
  assert.match(salida.join("\n"), /Every keeper is empty now:\n0\.001 BNB from 0x4b4b/);
  // what the terminal has just read is what the panel and the console show
  assert.equal(JSON.parse(readFileSync(join(process.env.SHIELD_AGENTE_DATOS, "keeper-gas.json"), "utf8")).rescates, 10);
});

test("panel: the link to the owner's panel, and a new key on request", async () => {
  process.env.SHIELD_AGENTE_DATOS = mkdtempSync(join(tmpdir(), "shield-cli-"));
  const falsa = new ApiFalsa();
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const salida = [];
  const io = { decir: (t) => salida.push(t), preguntar: async () => "" };
  await main(["panel"], { io, api });
  const primero = salida.find((l) => l.includes("panel.html#k=")).trim();
  assert.match(primero, /^https:\/\/shield\.h10xindex\.xyz\/panel\.html#k=[A-Za-z0-9_-]{43}$/);
  assert.equal(salida[0], "Panel key created. Your private panel:");
  salida.length = 0;
  await main(["panel"], { io, api });
  assert.equal(salida.find((l) => l.includes("#k=")).trim(), primero, "the same link until «panel new»");
  salida.length = 0;
  await main(["panel", "new"], { io, api });
  assert.equal(salida[0], "New panel key: the old link no longer opens anything.");
  assert.notEqual(salida.find((l) => l.includes("#k=")).trim(), primero);
  await assert.rejects(main(["panel", "x"], { io, api }), /panel new/);
});

test("auditor: a separate, expiring link for an auditor; replaced with «auditor new», removed with «auditor off»", async () => {
  process.env.SHIELD_AGENTE_DATOS = mkdtempSync(join(tmpdir(), "shield-cli-"));
  const falsa = new ApiFalsa();
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const salida = [];
  const io = { decir: (t) => salida.push(t), preguntar: async () => "" };
  await main(["auditor", "--days", "10", "--label", "Fund X compliance"], { io, api });
  const primero = salida.find((l) => l.includes("panel.html#a=")).trim();
  assert.match(primero, /^https:\/\/shield\.h10xindex\.xyz\/panel\.html#a=[A-Za-z0-9_-]{43}$/);
  assert.equal(salida[0], "Auditor access created. The auditor's link:");
  assert.ok(salida.some((l) => l.includes("label: Fund X compliance")));
  assert.ok(salida.some((l) => l.includes("never shows the rules")));
  salida.length = 0;
  await main(["auditor"], { io, api });
  assert.equal(salida.find((l) => l.includes("#a=")).trim(), primero, "the same link until «auditor new»");
  salida.length = 0;
  await main(["auditor", "new"], { io, api });
  assert.notEqual(salida.find((l) => l.includes("#a=")).trim(), primero);
  salida.length = 0;
  await main(["auditor", "off"], { io, api });
  assert.match(salida[0], /Auditor access removed/);
  await assert.rejects(main(["auditor", "x"], { io, api }), /auditor new/);
});
