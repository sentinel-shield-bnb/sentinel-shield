// Moving Shield into the enclave, and what keeps the two ends together afterwards.
//
// What moves is only what is public or harmless: which NEAR agent it is, the factory, the rescues
// already published and which loans to protect. Nothing that could pay or be planned around: the
// agent's key, the keeper's, the rules and the seals of unspent vaults are made again inside the
// enclave, so what the server knew before the move is worth nothing after it.
//
// It travels as one block of text the owner copies from the server's terminal and pastes into the
// console on the phone (web/console.html), which encrypts it for the enclave.
import { createHash, createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { getAddress, isAddress } from "ethers";
import { ORIGEN, rutas } from "./config.mjs";
import { comprimir } from "./dueno.mjs";
import { leerDepositos } from "./depositos.mjs";
import { paresVigilados } from "./gente.mjs";
import { cifrarPanel, descifrarPanel } from "./panel.mjs";
import { esVenus } from "./venus.mjs";

export const AAD_CUBIERTA = "shield-cubierta-v1";
export const URL_CUBIERTA = `${ORIGEN}/datos/cubierta.enc`;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const HASH = /^0x[0-9a-f]{64}$/i;

const leer = (ruta, porDefecto) => (existsSync(ruta) ? JSON.parse(readFileSync(ruta, "utf8")) : porDefecto);
function guardar(ruta, valor, modo = 0o600) {
  mkdirSync(dirname(ruta), { recursive: true, mode: 0o700 });
  writeFileSync(`${ruta}.tmp`, typeof valor === "string" ? valor : `${JSON.stringify(valor, null, 2)}\n`, { mode: modo });
  renameSync(`${ruta}.tmp`, ruta);
}

// --- the block that moves ---------------------------------------------------------------------------

/** A vault that a rescue has made public, with everything its published entry needs. */
const vaultPublico = (v, ultima) => ({
  vault: v.vault, fabrica: v.fabrica, sello: v.sello, nonce: v.nonce, estrategia: v.estrategia,
  caida: v.caida, disparo: v.disparo, objetivo: v.objetivo, revelado: v.revelado, ultima: ultima ?? null,
});

/** The published rescues of a loan's record, without its current vault or its reserve if still sealed. */
function historiaDe(x, ultima) {
  const gastados = (x.gastados ?? []).filter((v) => v.revelado).map((v) => vaultPublico(v, v.ultima));
  if (x.revelado) gastados.push(vaultPublico(x, ultima));
  return gastados.length ? { mercado: x.mercado, prestatario: x.prestatario, dueno: x.dueno, simbolo: x.simbolo, moneda: x.moneda ?? null, revelado: null, gastados } : null;
}

/** The key of the cover list (see below), made the first time. */
export function claveCubierta(ruta) {
  if (!existsSync(ruta)) guardar(ruta, `${randomBytes(32).toString("base64url")}\n`);
  const k = Buffer.from(readFileSync(ruta, "utf8").trim(), "base64url");
  if (k.length !== 32) throw new Error(`${ruta} does not hold a 32-byte key`);
  return k;
}

/** What the server hands over, as an object. `datos` is the agent's folder. */
export function reunirTraslado({ datos, cubierta = rutas().cubierta }) {
  const agente = leer(join(datos, "agente.json"), null);
  if (!agente?.agent_id) throw new Error("there is no agent here to move");
  const estado = leer(join(datos, "defensa-estado.json"), {});
  const prestamos = leer(join(datos, "prestamos.json"), []);
  const anteriores = leer(join(datos, "prestamos-anteriores.json"), []);
  const c = leer(join(datos, "contratos.json"), {});
  return {
    v: 1,
    tipo: "shield-traslado",
    agente: { agent_id: agente.agent_id, nombre: agente.nombre ?? "Shield", creado: agente.creado ?? null },
    contratos: c,
    prestamos: prestamos.map((x) => ({ mercado: x.mercado, prestatario: x.prestatario, dueno: x.dueno, simbolo: x.simbolo, moneda: x.moneda ?? null })),
    historia: [
      ...anteriores.map((x) => historiaDe(x, x.ultima_retirada)),
      ...prestamos.map((x) => historiaDe(x, estado[`${x.mercado}:${x.prestatario.toLowerCase()}`]?.ultima)),
    ].filter(Boolean),
    // only the top-ups the owner chose to show on the public ZEC page
    depositos: leerDepositos(join(datos, "depositos.json")).filter((d) => d.publico),
    cubierta: { url: URL_CUBIERTA, clave: claveCubierta(join(dirname(cubierta), "cubierta.key")).toString("base64url") },
  };
}

export const empaquetarTraslado = (t) => comprimir(t);

/** Reads and checks a pasted block: only the fields it should have, with the shape they should have. */
export function leerTraslado(texto) {
  const t = String(texto).replace(/\s+/g, "");
  let j;
  try {
    j = JSON.parse(inflateRawSync(Buffer.from(t, "base64url"), { maxOutputLength: 4 << 20 }).toString("utf8"));
  } catch {
    throw new Error("that is not the block «export» prints: copy all of it");
  }
  if (j?.v !== 1 || j.tipo !== "shield-traslado") throw new Error("that block is not a move into the enclave");
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(j.agente?.agent_id ?? "")) throw new Error("the block names no NEAR agent");
  if (!isAddress(j.contratos?.fabrica ?? "")) throw new Error("the block names no vault factory");
  for (const x of [...(j.prestamos ?? []), ...(j.historia ?? [])]) {
    if (!HEX32.test(x.mercado ?? "") || !isAddress(x.prestatario ?? "") || !isAddress(x.dueno ?? "")) throw new Error("the block has a loan that cannot be read");
  }
  for (const v of (j.historia ?? []).flatMap((x) => x.gastados ?? [])) {
    if (!isAddress(v.vault ?? "") || !HEX32.test(v.sello ?? "") || !HEX32.test(v.nonce ?? "") || !HASH.test(v.revelado?.tx ?? "")) throw new Error("the block has a rescue that cannot be read");
  }
  if (j.cubierta && (j.cubierta.url !== URL_CUBIERTA || Buffer.from(j.cubierta.clave ?? "", "base64url").length !== 32)) throw new Error("the block's cover list is not Shield's");
  return j;
}

/** Writes a checked block into an enclave's empty folders. Returns what the owner should do next. */
export function guardarTraslado({ datos, traslado: t, ahora = Date.now() }) {
  if (existsSync(join(datos, "agente.json"))) throw new Error("this enclave already has its agent");
  const cuando = new Date(ahora).toISOString();
  guardar(join(datos, "contratos.json"), t.contratos);
  guardar(join(datos, "prestamos-anteriores.json"), (t.historia ?? []).map((x) => ({ ...x, retirado: cuando })));
  guardar(join(datos, "depositos.json"), (t.depositos ?? []).filter((d) => d.publico));
  guardar(join(datos, "traslado.json"), { importado: cuando, prestamos: t.prestamos ?? [], cubierta: t.cubierta ?? null });
  // last: with it, the agent exists here
  guardar(join(datos, "agente.json"), { ...t.agente, trasladado: cuando });
  return { prestamos: t.prestamos ?? [], rescates: (t.historia ?? []).reduce((n, x) => n + x.gastados.length, 0) };
}

// --- the cover list -----------------------------------------------------------------------------------
// The radar on the server knows every borrower of Lista's bStock markets; the agent reads its loan
// together with others, so its RPC cannot tell which one it watches. The list is public chain data, but
// the website does not publish people's addresses: it goes encrypted for the enclave.

const CUENTA = (x) => Array.isArray(x) && HEX32.test(x[0]) && isAddress(x[1]);
const claveCuenta = ([m, a]) => `${m}:${a}`.toLowerCase();

/** How many borrowers a loan is read among, in how many markets, and how many of them owe nothing. All
 * the radar knows would be some 2 MB each way, which does not come back through the mixnet within a
 * read's minute. This is 100 KB, in three questions. On Venus each one takes a lot more to answer, so they are fewer. */
const CUBIERTA = { mercados: 8, cuentas: 100, sinDeuda: 20, venus: 14 };

/**
 * The borrowers a loan is read among: the owner's own and others, the same ones as long as the list is.
 * `semilla` draws them, and never leaves the enclave: whoever sees the question and knows this code
 * cannot tell which of them had to be in it. A market is drawn as often as it has open loans, as a loan
 * picked at random would be.
 */
export function elegirCubierta(cuentas, { propias = [], semilla, mercados = CUBIERTA.mercados, maximo = CUBIERTA.cuentas, sinDeuda = CUBIERTA.sinDeuda }) {
  // between 0 and 1, and only the seed's holder can work it out
  const azar = (que) => (createHmac("sha256", semilla).update(que).digest().readUIntBE(0, 6) + 1) / 2 ** 48;
  const suyas = new Set(propias.map(claveCuenta)), suyos = new Set(propias.map(([m]) => m.toLowerCase()));
  const debe = (x) => x[2] !== 0; // a list that does not say it counts them all
  const peso = new Map();
  for (const x of cuentas) peso.set(x[0].toLowerCase(), (peso.get(x[0].toLowerCase()) ?? 0) + (debe(x) ? 1 : 0.01));
  const turno = new Map([...peso].map(([m, n]) => [m, suyos.has(m) ? 0 : -Math.log(azar(m)) / n]));
  const elegidos = new Set([...turno.keys()].sort((a, b) => turno.get(a) - turno.get(b)).slice(0, Math.max(mercados, suyos.size)));
  const otras = cuentas.filter((x) => elegidos.has(x[0].toLowerCase()) && !suyas.has(claveCuenta(x)))
    .map((x) => [azar(claveCuenta(x)), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  const sitio = Math.max(0, maximo - propias.length);
  const conDeuda = otras.filter(debe), sin = otras.filter((x) => !debe(x));
  const vacias = Math.min(sin.length, Math.max(sitio - conDeuda.length, Math.min(sinDeuda, sitio)));
  return [...propias, ...conDeuda.slice(0, sitio - vacias), ...sin.slice(0, vacias)]
    .map(([m, a]) => [m.toLowerCase(), getAddress(a)]).sort((a, b) => (claveCuenta(a) < claveCuenta(b) ? -1 : 1));
}

/** On the server: encrypts the radar's list for the enclave, next to the website's data. */
export function publicarCubierta({ cubierta, web }) {
  const clave = join(dirname(cubierta), "cubierta.key");
  if (!existsSync(clave) || !existsSync(cubierta)) return 0;
  const c = leer(cubierta, {});
  let cuentas = (c.cuentas ?? []).filter(CUENTA);
  const destino = join(web, "cubierta.enc");
  // version 0.17.0 of the enclave reads its loan among all it is given: until it is updated, a list
  // it can manage, drawn here with this server's own key
  const publicado = leer(join(web, "defensa.json"), {});
  if (publicado.version === "0.17.0" && publicado.enclave) {
    const propias = (publicado.loans ?? []).map((x) => [x.market, x.borrower]).filter(CUENTA);
    cuentas = elegirCubierta(cuentas, { propias: [...new Map(propias.map((x) => [claveCuenta(x), x])).values()], semilla: createHash("sha256").update(claveCubierta(clave)).digest() });
  }
  // written again only when the radar has written: a new IV each minute would say nothing new
  if (existsSync(destino) && statSync(destino).mtimeMs >= statSync(cubierta).mtimeMs) return cuentas.length;
  guardar(destino, `${JSON.stringify(cifrarPanel({ v: 1, generado_ms: c.generado_ms ?? null, cuentas, venus: c.venus ?? [] }, claveCubierta(clave), AAD_CUBIERTA))}\n`, 0o640);
  return cuentas.length;
}

/** In the enclave: brings the list and leaves the watcher the borrowers it reads the owner's loans
 * among. The server could send a short one, never a false read: the loan itself is always added by the
 * agent. Returns how many it leaves, and how many there were. */
export async function traerCubierta({ datos, destino = rutas().cubierta, fetch: pedir = fetch }) {
  const c = leer(join(datos, "traslado.json"), null)?.cubierta;
  if (!c) return null;
  const r = await pedir(c.url, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`the cover list answered HTTP ${r.status}`);
  const texto = await r.text();
  if (texto.length > 8 << 20) throw new Error("the cover list is too large");
  const v = descifrarPanel(JSON.parse(texto), Buffer.from(c.clave, "base64url"), AAD_CUBIERTA);
  const todas = (v.cuentas ?? []).filter(CUENTA).slice(0, 20_000);
  if (!todas.length) throw new Error("the cover list is empty");
  // and those of the people whose agents are in here, over the number of the others
  const suyos = paresVigilados(datos).filter(([m]) => !esVenus(m)), nuestras = [...leer(join(datos, "prestamos.json"), []).map((x) => [x.mercado, x.prestatario]), ...suyos].filter(CUENTA);
  const propias = [...new Map(nuestras.map((x) => [claveCuenta(x), x])).values()];
  const cuentas = elegirCubierta(todas, { propias, semilla: claveCubierta(join(datos, "cubierta.semilla")), maximo: CUBIERTA.cuentas + suyos.length });
  // on Venus, some of the last to borrow there: the same ones while the list has them
  const semilla = claveCubierta(join(datos, "cubierta.semilla")), azar = (a) => createHmac("sha256", semilla).update(`venus:${a}`.toLowerCase()).digest("hex");
  const venus = [...new Set((v.venus ?? []).filter((a) => isAddress(a)).map((a) => getAddress(a)))].slice(0, 1000).sort((a, b) => (azar(a) < azar(b) ? -1 : 1)).slice(0, CUBIERTA.venus);
  guardar(destino, { formato: 1, generado_ms: v.generado_ms ?? null, cuentas, venus });
  return { cuentas: cuentas.length, de: todas.length };
}

// --- the mirror ---------------------------------------------------------------------------------------

/** The files the agent writes for the website. Everything in them is public or encrypted. */
export const ARCHIVO_WEB = /^(?:defensa\.json|trials\.json|salida\.json|agente\.json|zec\.json|live\.json|robos\.json|panel\.enc|auditor\.enc|recibo-[A-Za-z0-9_-]{4,100}\.json|recarga-[0-9a-f]{32}\.json)$/;
/** Those the enclave can take back: when it stops offering them, the website stops serving them. */
const SE_RETIRAN = /^(?:zec\.json|panel\.enc|auditor\.enc|recarga-[0-9a-f]{32}\.json)$/;
const MAX_ARCHIVO = 2 << 20;

/** What the enclave offers: [{name, size, at}] of the files above. */
export const indiceWeb = (web) =>
  (existsSync(web) ? readdirSync(web) : []).filter((n) => ARCHIVO_WEB.test(n)).sort().map((n) => {
    const s = statSync(join(web, n));
    return { name: n, size: s.size, at: Math.round(s.mtimeMs) };
  });

/**
 * On the server, every minute: copies the enclave's files next to the website's data, so the pages
 * read them from their own site. The server can hold them back, but not read the encrypted ones nor
 * pass off its own as the enclave's: the owner's panel opens only what the owner's key encrypted.
 */
export async function reflejar({ origen, web, fetch: pedir = fetch }) {
  const base = String(origen).replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(base)) throw new Error(`not a Phala Cloud address: ${origen}`);
  const traer = async (u) => {
    const r = await pedir(u, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
    const t = await r.text();
    if (t.length > MAX_ARCHIVO) throw new Error(`${u}: too large`);
    return t;
  };
  const { files = [] } = JSON.parse(await traer(`${base}/datos/`));
  // the receipts go last, the newest first: they pile up, and are the only ones that don't change
  const recibo = (n) => /^recibo-/.test(n);
  const suyos = files.filter((f) => typeof f?.name === "string" && ARCHIVO_WEB.test(f.name)).sort((a, b) => recibo(a.name) - recibo(b.name) || (recibo(a.name) ? b.at - a.at : 0)).slice(0, 500);
  const nombres = suyos.map((f) => f.name);
  let nuevos = 0;
  const estrenos = [];
  for (const { name: n, size } of suyos) {
    const ruta = join(web, n);
    if (recibo(n) && existsSync(ruta) && statSync(ruta).size === size) continue;
    const t = await traer(`${base}/datos/${n}`);
    JSON.parse(t); // every one of them is JSON, the encrypted ones too
    if (!existsSync(ruta)) estrenos.push(n);
    else if (readFileSync(ruta, "utf8") === t) continue;
    guardar(ruta, t, 0o640);
    nuevos += 1;
  }
  const retirados = [];
  for (const n of readdirSync(web)) {
    if (!SE_RETIRAN.test(n) || nombres.includes(n)) continue;
    unlinkSync(join(web, n));
    retirados.push(n);
  }
  return { archivos: nombres.length, nuevos, estrenos, retirados };
}
