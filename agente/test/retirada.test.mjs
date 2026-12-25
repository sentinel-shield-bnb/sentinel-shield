import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { Agente } from "../src/agente.mjs";
import { main } from "../src/cli.mjs";
import { ORIGEN, USDC_BSC, USDT_BSC, ZEC_ASSET } from "../src/config.mjs";
import { Retirada, destinoDe, salidaPendiente } from "../src/retirada.mjs";
import { direccionZcash } from "../src/zcash.mjs";
import { ApiFalsa, Autenticador, datosDeEnlace, firmarEnlace, registrar } from "./falso.mjs";

// two of Zcash's own test vectors (zcash-test-vectors, unified_address.json): one with an Orchard receiver, one without
const U1 = "u1pg2aaph7jp8rpf6yhsza25722sg5fcn3vaca6ze27hqjw7jvvhhuxkpcg0ge9xh6drsgdkda8qjq5chpehkcpxf87rnjryjqwymdheptpvnljqqrjqzjwkc2ma6hcq666kgwfytxwac8eyex6ndgr6ezte66706e3vaqrd25dzvzkc69kw0jgywtd0cmq52q5lkw6uh7hyvzjse8ksx";
const SIN_ORCHARD = "u1l8xunezsvhq8fgzfl7404m450nwnd76zshscn6nfys7vyz2ywyh4cc5daaq0c7q2su5lqfh23sp7fkf3kt27ve5948mzpfdvckzaect2jtte308mkwlycj2u0eac077wu70vqcetkxf";
const VAULT = "0x1111111111111111111111111111111111111111";
const CARTERA = "0x3333333333333333333333333333333333333333";
const E18 = 10n ** 18n;

const ctx = { TextEncoder, TextDecoder, crypto: globalThis.crypto, atob, btoa };
vm.createContext(ctx);
for (const f of ["keccak.js", "comprobar.js", "reto.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), ctx);
const R = ctx.shieldReto;

/** An agent with 20 USDC in its reserve and one vault in its rules. The owner signs the last link, if `firma`. */
async function montar({ presupuesto = "50", maximo = "3" } = {}) {
  const falsa = new ApiFalsa();
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch });
  const llave = new Autenticador();
  const m = { falsa, api, llave, salida: [], respuestas: [], firma: () => true, enlaces: [] };
  m.io = {
    decir: (...t) => m.salida.push(...t.map(String)),
    preguntar: async (q) => {
      if (!/Paste the block/.test(q)) return m.respuestas.shift();
      const enlace = [...m.salida].reverse().find((l) => l.startsWith(`${ORIGEN}/dueno.html#`));
      if (enlace.endsWith("#registro")) return registrar(llave);
      m.enlaces.push(enlace);
      return m.firma(m.enlaces.length) ? firmarEnlace(enlace, llave) : "no";
    },
  };
  m.datos = mkdtempSync(join(tmpdir(), "shield-salida-"));
  m.ag = new Agente({ api, io: m.io, datos: m.datos, esperaMaxMs: 2000 });
  await m.ag.registrarDueno();
  await m.ag.crear({ destinos: [VAULT], presupuesto, maximo });
  m.enlaces.length = 0;
  Object.assign(falsa, { saldoUsdc: 20n * E18, presupuesta: true, ordena: true });
  m.politica = () => [...falsa.agentes.values()][0].politica;
  m.r = () => new Retirada({ ag: m.ag, datos: m.datos, decir: m.io.decir });
  return m;
}
const juego = (p) => ({ ...p, actions: [...p.actions].sort(), assets: [...p.assets].sort() });

test("Zcash addresses: a unified one must have an Orchard receiver, and a typo is found out before any money moves", () => {
  assert.deepEqual(direccionZcash(U1), { ok: true, blindada: true });
  assert.equal(direccionZcash(` ${U1.toUpperCase()}\n`).ok, true);
  assert.match(direccionZcash(SIN_ORCHARD).motivo, /Orchard receiver, and this one only has/);
  for (let i = 3; i < U1.length; i += 17) assert.match(direccionZcash(U1.slice(0, i) + (U1[i] === "q" ? "p" : "q") + U1.slice(i + 1)).motivo, /typo/);
  assert.deepEqual(direccionZcash("t1WF3nbq15a4bCzC88hQGsNZRbHQDMoektN"), { ok: true, blindada: false });
  assert.match(direccionZcash("t1WF3nbq15a4bCzC88hQGsNZRbHQDMoektM").motivo, /typo/);
  assert.match(direccionZcash("zs1z7rejlpsa98s2rrrfkwmaxu53e4ue0ulcrw0h4x5g8jl04tak0d3mm47vdtahatqrlkngh9sly").motivo, /Sapling/);
  assert.match(direccionZcash("hello").motivo, /not a Zcash address/);
  assert.deepEqual(destinoDe(CARTERA), { red: "bsc", direccion: CARTERA, blindada: false });
  assert.throws(() => destinoDe(CARTERA, "base"), /BNB Chain or on Zcash/);
  assert.throws(() => destinoDe("0x1234"), /typo/);
  assert.throws(() => destinoDe(""), /needs --to/);
});

test("cash-out to Zcash: one signature opens the way out, the money leaves as ZEC, and another closes it", async () => {
  const m = await montar();
  const antes = structuredClone(m.politica());
  const s = await m.r().retirar({ hacia: U1, cantidad: "5" });
  assert.equal(s.estado, "cerrada");
  assert.equal(m.enlaces.length, 2);
  // the change stays inside the confidential balance, and only the payment leaves, to that address
  assert.deepEqual(m.falsa.cambios.map((c) => [c.origin_asset, c.destination_asset, c.amount]), [[USDC_BSC, ZEC_ASSET, (5n * E18).toString()]]);
  assert.deepEqual(m.falsa.retiradas.map((c) => [c.asset, c.chain, c.recipient]), [[ZEC_ASSET, "zec", U1]]);
  assert.equal(m.falsa.saldoUsdc, 15n * E18);
  assert.equal(m.falsa.saldoZec, 0n);
  // what the owner signed first: this address and nothing else is new
  const uno = await datosDeEnlace(m.enlaces[0]);
  const abierta = JSON.parse(uno.m.payload).policy;
  assert.deepEqual(abierta.actions, ["swap", "withdraw"]);
  assert.deepEqual(abierta.destinations.list, [...antes.destinations.list, { action: "withdraw", chain: "zec", address: U1, memo: null }]);
  assert.equal(abierta.limits.per_transaction[USDC_BSC], (5n * E18 * 102n / 100n).toString(), "the limit per payment is raised for this");
  assert.equal(abierta.budget.daily_usd, "61", "and the day's budget keeps what the loan had");
  // and the second leaves the rules as they were
  assert.deepEqual(juego(m.politica()), juego(antes));
  assert.equal(salidaPendiente(m.datos), null);
  const dicho = m.salida.join("\n");
  assert.match(dicho, /nothing appears on BNB Chain/);
  assert.match(dicho, /Zcash transaction (cd){32}/);
  assert.match(dicho, /money has left, and the way out is closed/);
});

test("cash-out: the phone signs only for the address typed on it", async () => {
  const m = await montar();
  await m.r().retirar({ hacia: U1, cantidad: "5" });
  const [uno, dos] = [await datosDeEnlace(m.enlaces[0]), await datosDeEnlace(m.enlaces[1])];
  const bien = await R.comprobar(uno, null, [VAULT, U1]);
  assert.equal(bien.ok, true, bien.fallos.join(" "));
  assert.ok(bien.hechos.some((h) => /address you typed in the console/.test(h)));
  assert.match(bien.destinos.find((d) => d.address === U1).etiqueta, /The way out: .*Zcash address.*It is the one you typed/);
  assert.ok(bien.politica.some((l) => /ZEC \(Zcash\)/.test(l)));
  // an enclave that put another address in, or hid that this is a way out
  assert.match((await R.comprobar(uno, null, [VAULT])).fallos.join(" "), /not an address you have typed here/);
  assert.match((await R.comprobar({ ...uno, sal: { chain: "zec", address: SIN_ORCHARD } }, null, [SIN_ORCHARD])).fallos.join(" "), /not in the rules/);
  const callado = await R.comprobar({ ...uno, sal: undefined }, null, [U1]);
  assert.match(callado.destinos.find((d) => d.address === U1).etiqueta, /a way out of your reserve. Sign only if the address is yours/);
  // from the server's terminal there is nothing to compare it with, and it says so
  assert.match((await R.comprobar(uno, null, null)).destinos.find((d) => d.address === U1).etiqueta, /Compare it with the one in your wallet/);
  assert.equal((await R.comprobar(dos, null, [])).ok, true);
});

test("cash-out to BNB Chain: no change of currency, a warning, and «all» takes everything", async () => {
  const m = await montar();
  const antes = structuredClone(m.politica());
  await m.r().retirar({ hacia: CARTERA, cantidad: "all" });
  assert.equal(m.falsa.cambios, undefined);
  assert.deepEqual(m.falsa.retiradas.map((c) => [c.asset, c.chain, c.recipient, c.amount]), [[USDC_BSC, "bsc", CARTERA, (20n * E18).toString()]]);
  assert.equal(m.falsa.saldoUsdc, 0n);
  assert.deepEqual(juego(m.politica()), juego(antes));
  assert.match(m.salida.join("\n"), /everybody sees this payment/);
  assert.match(m.salida.join("\n"), /without a defense until you top it up/);
});

test("cash-out: a preview moves nothing and asks for no signature; too much, nothing or nowhere is refused", async () => {
  const m = await montar();
  await m.r().retirar({ hacia: U1, cantidad: "5", simular: true });
  assert.match(m.salida.join("\n"), /5 USDC out of the reserve: about 0\.00\d+ ZEC would arrive/);
  await assert.rejects(m.r().retirar({ hacia: U1, cantidad: "20.5" }), /the reserve has 20 USDC, less than that/);
  await assert.rejects(m.r().retirar({ hacia: U1, cantidad: "-1" }), /needs --amount/);
  await assert.rejects(m.r().retirar({ hacia: U1, cantidad: "1", moneda: "usdt" }), /less than that/);
  await assert.rejects(m.r().retirar({ cantidad: "1" }), /needs --to/);
  await assert.rejects(m.r().retirar({ cerrar: true }), /no way out open/);
  assert.equal(m.enlaces.length, 0);
  assert.equal(m.falsa.retiradas.length, 0);
  assert.equal(existsSync(join(m.datos, "salida.json")), false);
});

test("cash-out never signed is as if nobody had asked; not closed, it says so and --close closes it", async () => {
  const m = await montar();
  m.firma = () => false;
  await assert.rejects(m.r().retirar({ hacia: U1, cantidad: "5" }));
  assert.equal(m.falsa.saldoUsdc, 20n * E18);
  // the next order starts again, with another address
  m.firma = (n) => n !== 3;
  await assert.rejects(m.r().retirar({ hacia: CARTERA, cantidad: "2" }), /still open in your rules, to 0x3{40} and nowhere else.*--close/s);
  assert.equal(m.falsa.retiradas.length, 1);
  assert.ok(m.politica().destinations.list.some((d) => d.address === CARTERA));
  await m.r().retirar({ cerrar: true });
  assert.ok(!m.politica().destinations.list.some((d) => d.address === CARTERA));
  assert.equal(m.falsa.retiradas.length, 1, "closing pays nothing");
});

test("cash-out cut halfway goes on where it stopped, and nothing is done twice", async () => {
  for (const corta of ["/swap", "/withdraw"]) {
    const m = await montar();
    m.falsa.corta = corta;
    // the operation went through and its answer was lost; the SDK may ask again by itself with the same key
    await m.r().retirar({ hacia: U1, cantidad: "5" }).catch(async (e) => {
      assert.match(e.message, /did not go through/);
      await m.r().retirar({});
    });
    assert.equal(m.falsa.cambios.length, 1, corta);
    assert.equal(m.falsa.retiradas.length, 1, corta);
    assert.equal(salidaPendiente(m.datos), null);
  }
});

test("cash-out refused halfway: the money stays, the next try has a key of its own, and a new vault signed meanwhile stays", async () => {
  const m = await montar({ presupuesto: "50" });
  const retirar = m.falsa.retirar.bind(m.falsa);
  m.falsa.retirar = (a, h, c) => (c.dry ? retirar(a, h, c) : { status: 409, cuerpo: { errors: [{ status: "409", code: "provider_would_refuse", layer: "provider", title: "x", detail: "not now" }], meta: {} } });
  await assert.rejects(m.r().retirar({ hacia: U1, cantidad: "5" }), /still in the confidential balance.*tries again/s);
  assert.ok(m.falsa.saldoZec > 0n);
  m.falsa.retirar = retirar;
  const otra = "0x4444444444444444444444444444444444444444";
  const p = m.politica();
  await m.ag.firmarPolitica({ ...p, destinations: { ...p.destinations, list: [...p.destinations.list, { action: "withdraw", chain: "bsc", address: otra, memo: null }] } });
  await m.r().retirar({});
  assert.equal(m.falsa.saldoZec, 0n);
  assert.deepEqual(m.politica().destinations.list.map((d) => d.address), [VAULT, otra]);
  assert.deepEqual([...m.politica().assets].sort(), [USDC_BSC, USDT_BSC].sort());
  assert.deepEqual(m.politica().actions, ["withdraw"]);
});

test("cash-out as the owner gives it on the phone: it asks where and how much, and a typo is said at once", async () => {
  const m = await montar();
  process.env.SHIELD_AGENTE_DATOS = m.datos;
  try {
    m.respuestas = [SIN_ORCHARD];
    await assert.rejects(main(["cash-out"], { api: m.api, io: m.io }), /Orchard receiver/);
    m.respuestas = [U1, "2.5"];
    assert.equal(await main(["cash-out"], { api: m.api, io: m.io }), 0);
    assert.equal(m.falsa.saldoUsdc, (E18 * 175n) / 10n);
  } finally {
    delete process.env.SHIELD_AGENTE_DATOS;
  }
});
