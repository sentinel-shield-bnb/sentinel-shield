import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { main } from "../src/cli.mjs";
import { claveApi } from "../src/config.mjs";
import { ApiFalsa } from "./falso.mjs";

test("la clave de la API se lee del fichero de configuracion", () => {
  const d = mkdtempSync(join(tmpdir(), "shield-env-"));
  writeFileSync(join(d, "a.env"), "# comentario\nNEAR_INTENTS_AGENT_API_KEY=abc123\n");
  assert.equal(claveApi(join(d, "a.env")), "abc123");
  writeFileSync(join(d, "b.env"), "OTRA=1\n");
  assert.throws(() => claveApi(join(d, "b.env")), /has no NEAR_INTENTS_AGENT_API_KEY/);
  assert.throws(() => claveApi(join(d, "no.env")), /cannot read/);
});

test("la terminal: ayuda, red y errores de uso", async () => {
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
