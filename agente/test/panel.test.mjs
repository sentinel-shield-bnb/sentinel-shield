import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AAD_AUDITOR, AAD_PANEL, cifrarPanel, datosAuditor, datosPanel, descifrarPanel, enlaceAuditor, enlacePanel, leerAuditor, leerClavePanel, nuevaClavePanel, nuevoAuditor, politicaParaAuditor, quitarAuditor, rangoReserva } from "../src/panel.mjs";

const PRESTAMO = { simbolo: "NVDAB/USDC", mercado: "0x" + "0f".repeat(32), prestatario: "0x" + "Fc".repeat(20), estado: "armado", vault: "0x" + "5b".repeat(20), caida: 10, reserva: [{ estado: "armado" }], gastados: [{ vault: "0x" + "3a".repeat(20), cuando: "2026-12-19T09:37:00Z", tx: "0x" + "aa".repeat(32) }], adelanto: { activo: true } };
const ESTADO = { [`${PRESTAMO.mercado}:${PRESTAMO.prestatario.toLowerCase()}`]: { revisado: "2026-12-19T20:00:00Z", plan: { ltv: 37.8, ltv_previsto: 42, disparo: 44, objetivo: 42, lltv: 75, decision: "vigilar" }, adelanto: { vault: PRESTAMO.vault, cuando: "2026-12-20T08:00:00Z" } } };

test("panel: the key lives in a private file, and the link carries it after the #", () => {
  const dir = mkdtempSync(join(tmpdir(), "shield-panel-"));
  const ruta = join(dir, "panel.key");
  assert.equal(leerClavePanel(ruta), null);
  const k = nuevaClavePanel(ruta);
  assert.equal(k.length, 32);
  assert.equal(statSync(ruta).mode & 0o777, 0o600);
  assert.deepEqual(leerClavePanel(ruta), k);
  const enlace = enlacePanel(k);
  assert.match(enlace, /^https:\/\/shield\.h10xindex\.xyz\/panel\.html#k=[A-Za-z0-9_-]{43}$/);
  assert.notDeepEqual(nuevaClavePanel(ruta), k, "«panel new» makes another key");
  writeFileSync(ruta, "short\n");
  assert.throws(() => leerClavePanel(ruta), /32-byte key/);
});

test("panel: encrypted for the browser (WebCrypto AES-GCM with the same additional data), and tampering is caught", async () => {
  const k = Buffer.alloc(32, 7);
  const caja = cifrarPanel({ hola: "mundo", n: 1 }, k);
  assert.deepEqual(Object.keys(caja), ["v", "alg", "iv", "ct"]);
  assert.ok(!JSON.stringify(caja).includes("mundo"));
  assert.deepEqual(descifrarPanel(caja, k), { hola: "mundo", n: 1 });
  // what panel.js does in the phone's browser
  const b = (s) => Buffer.from(s, "base64url");
  const clave = await crypto.subtle.importKey("raw", k, "AES-GCM", false, ["decrypt"]);
  const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b(caja.iv), additionalData: new TextEncoder().encode(AAD_PANEL) }, clave, b(caja.ct));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(claro)), { hola: "mundo", n: 1 });
  // another key, or a changed byte, opens nothing
  assert.throws(() => descifrarPanel(caja, Buffer.alloc(32, 8)));
  const ct = b(caja.ct);
  ct[0] ^= 1;
  assert.throws(() => descifrarPanel({ ...caja, ct: ct.toString("base64url") }, k));
  assert.notEqual(cifrarPanel({ a: 1 }, k).iv, cifrarPanel({ a: 1 }, k).iv, "a fresh IV every time");
});

test("panel: what it shows, and the warnings worked out for the owner", () => {
  const ahora = Date.parse("2026-12-19T20:00:30Z");
  const d = datosPanel({ version: "0.12.0", modo: "simulacion", ahora, prestamos: [PRESTAMO], estado: ESTADO, saldos: { disponible: { usdt: "0.49", usdc: "3.30" } }, gas: { rescates: 3, saldo_bnb: "0.0002", keeper: "0x" + "7b".repeat(20), siguiente: null }, credencial: { tipo: "key", huella: "PeL3viS1dBXS0_aS", caduca: "2026-12-30T00:00:00Z" } });
  assert.equal(d.modo, "simulation");
  const [x] = d.prestamos;
  assert.equal(x.reserva, 1);
  assert.equal(x.gastados.length, 1);
  assert.equal(x.plan.ltv_previsto, 42);
  assert.deepEqual(x.adelanto, { cuando: "2026-12-20T08:00:00Z", pagado: null, nota: null, simulado: false });
  const textos = d.avisos.map((a) => a.texto).join("\n");
  assert.match(textos, /Simulation mode/);
  assert.match(textos, /gas for about 3 rescues/);
  assert.match(textos, /key expires in 10 days \(2026-12-30\)/);
  // no reserve left, a failed pass, a loan awaiting its signature
  const sin = datosPanel({ version: "0.12.0", modo: "real", ahora, prestamos: [{ ...PRESTAMO, reserva: [], estado: "armado" }, { ...PRESTAMO, prestatario: "0x" + "11".repeat(20), estado: "pendiente" }], estado: { [`${PRESTAMO.mercado}:${PRESTAMO.prestatario.toLowerCase()}`]: { error: "RPC down" } } });
  const t2 = sin.avisos.map((a) => a.texto).join("\n");
  assert.match(t2, /no sealed vault left in reserve/);
  assert.match(t2, /last pass failed: RPC down/);
  assert.match(t2, /awaiting the owner's signature/);
  assert.ok(!/Simulation/.test(t2));
});

export { PRESTAMO, ESTADO };

test("auditor: its own key file, a link with #a=, an expiry, and removal", () => {
  const dir = mkdtempSync(join(tmpdir(), "shield-auditor-"));
  const ruta = join(dir, "auditor.json");
  assert.equal(leerAuditor(ruta), null);
  const ahora = Date.parse("2026-12-20T10:00:00Z");
  const a = nuevoAuditor(ruta, { dias: 14, etiqueta: "Fund X compliance", ahora });
  assert.equal(statSync(ruta).mode & 0o777, 0o600);
  assert.equal(a.caduca, "2027-01-03T10:00:00.000Z");
  const leido = leerAuditor(ruta);
  assert.ok(leido.clave.equals(a.clave));
  assert.equal(leido.etiqueta, "Fund X compliance");
  assert.match(enlaceAuditor(a.clave), /^https:\/\/shield\.h10xindex\.xyz\/panel\.html#a=[A-Za-z0-9_-]{43}$/);
  assert.throws(() => nuevoAuditor(ruta, { dias: 0 }), /1 to 366 days/);
  assert.equal(quitarAuditor(ruta), true);
  assert.equal(quitarAuditor(ruta), false);
});

test("auditor's view: rescues, limits and a reserve range; never the rules, the forecast, the exact reserve or unspent vaults", () => {
  const gastado = { vault: "0x" + "3a".repeat(20), cuando: "2026-12-19T09:37:00Z", tx: "0x" + "aa".repeat(32), caida: 10, disparo: 31, objetivo: 34, ultima: { cuando: "2026-12-19T09:37:00Z", tx_rescate: "0x" + "aa".repeat(32), repagado: "1.55", moneda: "USDC", deuda_antes: "16.94", deuda_despues: "15.39", vault: "0x" + "3a".repeat(20) } };
  const prestamo = { ...PRESTAMO, gastados: [gastado], reserva: [{ estado: "armado", vault: "0x" + "77".repeat(20) }, { estado: "armado", vault: "0x" + "78".repeat(20) }] };
  const politica = { revision: 7, status: "active", usage: { budget: { daily: { spent_usd: "0", limit_usd: "50" } } }, policy: {
    actions: ["withdraw"], confidential: true, assets: [], budget: { daily_usd: "50" }, max_actions_per_hour: 4, timelock_ms: 0, owner_approval: false, frozen: false,
    destinations: { mode: "allowlist", list: [{ action: "withdraw", chain: "bsc", address: PRESTAMO.vault }, { action: "withdraw", chain: "bsc", address: "0x" + "77".repeat(20) }] } } };
  const d = datosAuditor({ version: "0.13.0", modo: "real", ahora: Date.parse("2026-12-20T10:00:00Z"), prestamos: [prestamo], estado: ESTADO,
    saldos: { consultado: "2026-12-20T09:59:00Z", disponible: { usdt: "0.49", usdc: "3.37" } }, politica, credencial: { tipo: "key", huella: "PeL3viS1dBXS0_aSS35V", caduca: "2027-03-19T13:18:13Z", privateJwk: { d: "NO" } },
    acceso: { etiqueta: "Fund X", creado: "2026-12-20T09:00:00Z", caduca: "2027-01-19T09:00:00Z" } });
  assert.equal(d.tipo, "auditor");
  assert.equal(d.prestamos[0].estado, "armado");
  assert.equal(d.prestamos[0].vaults_sellados, 3, "the current vault and two in reserve, counted");
  assert.deepEqual(d.prestamos[0].rescates[0], { cuando: "2026-12-19T09:37:00Z", vault: gastado.vault, tx: gastado.ultima.tx_rescate, repagado: "1.55", moneda: "USDC", deuda_antes: "16.94", deuda_despues: "15.39", adelantado: false });
  assert.deepEqual(d.reserva.rango_usd, { desde: 0, hasta: 10 });
  assert.equal(d.reserva.cubre_rescates, 2, "3.86 USD covers two rescues of 1.55");
  assert.equal(d.politica.destinos, 2);
  assert.ok(d.politica.lineas.some((l) => l.includes("2 addresses, every one signed by the owner's passkey (withheld here)")));
  const texto = JSON.stringify(d);
  for (const secreto of [PRESTAMO.vault, "0x" + "77".repeat(20), "0x" + "78".repeat(20), '"disparo"', '"objetivo"', '"caida"', "ltv_previsto", "3.37", "0.49", '"NO"']) {
    assert.ok(!texto.includes(secreto), `the auditor never sees ${secreto}`);
  }
  assert.equal(d.credencial.huella, "PeL3viS1dBXS0_aSS35V");
  assert.deepEqual(rangoReserva(1500), { desde: 1000, hasta: 10000 });
  assert.deepEqual(rangoReserva(2e6), { desde: 1000000, hasta: null });
  assert.equal(politicaParaAuditor(null), null);
});

test("auditor's view: its own key and label; a panel key cannot open it", () => {
  const k = Buffer.alloc(32, 7);
  const caja = cifrarPanel({ tipo: "auditor" }, k, AAD_AUDITOR);
  assert.deepEqual(descifrarPanel(caja, k, AAD_AUDITOR), { tipo: "auditor" });
  assert.throws(() => descifrarPanel(caja, k), "under the panel's label it does not open");
  assert.notEqual(AAD_AUDITOR, AAD_PANEL);
});
