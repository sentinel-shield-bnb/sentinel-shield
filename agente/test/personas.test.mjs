// An agent of their own for each person (personas.mjs, guardia.mjs), from both ends: the phone's channel (web/canal.js)
// and what it checks before it signs (web/reto.js), and the enclave's server, against the stand-in for NEAR's API. The
// chain of the defense's half is played here, as in the desk's tests.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { createAgentApi } from "@near-intents-agent-api/sdk";
import { AbiCoder, Interface, MaxUint256, Wallet, getAddress, toBeHex } from "ethers";
import * as wa from "../../web/webauthn.js";
import { Canal as Telefono } from "../../web/canal.js";
import { Agente } from "../src/agente.mjs";
import { Canal, huellaDueno } from "../src/canal.mjs";
import { main } from "../src/cli.mjs";
import { BNB_ASSET, MONEDAS, MOOLAH, RP_ID, USDC_BSC, USDT_BSC, ZEC_ASSET } from "../src/config.mjs";
import { Defensa } from "../src/defensa.mjs";
import { estadoEnclave, servidorEnclave } from "../src/enclave.mjs";
import { MERCADOS, aSolas, carpetaDe, enObras, guardarGente, paresVigilados, personas } from "../src/gente.mjs";
import { FABRICA_VERSION, Keeper } from "../src/keeper.mjs";
import { Personas, preguntarNodo } from "../src/personas.mjs";
import { DELEGADO } from "../src/planes.mjs";
import { elegirCubierta } from "../src/traslado.mjs";
import { VENUS, esVenus } from "../src/venus.mjs";
import { ApiFalsa, Autenticador, registrar, firmarEnlace } from "./falso.mjs";
import { RegistroFalso } from "./registro-falso.mjs";

const ctx = { TextEncoder, TextDecoder, crypto: globalThis.crypto, atob, btoa };
vm.createContext(ctx);
for (const f of ["keccak.js", "comprobar.js", "reto.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), ctx);
const contrato = JSON.parse(readFileSync(new URL("../../web/shieldvault.json", import.meta.url), "utf8"));

const E18 = 10n ** 18n;
const FABRICA = "0x93C4565eBB6996BC030525E4a87787A46AdDefED";
const TSLAB = MERCADOS.find((a) => a.simbolo === "TSLAB").mercado;
const b64u = (b) => Buffer.from(b).toString("base64url");
const huella = (llave) => huellaDueno(b64u(llave.spki));
const wallet = (n) => getAddress(toBeHex(0xc0ffee00n + BigInt(n), 20));
const hasta = async (f, ms = 4000) => { for (const t = Date.now(); !(await f()); await new Promise((ok) => setTimeout(ok, 15))) if (Date.now() - t > ms) throw new Error(`it never came: ${f}`); };

async function montar({ abierto = true, max = 3 } = {}) {
  const falsa = new ApiFalsa();
  Object.assign(falsa, { separados: true, presupuesta: true, realista: true });
  const datos = mkdtempSync(join(tmpdir(), "shield-gente-")), web = mkdtempSync(join(tmpdir(), "shield-gente-web-"));
  writeFileSync(join(datos, "contratos.json"), JSON.stringify({ fabrica: FABRICA, fabrica_version: FABRICA_VERSION }));
  if (abierto !== null) guardarGente(datos, { abierto, max });
  const keeper = new Keeper({ rpc: "http://localhost:9", datos });
  keeper._fabricaComprobada = getAddress(FABRICA); // it is asked to the chain once, and there is none here
  const api = createAgentApi({ apiKey: "clave-de-prueba", baseUrl: "http://localhost:9", fetch: falsa.fetch }), reloj = { t: Date.now() }, dicho = [];
  const gente = new Personas({ datos, api, keeper, ahora: () => reloj.t, pausaMs: 1, azar: () => 1000, decir: (t) => dicho.push(t) });
  const dueno = new Autenticador(), canal = new Canal({ duenoSha256: huella(dueno), conoce: (h) => gente.conoce(h) });
  const srv = servidorEnclave({
    dstack: { quote: async (d) => ({ quote: "04" + d, event_log: "[]" }), compose: async () => null }, datos, web, colateral: async () => ({}),
    canal, atender: (m, persona) => (persona ? gente.atender(m, persona) : { duena: true }),
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const origen = `http://127.0.0.1:${srv.address().port}`;
  /** The channel of whoever has this passkey, or of nobody yet. */
  const abrir = async (llave = null, persona = true) => {
    const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"), atestacion = await (await fetch(`${origen}/attestation?nonce=${nonce}`)).json();
    return Telefono.abrir({ origen, atestacion, nonce, persona, firmar: llave && (async (reto) => wa.respuestaDeFirma(llave.firmar({ challenge: reto, rpId: RP_ID, allowCredentials: [], userVerification: "required" })).response) });
  };
  /** What the page does with a request: it checks it, and signs with the passkey. */
  const firmar = async (t, tarea, llave) => {
    const cred = llave.firmar(wa.opcionesDeFirma(tarea.firma.o));
    return t.pedir({ op: "firma", bloque: wa.empaquetar({ tipo: "firma", c: tarea.firma.c, credential: wa.respuestaDeFirma(cred) }) });
  };
  const pedirAgente = (t, llave, n, suyas) => t.pedir({ op: "crear", credential_id: b64u(llave.id), public_key: b64u(llave.spki), wallet: wallet(n), ...(suyas ? { suyas } : {}) });
  /** Somebody new, with their agent made and `usdc` in its balance. */
  const nuevo = async (n, usdc = 0, suyas = null) => {
    const llave = new Autenticador(), t = await abrir();
    const r = await firmar(t, (await pedirAgente(t, llave, n, suyas)).tarea, llave);
    const a = falsa.agentes.get(r.yo.agente);
    falsa.bolsa(a).saldoUsdc = BigInt(Math.round(usdc * 1e6)) * 10n ** 12n;
    gente.de(huella(llave)).saldo = null;
    return { llave, t, a, bolsa: falsa.bolsa(a), h: huella(llave), wallet: wallet(n) };
  };
  return { falsa, api, datos, web, keeper, gente, canal, abrir, firmar, pedirAgente, nuevo, reloj, dicho, dueno, cerrar: () => srv.close() };
}

test("one Face ID makes an agent of their own, and the phone checks everything in it before signing", async () => {
  const m = await montar();
  try {
    const llave = new Autenticador(), t = await m.abrir();
    assert.deepEqual({ ...(await t.pedir({ op: "estado" })), ok: undefined }, { ok: undefined, quedan: 3, tarea: null, yo: null });
    await assert.rejects(t.pedir({ op: "ingreso", de: "usdc" }), /first, an agent of your own/);
    const { tarea } = await m.pedirAgente(t, llave, 1);
    assert.equal(tarea.que, "crear");
    // what the page checks by itself (reto.js): the challenge, the hash of the rules and the address of each vault
    const v = await ctx.shieldReto.comprobar(tarea.firma, contrato);
    assert.deepEqual([...v.fallos], []);
    assert.equal(v.ok, true);
    const p = tarea.firma.p;
    assert.deepEqual(p.actions, ["withdraw", "swap"]);
    assert.deepEqual(p.assets, [USDC_BSC, USDT_BSC, BNB_ASSET]);
    assert.equal(p.destinations.mode, "only");
    assert.equal(p.destinations.list.length, 1 + 2 * MERCADOS.length);
    assert.equal(p.destinations.list[0].address, wallet(1).toLowerCase());
    // every vault is for a loan of this wallet, and gives back to it what it doesn't use
    assert.ok(tarea.firma.vs.every((x) => x.prestatario === wallet(1) && x.dueno === wallet(1)));
    assert.deepEqual([...v.destinos].map((d) => d.nuevo), [false, ...tarea.firma.vs.map(() => true)]);
    // the credential is a key made in the enclave, not a secret that anybody could copy
    assert.equal(tarea.firma.g.credential.type, "public_key");
    assert.equal(personas(m.datos).length, 0);
    // a passkey that isn't its owner's signs nothing
    const mala = await m.firmar(t, tarea, new Autenticador());
    assert.equal(mala.tarea.fin.ok, false);
    assert.equal(mala.yo, null);
    assert.deepEqual(enObras(m.datos), []);

    const r = await m.firmar(t, (await m.pedirAgente(t, llave, 1)).tarea, llave);
    assert.equal(r.tarea.fin.ok, true);
    assert.equal(r.yo.wallet, wallet(1));
    assert.equal(r.quedan, 2);
    assert.deepEqual(r.yo.prestamos.map((x) => x.simbolo), MERCADOS.map((a) => a.simbolo));
    assert.ok(r.yo.prestamos.every((x) => !x.vigilado && x.quedan === 2));
    // how it ended is told once
    assert.equal((await t.pedir({ op: "estado" })).tarea, null);
    // NEAR's notice was shown and accepted, and that is kept
    const [acepta] = readdirSync(join(carpetaDe(m.datos, huella(llave)), "aceptaciones"));
    assert.match(JSON.parse(readFileSync(join(carpetaDe(m.datos, huella(llave)), "aceptaciones", acepta), "utf8")).aviso, /Risk notice/);
    // the enclave's log is Shield's owner's to read, and it only says how many there are
    assert.deepEqual(m.dicho, ["people with an agent of their own: 1"]);
    assert.deepEqual(estadoEnclave({ datos: m.datos, servicio: { hijo: null, falta: () => [] } }).gente, { abierto: true, max: 3, hay: 1 });
    // the same passkey, another day: the channel knows whose it is
    const otro = await m.abrir(llave);
    assert.equal((await otro.pedir({ op: "estado" })).yo.agente, r.yo.agente);
    await assert.rejects(m.pedirAgente(otro, llave, 1), /its agent already/);
    await assert.rejects(m.pedirAgente(await m.abrir(), llave, 1), /its agent already/);
    // a cut connection is not a refusal, and the page can tell: what it sent may have got here
    m.cerrar();
    await assert.rejects(otro.pedir({ op: "estado" }), (e) => e.corte === true && /does not answer/.test(e.message));
  } finally { m.cerrar(); }
});

test("each passkey reaches its own agent and nothing else, and none of them the owner's side", async () => {
  const m = await montar();
  try {
    const [una, otra] = [await m.nuevo(1, 40), await m.nuevo(2, 7)];
    const [tu, to] = [await m.abrir(una.llave), await m.abrir(otra.llave)];
    const [eu, eo] = [(await tu.pedir({ op: "estado" })).yo, (await to.pedir({ op: "estado" })).yo];
    assert.deepEqual([eu.saldo.usdc, eo.saldo.usdc], ["40", "7"]);
    assert.notEqual(eu.agente, eo.agente);
    // a passkey that nobody knows opens nothing, and neither does somebody's as if it were the owner's
    await assert.rejects(m.abrir(new Autenticador()), /not one this enclave knows/);
    await assert.rejects(m.abrir(una.llave, false), /not the owner's/);
    await assert.rejects(m.abrir(m.dueno), /not one this enclave knows/);
    // the owner's session goes to the owner's side
    assert.equal((await (await m.abrir(m.dueno, false)).pedir({ op: "estado" })).duena, true);
    // what somebody asks for is a list of known things
    await assert.rejects(tu.pedir({ op: "correr", args: ["balance"] }), /unknown message/);
    await assert.rejects(tu.pedir({ op: "firma", bloque: "x" }), /nothing was waiting/);
  } finally { m.cerrar(); }
});

test("money comes in through NEAR, and goes to the wallet in a round amount with the gas it needs", async () => {
  const m = await montar();
  try {
    const { t, bolsa, wallet: w, h } = await m.nuevo(1);
    const uno = (await t.pedir({ op: "ingreso", de: "usdc" })).yo.ingresos;
    assert.equal(uno.length, 1);
    assert.match(uno[0].direccion, /^0x[0-9a-f]{40}$/);
    // the same address while it is good, and another one for each kind of money
    assert.equal((await t.pedir({ op: "ingreso", de: "usdc" })).yo.ingresos.length, 1);
    const zec = (await t.pedir({ op: "ingreso", de: "zec" })).yo.ingresos.at(-1);
    assert.deepEqual([zec.de, zec.red], ["ZEC", "zec"]);
    await assert.rejects(t.pedir({ op: "ingreso", de: "btc" }), /USDC, USDT or ZEC/);
    // ZEC arrives as dollars
    assert.deepEqual(m.falsa.peticiones.filter((p) => p.ruta.endsWith("/deposit")).map((p) => [p.cuerpo.origin_asset, p.cuerpo.destination_asset ?? null]), [[USDC_BSC, null], [ZEC_ASSET, USDC_BSC]]);
    const op = [...m.falsa.ops.values()].find((x) => x.tipo === "deposit");
    Object.assign(op, { status: "SUCCESS" });
    op.detalles.amount_out = (41n * E18).toString();
    bolsa.saldoUsdc = 41n * E18;
    m.reloj.t += 11_000;
    await m.gente.tic();
    const e = (await t.pedir({ op: "estado" })).yo;
    assert.equal(e.saldo.usdc, "41");
    assert.deepEqual([e.ingresos[0].estado, e.ingresos[0].llego], ["SUCCESS", "41"]);

    // amounts that look like anybody's, and no more than there is
    await assert.rejects(t.pedir({ op: "mandar", cantidad: 33.17 }), /a round amount/);
    await assert.rejects(t.pedir({ op: "mandar", cantidad: 45 }), /less than that in your private balance: 41 dollars/);
    await assert.rejects(t.pedir({ op: "mandar", cantidad: 40, gas: true }), /less than that in your private balance: 41 dollars, and 1.5 of them become BNB/);
    await assert.rejects(t.pedir({ op: "mandar", cantidad: 100 }), /at most 95 dollars at once/);
    await t.pedir({ op: "mandar", cantidad: 30, gas: true });
    await hasta(async () => (await t.pedir({ op: "estado" })).yo.pagos.at(-1).estado === "hecho");
    // the BNB first, so that the money never waits without gas
    assert.deepEqual(m.falsa.retiradas.map((r) => [r.asset, r.recipient]), [[BNB_ASSET, w.toLowerCase()], [USDC_BSC, w.toLowerCase()]]);
    assert.equal(m.falsa.retiradas[1].amount_out, (30n * E18).toString());
    assert.ok(Number(m.falsa.retiradas[0].amount) / 1e18 * 468.9 > 1.4);
    // nothing in what NEAR keeps of them names Shield's rules or the loan
    assert.ok(m.falsa.retiradas.every((r) => !r.reference && /^Shield: (gas for|to) a wallet$/.test(r.note)));
    assert.ok(Number((await t.pedir({ op: "estado" })).yo.saldo.usdc) > 9);
    // the largest one still fits in the signed limit with all that NEAR asks for
    bolsa.saldoUsdc = 99n * E18;
    await t.pedir({ op: "mandar", cantidad: 95 });
    await hasta(async () => (await t.pedir({ op: "estado" })).yo.pagos.at(-1).estado === "hecho");
    assert.equal(m.falsa.retiradas.at(-1).amount_out, (95n * E18).toString());
    // two processes at once never touch the same money
    const orden = [];
    await Promise.all([aSolas(carpetaDe(m.datos, h), async () => { orden.push("a"); await new Promise((ok) => setTimeout(ok, 60)); orden.push("a"); }), aSolas(carpetaDe(m.datos, h), async () => orden.push("b"), { cadaMs: 5 })]);
    assert.ok(["a,a,b", "b,a,a"].includes(orden.join()));
  } finally { m.cerrar(); }
});

test("left for later, it goes out at a moment that nobody chose; cut halfway, it goes on and pays nothing twice", async () => {
  const m = await montar();
  try {
    const { t, bolsa, h } = await m.nuevo(1, 60);
    const e = (await t.pedir({ op: "mandar", cantidad: 20, cuando: "luego", gas: true })).yo.pagos.at(-1);
    assert.equal(e.estado, "espera");
    assert.ok(Date.parse(e.antes) > m.reloj.t + 5 * 3600_000); // it says by when, and not the moment
    await m.gente.tic();
    assert.equal(m.falsa.retiradas.length, 0);
    // one that hasn't begun can be taken back
    const otro = (await t.pedir({ op: "mandar", cantidad: 10, cuando: "luego" })).yo.pagos.at(-1);
    assert.equal((await t.pedir({ op: "quitar", id: otro.id })).yo.pagos.at(-1).estado, "quitado");
    // NEAR does the change and its answer is lost: it is asked for again with the same key
    m.falsa.corta = "/swap";
    m.reloj.t += 31 * 60_000;
    await m.gente.tic();
    assert.equal((await t.pedir({ op: "estado" })).yo.pagos.at(-2).estado, "enviando");
    assert.equal(m.falsa.cambios.length, 1);
    // the enclave starts again: what was half done goes on from its folder
    const gente = new Personas({ datos: m.datos, api: m.api, keeper: m.keeper, ahora: () => m.reloj.t, pausaMs: 1 });
    m.reloj.t += 60_000;
    await gente.tic();
    const x = JSON.parse(readFileSync(join(carpetaDe(m.datos, h), "pagos.json"), "utf8"))[0];
    assert.equal(x.estado, "hecho");
    assert.equal(m.falsa.cambios.length, 1);
    assert.equal(m.falsa.retiradas.length, 2);
    assert.ok(bolsa.saldoUsdc < 39n * E18 && bolsa.saldoUsdc > 38n * E18);
  } finally { m.cerrar(); }
});

test("USDT that comes in becomes USDC inside, before anything is paid with it", async () => {
  const m = await montar();
  try {
    const { t, bolsa } = await m.nuevo(1);
    await t.pedir({ op: "ingreso", de: "usdt" });
    const op = [...m.falsa.ops.values()].find((x) => x.tipo === "deposit");
    op.status = "SUCCESS";
    bolsa.saldo = 25n * E18;
    m.falsa.precioZec = 1; // the stand-in changes dollars into dollars at this price
    m.falsa.cambiar = function (a, h, c) {
      const mal = this.acredita(a, h);
      if (mal) return mal;
      const b = this.bolsa(a), n = BigInt(c.amount);
      b.saldo -= n; b.saldoUsdc += (n * 999n) / 1000n;
      this.cambios = [...(this.cambios ?? []), c];
      const o = { id: this.id("op"), tipo: "swap", status: "SUCCESS", agente: a.id, t: new Date().toISOString(), detalles: { amount_out: ((n * 999n) / 1000n).toString() } };
      this.ops.set(o.id, o);
      return { status: 202, cuerpo: this.estado(o) };
    };
    m.reloj.t += 11_000;
    await m.gente.tic();
    assert.deepEqual(m.falsa.cambios.map((c) => [c.origin_asset, c.destination_asset]), [[USDT_BSC, USDC_BSC]]);
    const s = (await t.pedir({ op: "estado" })).yo.saldo;
    assert.deepEqual([s.usdt, s.usdc], ["0", "24.975"]);
  } finally { m.cerrar(); }
});

test("whoever leaves signs the address, and everything goes there; then nothing is left of them here", async () => {
  const m = await montar();
  try {
    const { t, llave, a, bolsa, h } = await m.nuevo(1, 38);
    const suya = "0x" + "ab".repeat(20);
    await assert.rejects(t.pedir({ op: "olvidar" }), /take it out first/);
    const antes = (await t.pedir({ op: "salir", a: suya })).tarea;
    assert.equal(antes.que, "salir");
    // the phone sees that it is the address that was typed, letter by letter, and no other
    assert.equal((await ctx.shieldReto.comprobar(antes.firma, contrato, [suya])).ok, true);
    assert.equal((await ctx.shieldReto.comprobar(antes.firma, contrato, ["0x" + "cd".repeat(20)])).ok, false);
    // their phone closed it before they signed, or they loaded the page again: it is asked for again, to another address too
    const otra = (await t.pedir({ op: "salir", a: "0x" + "cd".repeat(20) })).tarea;
    assert.equal((await ctx.shieldReto.comprobar(otra.firma, contrato, ["0x" + "cd".repeat(20)])).ok, true);
    assert.equal((await ctx.shieldReto.comprobar(otra.firma, contrato, [suya])).ok, false);
    const { tarea } = await t.pedir({ op: "salir", a: suya });
    assert.equal((await ctx.shieldReto.comprobar(tarea.firma, contrato, [suya])).ok, true);
    assert.equal(m.falsa.retiradas.length, 0);
    // while nobody signs, a rescue could still use that money
    assert.equal(existsSync(join(carpetaDe(m.datos, h), "dinero.lock")), false);
    // part of it can go to somebody else first, who can't tell who pays them
    const otro = "0x" + "ef".repeat(20), parte = (await t.pedir({ op: "salir", a: otro, cantidad: "12.5" })).tarea;
    for (const cantidad of ["-3", "1e3", 12, "12.555", ""]) await assert.rejects(t.pedir({ op: "salir", a: otro, cantidad }), /isn't an amount/);
    await m.firmar(t, parte, llave);
    await hasta(async () => (await t.pedir({ op: "estado" })).yo.salida?.estado === "hecha");
    assert.deepEqual(((r) => [r.recipient, r.asset, r.amount])(m.falsa.retiradas.at(-1)), [otro, USDC_BSC, (12_500_000_000_000_000_000n).toString()]);
    assert.equal(bolsa.saldoUsdc, 25_500_000_000_000_000_000n);
    // and the next time the rules are signed that address isn't in them any more
    a.cambioAntes = null;
    m.reloj.t += 3600_000;
    const resto = (await t.pedir({ op: "salir", a: suya })).tarea;
    const van = (resto.firma.p ?? JSON.parse(resto.firma.m.payload).policy).destinations.list.map((d) => d.address);
    assert.deepEqual([van.includes(suya), van.includes(otro)], [true, false]);
    await m.firmar(t, resto, llave);
    await hasta(async () => m.falsa.retiradas.at(-1).recipient === suya && (await t.pedir({ op: "estado" })).yo.salida?.estado === "hecha");
    const r = m.falsa.retiradas.at(-1);
    assert.deepEqual([r.recipient, r.asset, r.amount], [suya, USDC_BSC, (25_500_000_000_000_000_000n).toString()]);
    assert.equal(bolsa.saldoUsdc, 0n);
    // an address with a typo is not even asked for
    const mal = await t.pedir({ op: "salir", a: "0x1234" });
    assert.match(mal.tarea.fin.error, /typo/);

    // money that is on its way in would have nowhere to arrive
    await t.pedir({ op: "ingreso", de: "usdc" });
    const op = [...m.falsa.ops.values()].find((x) => x.tipo === "deposit");
    op.status = "PROCESSING";
    await assert.rejects(t.pedir({ op: "olvidar" }), /still on its way/);
    op.status = "FAILED";
    // and if NEAR doesn't answer to the last thing it is asked, the key is gone all the same
    m.api.revokeGrant = ((f) => async (...a) => { await f(...a); throw new Error("NEAR is away"); })(m.api.revokeGrant.bind(m.api));
    const fin = await t.pedir({ op: "olvidar" });
    assert.equal(fin.yo, null);
    assert.equal(existsSync(carpetaDe(m.datos, h)), false);
    assert.equal(m.falsa.revocados.length, 1);
    await assert.rejects(m.abrir(llave), /not one this enclave knows/);
  } finally { m.cerrar(); }
});

test("the doors: closed, full, or begun and left", async () => {
  const cerrada = await montar({ abierto: null });
  try {
    const t = await cerrada.abrir();
    assert.equal((await t.pedir({ op: "estado" })).quedan, 0);
    await assert.rejects(cerrada.pedirAgente(t, new Autenticador(), 1), /not being made right now/);
  } finally { cerrada.cerrar(); }
  const m = await montar({ max: 1 });
  try {
    // somebody loads the page again before signing: they start again, and only one agent comes out
    const llave = new Autenticador(), t1 = await m.abrir(), t2 = await m.abrir();
    await m.pedirAgente(t1, llave, 1);
    const { tarea } = await m.pedirAgente(t2, llave, 1);
    assert.match((await t1.pedir({ op: "estado" })).tarea.fin.error, /begun again/);
    assert.equal((await m.firmar(t2, tarea, llave)).yo.wallet, wallet(1));
    assert.equal(personas(m.datos).length, 1);
    await assert.rejects(m.pedirAgente(t1, new Autenticador(), 2), /no place left/);
    await assert.rejects(m.pedirAgente(t1, new Autenticador(), 0).then(() => t1.pedir({ op: "crear", wallet: "x" })), /no place left/);
    // an agent that never had money, and whose addresses are no longer good, gives its place to whoever comes; not before
    await t2.pedir({ op: "ingreso", de: "usdc" });
    m.reloj.t += 3.5 * 24 * 3600_000;
    await assert.rejects(m.pedirAgente(t1, new Autenticador(), 2), /no place left/);
    m.reloj.t += 24 * 3600_000;
    const [antes] = personas(m.datos), nueva = new Autenticador(), t3 = await m.abrir();
    assert.equal((await m.firmar(t3, (await m.pedirAgente(t3, nueva, 3)).tarea, nueva)).yo.wallet, wallet(3));
    assert.deepEqual([personas(m.datos).length, personas(m.datos).includes(antes)], [1, false]);
    // what nobody finished is gone when the enclave starts again
    const h = createHash("sha256").update("x").digest("hex"), { mkdirSync } = await import("node:fs");
    mkdirSync(carpetaDe(m.datos, h), { recursive: true });
    writeFileSync(join(carpetaDe(m.datos, h), "persona.json"), JSON.stringify({ estado: "firmando" }));
    new Personas({ datos: m.datos, api: m.api, keeper: m.keeper });
    assert.equal(existsSync(carpetaDe(m.datos, h)), false);
    assert.equal(personas(m.datos).length, 1);
  } finally { m.cerrar(); }
});

// ----- the defense's half

/** The owner's defense over the same folder, with the loans of these people where the test puts them. */
async function defender(m, { modo = "real", vigilante = null } = {}) {
  writeFileSync(join(m.datos, "modo"), modo);
  const c = { prestamos: new Map(), preguntas: [], planes: [], defendidos: [], falla: null };
  const LLTV = 75, dicho = [];
  const de = (mercado, quien) => c.prestamos.get(`${mercado}:${quien}`.toLowerCase());
  const plan = vigilante ?? ((args) => {
    const v = (k) => args[args.indexOf(k) + 1], x = de(v("--mercado"), v("--prestatario")), disparo = LLTV - Number(v("--disparo-puntos")), va = x.ltv / 0.9 >= disparo;
    c.planes.push(args);
    return {
      bloque: 1, prestado: { token: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", simbolo: "USDC" }, colateral: { simbolo: "TSLAB" }, accion_abierta: true, deuda: "20", deuda_raw: (20n * E18).toString(), prestamo_minimo_raw: (15n * E18).toString(),
      ltv_pct: x.ltv, ltv_previsto_pct: x.ltv / 0.9, caida_pct: 10, disparo_pct: disparo, objetivo_pct: LLTV - Number(v("--objetivo-puntos")), lltv_pct: LLTV, decision: va ? "defender" : "nada", repago: va ? "3" : "0", repago_raw: va ? (3n * E18).toString() : "0",
    };
  });
  const saldos = new Map();
  const keeper = {
    moolah: wallet(500), hayVenus: async () => true, fabricaDe: (k) => (esVenus(k) ? VENUS.fabrica : FABRICA), contratos: () => ({ fabrica: FABRICA, fabrica_version: FABRICA_VERSION }),
    saldoEn: async (v) => saldos.get(v.toLowerCase()) ?? 0n,
    esperarSaldoEn: async (v, token, n) => { saldos.set(v.toLowerCase(), n); return n; },
    crearYDefender: async (x) => {
      if (c.falla) throw new Error(c.falla);
      c.defendidos.push(x);
      c.alDefender?.();
      de(x.mercado, x.prestatario).ltv = 55;
      return c.queda ?? { tx: "0x" + "ee".repeat(32), ruta: "private", creada: true, repagado: 3n * E18, deudaAntes: 20n * E18, deudaDespues: 17n * E18, bloque: 9 };
    },
  };
  const ag = new Agente({ api: m.api, datos: m.datos, shield: "/no", io: { decir: (t) => dicho.push(String(t)), preguntar: async () => "" }, ejecutar: async (b, args) => ({ stdout: JSON.stringify(plan(args)) }), cubierta: null });
  const d = new Defensa({ agente: ag, keeper, datos: m.datos, web: null, ahora: () => m.reloj.t, senal: "off" });
  // the node: what each loan owes and is worth, so that its LTV comes out
  d.mesa.leerVarias = async (l) => {
    c.preguntas.push(l);
    return l.map(([, , f, a]) => {
      if (f === "idToMarketParams") return [wallet(1), wallet(2), wallet(3), wallet(4), BigInt(LLTV) * 10n ** 16n];
      if (f === "getPrice") return [10n ** 36n];
      // on Venus it is the account that is asked about: 100 dollars behind it, of which 80 count
      if (f === "getBlockNumber") return [9n];
      if (f === "account" || f === "borrowBalanceStored") {
        const y = [...c.prestamos].find(([k]) => esVenus(k.split(":")[0]) && k.endsWith(a[0].toLowerCase()))?.[1], debe = BigInt(Math.round((y?.ltv ?? 0) * 1e4)) * 10n ** 14n;
        return f === "account" ? { vale: 100n * E18, limite: 80n * E18, debe } : [debe];
      }
      if (f === "market") return { totalBorrowAssets: 10n ** 24n, totalBorrowShares: 10n ** 30n };
      const x = de(a[0], a[1]);
      return x ? { collateral: 100n * E18, borrowShares: BigInt(Math.round(x.ltv * 1e4)) * 10n ** 20n } : { collateral: 0n, borrowShares: 0n };
    });
  };
  return { c, d, dicho, pon: (quien, ltv, mercado = TSLAB) => c.prestamos.set(`${mercado}:${quien}`.toLowerCase(), { ltv }) };
}

test("each one's loan is defended with their own money, and everybody else's is left alone", async () => {
  const m = await montar();
  try {
    const [una, otra] = [await m.nuevo(1, 12), await m.nuevo(2, 50)], g = await defender(m);
    g.pon(una.wallet, 66);
    g.pon(otra.wallet, 50);
    // nobody has asked for it yet: their loans aren't looked at
    await g.d.gente.vuelta();
    assert.equal(g.c.preguntas.length, 0);
    await una.t.pedir({ op: "vigilar", mercado: TSLAB, si: true });
    await otra.t.pedir({ op: "vigilar", mercado: TSLAB, si: true });
    await assert.rejects(una.t.pedir({ op: "vigilar", mercado: "0x" + "00".repeat(32), si: true }), /can't defend that share/);
    assert.equal(g.d.gente.hayPrisa(), true); // whoever has just asked doesn't wait for the next pass
    assert.equal(g.d.gente.hayPrisa(), false);
    await g.d.gente.vuelta();
    // one question for both, and the watcher's plan only for the one that is close
    assert.equal(g.c.preguntas.filter((l) => l.some(([, , f]) => f === "position")).length, 1);
    assert.equal(g.c.planes.length, 1);
    assert.deepEqual(g.c.defendidos.map((x) => x.prestatario), [una.wallet]);
    // paid from her balance and nobody else's, to a vault among the ones she signed
    const pago = m.falsa.retiradas.at(-1);
    assert.ok(una.a.politica.destinations.list.some((x) => x.address === pago.recipient));
    assert.ok(una.bolsa.saldoUsdc < 10n * E18);
    assert.equal(otra.bolsa.saldoUsdc, 50n * E18);
    const e = (await una.t.pedir({ op: "estado" })).yo, p = e.prestamos.find((x) => x.mercado === TSLAB);
    assert.deepEqual([p.estado, p.rescates, p.quedan], ["salvado", 1, 1]);
    assert.equal(e.rescates[0].vault.toLowerCase(), pago.recipient);
    assert.equal(e.rescates[0].lastRescue.debtAfter, "17");
    assert.ok(Number(e.saldo.usdc) < 10); // what is left, and not what there was a moment ago
    const q = (await otra.t.pedir({ op: "estado" })).yo;
    assert.deepEqual([q.prestamos.find((x) => x.mercado === TSLAB).estado, q.rescates.length], ["bien", 0]);
    // Shield's owner reads that somebody was helped, and not who
    const log = g.dicho.join("\n");
    assert.match(log, /somebody with an agent of their own was defended/);
    for (const x of [una.wallet, pago.recipient, una.a.id]) assert.ok(!log.toLowerCase().includes(x.toLowerCase()));

    // the next one comes from another vault, after a pause
    g.pon(una.wallet, 68);
    await g.d.gente.vuelta();
    assert.equal(g.c.defendidos.length, 1);
    m.reloj.t += 11 * 60_000;
    await g.d.gente.vuelta();
    assert.equal(g.c.defendidos.length, 2);
    assert.notEqual(g.c.defendidos[1].sello, g.c.defendidos[0].sello);
    assert.equal((await una.t.pedir({ op: "estado" })).yo.rescates.length, 2);
    // turned off, it isn't looked at any more
    await una.t.pedir({ op: "vigilar", mercado: TSLAB, si: false });
    g.pon(una.wallet, 74);
    m.reloj.t += 11 * 60_000;
    await g.d.gente.vuelta();
    assert.equal(g.c.defendidos.length, 2);
  } finally { m.cerrar(); }
});

test("a debt that has to go whole is paid with a little more, for what it grows on the way, and the page takes it", async () => {
  const m = await montar();
  try {
    // 15.50 against 23 dollars: under Lista's least loan there is nothing but paying all of it (1 January, on mainnet)
    const { t, a, bolsa, wallet: w } = await m.nuevo(1, 20), debe = 15_500_000_000_000_000_001n, g = await defender(m, { vigilante: () => ({
      bloque: 1, prestado: { token: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", simbolo: "USDC" }, colateral: { simbolo: "NVDAB" }, accion_abierta: true, deuda: "15.5", deuda_raw: debe.toString(), prestamo_minimo_raw: (15n * E18).toString(), repago_total: true,
      ltv_pct: 67, ltv_previsto_pct: 75, caida_pct: 10, disparo_pct: 70, objetivo_pct: 65, lltv_pct: 75, decision: "defender", repago: "15.5", repago_raw: debe.toString(),
    }) });
    g.c.queda = { tx: "0x" + "ee".repeat(32), ruta: "private", creada: true, repagado: debe + 400n, deudaAntes: debe + 400n, deudaDespues: 0n, bloque: 9 };
    g.pon(w, 67);
    await t.pedir({ op: "vigilar", mercado: TSLAB, si: true });
    await g.d.gente.vuelta();
    const pago = BigInt(m.falsa.retiradas.at(-1).amount_out);
    assert.ok(pago > debe + debe / 60_000n && pago < debe + 10n ** 15n, `${pago}`);
    // the vault is told to pay all that there is to pay, and not what it was a while ago
    assert.equal(g.c.defendidos[0].maximo, MaxUint256);
    const e = (await t.pedir({ op: "estado" })).yo;
    assert.deepEqual([e.prestamos.find((x) => x.mercado === TSLAB).estado, e.rescates[0].lastRescue.debtAfter], ["salvado", "0"]);
    assert.ok(a.politica.destinations.list.length && bolsa.saldoUsdc < 5n * E18);
  } finally { m.cerrar(); }
});

test("a loan on Venus is looked at with its account and paid from the vaults that are over it, with the rules for coins", async () => {
  const m = await montar();
  try {
    const BNB = MERCADOS.find((x) => x.simbolo === "WBNB").mercado, suyas = suyasDe(llavesDe(3)), { t, a } = await m.nuevo(3, 30, suyas), g = await defender(m), suyo = async () => (await t.pedir({ op: "estado" })).yo.prestamos.find((x) => x.mercado === BNB);
    await t.pedir({ op: "vigilar", mercado: BNB, si: true });
    await t.pedir({ op: "vigilar", mercado: TSLAB, si: true });
    g.pon(suyas[BNB], 68, BNB);
    g.pon(suyas[TSLAB], 40);
    await g.d.gente.vuelta();
    assert.deepEqual([g.c.defendidos.length, (await suyo()).estado, (await suyo()).ltv], [0, "bien", 68]);
    // eight points under the limit, or one more, it steps in, and the watcher of Lista isn't asked about it
    g.pon(suyas[BNB], 73, BNB);
    await g.d.gente.vuelta();
    assert.equal(g.c.planes.length, 0);
    const [x] = g.c.defendidos, pago = m.falsa.retiradas.at(-1);
    assert.deepEqual([x.mercado, x.prestatario, x.dueno, pago.amount_out], [BNB, suyas[BNB], suyas[BNB], x.maximo.toString()]);
    assert.ok(x.maximo >= 8n * E18 && x.maximo <= 11n * E18, `${x.maximo}`);
    assert.ok(a.politica.destinations.list.some((y) => y.address === pago.recipient));
    const { yo } = await t.pedir({ op: "estado" });
    assert.equal((await suyo()).estado, "salvado");
    assert.equal(yo.rescates[0].factory, VENUS.fabrica);
    assert.deepEqual([yo.reglas.venus.disparo, yo.reglas.venus.objetivo], [8, 15]);
    // without the contracts that stand behind them, it says so, and the others go on
    const s = await defender(m);
    s.d.keeper.hayVenus = async () => { throw new Error("the node is away"); };
    s.pon(suyas[BNB], 75, BNB);
    s.pon(suyas[TSLAB], 68);
    m.reloj.t += 3600_000;
    await s.d.gente.vuelta();
    assert.deepEqual(s.c.defendidos.map((y) => y.mercado), [TSLAB]);
    assert.match((await suyo()).fallo, /aren't on BNB Chain yet/);
  } finally { m.cerrar(); }
});

test("an agent of before Venus is given its three addresses with one signature, and keeps the eight that it had", async () => {
  const m = await montar();
  try {
    const todas = suyasDe(llavesDe(5)), ocho = Object.fromEntries(Object.entries(todas).filter(([k]) => !esVenus(k))), { t, llave, a, h } = await m.nuevo(5, 30, ocho), ruta = join(carpetaDe(m.datos, h), "prestamos.json");
    // as the enclave of before left it: eight loans, and no more addresses to pay
    const l = JSON.parse(readFileSync(ruta, "utf8")).filter((x) => !esVenus(x.mercado));
    writeFileSync(ruta, JSON.stringify(l));
    const de = async () => (await t.pedir({ op: "estado" })).yo.prestamos;
    assert.equal((await de()).filter((x) => x.quedan).length, 8);
    await assert.rejects(t.pedir({ op: "ingreso", de: "usdc", para: MERCADOS.at(-1).mercado }), /knows nothing of that loan/);
    a.cambioAntes = null;
    const { tarea } = await t.pedir({ op: "separar", suyas: todas });
    assert.deepEqual([...(await ctx.shieldReto.comprobar(tarea.firma, contrato)).fallos], []);
    await m.firmar(t, tarea, llave);
    const despues = JSON.parse(readFileSync(ruta, "utf8"));
    assert.equal(despues.length, 11);
    assert.deepEqual(despues.filter((x) => !esVenus(x.mercado)), l, "the eight stay as they were");
    assert.deepEqual(despues.filter((x) => esVenus(x.mercado)).map((x) => [x.prestatario, x.base]), MERCADOS.slice(8).map((x) => [todas[x.mercado], { caida: 0, disparo: 8, objetivo: 15 }]));
    assert.ok(MERCADOS.every((x) => a.politica.destinations.list.some((y) => y.address === todas[x.mercado].toLowerCase())));
    assert.equal((await t.pedir({ op: "separar", suyas: todas })).tarea, null);
    // and the one of a browser's wallet, where the loans are all at that address: the same, with nothing to give
    const o = await m.nuevo(6, 30), otra = join(carpetaDe(m.datos, o.h), "prestamos.json"), eran = JSON.parse(readFileSync(otra, "utf8")).filter((x) => !esVenus(x.mercado));
    writeFileSync(otra, JSON.stringify(eran));
    o.a.cambioAntes = null;
    const r = await o.t.pedir({ op: "separar" });
    assert.deepEqual([...(await ctx.shieldReto.comprobar(r.tarea.firma, contrato)).fallos], []);
    await m.firmar(o.t, r.tarea, o.llave);
    const son = JSON.parse(readFileSync(otra, "utf8"));
    assert.deepEqual([son.length, son.filter((x) => !esVenus(x.mercado)), son.every((x) => x.prestatario === o.wallet)], [11, eran, true]);
  } finally { m.cerrar(); }
});

test("the page of whoever was rescued checks NEAR's receipt and the decision, as it does with the owner's, and nobody else has them", async () => {
  const m = await montar(), registro = new RegistroFalso({ hojas: 300 }), red = globalThis.fetch, recibo = Agente.prototype.recibo;
  // NEAR's log is played here, so the receipts are checked against its key
  m.falsa.registro = registro;
  Agente.prototype.recibo = function (id) { return recibo.call(this, id, { clave: registro.clave }); };
  globalThis.fetch = (url, o) => (String(url).startsWith("http://127.0.0.1") ? red(url, o) : registro.fetch(url));
  const w = {};
  vm.createContext(Object.assign(w, { window: w, TextEncoder, TextDecoder, URL, crypto, atob, btoa, console }));
  for (const f of ["keccak.js", "comprobar.js", "abi.js", "near.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), w);
  const { shieldAbi: abi, shieldComprobar: C, shieldNear: N } = w;
  // the watcher's plan with the figures of a loan, worked out as it does
  const vigilante = (args) => {
    const v = (k) => Number(args[args.indexOf(k) + 1]), x = { colateral: 287_800_000_000_000_000n, deuda: 27_670_000_000_000_000_123n, precio: 1414n * 10n ** 35n, lltv: 75n * 10n ** 16n };
    const p = abi.plan({ ...x, caidaPct: v("--caida"), disparoPuntos: v("--disparo-puntos"), objetivoPuntos: v("--objetivo-puntos"), minimo: 15n * E18, factor: null });
    return {
      bloque: 140_906_247, colateral: { simbolo: "TSLAB", cantidad_raw: String(x.colateral) }, prestado: { token: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", simbolo: "USDC" }, accion_abierta: true, fuera_de_horario: true,
      deuda: "27.67", deuda_raw: String(x.deuda), precio_raw: String(x.precio), lltv_raw: String(x.lltv), prestamo_minimo_raw: String(15n * E18), ltv_pct: abi.aPct(p.ltv), ltv_previsto_pct: abi.aPct(p.ltvPrevisto),
      caida_pct: v("--caida"), disparo_pct: abi.aPct(p.disparo), objetivo_pct: abi.aPct(p.objetivo), lltv_pct: 75, decision: p.decision, repago: "x", repago_raw: String(p.repago), broker: null, senal: null,
    };
  };
  try {
    const una = await m.nuevo(1, 12), otra = await m.nuevo(2, 50), g = await defender(m, { vigilante });
    g.pon(una.wallet, 68);
    await una.t.pedir({ op: "vigilar", mercado: TSLAB, si: true });
    await g.d.gente.vuelta();
    const { vault, probado } = (await una.t.pedir({ op: "estado" })).yo.rescates[0], traer = async (t) => (await t.pedir({ op: "prueba", vault })).prueba;
    // the receipt comes some minutes after the payment
    assert.deepEqual([probado, (await traer(una.t)).receipt], [false, undefined]);
    registro.crecer(5);
    m.reloj.t += 11 * 60_000;
    g.pon(una.wallet, 50);
    for (let i = 0; i < 3 && !(await traer(una.t)).receipt; i += 1) { m.reloj.t += 11 * 60_000; await g.d.gente.vuelta(); }
    const L = await traer(una.t);
    assert.equal((await una.t.pedir({ op: "estado" })).yo.rescates[0].probado, true);
    // what verificar.js does with it, with nothing asked to anybody
    const u = L.lastRescue, r = JSON.parse(JSON.stringify(L.receipt)), x = await N.comprobarPrueba(r, { clave: registro.clave });
    const pasos = [...C.revisarPago(L, { nearOperation: u.nearOperation, amount: u.paid }, x, r.decision, { referenciaDe: N.referenciaDe, plan: abi.plan, aPct: abi.aPct, dia: (y) => y })];
    assert.deepEqual(pasos.map((y) => [y.titulo, y.ok]), [["NEAR's log holds the payment", true], ["It came from a confidential balance", true], ["The decision came before the payment", true], ["The decision follows the sealed rules", true]]);
    assert.equal(C.sello(L.nonce, L.strategy), L.seal);
    // nobody else is given it, and nothing of it is on the website
    assert.equal(await traer(otra.t), null);
    assert.ok(!existsSync(join(m.web, "defensa.json")) || !readFileSync(join(m.web, "defensa.json"), "utf8").toLowerCase().includes(vault.toLowerCase()));
  } finally {
    globalThis.fetch = red;
    Agente.prototype.recibo = recibo;
    m.cerrar();
  }
});

test("in a crash that reaches many, the owner's loan is looked at again before all of them are done", async () => {
  const m = await montar({ max: 5 });
  try {
    const l = [], g = await defender(m);
    for (const [i, ltv] of [66, 72, 69].entries()) {
      const x = await m.nuevo(i + 1, 12);
      await x.t.pedir({ op: "vigilar", mercado: TSLAB, si: true });
      g.pon(x.wallet, ltv);
      l.push(x);
    }
    // each rescue takes forty seconds
    g.c.alDefender = () => { m.reloj.t += 40_000; };
    await g.d.gente.vuelta();
    // the closest to its limit goes first, and after a minute the turn is the owner's
    assert.deepEqual(g.c.defendidos.map((x) => x.prestatario), [l[1].wallet, l[2].wallet]);
    await g.d.gente.vuelta();
    assert.deepEqual(g.c.defendidos.map((x) => x.prestatario).slice(2), [l[0].wallet]);
  } finally { m.cerrar(); }
});

test("a balance that doesn't reach pays what it has; one that fails waits and says why, only to its owner", async () => {
  const m = await montar();
  try {
    const { t, bolsa, wallet: w } = await m.nuevo(1, 2), g = await defender(m);
    await t.pedir({ op: "vigilar", mercado: TSLAB, si: true });
    g.pon(w, 70);
    await g.d.gente.vuelta();
    // three were needed and there were two: it pays those, less the fee
    assert.ok(BigInt(m.falsa.retiradas.at(-1).amount_out) < 2n * E18);
    assert.ok(bolsa.saldoUsdc < E18 / 10n);
    bolsa.saldoUsdc = 0n;
    g.pon(w, 71);
    m.reloj.t += 11 * 60_000;
    await g.d.gente.vuelta();
    const mirada = async () => (await t.pedir({ op: "estado" })).yo.prestamos.find((x) => x.mercado === TSLAB);
    let p = await mirada();
    assert.deepEqual([p.estado, p.fallo], ["vacio", null]); // nothing to pay with, and nothing is tried
    // whatever they hide now counts on the next look, with no wait
    bolsa.saldoUsdc = 9n * E18;
    g.c.falla = "the node is away";
    await g.d.gente.vuelta();
    p = await mirada();
    assert.equal(p.estado, "mal");
    assert.match(p.fallo, /the node is away/);
    assert.ok(!g.dicho.join("\n").includes("the node is away"));
    // one that has failed is not tried again on every pass
    const planes = g.c.planes.length;
    await g.d.gente.vuelta();
    assert.equal(g.c.planes.length, planes);
    // while Shield only practises, nobody's money moves
    const s = await defender(m, { modo: "simulacion" });
    s.pon(w, 71);
    m.reloj.t += 3600_000;
    await s.d.gente.vuelta();
    assert.equal(s.c.defendidos.length, 0);
  } finally { m.cerrar(); }
});

test("their loans hide among the same ones as the owner's, whoever asks for them", async () => {
  const m = await montar();
  try {
    const { t, wallet: w } = await m.nuevo(1, 20), g = await defender(m);
    await t.pedir({ op: "vigilar", mercado: TSLAB, si: true });
    assert.deepEqual(paresVigilados(m.datos), [[TSLAB, w]]);
    const otros = Array.from({ length: 300 }, (_, i) => [MERCADOS[i % 8].mercado, wallet(1000 + i), 1]);
    const cuentas = elegirCubierta(otros, { propias: paresVigilados(m.datos), semilla: Buffer.alloc(32, 7), maximo: 101 });
    assert.equal(cuentas.length, 101);
    const lista = join(m.datos, "cubierta.json");
    writeFileSync(lista, JSON.stringify({ cuentas }));
    g.d.agente.cubierta = lista;
    g.pon(w, 40);
    await g.d.gente.vuelta();
    const pide = g.c.preguntas.at(-1).filter(([, , f]) => f === "position").map(([, , , a]) => `${a[0]}:${a[1]}`.toLowerCase());
    // she is one of a hundred, in no special place
    assert.equal(pide.length, 101);
    assert.deepEqual(pide, [...pide].sort());
    assert.ok(pide.includes(`${TSLAB}:${w}`.toLowerCase()));
  } finally { m.cerrar(); }
});

test("a wallet's questions to BNB Chain can leave by the enclave's door, and only those", async () => {
  const m = await montar();
  try {
    const { t } = await m.nuevo(1), pedido = [];
    m.gente.pedirNodo = async (c) => { pedido.push(c); return c.method === "eth_call" ? { error: { message: "execution reverted: insufficient collateral", data: "0xabcd", code: 3 } } : { result: "0x1" }; };
    const { nodo } = await t.pedir({ op: "nodo", l: [["eth_gasPrice", []], ["eth_call", [{ to: wallet(9), data: "0x" }, "latest"]]] });
    // what the contract says no with comes back whole: the page puts it in words
    assert.deepEqual(nodo, [{ result: "0x1" }, { error: { message: "execution reverted: insufficient collateral", data: "0xabcd" } }]);
    assert.deepEqual(pedido.map((c) => c.method), ["eth_gasPrice", "eth_call"]);
    for (const l of [[["eth_getLogs", [{}]]], [["debug_traceCall", []]], [], [["eth_call", "x"]], Array(9).fill(["eth_gasPrice", []])]) await assert.rejects(t.pedir({ op: "nodo", l }), /isn't asked from here/);
    for (let i = 0; i < 14; i++) await t.pedir({ op: "nodo", l: Array(8).fill(["eth_gasPrice", []]) });
    await assert.rejects(t.pedir({ op: "nodo", l: Array(8).fill(["eth_gasPrice", []]) }), /too many questions/);
    // everybody's go in line, some at a time: the door is the defense's first
    m.reloj.t += 61_000;
    const otra = await m.nuevo(2);
    let van = 0, mas = 0;
    m.gente.pedirNodo = async () => { mas = Math.max(mas, ++van); await new Promise((ok) => setTimeout(ok, 5)); van--; return { result: "0x" + "00".repeat(40_000) }; };
    await Promise.all([t, otra.t].flatMap((x) => [1, 2].map(() => x.pedir({ op: "nodo", l: Array(8).fill(["eth_gasPrice", []]) }))));
    assert.equal(mas, 8);
    // and there is an end to how much of it they take in a minute, except to send what is signed
    await assert.rejects(t.pedir({ op: "nodo", l: [["eth_gasPrice", []]] }), /from everybody/);
    assert.equal((await t.pedir({ op: "nodo", l: [["eth_sendRawTransaction", ["0x00"]]] })).nodo.length, 1);
    m.reloj.t += 61_000;
    assert.equal((await t.pedir({ op: "nodo", l: [["eth_gasPrice", []]] })).nodo.length, 1);
    // nobody without an agent uses it as a node of their own
    await assert.rejects((await m.abrir()).pedir({ op: "nodo", l: [["eth_gasPrice", []]] }), /an agent of your own/);
  } finally { m.cerrar(); }
});

test("a node's answer that is longer than the page needs is not brought whole", async () => {
  const { createServer } = await import("node:http");
  let largo = 10;
  const srv = createServer((q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" + "ab".repeat(largo) })); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await preguntarNodo(url, {})).result.length, 22);
    largo = 100_000;
    await assert.rejects(preguntarNodo(url, {}), /too long/);
  } finally { srv.closeAllConnections(); srv.close(); }
});

test("whoever brings no signature can fill their own line, and not that of the people who have an agent", async () => {
  const m = await montar();
  try {
    const { llave } = await m.nuevo(1);
    for (let i = 0; i < 39; i++) await m.abrir();
    await assert.rejects(m.abrir(), /too many attempts/);
    assert.equal((await (await m.abrir(llave)).pedir({ op: "estado" })).yo.wallet, wallet(1));
  } finally { m.cerrar(); }
});

test("the owner opens and closes the door, and is told how many there are and nothing else", async () => {
  const m = await montar({ abierto: null }), antes = { ...process.env };
  try {
    process.env.SHIELD_AGENTE_DATOS = m.datos;
    const orden = async (...args) => {
      const out = [];
      const codigo = await main(args, { io: { decir: (t) => out.push(String(t)), error: (t) => out.push(String(t)), preguntar: async () => "" }, api: m.api, recarga: () => ({ tantear: async ({ destino }) => (assert.equal(destino, BNB_ASSET), 31n * 10n ** 14n) }) });
      return [codigo, out.join("\n")];
    };
    await assert.rejects(orden("people", "open"), /isn't one/); // only inside the enclave
    process.env.SHIELD_ENCLAVE = "1";
    assert.match((await orden("people", "open", "--max", "2"))[1], /up to 2 people .* There are 0 now/s);
    const { wallet: w } = await m.nuevo(1, 30);
    const [, dice] = await orden("people");
    assert.match(dice, /1 person has an agent of their own in here\. Open, for up to 2/);
    assert.ok(!dice.toLowerCase().includes(w.toLowerCase()) && !dice.includes("30"));
    assert.match((await orden("people", "close"))[1], /no more agents are made/);
    assert.equal((await (await m.abrir()).pedir({ op: "estado" })).quedan, 0);
    // whether NEAR would take one, on mainnet, before anybody is let in: nothing is signed and nothing is left
    const antesHay = m.falsa.agentes.size, [, ensayo] = await orden("people", "check");
    assert.match(ensayo, /would take an agent like theirs: its own key, 3 currencies and 34 addresses/);
    assert.match(ensayo, /1\.5 USDC would reach a wallet as 0\.0031 BNB/);
    assert.equal(m.falsa.agentes.size, antesHay);
  } finally {
    for (const k of ["SHIELD_AGENTE_DATOS", "SHIELD_ENCLAVE"]) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
    m.cerrar();
  }
});

// ----- each loan at its own address, and what is signed once and done later

/** The keys of somebody's loans, one for each share, and their addresses as the phone sends them. */
const llavesDe = (n) => Object.fromEntries(MERCADOS.map(({ mercado }, i) => [mercado, new Wallet(toBeHex(0xa11ce000n + BigInt(n) * 100n + BigInt(i), 32))]));
const suyasDe = (l) => Object.fromEntries(Object.entries(l).map(([k, w]) => [k, w.address]));
const iLote = new Interface(["function executeBatch((address target,uint256 value,bytes data)[] calls)", "function transfer(address,uint256)", "function approve(address,uint256)", "error ExecuteError(uint256 index, bytes reason)", "error Error(string)"]);
/** What the phone signs: several steps in one transaction, from an address to itself. `vuelve`: where the dollars go. */
async function firmada(w, { vuelve = null, paga = null, nonce = 0, a = w.address, delega = DELEGADO, cadena = 56, gas = 1_500_000n } = {}) {
  const dolares = MONEDAS.usdc.token, data = iLote.encodeFunctionData("executeBatch", [[[dolares, 0n, iLote.encodeFunctionData("approve", [MOOLAH, 15n * E18])], ...(vuelve || paga ? [[dolares, 0n, iLote.encodeFunctionData("transfer", [paga ?? vuelve, 15n * E18])]] : [])]]);
  const auth = delega ? [await w.authorize({ address: delega, nonce: nonce + 1, chainId: cadena })] : null;
  return w.signTransaction({ type: 4, chainId: cadena, nonce, to: a, data, value: 0n, gasLimit: gas, maxFeePerGas: 60_000_000n, maxPriorityFeePerGas: 60_000_000n, authorizationList: auth ?? [] });
}
/** A node that takes transactions, and says no to trying them while `no` has something. */
function nodoDe(m) {
  const c = { pedido: [], enviadas: [], no: null, tarda: 0 };
  m.gente.pedirNodo = async ({ method, params }) => {
    c.pedido.push([method, params]);
    if (method === "eth_call") return c.no ? { error: { code: 3, message: "execution reverted", data: iLote.encodeErrorResult("ExecuteError", [1, iLote.encodeErrorResult("Error", [c.no])]) } } : { result: "0x" };
    if (method === "eth_sendRawTransaction") { c.enviadas.push(params[0]); return { result: "0x" }; }
    if (method === "eth_getTransactionReceipt") return { result: c.tarda-- > 0 ? null : { status: "0x1" } };
    return { result: null };
  };
  return c;
}

test("each loan gets an address of its own, and the phone checks that nobody else can be paid", async () => {
  const m = await montar();
  try {
    const llaves = llavesDe(1), suyas = suyasDe(llaves), llave = new Autenticador(), t = await m.abrir();
    await assert.rejects(m.pedirAgente(t, llave, 1, { ...suyas, [TSLAB]: "0x12" }), /an address is missing/);
    await assert.rejects(m.pedirAgente(t, llave, 1, { ...suyas, [TSLAB]: wallet(1) }), /an address of its own/);
    const { tarea } = await m.pedirAgente(t, llave, 1, suyas);
    const v = await ctx.shieldReto.comprobar(tarea.firma, contrato);
    assert.equal(v.ok, true);
    const van = tarea.firma.p.destinations.list.map((d) => d.address);
    assert.deepEqual(van, [wallet(1), ...MERCADOS.map((x) => suyas[x.mercado]), ...tarea.firma.vs.map((x) => x.v)].map((a) => a.toLowerCase()));
    assert.equal(van.length, 1 + 11 + 22);
    // what a vault doesn't use goes back to the address of that loan, and never to the wallet
    assert.ok(tarea.firma.vs.every((x) => x.prestatario === suyas[x.mercado] && x.dueno === suyas[x.mercado]));
    const { yo } = await m.firmar(t, tarea, llave);
    assert.deepEqual(yo.suyas, suyas);
    assert.deepEqual(yo.prestamos.map((x) => x.de), MERCADOS.map((x) => suyas[x.mercado]));
  } finally { m.cerrar(); }
});

test("whoever has a loan in their wallet already gets an agent that stands behind it there, and the next ones apart", async () => {
  const m = await montar();
  try {
    const suyas = suyasDe(llavesDe(6)), { [TSLAB]: _, ...menos } = suyas, llave = new Autenticador(), t = await m.abrir(), { tarea } = await m.pedirAgente(t, llave, 6, menos);
    assert.equal((await ctx.shieldReto.comprobar(tarea.firma, contrato)).ok, true);
    assert.ok(tarea.firma.vs.every((x) => x.prestatario === (menos[x.mercado] ?? wallet(6))));
    assert.equal(tarea.firma.p.destinations.list.length, 1 + 10 + 22);
    const { yo } = await m.firmar(t, tarea, llave), de = (l, k) => l.prestamos.find((x) => x.mercado === k).de;
    assert.deepEqual(yo.suyas, menos);
    assert.equal(de(yo, TSLAB), wallet(6));
    const r = await t.pedir({ op: "vigilar", mercado: TSLAB, si: true });
    assert.equal(r.yo.prestamos.find((x) => x.mercado === TSLAB).vigilado, true);
    // and of one that it doesn't look after any more, the next one can go apart, with a signature
    await t.pedir({ op: "vigilar", mercado: TSLAB, si: false });
    const s = await t.pedir({ op: "separar", suyas });
    if (s.tarea.firma) await m.firmar(t, s.tarea, llave);
    assert.equal(de((await t.pedir({ op: "estado" })).yo, TSLAB), suyas[TSLAB]);
  } finally { m.cerrar(); }
});

test("signed once in the phone: the agent pays that address, sends it when the money is there, and stands behind the loan", async () => {
  const m = await montar();
  try {
    const llaves = llavesDe(2), { t, a, wallet: w } = await m.nuevo(2, 60, suyasDe(llaves)), c = nodoDe(m), NVDAB = MERCADOS.find((x) => x.simbolo === "NVDAB").mercado, K = llaves[TSLAB];
    // the way back of each loan is its own: two that shared one would be somebody's
    const ida = async (mercado) => (await t.pedir({ op: "ingreso", de: "usdc", para: mercado })).yo.ingresos.at(-1);
    const [vuelve, otra] = [await ida(TSLAB), await ida(NVDAB)];
    assert.deepEqual([vuelve.para, otra.para], [TSLAB, NVDAB]);
    assert.notEqual(vuelve.direccion, otra.direccion);
    assert.equal((await ida(TSLAB)).direccion, otra.direccion); // the one there was is good still: no other is made
    assert.equal((await t.pedir({ op: "estado" })).yo.ingresos.length, 2);
    assert.notEqual((await t.pedir({ op: "ingreso", de: "usdc" })).yo.ingresos.at(-1).direccion, vuelve.direccion);

    const hasta1 = () => new Date(m.reloj.t + 30 * 60_000).toISOString(), pide = (x) => t.pedir({ op: "plan", que: "open", mercado: TSLAB, cantidad: 30, gas: true, hasta: hasta1(), vuelve: vuelve.direccion, ...x });
    // only what that address has signed, for itself, with the contract that is used here
    await assert.rejects(firmada(llaves[NVDAB], { vuelve: vuelve.direccion }).then((cruda) => pide({ cruda })), /that address hasn't signed it/);
    await assert.rejects(firmada(K, { vuelve: vuelve.direccion, a: wallet(7) }).then((cruda) => pide({ cruda })), /what an address does by itself/);
    await assert.rejects(firmada(K, { vuelve: vuelve.direccion, delega: wallet(7) }).then((cruda) => pide({ cruda })), /isn't the one that is used here/);
    await assert.rejects(firmada(K, { vuelve: vuelve.direccion, cadena: 1 }).then((cruda) => pide({ cruda })), /another chain/);
    await assert.rejects(firmada(K, { vuelve: vuelve.direccion, gas: 900_000_000n }).then((cruda) => pide({ cruda })), /fee is far more/);
    await assert.rejects(pide({ cruda: "0x1234" }), /isn't a signed transaction/);
    // and money that would go somewhere else isn't sent: nobody could give it back to them
    await assert.rejects(firmada(K).then((cruda) => pide({ cruda })), /isn't the address by which/);
    await assert.rejects(firmada(K, { paga: wallet(901) }).then((cruda) => pide({ cruda })), /money would go somewhere else/);
    await assert.rejects(firmada(K, { paga: wallet(901) }).then((cruda) => pide({ cruda, vuelve: undefined })), /money would go somewhere else/);
    await assert.rejects(firmada(K, { vuelve: otra.direccion }).then((cruda) => pide({ cruda, vuelve: otra.direccion })), /money would go somewhere else/);
    const cruda = await firmada(K, { vuelve: vuelve.direccion });
    await assert.rejects(pide({ cruda, que: "gift" }), /isn't one of the things/);
    await assert.rejects(pide({ cruda, hasta: new Date(m.reloj.t + 48 * 3600_000).toISOString() }), /until when/);
    await assert.rejects(pide({ cruda, cantidad: 33 }), /a round amount/);
    assert.equal(m.falsa.retiradas.length + c.pedido.length, 0);

    c.tarda = 1e9;
    await pide({ cruda });
    await assert.rejects(pide({ cruda }), /something else going on with that loan/);
    c.tarda = 0;
    await hasta(async () => (await t.pedir({ op: "estado" })).yo.planes.at(-1).estado === "hecho");
    // the gas and the dollars went to that address, and nothing to the wallet
    assert.deepEqual(m.falsa.retiradas.map((r) => [r.asset, r.recipient]), [[BNB_ASSET, K.address.toLowerCase()], [USDC_BSC, K.address.toLowerCase()]]);
    assert.ok(a.politica.destinations.list.some((d) => d.address === K.address.toLowerCase()) && !m.falsa.retiradas.some((r) => r.recipient === w.toLowerCase()));
    // tried first, as the contract that it becomes with this very transaction; then sent, as it was signed
    const [primero] = c.pedido;
    assert.equal(primero[0], "eth_call");
    assert.deepEqual(primero[1][2], { [K.address]: { code: `0xef0100${DELEGADO.slice(2).toLowerCase()}` } });
    assert.deepEqual(c.enviadas, [cruda]);
    const e = (await t.pedir({ op: "estado" })).yo, x = e.planes.at(-1);
    assert.deepEqual([x.que, x.mercado, x.trae, x.fallo], ["open", TSLAB, "30", null]);
    assert.match(x.tx, /^0x[0-9a-f]{64}$/);
    assert.deepEqual(e.prestamos.filter((y) => y.vigilado).map((y) => y.mercado), [TSLAB]);
    assert.deepEqual(e.prestamos.filter((y) => y.usada).map((y) => y.mercado), [TSLAB]);
    // nothing of it in the log that Shield's owner reads, nor the transaction in what the page gets back
    assert.ok(!m.dicho.join().includes(K.address) && !JSON.stringify(e).includes(cruda.slice(10, 80)));
    // that way back is spoken for: the next time it is another one
    assert.notEqual((await ida(TSLAB)).direccion, vuelve.direccion);

    // closing it: nobody has to stand behind it any more
    const fin = await ida(TSLAB);
    await pide({ que: "close", cantidad: 20, gas: false, vuelve: fin.direccion, cruda: await firmada(K, { vuelve: fin.direccion, nonce: 1 }) });
    await hasta(async () => (await t.pedir({ op: "estado" })).yo.planes.at(-1).estado === "hecho");
    assert.ok((await t.pedir({ op: "estado" })).yo.prestamos.every((y) => !y.vigilado));
  } finally { m.cerrar(); }
});

test("signed for later it waits for a moment that nobody chose, and can be taken back; what the chain refuses isn't sent", async () => {
  const m = await montar();
  try {
    const llaves = llavesDe(3), { t, h } = await m.nuevo(3, 80, suyasDe(llaves)), c = nodoDe(m), K = llaves[TSLAB];
    const plan = async (x = {}, f = {}) => t.pedir({ op: "plan", que: "buy", mercado: TSLAB, cantidad: 25, gas: true, cuando: "luego", hasta: new Date(m.reloj.t + 8 * 3600_000).toISOString(), cruda: await firmada(K, f), ...x });
    const x = (await plan()).yo.planes.at(-1);
    assert.equal(x.estado, "espera");
    assert.ok(Date.parse(x.antes) > m.reloj.t + 5 * 3600_000);
    await m.gente.tic();
    assert.equal(m.falsa.retiradas.length, 0);
    const e = (await t.pedir({ op: "plan", sin: x.id })).yo;
    assert.deepEqual([e.planes.at(-1).estado, e.pagos.at(-1).estado], ["quitado", "quitado"]);
    const va = () => JSON.parse(readFileSync(join(carpetaDe(m.datos, h), "planes.json"), "utf8")).at(-1);
    // what was signed is good until its turn is used by another: once it is over, it isn't kept
    assert.equal("cruda" in va(), false);
    // it was left, and another one takes its place. The price has moved by the time its hour comes
    await plan({}, { nonce: 0, gas: 1_400_000n });
    m.reloj.t += 31 * 60_000;
    c.no = "Too little received";
    await m.gente.tic();
    // at first it may only be that the node hasn't seen the money yet
    assert.deepEqual([va().estado, c.enviadas.length, "cruda" in va()], ["espera", 0, true]);
    m.reloj.t += 2 * 60_000;
    await m.gente.tic();
    const q = (await t.pedir({ op: "estado" })).yo.planes.at(-1);
    assert.deepEqual([q.estado, q.fallo, q.paso, q.tx, c.enviadas.length], ["fallido", "Too little received", 2, null, 0]);
    assert.equal("cruda" in va(), false);
    // the money is at its address: the same is signed again at the price of now, and needs no more
    c.no = null;
    c.tarda = 1e9; // the chain is slow, and the enclave starts again halfway
    m.gente.planes.esperaMs = 20;
    await plan({ cantidad: 0, cuando: "ya" }, { gas: 1_300_000n });
    await hasta(() => c.enviadas.length > 0);
    await hasta(() => !m.gente.de(h).ocupada);
    assert.equal(va().estado, "enviando");
    const otra = new Personas({ datos: m.datos, api: m.api, keeper: m.keeper, ahora: () => m.reloj.t, pausaMs: 1 });
    otra.pedirNodo = m.gente.pedirNodo;
    c.tarda = 0;
    m.reloj.t += 10_000;
    await otra.tic();
    assert.deepEqual([va().estado, "cruda" in va()], ["hecho", false]);
    assert.ok(new Set(c.enviadas).size === 1, "the same transaction each time: it can't be done twice");
    assert.equal(m.falsa.retiradas.length, 2);
  } finally { m.cerrar(); }
});

test("an agent of before is given an address for each loan with one signature, and the loan it looks after stays as it is", async () => {
  const m = await montar();
  try {
    const { t, llave, a, h, wallet: w } = await m.nuevo(4, 30), llaves = llavesDe(4), suyas = suyasDe(llaves);
    await t.pedir({ op: "vigilar", mercado: TSLAB, si: true });
    await assert.rejects(t.pedir({ op: "ingreso", de: "usdc", para: TSLAB }), /no address of its own/);
    const antes = readFileSync(join(carpetaDe(m.datos, h), "prestamos.json"), "utf8");
    a.cambioAntes = null;
    const { tarea } = await t.pedir({ op: "separar", suyas });
    assert.equal(tarea.que, "separar");
    const v = await ctx.shieldReto.comprobar(tarea.firma, contrato);
    assert.deepEqual([...v.fallos], []);
    // nothing is written down until it is signed
    assert.equal(readFileSync(join(carpetaDe(m.datos, h), "prestamos.json"), "utf8"), antes);
    const { yo } = await m.firmar(t, tarea, llave);
    const de = (k) => yo.prestamos.find((x) => x.mercado === k).de;
    assert.equal(de(TSLAB), w);
    assert.ok(MERCADOS.every((x) => x.mercado === TSLAB || de(x.mercado) === suyas[x.mercado]));
    assert.equal(TSLAB in yo.suyas, false);
    const van = new Set(a.politica.destinations.list.map((d) => d.address));
    assert.ok(MERCADOS.every((x) => van.has(suyas[x.mercado].toLowerCase()) === (x.mercado !== TSLAB)) && van.has(w.toLowerCase()));
    assert.equal(van.size, 1 + 10 + 22);
    // and once that one is paid back, it gets its own too
    await t.pedir({ op: "vigilar", mercado: TSLAB, si: false });
    m.reloj.t += 3600_000;
    const r = await t.pedir({ op: "separar", suyas });
    if (r.tarea.firma) await m.firmar(t, r.tarea, llave);
    assert.deepEqual((await t.pedir({ op: "estado" })).yo.suyas, suyas);
    assert.equal((await t.pedir({ op: "separar", suyas })).tarea, null, "there is nothing left to sign");
  } finally { m.cerrar(); }
});
