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
  assert.throws(() => claveApi(join(d, "b.env")), /no tiene NEAR_INTENTS_AGENT_API_KEY/);
  assert.throws(() => claveApi(join(d, "no.env")), /no puedo leer/);
});

test("la terminal: ayuda, red y errores de uso", async () => {
  process.env.SHIELD_AGENTE_DATOS = mkdtempSync(join(tmpdir(), "shield-cli-"));
  const falsa = new ApiFalsa();
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const salida = [];
  const io = { decir: (t) => salida.push(t), preguntar: async () => "" };
  assert.equal(await main(["ayuda"], { io, api }), 0);
  assert.match(salida[0], /defender --destino/);
  salida.length = 0;
  await main(["red"], { io, api });
  assert.match(salida[0], /operational/);
  assert.ok(salida.some((l) => l.startsWith("USDT de BSC: nep141:bnb-0x55d3")));
  assert.ok(salida.some((l) => l.startsWith("Clave de la API: valida")));
  assert.ok(salida.some((l) => l === "Agente: todavia no creado"));
  await assert.rejects(main(["crear", "--destino", "0x1111111111111111111111111111111111111111"], { io, api }), /--presupuesto/);
  await assert.rejects(main(["defender"], { io, api }), /--destino/);
  await assert.rejects(main(["saldo"], { io, api }), /todavia no hay agente/);
  await assert.rejects(main(["inventado"], { io, api }), /comando desconocido/);
});
