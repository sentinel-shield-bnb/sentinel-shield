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
  Object.assign(falsa, { saldoUsdc: 20n * E18, presupuesta: true, ordena: true, enCadena: true, ensayoEstricto: true, enfriamiento: 40, tarda: 15 });
  m.politica = () => [...falsa.agentes.values()][0].politica;
  // 1Click's public price: the same change, less what the payment on Zcash costs
  m.tanteos = [];
  m.recarga = { tantear: async (x) => { m.tanteos.push(x); return (x.cantidad * 997n) / 6_124_000n / 1_000_000_000n - 47_000n; } };
  m.r = () => new Retirada({ ag: m.ag, datos: m.datos, decir: m.io.decir, recarga: m.recarga });
  m.pasos = () => falsa.peticiones.filter((p) => p.metodo === "POST" && /submit-intent|swap|withdraw/.test(p.ruta)).map((p) => `${p.ruta.split("/").at(-1)}${p.cuerpo?.dry ? " dry" : ""}`);
  falsa.peticiones.length = 0;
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
  const abierta = uno.p;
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
  assert.match(m.salida.join("\n"), /5 USDC out of the reserve: about 0\.00\d+ ZEC would arrive, after NEAR Intents' fees\.\n  Those fees are 6 % of so small an amount/);
  assert.match(m.salida.join("\n"), /NEAR has prepared the rules that open it, and your phone would accept them \(a step of NEAR's wallet contract\)\. Nothing is signed/);
  assert.deepEqual(m.pasos(), [], "NEAR refuses its trial runs until the rules allow them: they are not asked for");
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
    assert.equal(await main(["cash-out"], { api: m.api, io: m.io, recarga: () => m.recarga }), 0);
    assert.equal(m.falsa.saldoUsdc, (E18 * 175n) / 10n);
  } finally {
    delete process.env.SHIELD_AGENTE_DATOS;
  }
});

test("cash-out: NEAR's own trial runs come after the first signature and before anything moves", async () => {
  const m = await montar();
  await m.r().retirar({ hacia: U1, cantidad: "5" });
  assert.deepEqual(m.pasos(), ["submit-intent", "swap dry", "withdraw dry", "swap", "withdraw", "submit-intent"]);
  assert.deepEqual(m.tanteos.map((x) => [x.origen, x.destino, x.cantidad, x.recibe]), [[USDC_BSC, ZEC_ASSET, 5n * E18, U1]]);
  assert.match(m.salida.join("\n"), /trial run agrees, now that the rules allow it: about 0\.00\d+ ZEC will arrive/);
  // the documents say a trial run only warns: then it does the same
  const d = await montar();
  d.falsa.ensayoEstricto = false;
  await d.r().retirar({ hacia: CARTERA, cantidad: "2" });
  assert.deepEqual(d.pasos(), ["submit-intent", "withdraw dry", "withdraw", "submit-intent"]);
});

test("cash-out waits for the time NEAR leaves between two changes of rules, and calls the owner back", async () => {
  for (const calla of [false, true]) {
    const m = await montar();
    m.falsa.enfriamiento = 1500; // long enough for a slow machine to get to the second signature before it ends
    m.falsa.callaEspera = calla; // NEAR's view of the rules does not say it, and only its refusal does
    m.ag.avisar = async (x) => (x ? m.salida.push(`ALERT ${x.titulo}`) : true);
    const t = Date.now();
    await m.r().retirar({ hacia: U1, cantidad: "5" });
    assert.ok(Date.now() - t >= 1500);
    const dicho = m.salida.join("\n");
    assert.match(dicho, /Sent: .*next one can be signed at \d\d:\d\d UTC, in 1 min.*lock the phone.*An alert will tell you when.*ALERT Your signature is needed.*the way out is closed/s);
    assert.equal(m.falsa.agentes.values().next().value.revision, 3, "opened once and closed once");
    assert.equal(salidaPendiente(m.datos), null);
  }
});

test("cash-out: what NEAR's trial run refuses with the way out open moves nothing, and it can be closed", async () => {
  const m = await montar();
  const retirar = m.falsa.retirar.bind(m.falsa);
  m.falsa.retirar = (a, h, c) => (c.chain === "zec" && c.dry ? { status: 400, cuerpo: { errors: [{ status: "400", code: "amount_too_low", layer: "request", title: "x", detail: "at least 0.01 ZEC", meta: { min_amount: "1000000" } }], meta: {} } } : retirar(a, h, c));
  await assert.rejects(m.r().retirar({ hacia: U1, cantidad: "5" }), /would not pay that address now: amount_too_low, at least 0\.01 ZEC\. Nothing has moved.*--close/s);
  assert.equal(m.falsa.cambios, undefined);
  assert.equal(m.falsa.saldoUsdc, 20n * E18);
  await m.r().retirar({ cerrar: true });
  assert.deepEqual(m.politica().destinations.list.map((d) => d.address), [VAULT]);
  assert.equal(salidaPendiente(m.datos), null);
});

test("cash-out: a price well below the one shown before signing stops it, until the owner asks again", async () => {
  const m = await montar();
  m.falsa.cambioPorMil = 900n;
  await assert.rejects(m.r().retirar({ hacia: U1, cantidad: "5" }), /now gives 0\.0073\d+ ZEC for it, and it was worth 0\.0081\d+ when you signed\. Nothing has moved/);
  assert.equal(m.falsa.cambios, undefined);
  await m.r().retirar({});
  assert.equal(m.falsa.retiradas.length, 1);
  assert.equal(salidaPendiente(m.datos), null);
});

test("cash-out: 1Click's refusal is said before signing, and without 1Click the market's price is enough", async () => {
  const m = await montar();
  m.recarga.tantear = async () => { throw Object.assign(new Error("1Click refused it: x"), { rechazo: true, motivo: "Amount is too low for bridge, try at least 400000" }); };
  await assert.rejects(m.r().retirar({ hacia: U1, cantidad: "1" }), /would not take that out to that address: Amount is too low.*Nothing has been signed/);
  assert.equal(m.enlaces.length, 0);
  assert.equal(existsSync(join(m.datos, "salida.json")), false);
  // seen on mainnet, when we gave it an address to refund that it does not take: that is ours to solve, not the owner's
  m.recarga.tantear = async () => { throw Object.assign(new Error("1Click refused it: refundTo is not valid"), { rechazo: true, motivo: "refundTo is not valid" }); };
  await m.r().retirar({ hacia: U1, cantidad: "1", simular: true });
  assert.match(m.salida.splice(0).join("\n"), /no price now \(refundTo is not valid\).*about 0\.0016\d+ ZEC would arrive, less NEAR Intents' fees\..*your phone would accept them/s);
  m.recarga.tantear = async () => { throw new Error("1Click cannot be reached"); };
  await m.r().retirar({ hacia: U1, cantidad: "1" });
  assert.match(m.salida.join("\n"), /1 USDC out of the reserve: about 0\.0016\d+ ZEC would arrive, less NEAR Intents' fees\./);
  assert.equal(m.falsa.retiradas.length, 1);
});

test("cash-out closed with its ZEC still inside: it goes back to what a rescue is paid with, and only then it closes", async () => {
  const m = await montar();
  const retirar = m.falsa.retirar.bind(m.falsa);
  m.falsa.retirar = (a, h, c) => (c.dry ? retirar(a, h, c) : { status: 409, cuerpo: { errors: [{ status: "409", code: "provider_would_refuse", layer: "provider", title: "x", detail: "not that address" }], meta: {} } });
  await assert.rejects(m.r().retirar({ hacia: U1, cantidad: "5" }), /still in the confidential balance/);
  assert.ok(m.falsa.saldoZec > 0n);
  // the way back fails once: nothing is closed, and it is said
  const cambiar = m.falsa.cambiar.bind(m.falsa);
  m.falsa.cambiar = () => ({ status: 503, cuerpo: { errors: [{ status: "503", code: "provider_unavailable", layer: "provider", title: "x", detail: "later" }], meta: {} } });
  await assert.rejects(m.r().retirar({ cerrar: true }), /did not go back to USDC.*still open, to u1.*tries this again/s);
  m.falsa.cambiar = cambiar;
  await m.r().retirar({ cerrar: true });
  assert.equal(m.falsa.saldoZec, 0n);
  assert.ok(m.falsa.saldoUsdc > (E18 * 1996n) / 100n && m.falsa.saldoUsdc < 20n * E18, "the two changes cost what NEAR takes");
  assert.deepEqual(m.politica().destinations.list.map((d) => d.address), [VAULT]);
  assert.deepEqual(m.politica().actions, ["withdraw"]);
  assert.equal(salidaPendiente(m.datos), null);
  assert.equal(m.falsa.retiradas.length, 0);
});

test("cash-out: when NEAR's trial says that less would arrive than was shown, the owner decides before anything moves", async () => {
  // as on mainnet on 26 December 2026: 1Click's price said 0.00217877 ZEC and NEAR's trial, 0.00186628
  const m = await montar();
  const tantear = m.recarga.tantear;
  m.recarga.tantear = async (x) => ((await tantear(x)) * 116n) / 100n;
  const preguntas = [];
  const preguntar = m.ag.io.preguntar;
  const contesta = ["no", "yes"];
  m.ag.io.preguntar = async (q) => (/less than the/.test(q) ? (preguntas.push(q), contesta.shift()) : preguntar(q));
  await assert.rejects(m.r().retirar({ hacia: U1, cantidad: "5" }), /Nothing has moved, and the money is in the reserve/);
  assert.match(preguntas[0], /^That is 1[34] % less than the 0\.00\d+ you were shown before signing/);
  assert.equal(m.falsa.cambios, undefined);
  assert.equal(m.falsa.saldoUsdc, 20n * E18);
  await m.r().retirar({});
  assert.equal(preguntas.length, 2);
  assert.equal(m.falsa.retiradas.length, 1);
  assert.equal(salidaPendiente(m.datos), null);
});
