// Alerts on the owner's own devices: iPhone, Android or computer. They are the browser's own (Web Push),
// so there is no app to install and no account. Each one is encrypted here for one device (RFC 8291) and
// leaves by the door like everything else: Apple, Google, Mozilla or Microsoft carry it without being able
// to read it, and without seeing where it comes from. What they do see is that something arrived, and when.
//
// That «when» can be too much: a rescue is public once it happens, and an alert a few seconds later tells
// Apple or Google whose loan it was. So each device chooses: told at once, or every morning at nine,
// whatever happened, and then a day with a rescue and a quiet one look the same from outside. What needs
// the owner comes at once in both: there is nothing on BNB Chain to match it with.
//
// A device is added from the owner's panel. Its request travels to the enclave encrypted with a key that
// comes from the panel's (the one in the owner's link), so whoever can turn alerts on already sees more.
import { createCipheriv, createDecipheriv, createECDH, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ORIGEN } from "./config.mjs";
import { cifrarPanel, descifrarPanel, leerClavePanel } from "./panel.mjs";

const AAD_PIDE = "shield-alerts-v1";
const AAD_RESPONDE = "shield-alerts-reply-v1";
export const APARATOS_MAX = 8;
/** A request older than this is not taken, and one already seen isn't either. */
const RECIENTE_MS = 5 * 60_000;
const DIA = 24 * 3600_000;
/** Everything weighs the same on the wire, whatever it says. */
const RELLENO = 700;
/** The hour of the morning alert, by the device's own clock. */
const HORA = 9;

/** The day and the hour somewhere: {dia: "2026-12-26", hora: 9}. */
export function relojDe(zona, ahora) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zona, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" }).formatToParts(ahora).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) };
}
function zonaBuena(z) {
  try {
    relojDe(String(z), 0);
    return String(z);
  } catch {
    return "UTC";
  }
}

/** Where a browser's alerts come from. The door opens these and no other (puerta/flujos.json). */
export function esServicioDeAvisos(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return u.protocol === "https:" && !u.port && !u.username && !u.password && String(url).length <= 1024 &&
    (["web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com"].includes(u.hostname) || /^[a-z0-9-]{1,40}\.notify\.windows\.com$/.test(u.hostname));
}

const b64 = (b) => Buffer.from(b).toString("base64url");
const de64 = (t) => Buffer.from(String(t), "base64url");
const hmac = (k, ...d) => {
  const h = createHmac("sha256", k);
  for (const x of d) h.update(x);
  return h.digest();
};
const leer = (r, def) => (existsSync(r) ? JSON.parse(readFileSync(r, "utf8")) : def);
function guardar(r, v) {
  writeFileSync(`${r}.tmp`, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600 });
  chmodSync(`${r}.tmp`, 0o600);
  renameSync(`${r}.tmp`, r);
}

/** One message, encrypted for one device (RFC 8291, aes128gcm). `prueba` fixes what is random. */
export function cifrarAviso(texto, { p256dh, auth }, { relleno = 0, prueba = null } = {}) {
  const suya = de64(p256dh);
  const secreto = de64(auth);
  if (suya.length !== 65 || suya[0] !== 4 || secreto.length !== 16) throw new Error("that is not a browser's subscription");
  const ec = createECDH("prime256v1");
  if (prueba) ec.setPrivateKey(de64(prueba.privada));
  else ec.generateKeys();
  const mia = ec.getPublicKey();
  const uno = Buffer.from([1]);
  const ikm = hmac(hmac(secreto, ec.computeSecret(suya)), "WebPush: info\0", suya, mia, uno);
  const sal = prueba ? de64(prueba.sal) : randomBytes(16);
  const prk = hmac(sal, ikm);
  const clave = hmac(prk, "Content-Encoding: aes128gcm\0", uno).subarray(0, 16);
  const nonce = hmac(prk, "Content-Encoding: nonce\0", uno).subarray(0, 12);
  const claro = Buffer.from(texto, "utf8");
  const c = createCipheriv("aes-128-gcm", clave, nonce);
  const ct = Buffer.concat([c.update(claro), c.update(Buffer.from([2])), c.update(Buffer.alloc(Math.max(0, relleno - claro.length))), c.final(), c.getAuthTag()]);
  const largo = Buffer.alloc(4);
  largo.writeUInt32BE(4096);
  return Buffer.concat([sal, largo, Buffer.from([mia.length]), mia, ct]);
}

/** The key these alerts are signed with (RFC 8292): made here, and a browser only takes alerts of its own. */
function claveVapid(datos) {
  const ruta = join(datos, "alertas-clave.json");
  if (!existsSync(ruta)) guardar(ruta, generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ format: "jwk" }));
  const jwk = leer(ruta);
  return { privada: createPrivateKey({ key: jwk, format: "jwk" }), publica: b64(Buffer.concat([Buffer.from([4]), de64(jwk.x), de64(jwk.y)])) };
}

function firmaVapid(v, destino, ahora) {
  const parte = (o) => b64(JSON.stringify(o));
  const t = `${parte({ typ: "JWT", alg: "ES256" })}.${parte({ aud: new URL(destino).origin, exp: Math.floor(ahora / 1000) + 12 * 3600, sub: ORIGEN })}`;
  return `vapid t=${t}.${b64(sign("sha256", Buffer.from(t), { key: v.privada, dsaEncoding: "ieee-p1363" }))}, k=${v.publica}`;
}

/** Whether a public key is a point of the curve, before it is kept. */
function esPunto(p256dh) {
  try {
    const b = de64(p256dh);
    createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64(b.subarray(1, 33)), y: b64(b.subarray(33)) }, format: "jwk" });
    return b.length === 65 && b[0] === 4;
  } catch {
    return false;
  }
}

export class Alertas {
  constructor({ datos, fetch: pedir = (...a) => fetch(...a), ahora = Date.now, decir = () => {} }) {
    Object.assign(this, { datos, pedir, ahora, decir, vistas: new Map() });
  }

  ruta(n) {
    return join(this.datos, n);
  }

  /** The devices that are on. Those a push service has given up for lost are left out. */
  aparatos() {
    const bajas = new Set(leer(this.ruta("alertas-bajas.json"), []));
    return leer(this.ruta("alertas.json"), []).filter((a) => !bajas.has(a.id));
  }

  quitar(id = null) {
    const antes = this.aparatos();
    guardar(this.ruta("alertas.json"), id ? antes.filter((a) => a.id !== id) : []);
    return antes.length - (id ? this.aparatos().length : 0);
  }

  /** Sends one alert to a device: the HTTP status, or null if it never got there. */
  async mandar(a, { titulo, texto, etiqueta = "shield", urgente = true, vidaMs = DIA }) {
    const aviso = JSON.stringify({ v: 1, title: titulo, body: texto, tag: etiqueta, at: this.ahora() });
    try {
      const r = await this.pedir(a.endpoint, {
        method: "POST",
        headers: { "content-type": "application/octet-stream", "content-encoding": "aes128gcm", ttl: String(Math.round(vidaMs / 1000)), urgency: urgente ? "high" : "normal", authorization: firmaVapid(claveVapid(this.datos), a.endpoint, this.ahora()) },
        body: cifrarAviso(aviso, a, { relleno: RELLENO }),
        signal: AbortSignal.timeout(45_000),
      });
      await r.arrayBuffer().catch(() => null);
      if (r.status === 404 || r.status === 410) {
        // the browser took the permission back, or the app was deleted: nobody is there
        guardar(this.ruta("alertas-bajas.json"), [...leer(this.ruta("alertas-bajas.json"), []), a.id].slice(-50));
      }
      return r.status;
    } catch {
      return null;
    }
  }

  /** One alert to one device, tried up to three times. Never throws. */
  async insistir(a, m, esperaMs = 4000) {
    for (let i = 0; i < 3; i++) {
      const s = await this.mandar(a, m);
      if (s !== null && s < 500 && s !== 429) return s < 300;
      await new Promise((ok) => setTimeout(ok, esperaMs * (i + 1)));
    }
    return false;
  }

  /**
   * The same alert to every device, or, if it tells of something public (`publico`), to those that want it
   * at once. Returns false if there were devices for it and none took it.
   */
  async avisar(m, { esperaMs } = {}) {
    const son = this.aparatos().filter((a) => !(m.publico && a.modo === "daily"));
    const n = (await Promise.all(son.map((a) => this.insistir(a, m, esperaMs)))).filter(Boolean).length;
    if (son.length) this.decir(`Alert «${m.titulo}»: ${n} of ${son.length} device${son.length === 1 ? "" : "s"}.`);
    return n > 0 || !son.length;
  }

  /** The morning alert, for the devices that chose it and have not had today's. `componer(desde)` writes it. */
  async cadaManana(componer, { esperaMs } = {}) {
    const ruta = this.ruta("alertas-mananas.json");
    const t = this.ahora();
    for (const a of this.aparatos()) {
      if (a.modo !== "daily") continue;
      const { dia, hora } = relojDe(a.zona ?? "UTC", t);
      const ultimas = leer(ruta, {});
      const u = ultimas[a.id];
      if (hora < HORA || u?.dia === dia) continue;
      // written first: at most one a day, even if this one does not arrive
      guardar(ruta, { ...ultimas, [a.id]: { dia, t } });
      await this.insistir(a, { ...componer(u?.t ?? t - DIA), etiqueta: "morning", urgente: false }, esperaMs);
    }
  }

  /**
   * What the owner's panel asks, encrypted both ways: {op: "state" | "on" | "mode" | "test" | "off"}. Phala's
   * gateway, which ends the TLS, sees neither the question nor the answer.
   */
  async atender(caja) {
    const panel = leerClavePanel(this.ruta("panel.key"));
    if (!panel) throw new Error("there is no panel yet");
    const clave = Buffer.from(hkdfSync("sha256", panel, "shield", AAD_PIDE, 32));
    let m;
    try {
      m = descifrarPanel(caja, clave, AAD_PIDE);
    } catch {
      throw new Error("that is not this panel's key");
    }
    const t = this.ahora();
    for (const [k, v] of this.vistas) if (t - v > 2 * RECIENTE_MS) this.vistas.delete(k);
    if (!(Math.abs(t - m.t) < RECIENTE_MS) || this.vistas.has(caja.iv)) throw new Error("that request is old: try again");
    this.vistas.set(caja.iv, t);
    let estado = null;
    const mio = (e) => this.aparatos().find((a) => a.endpoint === e);
    if (m.op === "on") {
      const { endpoint, keys } = m.sub ?? {};
      if (!esServicioDeAvisos(endpoint)) throw new Error("this browser's alerts come from a service Shield does not know");
      if (!esPunto(keys?.p256dh) || de64(keys?.auth).length !== 16) throw new Error("that is not a browser's subscription");
      const otros = this.aparatos().filter((a) => a.endpoint !== endpoint);
      if (otros.length >= APARATOS_MAX) throw new Error(`at most ${APARATOS_MAX} devices: turn one off first`);
      const a = { id: b64(randomBytes(9)), endpoint, p256dh: keys.p256dh, auth: keys.auth, nombre: String(m.name ?? "").replace(/[^\p{L}\p{N} .,()'-]/gu, "").slice(0, 40) || "A device", desde: new Date(t).toISOString(), modo: "now", zona: zonaBuena(m.zone) };
      guardar(this.ruta("alertas.json"), [...otros, a]);
      estado = await this.mandar(a, { titulo: "Alerts are on", texto: "Shield will tell you here when it pays, and when something needs you.", etiqueta: "test" });
    } else if (m.op === "mode") {
      const a = mio(m.endpoint);
      if (!a) throw new Error("this device is not on");
      if (!["now", "daily"].includes(m.mode)) throw new Error("unknown request");
      guardar(this.ruta("alertas.json"), this.aparatos().map((x) => (x.id === a.id ? { ...x, modo: m.mode, zona: zonaBuena(m.zone) } : x)));
      // the first one is tomorrow's, unless it isn't nine yet
      const { dia, hora } = relojDe(zonaBuena(m.zone), t);
      if (m.mode === "daily" && hora >= HORA) guardar(this.ruta("alertas-mananas.json"), { ...leer(this.ruta("alertas-mananas.json"), {}), [a.id]: { dia, t } });
    } else if (m.op === "test") {
      const a = mio(m.endpoint);
      if (!a) throw new Error("this device is not on");
      estado = await this.mandar(a, { titulo: "This is a test", texto: "Sent from inside the enclave, through the Nym mixnet, and encrypted for this device.", etiqueta: "test" });
    } else if (m.op === "off") {
      const a = mio(m.endpoint);
      if (a) this.quitar(a.id);
    } else if (m.op !== "state") throw new Error("unknown request");
    const este = mio(m.op === "on" ? m.sub.endpoint : m.endpoint);
    return cifrarPanel({
      key: claveVapid(this.datos).publica, on: Boolean(este), mode: este?.modo ?? null,
      devices: this.aparatos().map((a) => ({ name: a.nombre, since: a.desde.slice(0, 10) })), sent: estado,
    }, clave, AAD_RESPONDE);
  }
}

// --- what deserves an alert ------------------------------------------------------------------------------

const CIEGO_MS = 5 * 60_000;
const REPITE_MS = 3 * DIA;
const n2 = (x) => Number(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** A few decimals, cut and not rounded: "0.00351" is "0.0035". */
const corto4 = (x) => String(x).replace(/^(\d+\.\d*?[1-9]\d?)\d*$|^(\d+)(?:\.0+)?$/, (_, a, b) => a ?? b);
const rato = (ms) => (ms < 90 * 60_000 ? `${Math.max(1, Math.round(ms / 60_000))} minutes` : `${Math.round(ms / 3600_000)} hours`);

/**
 * The alerts due after a pass, and what has been said already: {mensajes, visto}. `visto` null is the first
 * time: what happened before the alerts were on is not news.
 */
export function alertasDe({ prestamos, estado, saldos = null, gas = null, credencial = null, vivo, ahora, visto = null }) {
  const primera = visto === null;
  const v = { rescates: [], abiertas: {}, ...structuredClone(visto) };
  const mensajes = [];
  const decir = (titulo, texto, etiqueta, mas = {}) => mensajes.push({ titulo, texto, etiqueta, ...mas });
  /** Something that lasts: said when it starts, and again every three days while it goes on. */
  const dura = (clave, pasa, titulo, texto, alAcabar = null) => {
    const a = v.abiertas[clave];
    if (!pasa) {
      if (a?.dicho && alAcabar) decir(...alAcabar(ahora - a.desde), clave);
      delete v.abiertas[clave];
      return;
    }
    const x = (v.abiertas[clave] ??= { desde: ahora, dicho: 0 });
    if (primera || ahora - x.dicho < REPITE_MS) return;
    x.dicho = ahora;
    decir(titulo, texto, clave);
  };
  for (const x of prestamos) {
    const e = estado[`${x.mercado}:${x.prestatario.toLowerCase()}`] ?? {};
    const u = e.ultima;
    if (u?.tx_rescate && !v.rescates.includes(u.tx_rescate)) {
      v.rescates.push(u.tx_rescate);
      const deuda = `Its debt went from ${n2(u.deuda_antes)} to ${n2(u.deuda_despues)} ${u.moneda}.`;
      if (!primera && u.que === "rescue") decir(`Shield paid ${n2(u.repagado)} ${u.moneda}`, `Your ${x.simbolo} loan crossed its line and is safe again. ${deuda}${u.venta ? ` It sold ${corto4(u.venta.vendido)} of your ZEC for it.` : ""} No shares sold.`, u.tx_rescate.slice(0, 20), { publico: true });
      else if (!primera && u.que === "guest") decir("A guest launched a rescue", `${n2(u.repagado)} ${u.moneda} of your ${x.simbolo} loan paid back. ${deuda}`, u.tx_rescate.slice(0, 20), { urgente: false, publico: true });
    }
    if (x.estado !== "armado") continue;
    const leido = Date.parse(e.leido ?? 0) || 0;
    const ciego = Boolean(e.error) && leido > 0 && ahora - leido >= CIEGO_MS;
    dura(`read-${x.simbolo}`, ciego && !e.fallos, "Shield can't see your loan", `It has not been able to read ${x.simbolo} for ${rato(ahora - leido)}. It keeps trying.`,
      (ms) => ["Shield sees your loan again", `It can read ${x.simbolo} again, after ${rato(ms + CIEGO_MS)}.`]);
    dura(`pay-${x.simbolo}`, vivo && (e.fallos ?? 0) >= 2, "A rescue hasn't gone through", `Your ${x.simbolo} loan needs a payment and it has failed ${e.fallos} times. Shield keeps trying. Open your panel.`);
    const quedan = (x.reserva ?? []).filter((y) => y.estado === "armado").length;
    dura(`seals-${x.simbolo}`, quedan <= 1, quedan ? "One sealed address left" : "No sealed addresses left", `Sign a few more for ${x.simbolo} from the console: reseal.`);
    // the reserve against what the loan took last time, or one unit if it never took anything
    // what waits in ZEC counts for the part of its price that Shield counts on (garantia.mjs)
    const dolares = saldos?.disponible?.[String(e.plan?.moneda ?? u?.moneda ?? "").toLowerCase()];
    const hay = dolares === undefined || dolares === null ? dolares : Number(dolares) + (saldos.zec?.cuenta ?? 0);
    const pide = Math.max(1, u?.que === "rescue" ? Number(u.pagado) : 0);
    dura(`reserve-${x.simbolo}`, hay !== undefined && hay !== null && (Number(hay) < pide || Boolean(u?.corto && Number(hay) < Number(u.corto))), "Your reserve is running low", "What is left may not be enough for the next rescue. Top it up.");
  }
  const raro = saldos?.otros ?? [];
  dura("strange", raro.length > 0, "Something strange in your reserve", `There is ${raro.join(", ")} in it, and Shield never puts that there. If it wasn't you, freeze the agent from the console.`);
  dura("gas", gas?.rescates != null && gas.rescates < 3, "The keeper is running out of gas", `It can pay for ${gas?.rescates ?? 0} more rescue${gas?.rescates === 1 ? "" : "s"}. Send it some from another network: keeper fund.`);
  const falta = credencial?.caduca ? Date.parse(credencial.caduca) - ahora : null;
  dura("key", falta !== null && falta < 7 * DIA, "The agent's key is about to expire", `It is valid until ${String(credencial?.caduca).slice(0, 10)}. Without it Shield can't pay: key-grant makes another.`);
  v.rescates = v.rescates.slice(-50);
  return { mensajes, visto: v };
}

/** The morning alert: what Shield paid since the last one, or that it was quiet, and how each loan is. */
export function resumen({ prestamos, estado, pagos, desde }) {
  const hechos = pagos.filter((p) => p.t >= desde);
  const como = prestamos.filter((x) => x.estado === "armado").map((x) => {
    const p = estado[`${x.mercado}:${x.prestatario.toLowerCase()}`]?.plan;
    const faltan = Number(p?.disparo) - Number(p?.ltv_previsto ?? p?.ltv);
    return Number.isFinite(faltan) ? `${x.simbolo} is ${faltan.toFixed(1)} points from its line.` : null;
  }).filter(Boolean).join(" ");
  return hechos.length
    ? { titulo: hechos.length === 1 ? hechos[0].titulo : `Shield paid ${hechos.length} times`, texto: `${hechos.at(-1).texto} ${como}`.trim() }
    : { titulo: "A quiet night", texto: como || "Nothing to pay, nothing needs you." };
}
