import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHmac, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { APARATOS_MAX, Alertas, alertasDe, cifrarAviso, esServicioDeAvisos, relojDe, resumen } from "../src/alertas.mjs";
import { Defensa } from "../src/defensa.mjs";
import { servidorEnclave } from "../src/enclave.mjs";
import { cifrarPanel, descifrarPanel, nuevaClavePanel } from "../src/panel.mjs";
import { FLUJOS } from "../src/puerta.mjs";

/** A browser that has subscribed: its keys, and what it does with what arrives (RFC 8291, the other way). */
function navegador(endpoint = "https://web.push.apple.com/QExample") {
  const ec = createECDH("prime256v1");
  ec.generateKeys();
  const auth = randomBytes(16);
  const h = (k, ...d) => d.reduce((x, y) => x.update(y), createHmac("sha256", k)).digest();
  return {
    sub: { endpoint, keys: { p256dh: ec.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } },
    abrir(cuerpo) {
      const b = Buffer.from(cuerpo);
      const [sal, suya, ct] = [b.subarray(0, 16), b.subarray(21, 21 + b[20]), b.subarray(21 + b[20])];
      const uno = Buffer.from([1]);
      const prk = h(sal, h(h(auth, ec.computeSecret(suya)), "WebPush: info\0", ec.getPublicKey(), suya, uno));
      const d = createDecipheriv("aes-128-gcm", h(prk, "Content-Encoding: aes128gcm\0", uno).subarray(0, 16), h(prk, "Content-Encoding: nonce\0", uno).subarray(0, 12));
      d.setAuthTag(ct.subarray(-16));
      const claro = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
      return JSON.parse(claro.subarray(0, claro.lastIndexOf(2)).toString("utf8"));
    },
  };
}
const carpeta = () => mkdtempSync(join(tmpdir(), "shield-alertas-"));
/** The panel's page asking the enclave, encrypted as it does. */
const pide = (panel, m, t = Date.now()) => cifrarPanel({ t, ...m }, Buffer.from(hkdfSync("sha256", panel, "shield", "shield-alerts-v1", 32)), "shield-alerts-v1");
const lee = (panel, caja) => descifrarPanel(caja, Buffer.from(hkdfSync("sha256", panel, "shield", "shield-alerts-v1", 32)), "shield-alerts-reply-v1");

test("an alert is encrypted as RFC 8291's own example, byte by byte", () => {
  const b = cifrarAviso("When I grow up, I want to be a watermelon", {
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg",
  }, { prueba: { privada: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", sal: "DGv6ra1nlYgDCS1FRnbzlw" } });
  assert.equal(b.toString("base64url"), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  assert.throws(() => cifrarAviso("x", { p256dh: "AAAA", auth: "AAAA" }), /not a browser's subscription/);
});

test("alerts go only to the browsers' own services, and the door opens exactly those", () => {
  for (const u of ["https://web.push.apple.com/QA", "https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-am3p.notify.windows.com/w/?token=x"]) assert.equal(esServicioDeAvisos(u), true, u);
  for (const u of ["http://web.push.apple.com/x", "https://web.push.apple.com:8443/x", "https://a@web.push.apple.com/x", "https://web.push.apple.com.evil.example/x", "https://notify.windows.com/x", "https://a.b.notify.windows.com/x", "https://127.0.0.1/x", "file:///etc/passwd", "", null]) assert.equal(esServicioDeAvisos(u), false, String(u));
  assert.deepEqual(FLUJOS.find((f) => f.id === "push").hosts, ["web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com", "*.notify.windows.com"]);
});

test("a device is turned on, tried and turned off from the panel, and nobody without its key can", async () => {
  const datos = carpeta();
  const panel = nuevaClavePanel(join(datos, "panel.key"));
  const enviados = [];
  let responde = 201;
  const a = new Alertas({ datos, fetch: async (url, o) => { enviados.push({ url, ...o }); return new Response(null, { status: responde }); } });
  const n = navegador();
  let r = lee(panel, await a.atender(pide(panel, { op: "state", endpoint: n.sub.endpoint })));
  assert.deepEqual([r.on, r.devices], [false, []]);
  r = lee(panel, await a.atender(pide(panel, { op: "on", sub: n.sub, name: "iPhone <script>" })));
  assert.deepEqual([r.on, r.sent, r.devices.map((d) => d.name)], [true, 201, ["iPhone script"]]);
  // what left: opaque, all the same size, and signed with the key this browser was given
  const e = enviados[0];
  assert.equal(e.url, n.sub.endpoint);
  assert.equal(n.abrir(e.body).title, "Alerts are on");
  assert.ok(!Buffer.from(e.body).includes("Alerts"));
  const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(e.headers.authorization);
  assert.equal(k, r.key);
  const [cab, carga, firma] = jwt.split(".");
  const x = Buffer.from(k, "base64url");
  const clave = createPublicKey({ key: { kty: "EC", crv: "P-256", x: x.subarray(1, 33).toString("base64url"), y: x.subarray(33).toString("base64url") }, format: "jwk" });
  assert.ok(verify("sha256", Buffer.from(`${cab}.${carga}`), { key: clave, dsaEncoding: "ieee-p1363" }, Buffer.from(firma, "base64url")));
  const c = JSON.parse(Buffer.from(carga, "base64url"));
  assert.deepEqual([c.aud, c.sub], ["https://web.push.apple.com", "https://shield.h10xindex.xyz"]);
  assert.ok(c.exp * 1000 - Date.now() < 24 * 3600_000);
  assert.equal(statSync(join(datos, "alertas-clave.json")).mode & 0o777, 0o600);
  await a.atender(pide(panel, { op: "test", endpoint: n.sub.endpoint }));
  assert.equal(enviados[1].body.length, e.body.length, "every alert weighs the same");
  // turned on again from the same browser: still one device
  await a.atender(pide(panel, { op: "on", sub: n.sub, name: "iPhone" }));
  assert.equal(a.aparatos().length, 1);
  // another key, an old request, the same one twice, a service that isn't a browser's
  await assert.rejects(a.atender(pide(randomBytes(32), { op: "off", endpoint: n.sub.endpoint })), /not this panel's key/);
  await assert.rejects(a.atender(pide(panel, { op: "off", endpoint: n.sub.endpoint }, Date.now() - 6 * 60_000)), /old/);
  const una = pide(panel, { op: "state" });
  await a.atender(una);
  await assert.rejects(a.atender(una), /old/);
  await assert.rejects(a.atender(pide(panel, { op: "on", sub: { ...n.sub, endpoint: "https://evil.example/x" } })), /does not know/);
  await assert.rejects(a.atender(pide(panel, { op: "on", sub: { ...n.sub, keys: { ...n.sub.keys, p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString("base64url") } } })), /not a browser's subscription/);
  // the browser took the permission back: its service says so, and it is not tried again
  responde = 410;
  assert.equal(await a.avisar({ titulo: "x", texto: "y" }, { esperaMs: 0 }), false);
  assert.equal(a.aparatos().length, 0);
  responde = 201;
  for (let i = 0; i < APARATOS_MAX; i++) await a.atender(pide(panel, { op: "on", sub: navegador(`https://fcm.googleapis.com/fcm/send/${i}`).sub }));
  await assert.rejects(a.atender(pide(panel, { op: "on", sub: navegador("https://fcm.googleapis.com/fcm/send/z").sub })), /at most 8 devices/);
  await a.atender(pide(panel, { op: "off", endpoint: "https://fcm.googleapis.com/fcm/send/3" }));
  assert.equal(a.aparatos().length, 7);
  assert.equal(a.quitar(), 7);
  assert.equal(a.aparatos().length, 0);
});

test("the enclave takes the panel's request over HTTP, and answers nothing in the clear", async () => {
  const datos = carpeta();
  const panel = nuevaClavePanel(join(datos, "panel.key"));
  const alertas = new Alertas({ datos, fetch: async () => new Response(null, { status: 201 }) });
  const srv = servidorEnclave({ dstack: null, datos, web: datos, canal: null, atender: null, alertas });
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  const url = `http://127.0.0.1:${srv.address().port}/alerts`;
  try {
    const manda = (b) => fetch(url, { method: "POST", body: JSON.stringify(b) });
    const r = await manda(pide(panel, { op: "on", sub: navegador().sub, name: "MacBook" }));
    const texto = await r.text();
    assert.equal(r.status, 200);
    assert.ok(!texto.includes("MacBook"));
    assert.deepEqual(lee(panel, JSON.parse(texto)).devices.map((d) => d.name), ["MacBook"]);
    assert.equal((await manda({ v: 1, iv: "x", ct: "y" })).status, 400);
    let ultimo;
    for (let i = 0; i < 30; i++) ultimo = (await manda({})).status;
    assert.equal(ultimo, 429);
  } finally {
    srv.close();
  }
});

const M = "0xaa";
const P = "0xBB";
const prestamo = (mas = {}) => ({ mercado: M, prestatario: P, simbolo: "NVDAB", estado: "armado", reserva: [1, 2, 3].map(() => ({ estado: "armado" })), ...mas });
const rescate = (mas = {}) => ({ tx_rescate: `0x${"1".repeat(64)}`, que: "rescue", pagado: "2.12", repagado: "2.12", moneda: "USDC", deuda_antes: "24.3877", deuda_despues: "22.2699", ...mas });
const MIN = 60_000;

test("what deserves an alert: a rescue once, what lasts when it starts, and never what was old news", () => {
  let visto = null;
  let ahora = Date.parse("2026-12-26T03:00:00Z");
  const e = { leido: new Date(ahora).toISOString(), error: null, plan: { moneda: "USDC" }, ultima: rescate() };
  const pasa = (mas = {}) => {
    const r = alertasDe({ prestamos: [prestamo(mas.prestamo)], estado: { "0xaa:0xbb": e }, saldos: { disponible: { usdc: "15" } }, vivo: true, ahora, visto, ...mas });
    visto = JSON.parse(JSON.stringify(r.visto));
    return r.mensajes.map((m) => m.titulo);
  };
  assert.deepEqual(pasa(), [], "the rescue of before the alerts were on");
  e.ultima = rescate({ tx_rescate: `0x${"2".repeat(64)}` });
  const r = alertasDe({ prestamos: [prestamo()], estado: { "0xaa:0xbb": e }, saldos: { disponible: { usdc: "15" } }, vivo: true, ahora, visto });
  assert.deepEqual([r.mensajes[0].titulo, r.mensajes[0].texto], ["Shield paid 2.12 USDC", "Your NVDAB loan crossed its line and is safe again. Its debt went from 24.39 to 22.27 USDC. No shares sold."]);
  assert.deepEqual(pasa(), ["Shield paid 2.12 USDC"]);
  assert.deepEqual(pasa(), [], "said once");
  e.ultima = rescate({ tx_rescate: `0x${"3".repeat(64)}`, que: "guest", repagado: "1" });
  assert.deepEqual(pasa(), ["A guest launched a rescue"]);
  // blind: a failed read is nothing, five minutes without one is
  e.error = "it did not come back";
  ahora += 2 * MIN;
  assert.deepEqual(pasa(), []);
  ahora += 4 * MIN;
  assert.deepEqual(pasa(), ["Shield can't see your loan"]);
  ahora += 60 * MIN;
  assert.deepEqual(pasa(), []);
  e.error = null;
  e.leido = new Date(ahora).toISOString();
  assert.deepEqual(pasa(), ["Shield sees your loan again"]);
  // what needs the owner
  assert.deepEqual(pasa({ prestamo: { reserva: [{ estado: "armado" }] } }), ["One sealed address left"]);
  assert.deepEqual(pasa({ prestamo: { reserva: [{ estado: "armado" }] } }), []);
  ahora += 4 * 24 * 60 * MIN;
  e.leido = new Date(ahora).toISOString();
  assert.deepEqual(pasa({ prestamo: { reserva: [{ estado: "armado" }] } }), ["One sealed address left"], "said again while it lasts");
  assert.deepEqual(pasa({ saldos: { disponible: { usdc: "0.4" } } }), ["Your reserve is running low"]);
  assert.deepEqual(pasa({ gas: { rescates: 1 } }), ["The keeper is running out of gas"]);
  assert.deepEqual(pasa({ credencial: { caduca: new Date(ahora + 3 * 24 * 60 * MIN).toISOString() } }), ["The agent's key is about to expire"]);
  Object.assign(e, { error: "no", fallos: 2 });
  assert.deepEqual(pasa(), ["A rescue hasn't gone through"]);
  assert.deepEqual(pasa({ vivo: false }), []);
  assert.ok(!JSON.stringify(visto).includes("undefined"));
});

test("the defense tells the devices beside its passes, keeps what nobody took, and forgets when nobody is on", async () => {
  const datos = carpeta();
  nuevaClavePanel(join(datos, "panel.key"));
  const { writeFileSync } = await import("node:fs");
  const pon = (n, v) => writeFileSync(join(datos, n), JSON.stringify(v));
  let responde = 201;
  const llega = [];
  const n = navegador();
  const alertas = new Alertas({ datos, fetch: async (u, o) => { if (responde === 201) llega.push(n.abrir(o.body).title); return new Response(null, { status: responde }); } });
  alertas.insistir = ((f) => (a, m) => f.call(alertas, a, m, 0))(alertas.insistir);
  const d = new Defensa({ agente: { decir: () => {}, credencial: () => ({}) }, keeper: null, datos, alertas });
  pon("prestamos.json", [prestamo()]);
  pon("modo", "real");
  const estado = (u) => pon("defensa-estado.json", { "0xaa:0xbb": { leido: new Date().toISOString(), plan: { moneda: "USDC" }, ultima: u } });
  estado(rescate());
  await d.alertar();
  assert.equal(existsSync(join(datos, "alertas-dichas.json")), false, "nobody is on: nothing is even counted");
  pon("alertas.json", [{ id: "a", ...n.sub, ...n.sub.keys, nombre: "x", desde: "2026-12-25" }]);
  await d.alertar();
  assert.deepEqual(llega, []);
  estado(rescate({ tx_rescate: `0x${"2".repeat(64)}` }));
  responde = 503;
  await d.alertar();
  assert.deepEqual(llega, []);
  assert.equal(JSON.parse(readFileSync(join(datos, "alertas-dichas.json"), "utf8")).pendientes.length, 1);
  responde = 201;
  await d.alertar();
  await d.alertar();
  assert.deepEqual(llega, ["Shield paid 2.12 USDC"]);
  alertas.quitar();
  await d.alertar();
  assert.equal(existsSync(join(datos, "alertas-dichas.json")), false);
});

test("a device can ask for the morning alert: a day with a rescue and a quiet one look the same from outside", async () => {
  const datos = carpeta();
  const panel = nuevaClavePanel(join(datos, "panel.key"));
  const { writeFileSync } = await import("node:fs");
  const pon = (n, v) => writeFileSync(join(datos, n), typeof v === "string" ? v : JSON.stringify(v));
  let ahora = Date.parse("2026-12-26T10:30:00Z"); // half past eleven in Madrid
  const n = navegador();
  const llega = [];
  const alertas = new Alertas({ datos, ahora: () => ahora, fetch: async (u, o) => { llega.push({ t: new Date(ahora).toISOString().slice(5, 16), largo: o.body.length, urgencia: o.headers.urgency, ...n.abrir(o.body) }); return new Response(null, { status: 201 }); } });
  const d = new Defensa({ agente: { decir: () => {}, credencial: () => ({}) }, keeper: null, datos, alertas, ahora: () => ahora });
  pon("prestamos.json", [prestamo()]);
  pon("modo", "real");
  let ultima = null;
  const pasa = async (minutos = 1, mas = {}) => {
    for (let i = 0; i < minutos; i += 30) {
      pon("defensa-estado.json", { "0xaa:0xbb": { leido: new Date(ahora).toISOString(), plan: { moneda: "USDC", disparo: 60, ltv: 47.8, ltv_previsto: 53.1 }, ultima, ...mas } });
      await d.alertar();
      ahora += 30 * MIN;
    }
  };
  const pide1 = (m) => alertas.atender(pide(panel, m, ahora)).then((c) => lee(panel, c));
  assert.equal((await pide1({ op: "on", sub: n.sub, name: "iPhone", zone: "Europe/Madrid" })).mode, "now");
  assert.equal((await pide1({ op: "mode", endpoint: n.sub.endpoint, mode: "daily", zone: "Europe/Madrid" })).mode, "daily");
  await assert.rejects(pide1({ op: "mode", endpoint: "https://web.push.apple.com/other", mode: "daily" }), /not on/);
  llega.length = 0;
  await pasa(30);
  // a rescue at noon: nothing is said then
  ultima = rescate({ tx_rescate: `0x${"5".repeat(64)}` });
  await pasa(60 * 24);
  assert.equal(llega.length, 1);
  assert.deepEqual([llega[0].t, llega[0].title, llega[0].tag], ["12-27T08:00", "Shield paid 2.12 USDC", "morning"], "nine in Madrid, the day after");
  assert.match(llega[0].body, /24\.39 to 22\.27 USDC.*NVDAB is 6\.9 points from its line/);
  // and the next day, without any
  await pasa(60 * 24);
  assert.equal(llega.length, 2);
  assert.deepEqual([llega[1].t, llega[1].title, llega[1].body], ["12-28T08:00", "A quiet night", "NVDAB is 6.9 points from its line."]);
  assert.deepEqual([llega[1].largo, llega[1].urgencia], [llega[0].largo, llega[0].urgencia]);
  // what needs the owner does not wait: there is nothing on BNB Chain to match it with
  await pasa(30, { fallos: 2, error: "no" });
  assert.equal(llega.at(-1).title, "A rescue hasn't gone through");
  assert.deepEqual(relojDe("America/New_York", Date.parse("2026-12-27T04:59:00Z")), { dia: "2026-12-26", hora: 23 });
  assert.equal(resumen({ prestamos: [], estado: {}, pagos: [{ t: 5, titulo: "a", texto: "b" }, { t: 6, titulo: "c", texto: "d" }], desde: 5 }).titulo, "Shield paid 2 times");
});
