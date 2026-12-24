// Top-ups of the reserve in ZEC: from the terminal's command to the page that follows it.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { Agente } from "../src/agente.mjs";
import { main } from "../src/cli.mjs";
import { ORIGEN, USDC_BSC, ZEC_ASSET } from "../src/config.mjs";
import { Defensa } from "../src/defensa.mjs";
import { datosPanel } from "../src/panel.mjs";
import { ApiFalsa, Autenticador, firmarEnlace, registrar } from "./falso.mjs";
import { RegistroFalso } from "./registro-falso.mjs";

const VAULT = "0x1111111111111111111111111111111111111111";
const DIA = 86_400_000;
const original = { fetch: globalThis.fetch, env: { ...process.env } };
before(() => {
  process.env.SHIELD_BIN = "/no/existe/shield";
});
after(() => {
  globalThis.fetch = original.fetch;
  process.env = original.env;
});

async function montar() {
  const falsa = new ApiFalsa();
  falsa.registro = new RegistroFalso({ hojas: 300 });
  globalThis.fetch = (u) => falsa.registro.fetch(u);
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const llave = new Autenticador();
  const salida = [];
  const io = { decir: (t) => salida.push(String(t)), preguntar: async () => { const l = [...salida].reverse().find((x) => x.includes("/dueno.html#")); return l.endsWith("#registro") ? registrar(llave) : firmarEnlace(l, llave); } };
  const datos = mkdtempSync(join(tmpdir(), "shield-zec-"));
  const web = mkdtempSync(join(tmpdir(), "shield-web-"));
  process.env.SHIELD_AGENTE_DATOS = datos;
  process.env.SHIELD_WEB_DATOS = web;
  const ag = new Agente({ api, io, datos, shield: "x" });
  const recibo = ag.recibo.bind(ag);
  ag.recibo = (id) => recibo(id, { clave: falsa.registro.clave });
  await ag.registrarDueno();
  await ag.crear({ destinos: [VAULT], presupuesto: "50", maximo: "100" });
  let t = Date.now();
  const d = new Defensa({ agente: ag, keeper: null, datos, web, ahora: () => t });
  salida.length = 0;
  const cli = (...a) => main(a, { io, api, registro: { clave: falsa.registro.clave } });
  const pagina = (id) => JSON.parse(readFileSync(join(web, `recarga-${id}.json`), "utf8"));
  return { falsa, d, cli, salida, datos, web, pagina, avanzar: (ms) => (t += ms) };
}

test("deposit --from zec: a one-time address, a page only its link opens, and each step until the reserve has it", async () => {
  const { falsa, d, cli, salida, datos, web, pagina, avanzar } = await montar();
  await cli("deposit", "--from", "zec", "--amount", "0.05");
  const pedido = falsa.peticiones.find((p) => p.ruta.endsWith("/deposit")).cuerpo;
  assert.deepEqual(pedido, { origin_asset: ZEC_ASSET, destination_asset: USDC_BSC, amount: "5000000" });
  assert.ok(salida.includes("Send ZEC to this address, from a shielded balance (Zodl, NoirWallet): then nobody can tell who sent it:"));
  assert.ok(salida.includes("  t1KdMAE4XFqpQto2LdLpHssXJ3WoVvMxqka"));
  assert.ok(salida.some((l) => l.includes("Minimum: 0.02 ZEC")));
  const id = salida.join("\n").match(new RegExp(`${ORIGEN}/zec\\.html#t=([0-9a-f]{32})`))[1];
  const [nota] = JSON.parse(readFileSync(join(datos, "depositos.json"), "utf8"));
  assert.deepEqual([nota.id, nota.moneda, nota.llega, nota.minimo], [id, "ZEC", "USDC", "0.02"]);
  assert.equal(statSync(join(datos, "depositos.json")).mode & 0o777, 0o600);

  // the service writes the page's file: the address and how it is going, and nothing that names the agent
  await d.revisarDepositos();
  const x = pagina(id);
  assert.deepEqual([x.step, x.address, x.minimum, x.amount, x.usdPrice, x.lands, x.credited], ["waiting", "t1KdMAE4XFqpQto2LdLpHssXJ3WoVvMxqka", "0.02", "0.05", 612.4, "USDC", null]);
  const texto = JSON.stringify(x);
  for (const secreto of [nota.op, "agt_", "0x"]) assert.ok(!texto.includes(secreto), `the page is not told ${secreto}`);
  assert.equal(statSync(join(web, `recarga-${id}.json`)).mode & 0o777, 0o640);

  const op = falsa.ops.get(nota.op);
  op.status = "PROCESSING";
  op.detalles.deposited_amount = "5000000";
  await d.revisarDepositos();
  assert.deepEqual([pagina(id).step, pagina(id).received], ["seen", "0.05"]);
  falsa.abonar(nota.op, { recibido: "5000000", abonado: "30412340000000000000" });
  await d.revisarDepositos();
  assert.deepEqual([pagina(id).step, pagina(id).credited], ["credited", "30.41234"]);
  assert.ok(salida.includes("Top-up: 0.05 ZEC arrived and 30.41234 USDC is in the confidential reserve."));
  // finished: NEAR is not asked again, its receipt is kept, and the page's file goes away after a week
  const antes = falsa.peticiones.length;
  await d.revisarDepositos();
  assert.equal(falsa.peticiones.length, antes);
  falsa.registro.crecer(20);
  assert.equal(await d.recogerRecibos(), 1);
  assert.deepEqual(readdirSync(join(datos, "recibos")), [`${nota.op}.json`]);
  assert.ok(!existsSync(join(web, "zec.json")), "nobody chose to show it");
  avanzar(8 * DIA);
  await d.revisarDepositos();
  assert.deepEqual(readdirSync(web), []);
});

test("deposit show: only a finished ZEC top-up, by choice, with NEAR's receipt; hide takes it off", async () => {
  const { falsa, d, cli, salida, web, datos } = await montar();
  await cli("deposit", "--from", "zec");
  const [{ op }] = JSON.parse(readFileSync(join(datos, "depositos.json"), "utf8"));
  await assert.rejects(cli("deposit", "show", op), /already in the reserve/);
  await assert.rejects(cli("deposit", "show", "op_otra"), /no top-up of this agent/);
  await assert.rejects(cli("deposit", "show", "last"), /no ZEC top-up to show/);
  await assert.rejects(cli("deposit", "publish", op), /deposit show/);
  falsa.abonar(op, { recibido: "2130000", abonado: "12931204000000000000" });
  falsa.registro.crecer(5);
  await d.revisarDepositos();
  assert.equal(JSON.parse(readFileSync(join(datos, "depositos.json"), "utf8"))[0].recibido, undefined);
  await d.recogerRecibos(); // how much was sent comes with NEAR's receipt
  await assert.rejects(cli("deposit", "show", op, "--tx", "abc"), /64 hex characters/);
  const tx = "AB".repeat(32);
  await cli("deposit", "show", op, "--tx", tx);
  assert.ok(salida.at(-1).includes("0.0213 ZEC in, 12.931204 USDC credited"));
  await d.recogerRecibos();
  await d.revisarDepositos();
  const j = JSON.parse(readFileSync(join(web, "zec.json"), "utf8"));
  assert.deepEqual([j.received, j.credited, j.lands, j.zcashTx, j.nearOperation], ["0.0213", "12.931204", "USDC", tx.toLowerCase(), op]);
  // that file is a receipt anyone can check, with the same command and no key
  salida.length = 0;
  const archivo = join(web, "zec.json");
  await cli("receipt", archivo);
  assert.match(salida[0], /^Receipt checked: deposit of 0\.0213 ZEC, credited as 12\.931204 USDC, to a confidential balance, settled /);
  assert.ok(salida.at(-1).startsWith("Asked now, NEAR's log still holds it"));
  await cli("deposit", "hide", op);
  await d.revisarDepositos();
  assert.ok(!existsSync(archivo));
  // the operation's code is on the list, and «last» saves typing it
  salida.length = 0;
  await cli("deposit", "list");
  assert.match(salida.at(-1), new RegExp(`^20\\d\\d-.* UTC · 0\\.0213 ZEC from zec · 12\\.931204 USDC in the reserve · ${op}$`));
  await cli("deposit", "show", "last");
  await cli("deposit", "list");
  assert.match(salida.at(-1), /in the reserve · shown on the ZEC page · op_/);
  await cli("deposit", "hide", "last");
  await cli("deposit", "--from", "zec");
  salida.length = 0;
  await cli("deposit", "list");
  assert.match(salida.at(-1), /ZEC from zec · waiting for the money · op_/);
});

test("an unpaid address, a failed swap and NEAR not answering: said once, never a wrong step, never an error in the defense", async () => {
  const { falsa, d, cli, salida, datos, pagina } = await montar();
  await cli("deposit", "--from", "zec");
  await cli("deposit", "--chain", "zcash");
  const [a, b] = JSON.parse(readFileSync(join(datos, "depositos.json"), "utf8"));
  assert.notEqual(a.id, b.id);
  Object.assign(falsa.ops.get(a.op), { status: "FAILED", fallo: "deposit_expired" });
  Object.assign(falsa.ops.get(b.op), { status: "REFUNDED" });
  await d.revisarDepositos();
  assert.deepEqual([pagina(a.id).step, pagina(b.id).step], ["expired", "returned"]);
  assert.ok(salida.includes("Top-up in ZEC ended without money in the reserve: FAILED (deposit_expired)."));
  await cli("deposit", "--from", "zec");
  const c = JSON.parse(readFileSync(join(datos, "depositos.json"), "utf8")).at(-1);
  falsa.ops.delete(c.op);
  await d.revisarDepositos();
  await d.revisarDepositos();
  assert.equal(salida.filter((l) => l.startsWith("A top-up could not be checked")).length, 1);
  assert.equal(pagina(c.id).step, "waiting");
});

test("other top-ups are noted too, without a page; the owner's panel lists the latest", async () => {
  const { d, cli, datos, web, salida } = await montar();
  await cli("deposit", "--amount", "20");
  await cli("deposit", "--from", "usdc", "--chain", "base");
  await cli("deposit", "--from", "zec");
  assert.equal(salida.filter((l) => l.includes("/zec.html#t=")).length, 1);
  await d.revisarDepositos();
  assert.equal(readdirSync(web).length, 1);
  const p = datosPanel({ version: "x", modo: "real", ahora: Date.now(), prestamos: [], estado: {}, depositos: JSON.parse(readFileSync(join(datos, "depositos.json"), "utf8")) });
  assert.deepEqual(p.recargas.map((x) => [x.moneda, x.red, x.llega, Boolean(x.pagina)]), [["ZEC", "zec", "USDC", true], ["USDC", "base", "USDC", false], ["USDT", "bsc", "USDT", false]]);
});
