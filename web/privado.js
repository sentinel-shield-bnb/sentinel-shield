// «My loan», with an agent of your own. The passkey that makes the wallet (cartera.js) owns an agent on NEAR Intents too,
// and Shield's enclave runs it (agente/src/personas.mjs). Money comes into a balance that nobody can see, goes from
// there to the wallet in a round amount and at another moment, and what stays in it stands behind the loan. So BNB Chain
// shows the loan, and neither whose it is nor what defends it.
//
// This page checks the enclave first (tee.js), and everything it says to it is encrypted for that enclave (canal.js):
// this site's server never learns that there is a wallet. And before the passkey signs the agent's rules, the page works
// out here what they say (reto.js): that it can pay this wallet and the vaults of its loans, and nobody else.
import { Canal } from "./canal.js";
import { empaquetar, opcionesDeFirma, respuestaDeFirma } from "./webauthn.js";

const U = window.shieldUsar, L = window.shieldLista, W = window.shieldCartera, A = window.shieldAbi;
const { E, el, $, num, dos, usd, corta, enlace, pausa } = U;
/** A check of the enclave serves for one session, and for this long: its nonce is good for five minutes. */
const FRESCA_MS = 4 * 60_000;
/** A wallet with less BNB than this has to be sent some with its first dollars. */
const POCO_BNB = 6n * 10n ** 14n;
/** What the device asks its owner for, as somebody would say it. */
const CON = U.CON === "a passkey" ? "your passkey" : U.CON;
const DE = { usdc: "USDC", usdt: "USDT", zec: "ZEC" };

let canal = null, yo = null, abierto = false, sabido = false, enclave = null, contrato = null;
/** Whose this session is, if it is anybody's yet: the wallet that opened it. */
let de = null;
let panel = "entra", entra = "usdc", ocupado = false, eligio = false;
/** What they have just hidden from this wallet, {n, t, habia}, until it lands: it has no business coming back to it. */
let escondido = null;
/** Why whoever has an agent can't talk to it now, in their words; null while nothing is wrong. */
let sinEllo = null;
const QUIZA = "If this wallet had an agent, it is still there.";
const NO_CONTESTA = "Your agent doesn't answer: its enclave may be restarting. The wallet works without it.";
const mostrados = new Map(); // what each part shows now, so that it is only painted again when it changes

// ----- agents for loans whose wallet isn't from here
const { DEFIENDE } = L;
/** Whether the agent that is open is that of the wallet that is open. */
const suyo = () => !!(yo && de && E.cadena && de.toLowerCase() === E.cadena.quien.toLowerCase());
/** Whether the wallet that is open was made somewhere else, or is only being looked at. Its agent has a passkey of its own. */
const ajena = () => !!(E.cadena && E.cadena.real && !E.cadena.propia);
const LLAVES = "shield.agentes";
/** Those passkeys, by the address whose loans they stand behind: {address: {id, publica, agente}}. None of it is secret. */
const llaves = () => { try { return JSON.parse(localStorage.getItem(LLAVES)) || {}; } catch { return {}; } };
const llaveDe = (a) => llaves()[a.toLowerCase()] || null;
const anotarLlave = (a, x) => { try { localStorage.setItem(LLAVES, JSON.stringify({ ...llaves(), [a.toLowerCase()]: x })); } catch { /* private browsing: the passkey is still there to be chosen */ } };
/** Making one, from the first step to the last or until it fails. */
let haciendo = false;

// ----- the enclave
const cargar = async () => {
  // reto.js needs comprobar.js, and both what app.html has brought already
  await Promise.all([U.guion("tee.js"), U.guion("dcap.js"), U.guion("comprobar.js"), U.guion("qr.js")]);
  await U.guion("reto.js");
};
async function comprobada() {
  if (enclave && Date.now() - enclave.cuando < FRESCA_MS) return enclave;
  await cargar();
  const e = await window.shieldTee.comprobarPublicado();
  if (!e.app) throw new Error("There is no enclave to talk to yet.");
  if (!e.resultado.ok) throw new Error("This is not Shield's enclave: nothing has been sent to it.");
  return (enclave = e);
}
/** Opens the channel. `firmar`: with the passkey of whoever has an agent there; without it, for somebody who wants one. */
async function hablar(firmar = null) {
  const e = await comprobada();
  enclave = null; // its nonce is spent
  canal = await Canal.abrir({ origen: e.origen, atestacion: e.atestacion, nonce: e.nonce, persona: true, firmar });
}
async function pedir(m) {
  if (!canal) throw new Error("Open your wallet again to talk to your agent.");
  const c = canal;
  try {
    const r = await c.pedir(m);
    if (c === canal && "yo" in r) saber(r);
    return r;
  } catch (e) {
    if (c === canal && (e.estado === 401 || e.estado === 409)) {
      canal = null;
      sinEllo = "Your session with the agent has ended. It goes on by itself.";
      if (yo) { yo = null; pintar(); if (E.de) U.pintar(); }
    }
    throw e;
  }
}
/**
 * After a cut, whether what was asked for got there: how it goes is asked again, and never the thing itself, that could be
 * done twice. `hecho`: how it shows in the enclave's answer. A phone cuts the connection when its owner looks at another
 * app, so the time doesn't count while the page isn't on the screen.
 */
async function insiste(e, hecho = () => true, ms = 30_000) {
  if (!e.corte) throw e;
  let fin = Date.now() + ms, contesta = false;
  for (;;) {
    await pausa(1500);
    if (document.hidden) { fin = Date.now() + ms; continue; }
    const r = await pedir({ op: "estado" }).catch((x) => { if (!x.corte) throw x; return null; });
    if (r && hecho(r)) return r;
    contesta = contesta || !!r;
    if (Date.now() > fin) throw contesta ? new Error("The connection was cut before your agent got that, and nothing was done. Try again.") : e;
  }
}
/** Sends money to the wallet, once. */
function enviarse(m) {
  const viejos = new Set(yo.pagos.map((x) => x.id));
  return pedir({ op: "mandar", ...m }).catch((e) => insiste(e, (r) => !!r.yo && r.yo.pagos.some((x) => !viejos.has(x.id))));
}
/** When there was last something to pay a loan with. */
let conDinero = 0;
function saber(r) {
  const antes = JSON.stringify(yo), vacia = tengo() < 1;
  yo = r.yo;
  if (tengo() >= 1) conDinero = Date.now();
  if (!ajena()) W.anotarAgente(!!yo);
  else if (de && llaveDe(de) && (!yo || yo.wallet.toLowerCase() === de.toLowerCase()) && !!llaveDe(de).agente !== !!yo) anotarLlave(de, { ...llaveDe(de), agente: !!yo });
  if (JSON.stringify(yo) === antes) return;
  // the money they were waiting for has come: what comes next is sending some to the wallet
  if (vacia && tengo() >= 1 && panel === "entra") {
    // and behind the loan of a wallet that has one already, nothing: it is there
    if ((ajena() || (E.de && E.de.deuda > 0)) && E.pestana === "dinero" && !E.ocupado) { pintar(); U.abrir("defender"); } else if (!escondido) ir("manda"); else pintar();
    escondido = null;
  } else pintar();
  // a payment that has got here, or a rescue, have changed what BNB Chain says too
  const hechos = (x) => (x ? x.pagos.filter((y) => y.estado === "hecho").length + x.rescates.length + (x.planes || []).filter((y) => y.cuando).length : 0);
  if (hechos(yo) > hechos(JSON.parse(antes)) && !E.ocupado) U.leer().catch(() => {});
  else if (E.de) U.pintar();
}
/** Whether somebody new can have one. The page offers it only then. */
async function preguntar() {
  try {
    const r = await fetch("tee-app.json", { cache: "no-store" }), o = r.ok ? String((await r.json()).origen).replace(/\/+$/, "") : "";
    if (/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(o)) abierto = (await (await fetch(`${o}/people`, { cache: "no-store" })).json()).open === true;
  } catch { abierto = false; }
  sabido = true;
  pintar();
  if (E.paseo && E.de) { U.pintarLlaves(); U.pintarPapel(); }
}

const dice = (e) => {
  if (e && e.name === "NotAllowedError") return "It was cancelled, or it took too long. Nothing was signed.";
  const t = L.porque(e);
  return t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : ".");
};
function fallo(t) { $("pv-fallo").textContent = t || ""; $("pv-fallo").hidden = !t; }

// ----- the other road: what the wallet asks BNB Chain, through the enclave and its door to the mixnet
const LUGAR = "shield.nym";
const quiere = () => { try { return localStorage.getItem(LUGAR) === "si"; } catch { return false; } };
let lote = null;
/** What is asked at the same time travels in one message. */
function camino(metodo, params) {
  return new Promise((ok, mal) => {
    if (!lote) {
      const l = (lote = []);
      setTimeout(async () => {
        lote = null;
        try {
          for (let i = 0; i < l.length; i += 8) (await pedir({ op: "nodo", l: l.slice(i, i + 8).map((x) => x.q) })).nodo.forEach((r, k) => l[i + k].ok(r));
        } catch (e) { for (const x of l) x.mal(e); }
      }, 0);
    }
    lote.push({ q: [metodo, params], ok, mal });
  });
}
const desviar = (si) => U.porOtroCamino(si ? camino : null);

// ----- coming in
/** Opens the agent behind the loan of a wallet that isn't from here: only the passkey that made it can. */
async function abrirAjena() {
  if (ocupado) return;
  const k = E.cadena, g = llaveDe(k.quien);
  ocupado = true;
  U.fallo("");
  U.pintar();
  try {
    await comprobada();
    let id = null;
    await hablar(async (reto, mensaje) => { const c = await W.firmarCon(g && g.agente && g.id, reto, mensaje); id = c.id; return respuestaDeFirma(c).response; });
    if (E.cadena !== k) return cerrar();
    de = k.quien;
    await pedir({ op: "estado" });
    if (!yo) throw new Error("That passkey has no agent here.");
    if (yo.wallet.toLowerCase() !== k.quien.toLowerCase()) { const otra = yo.wallet; cerrar(); throw new Error(`That agent stands behind the loans of ${corta(otra)}, not of this wallet.`); }
    anotarLlave(de, { ...(g && g.id === id ? g : {}), id, agente: true });
    seguir();
    ocupado = false;
    await U.entrar(k, k.titulo);
  } catch (e) {
    canal = yo = de = null;
    U.fallo(/not one this enclave knows/.test(e.message) ? "The enclave knows no agent with that passkey." : dice(e));
  } finally { ocupado = false; pintar(); if (E.de) U.pintar(); }
}
/** The passkey's one look: it opens the wallet and, with the same signature, the agent's channel. */
async function abrir() {
  let w = null;
  sinEllo = null;
  if (!abierto) preguntar(); // the enclave may have been away when the page was loaded
  // without its enclave the wallet opens all the same, unless they want nothing to go out without it
  const sola = () => {
    sinEllo = NO_CONTESTA;
    if (quiere() && !confirm("Your agent doesn't answer, so your network address can't be hidden now. Open the wallet anyway?")) throw new Error("Nothing has been asked about your wallet. Try again in a minute.");
    desviar(false);
  };
  try { await comprobada(); } catch { sola(); return W.abrir(U.direccionDe); }
  try {
    await hablar(async (reto, mensaje) => {
      w = await W.abrir(U.direccionDe, { reto, mensaje });
      return respuestaDeFirma(w.firma).response; // the signature, and nothing of what the wallet's key comes from
    });
    de = w.direccion;
    await pedir({ op: "estado" });
    desviar(quiere());
    seguir();
  } catch (e) {
    if (!w) throw e;
    canal = yo = null;
    // the enclave has never seen this passkey, or doesn't know it any more
    if (/not one this enclave knows/.test(e.message)) { W.anotarAgente(false); sinEllo = null; desviar(false); } else sola();
  }
  return w;
}
function cerrar() {
  canal = yo = de = null;
  sinEllo = null;
  desviar(false);
  vuelta++;
  mostrados.clear();
  $("pv-pasos").replaceChildren();
  $("pv-firma").hidden = true;
  fallo("");
  pintar();
}

/** Asks how it goes while the wallet is open: often if something is moving, and seldom if nothing is. */
let vuelta = 0;
async function seguir() {
  const y = ++vuelta;
  for (let n = 0; ; n++) {
    await pausa(moviendo() ? 3000 : 9000);
    if (y !== vuelta || !canal) return;
    if (document.hidden || ocupado) continue;
    await pedir({ op: "estado" }).catch(() => {}); // if the session has ended, the page says so by itself
  }
}
/** What was signed and hasn't ended (sinnombre.js). */
const enMarcha = () => (yo && yo.planes ? yo.planes.filter((x) => x.estado === "espera" || x.estado === "enviando") : []);
const pendientes = () => (yo ? yo.pagos.filter((x) => x.estado === "enviando" || (x.estado === "espera" && !x.antes)) : []);
const enCamino = () => (yo ? yo.ingresos.filter((d) => d.estado === "PENDING_DEPOSIT" || d.estado === "PROCESSING") : []);
const saliendo = () => !!(yo && yo.salida && yo.salida.estado !== "hecha");
const moviendo = () => !!yo && (pendientes().length > 0 || enMarcha().some((x) => !x.antes) || saliendo() || yo.moviendo || (panel === "entra" && E.pestana === "dinero" && enCamino().length > 0) || yo.prestamos.some((x) => x.estado === "salvando"));
/** How much is hidden. */
const tengo = () => (yo && yo.saldo ? Number(yo.saldo.usdc) + Number(yo.saldo.usdt) : 0);

// ----- making it, and everything that is signed
const pasos = (t, i, que = "") => { $("pv-pasos").replaceChildren(...t.map((x, k) => el("li", { class: k < i ? "si" : k === i ? "ahora" : null }, el("strong", {}, x), el("span", {}, k === i ? que : "")))); pintar(); };

/** The addresses of the loans, as the phone itself gives them (puente.js): {market: address}. Null for a wallet that has none. */
function suyas() {
  const l = window.shieldMovil && window.shieldMovil.cartera && window.shieldMovil.cartera.suyas;
  return l ? Object.fromEntries(Object.keys(DEFIENDE).map((id, i) => [id, l[i]]).filter(([, a]) => a)) : null;
}
/** What the page itself asks of some rules, besides what reto.js works out: who they let the agent pay. Each vault has to be
 * for a loan of that wallet, or for the one of its share at the address that it has, and give back to it. */
function deQuienes(p, vs, { wallet, salida = null }) {
  const de = suyas() || {}, mio = (x) => x.prestatario.toLowerCase() === x.dueno.toLowerCase() && [wallet, String(de[x.mercado.toLowerCase()]).toLowerCase()].includes(x.prestatario.toLowerCase());
  const suyos = new Set([wallet, ...Object.values(de), ...vs.filter(mio).map((x) => x.v)].map((a) => a.toLowerCase()));
  const l = p.destinations.mode === "only" ? p.destinations.list : [{}];
  const otros = l.filter((d) => !(d.action === "withdraw" && (suyos.has(String(d.address).toLowerCase()) || (salida && String(d.address).toLowerCase() === salida.toLowerCase()))));
  return { otros, vaults: vs.filter(mio).length, bien: p.confidential === true && p.actions.every((a) => ["withdraw", "swap"].includes(a)) };
}

/** Shows a request of NEAR's in plain words, once this page has checked it, and signs it if they say so. */
async function firmar(firma, { titulo, reglas, escritas = null, revisar }) {
  contrato = contrato || (await (await fetch("shieldvault.json", { cache: "no-store" })).json());
  const v = await window.shieldReto.comprobar(firma, contrato, escritas);
  const mal = v.ok ? revisar(firma) : v.fallos.join(" ");
  if (mal) throw new Error(`${mal} Nothing has been signed.`);
  $("pv-firma-t").textContent = titulo;
  $("pv-reglas").replaceChildren(...reglas(firma).map((x) => el("li", {}, x)));
  $("pv-aviso").replaceChildren(...String(firma.s || "").split("\n").map((l) => el("p", {}, ...l.split(/(https:\/\/[^\s]+[^\s.,;)])/).map((x) => (/^https:\/\//.test(x) ? enlace(x, x.replace("https://", "")) : x)))));
  for (let mal = ""; ;) {
    if (!(await responda(`Sign with ${CON}`, "Not now", mal))) throw Object.assign(new Error("cancelled"), { name: "NotAllowedError" });
    if (Date.parse(firma.e) < Date.now()) throw new Error("That took too long, and what NEAR gave to sign is no longer good. Ask for it again.");
    try {
      const cred = await navigator.credentials.get({ publicKey: opcionesDeFirma(firma.o) });
      return empaquetar({ tipo: "firma", c: firma.c, credential: respuestaDeFirma(cred) });
    } catch (e) {
      if (e.name !== "NotAllowedError") throw e;
      // a phone closes it by itself now and then, and what there was to sign is still good
      mal = "Your device closed it before the end, and nothing was signed. Try again.";
    }
  }
}
/** Waits for one of the two buttons under what is asked. `mal`: what went wrong the last time. */
async function responda(si, no, mal = "") {
  $("b-firmar").textContent = si;
  $("b-no-firmar").textContent = no;
  $("pv-firma-mal").textContent = mal;
  $("pv-firma-mal").hidden = !mal;
  $("pv-firma").hidden = false;
  pintar();
  $("pv-firma").scrollIntoView({ block: "nearest", behavior: U.quieto ? "auto" : "smooth" });
  try {
    return await new Promise((ok) => { $("b-firmar").onclick = () => ok(true); $("b-no-firmar").onclick = () => ok(false); });
  } finally { $("pv-firma").hidden = true; pintar(); }
}
/** Follows a task until it ends: what the enclave asks for on the way is signed or answered here. If an answer is lost, the
 * task goes on: what comes next is in the following one. */
async function terminar(r, como) {
  while (r.tarea && !r.tarea.fin) {
    if (r.tarea.firma) {
      const bloque = await firmar(r.tarea.firma, como);
      if (como.firmada) como.firmada();
      r = await pedir({ op: "firma", bloque }).catch((e) => insiste(e));
    } else if (r.tarea.pregunta) {
      $("pv-firma-t").textContent = r.tarea.pregunta;
      $("pv-reglas").replaceChildren();
      $("pv-aviso").replaceChildren();
      r = await pedir({ op: "respuesta", si: await responda("Yes", "No") }).catch((e) => insiste(e));
    } else { await pausa(1500); r = await pedir({ op: "estado" }).catch((e) => insiste(e)); }
  }
  if (r.tarea && !r.tarea.fin.ok) throw new Error(r.tarea.fin.error);
  return r;
}

const PASOS = ["Check the enclave", "It writes your agent's rules", "You sign them", "NEAR Intents opens it"];
async function hacer() {
  if (ocupado) return;
  const k = E.cadena, wallet = k.quien, otra = ajena(), detras = E.pestana === "defender" && E.de.deuda > 0 && E.m.id;
  let g = otra ? llaveDe(wallet) : W.guardada();
  // each loan at the address that the phone keeps for it, but for those that the wallet has now: they stay where they are
  const sueltos = suyas() && !otra ? Object.fromEntries(Object.entries(suyas()).filter(([id]) => !E.vivos.has(id))) : null, cuantos = sueltos ? Object.keys(sueltos).length : 0;
  // what comes before, for who has it to do: the passkey that will own it, or one look more at the wallet's
  const antes = otra ? "A passkey that owns it" : !(g && g.publica) ? "Ask your passkey who it is" : null;
  const paso = (i, que) => pasos(antes ? [antes, ...PASOS] : PASOS, antes ? i + 1 : i, que);
  ocupado = haciendo = true;
  fallo("");
  $("b-agente").disabled = true;
  if (detras) U.abrir("dinero");
  try {
    if (otra && !(g && g.publica)) {
      paso(-1, U.CON === "a passkey" ? "" : U.CON);
      anotarLlave(wallet, (g = await W.llave(`Shield agent for ${corta(wallet)}`)));
    }
    if (!otra && (!g || g.direccion.toLowerCase() !== wallet.toLowerCase())) throw new Error("Open the wallet of this device first.");
    if (!g.publica) { paso(-1, U.CON === "a passkey" ? "" : U.CON); g = await W.averiguar(); }
    paso(0, "A few seconds");
    await hablar();
    paso(1, "Up to half a minute");
    const r = await pedir({ op: "crear", credential_id: g.id, public_key: g.publica, wallet, ...(sueltos ? { suyas: sueltos } : {}) }).catch((e) => insiste(e, (x) => !!x.tarea));
    if (r.tarea && r.tarea.firma) paso(2);
    await terminar(r, {
      titulo: `These are its rules. Only ${CON} can change them.`,
      firmada: () => paso(3, "Some fifteen seconds"),
      reglas: (f) => {
        const { vaults } = deQuienes(f.p, f.vs || [], { wallet: wallet.toLowerCase() }), max = Object.values(f.p.limits.per_transaction).map((x) => num(BigInt(x))).reduce((a, b) => Math.max(a, b));
        return [otra ? `It can send money to ${corta(wallet)}, and to ${vaults} sealed vaults that can only pay the loans of that address. To nobody else.` : cuantos ? `It can send money to this wallet, to the ${cuantos} addresses that your words keep for your loans, and to ${vaults} sealed vaults that can only pay those loans. To nobody else.` : `It can send money to this wallet, and to ${vaults} sealed vaults that can only pay your own loans. To nobody else.`, `At most ${usd(max)} at once, and ${usd(Number(f.p.budget.daily_usd))} a day.`, "The key it acts with was made inside the enclave, can't leave it, and lasts 90 days. Shield's owner can't use it, or see your money."];
      },
      revisar: (f) => {
        const q = deQuienes(f.p, f.vs || [], { wallet: wallet.toLowerCase() });
        return !q.bien || q.otros.length || f.o.allowCredentials.some((c) => c.id !== g.id) ? "These rules would let the agent do more than it should." : null;
      },
    });
    if (!yo) throw new Error("It didn't get to the end. Try again.");
    de = wallet;
    if (otra) anotarLlave(wallet, { ...g, agente: true });
    $("pv-pasos").replaceChildren();
    seguir();
    // it was made for the loan that was in front of them: it stands behind it from now on
    const suyoEs = detras && yo.prestamos.find((x) => x.mercado.toLowerCase() === detras.toLowerCase());
    if (suyoEs) await pedir({ op: "vigilar", mercado: suyoEs.mercado, si: true }).catch(() => {});
    // Lista has several markets for some shares: from now on, the ones that the agent can defend
    ocupado = haciendo = false;
    if (E.cadena !== k) return;
    await U.entrar(k, k.titulo, "dinero");
    U.abrir("dinero");
    await ir("entra");
  } catch (e) {
    $("pv-pasos").replaceChildren();
    if (!yo) canal = null;
    haciendo = false;
    if (otra && /has its agent already/.test(e.message)) anotarLlave(wallet, { ...g, agente: true });
    // it was asked for beside the loan, and nothing of another wallet's agent stays in its money
    if (detras && !suyo()) { if (E.cadena === k) U.abrir("defender"); U.fallo(dice(e)); } else fallo(dice(e));
  } finally { ocupado = haciendo = false; $("b-agente").disabled = false; pintar(); }
}
/** Gives each loan an address of its own, to an agent of before they had one: one signature. The loans that it is standing
 * behind now stay where they are until they are paid back. */
async function separar() {
  if (ocupado) return;
  const nuevas = !!suyas();
  ocupado = true;
  fallo("");
  pintar();
  try {
    const wallet = de.toLowerCase();
    await terminar(await pedir({ op: "separar", ...(nuevas ? { suyas: suyas() } : {}) }).catch((e) => insiste(e, (r) => !!r.tarea)), {
      titulo: nuevas ? "From now on, each loan at an address of its own." : "From now on, your agent can stand behind loans on Venus too.",
      reglas: (f) => { const { vaults } = deQuienes(f.p, f.vs || [], { wallet }); return [nuevas ? `It can send money to this wallet, to the addresses that your words keep for your loans, and to ${vaults} sealed vaults that can only pay those loans. To nobody else.` : `It can send money to this wallet, and to ${vaults} sealed vaults that can only pay those loans. To nobody else.`, "How much at once and in a day stays as it was."]; },
      revisar: (f) => { const q = deQuienes(f.p, f.vs || [], { wallet }); return !q.bien || q.otros.length ? "These rules would let the agent do more than it should." : null; },
    });
  } catch (e) { fallo(dice(e)); throw e; } finally { ocupado = false; pintar(); }
}
/** Beside a loan that nobody defends: what whoever is looking at it can do. Null if it is nothing. */
function oferta() {
  const k = E.cadena, m = E.m, texto = (...x) => el("p", { class: "pista" }, ...x);
  // one that it has already, and that isn't open
  if (k.propia && sinEllo && sinEllo !== QUIZA) return [texto(sinEllo), boton("Open it again", () => U.nueva({ agente: true }))];
  if (!k.propia && (llaveDe(k.quien) || {}).agente) {
    const b = boton(`Open it with ${CON}`, abrirAjena);
    b.disabled = ocupado;
    if (!canal) comprobada().catch(() => {}); // so that a tap finds everything ready
    return [texto(`${corta(k.quien)} has an agent of yours. It goes on by itself, and this is the way to see it.`), b];
  }
  if (!abierto) return null;
  if (!DEFIENDE[m.id.toLowerCase()]) return [texto(`An agent of your own can stand behind loans in USDC against ${Object.values(DEFIENDE).slice(0, -1).join(", ")} and ${Object.values(DEFIENDE).at(-1)}. This one isn't among them.`), k.propia ? null : yaTengo()];
  if (!k.propia && !U.puedeLlave()) {
    const url = `${location.origin}${location.pathname}#a=${k.quien}&m=${m.symbol}`, b = boton("Copy the link to my loan", () => navigator.clipboard.writeText(url).then(() => { b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy the link to my loan"; }, 1600); }, () => { b.replaceWith(texto(url)); }));
    return [texto(`An agent of your own can do that. It takes a passkey, and this browser has none: open your loan in ${/Android/i.test(navigator.userAgent) ? "Chrome" : "Safari"} and make it there. Your wallet signs nothing.`), b];
  }
  const b = boton("Put Shield behind it", hacer);
  b.disabled = ocupado;
  return [texto(`An agent of your own can do that, from a balance that nobody can see. ${U.CON === "a passkey" ? "A passkey" : U.CON.charAt(0).toUpperCase() + U.CON.slice(1)} makes it${k.propia ? "" : ", and the wallet that borrowed signs nothing"}.`), b,
    k.mira ? el("p", { class: "letra" }, `For ${corta(k.quien)}. Do it only if that address is yours: money of the agent's can go to it.`) : null, k.propia ? null : yaTengo()];
}
const yaTengo = () => el("p", { class: "letra" }, boton("I have an agent for it already", abrirAjena, "enlace"));

// ----- the three things to do with it
async function ir(p) {
  panel = p;
  for (const x of ["entra", "manda", "sale"]) {
    $("pv-" + x).hidden = x !== p;
    $("pt-" + x).setAttribute("aria-selected", x === p);
    $("pt-" + x).tabIndex = x === p ? 0 : -1;
  }
  fallo("");
  if (p === "entra" && yo && !suya(entra)) await direccion(entra);
  pintar();
}
/** The address that is good now for that kind of money. */
const suya = (que) => yo && yo.ingresos.findLast((d) => d.de === DE[que] && !d.para && d.estado === "PENDING_DEPOSIT" && !d.visto && Date.parse(d.caduca) - Date.now() > 30 * 60_000);
async function direccion(que) {
  entra = que;
  if (!yo || suya(que) || ocupado) return pintar();
  ocupado = true;
  pintar();
  try { await pedir({ op: "ingreso", de: que }); } catch (e) { fallo(dice(e)); } finally { ocupado = false; pintar(); }
}

/** The most at once: the rules say 100, with NEAR's fee inside. And what has to be there for `n` dollars, the BNB for the
 * gas included: NEAR gives back what it doesn't use (agente/src/personas.mjs). */
const MAXIMO = 95;
const cuesta = (n) => n * 1.02 + 0.05;
const pide = (n) => cuesta(n) + (conGas() ? 1.5 : 0);
/** The payments that haven't gone out yet, and what is left once they do. */
const vivos = () => (yo ? yo.pagos.filter((x) => x.estado === "espera" || x.estado === "enviando") : []);
const libre = () => { const l = vivos(); return Math.max(0, tengo() - l.reduce((s, x) => s + cuesta(Number(x.cantidad)) + (x.a ? 1.5 : 0), 0) - (l.some((x) => !x.a) && conGas() ? 1.5 : 0)); };
/** What is suggested to send: round, and leaving something behind to defend the loan with. */
function propuesta() {
  const s = libre();
  let tope = MAXIMO;
  while (tope >= 5 && pide(tope) > s) tope -= 5;
  return Math.max(0, tope < 5 ? 0 : Math.min(tope, Math.max(5, Math.floor((s * 0.78) / 5) * 5)));
}
const conGas = () => !enWallet() || E.de.dinero.BNB < POCO_BNB;
/** Why `v` dollars can't go to the wallet now, or null if they can. */
function pega(v) {
  const s = libre(), va = vivos().length > 0;
  return s < 1 ? (va ? "The rest is on its way out already." : "There is nothing in your private balance yet.") : !v ? (propuesta() ? "Write how much." : `There is too little to send: ${dos(s)} USDC.`) : v % 5 || v < 5 ? "Round amounts look like anybody's: 5, 10, 15, 20…" : v > MAXIMO ? `At most ${MAXIMO} at once: with NEAR's fee, that is what your rules let through.`
    : pide(v) > s ? `There are ${dos(s)} USDC${va ? " left" : ""}${conGas() ? ", and some $1.50 of them become BNB for the gas" : ""}.` : null;
}
/** What stays in the balance after sending `v`. */
const queda = (v) => {
  const r = libre() - v - (conGas() ? 1.5 : 0);
  return r >= 1 ? el("b", {}, `The other ${usd(r)} stay hidden, and defend your loan.`) : "Leave something behind: what stays hidden is what defends your loan.";
};
/** The screen stays on while something is on its way, if this browser can. */
const despierta = async () => { try { return await navigator.wakeLock.request("screen"); } catch { return null; } };
/** The first step of a purchase with what is hidden (usar.js): `v` dollars from the private balance to this wallet, now, with
 * the BNB for its gas. It ends when BNB Chain shows them. If the page is closed before that, they get there all the same,
 * and wait in the wallet. */
function traer(v) {
  const gas = conGas();
  return {
    t: `Your agent sends ${v} USDC here${gas ? ", and BNB for the gas" : ""}`,
    async propio(cuenta) {
      const k = E.cadena, habia = num(E.de.dinero.USDC), viejos = new Set(yo.pagos.map((x) => x.id)), luz = await despierta();
      try {
        cuenta("Asking it");
        await enviarse({ cantidad: v, cuando: "ya", gas }).catch((e) => { throw new Error(dice(e)); });
        cuenta("A minute or two");
        for (const fin = Date.now() + 12 * 60_000; Date.now() < fin; await pausa(3000)) {
          if (E.cadena !== k) throw Object.assign(new Error("You closed the wallet, and the money goes on to it by itself."), { avisa: true });
          const x = yo && yo.pagos.find((y) => !viejos.has(y.id));
          if (x && x.estado === "fallido") throw new Error(`NEAR Intents didn't let it through: ${x.fallo}. Nothing has been bought.`);
          // without a session nobody says how the payment goes: BNB Chain does
          if (!x || x.estado === "hecho") await U.leer().catch(() => {});
          if (E.cadena === k && num(E.de.dinero.USDC) > habia + v - 0.01 && (!gas || E.de.dinero.BNB > 0n)) {
            E.deDonde = false; // it is in the wallet now
            return x && x.tx;
          }
          await pedir({ op: "estado" }).catch(() => {});
        }
        throw new Error("Your agent is still at it. When the money gets here, buy with it from this same place.");
      } finally { if (luz) luz.release().catch(() => {}); }
    },
  };
}
function pintarManda() {
  const n = Number($("mando").value.replace(/,/g, "")), luego = $("pv-manda").querySelector(":checked").value === "luego", gas = conGas();
  if (!eligio && document.activeElement !== $("mando")) $("mando").value = propuesta() || "";
  const v = eligio || document.activeElement === $("mando") ? n : propuesta(), t = $("mandar-t"), b = $("b-mandar");
  const mal = pega(v);
  t.replaceChildren(...(mal ? [mal] : [
    luego ? "It goes out by itself some time in the next six hours, even with this page closed. " : "It gets here in a minute or two. Somebody who looks at everything NEAR Intents pays could still guess, by the hour and the amount: later is safer. ",
    gas ? "A little BNB goes with it, for the gas. " : "", queda(v)]));
  b.textContent = mal ? "Send it to this wallet" : `Send ${v} USDC to this wallet`;
  b.disabled = !!mal || ocupado;
  b.classList.toggle("secundario", !$("b-comprar-ya").hidden);
}
async function mandar(e) {
  e.preventDefault();
  if (ocupado) return;
  const cantidad = Number($("mando").value.replace(/,/g, "")), cuando = $("pv-manda").querySelector(":checked").value;
  ocupado = true;
  fallo("");
  pintar();
  try { await enviarse({ cantidad, cuando, gas: conGas() }); eligio = false; } catch (x) { fallo(dice(x)); } finally { ocupado = false; pintar(); }
}

/** How much of it goes out, all of it unless somebody writes something else: {n, todo}, or {mal}, what is wrong with it. */
let parte = false;
function cuantoSale() {
  const s = Math.floor(tengo() * 100) / 100, n = parte ? Number($("salir-n").value.replace(/,(?=\d{3}\b)/g, "").replace(",", ".")) : s;
  return !(n >= 1) ? { mal: "At least a dollar." } : n > s ? { mal: `There are ${usd(s)} hidden.` } : { n, todo: n === s };
}
function pintarSale() {
  const s = tengo(), d = E.de, suelto = deLaWallet(), resta = d && (d.deuda > 0 || d.colateral > 0 || d.acciones > 0), c = cuantoSale();
  // what it defends: the loan that is on the screen, or those that have an address of their own
  const debe = resta || (!!window.shieldSinNombre && window.shieldSinNombre.conAlgo().some((x) => x.deuda > 0));
  // in the app for phones, what is in the wallet is hidden from its first screen
  $("b-volver").hidden = !(suelto >= 1) || !!resta || ajena() || !!E.alAbrir;
  $("b-volver").textContent = `First, bring the ${usd(suelto)} back`;
  $("b-volver").disabled = ocupado || E.ocupado;
  const pend = saliendo();
  $("salir-t").textContent = pend ? `${dos(Number(yo.salida.cantidad))} ${yo.salida.moneda} on their way to ${corta(yo.salida.a)}.`
    : s < 1 ? (ajena() ? "There is nothing to take out." : resta ? "First pay your loan back, take your shares out and sell them, in «Pay back»." : !$("b-volver").hidden ? "" : "There is nothing to take out.")
      : c.mal || `${debe ? `Your loan would be left with ${c.todo ? "nothing" : usd(s - c.n)} behind it. ` : ""}To a new address of yours, to somebody else's, or to a shielded one of Zcash (u1…). Whoever gets it can't tell who paid, and nothing ties it to this wallet.`;
  $("salir-t").classList.toggle("alta", !pend && s >= 1 && !!c.mal);
  $("f-salir").hidden = $("salir-a").hidden = pend || s < 1;
  if (!parte && document.activeElement !== $("salir-n")) $("salir-n").value = dos(Math.floor(s * 100) / 100);
  $("b-salida").hidden = !pend && s < 1;
  $("b-salida").textContent = pend ? "Go on with it" : c.mal || c.todo ? `Take the ${usd(s)} out` : `Send ${usd(c.n)}`;
  $("b-salida").disabled = ocupado || (pend ? yo.moviendo : s >= 1 && !!c.mal);
  $("pv-olvidar").hidden = pend || s >= 1 || (resta && !ajena()) || pendientes().length > 0;
}
async function olvidar() {
  if (ocupado) return;
  // what is at the addresses of its loans is found through it
  const queda = window.shieldSinNombre ? window.shieldSinNombre.conAlgo() : [];
  if (queda.length) return fallo(`There is still something at the address that you have for ${queda.map((x) => U.nombre(x.m)).join(" and ")}. Bring it back first.`);
  ocupado = true;
  fallo("");
  try { await pedir({ op: "olvidar" }); canal = null; desviar(false); vuelta++; mostrados.clear(); } catch (e) { fallo(dice(e)); } finally { ocupado = false; pintar(); }
}
async function salir(e) {
  e.preventDefault();
  if (ocupado) return;
  const a = saliendo() ? yo.salida.a : $("salir-a").value.trim(), wallet = de.toLowerCase(), c = saliendo() ? { todo: true } : cuantoSale();
  if (c.mal) return fallo(c.mal);
  if (!a) return fallo("Where to? An address of BNB Chain (0x…), or of Zcash (u1…).");
  if (a.toLowerCase() === wallet) return fallo("That is this wallet. To send it here, use «To this wallet».");
  ocupado = true;
  fallo("");
  pintar();
  try {
    const cuanto = tengo();
    await terminar(await pedir({ op: "salir", a, ...(c.todo ? {} : { cantidad: c.n.toFixed(2) }) }).catch((e) => insiste(e, (r) => !!r.tarea)).catch((x) => sinFirmar(x, a)), {
      titulo: "Your agent will be able to pay one more address: this one.", escritas: [a.toLowerCase()],
      reglas: () => [`${a}, on ${/^0x/i.test(a) ? "BNB Chain" : "Zcash"}.`, c.todo ? `Then it sends all of it there: ${usd(cuanto)}, less NEAR's fee.` : `Then it sends ${usd(c.n)} there, less NEAR's fee, and the rest stays hidden.`],
      revisar: (f) => {
        const q = deQuienes(f.p || JSON.parse(f.m.payload).policy, f.vs || [], { wallet, salida: a });
        return !q.bien || q.otros.length ? "These rules would let the agent pay somebody else too." : null;
      },
    });
    $("salir-a").value = "";
    parte = false;
  } catch (x) { fallo(dice(x)); } finally { ocupado = false; pintar(); }
}
/** They asked for it before and didn't sign: an enclave of before 0.25.2 keeps that for some minutes, and it can be signed now. */
async function sinFirmar(x, a) {
  if (!/waiting for you/i.test(x.message)) throw x;
  const r = await pedir({ op: "estado" }), f = r.tarea && r.tarea.firma, a1 = f && f.sal && f.sal.address;
  if (!f) throw x;
  if (a1 && a1.toLowerCase() !== a.toLowerCase()) throw new Error(`What you asked for before, to ${corta(a1)}, is still waiting to be signed. It is forgotten in some minutes: ask for this one then.`);
  return r;
}
/** What there is in the wallet itself. Null while the screen has one of its loans, which live at addresses of their own. */
const enWallet = () => (E.de && (!E.de.quien || !E.cadena || E.de.quien.toLowerCase() === E.cadena.quien.toLowerCase()) ? E.de : null);
/** The dollars of the wallet, whichever they are. */
const deLaWallet = () => (enWallet() ? num(E.de.dinero.USDC) + num(E.de.dinero.USDT) : 0);
/** What fits in the private balance: its rules let a hundred dollars through at once, and it is new. */
const CABEN = 100;
const cabe = () => Math.max(0, Math.floor(Math.min(deLaWallet(), CABEN - tengo()) * 100 + 1e-6) / 100);
/** Money of the wallet, to the private balance: `n` dollars of it, or all. The wallet signs it here, to an address of NEAR's
 * that is only this agent's. */
async function esconder(n = Infinity) {
  if (ocupado || E.ocupado || !enWallet()) return;
  const pasos = [];
  let falta = n;
  try {
    for (const que of ["usdc", "usdt"]) {
      const suyo = E.de.dinero[DE[que]], hay = num(suyo), x = Math.min(hay, falta);
      if (x < 0.5) continue;
      await direccion(que);
      const d = suya(que);
      if (!d) return;
      falta -= x;
      // all of it is all of it, to the last decimal
      pasos.push({ t: `Hide ${dos(x)} ${DE[que]}`, tx: () => ({ to: L.DINERO[DE[que]].token, data: A.llamada("transfer(address,uint256)", d.direccion, x > hay - 0.005 ? suyo : L.atomico(x.toFixed(2))) }) });
    }
    if (!pasos.length) return;
    const van = Math.min(n, deLaWallet());
    await U.firmar(pasos, () => { escondido = { n: van, t: Date.now(), habia: tengo() }; });
    pedir({ op: "estado" }).catch(() => {});
    pintar();
  } catch (e) { fallo(dice(e)); }
}
const volver = () => esconder();

// ----- what it shows
const hora = (iso) => new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
/** Paints a part again only if what it shows has changed: whoever is reading or typing isn't interrupted. */
function si(cambia, id, hacerlo) {
  const t = JSON.stringify(cambia);
  if (mostrados.get(id) === t) return;
  mostrados.set(id, t);
  hacerlo();
}
function pintar() {
  const k = E.cadena, hay = suyo(), suya = !!(k && k.propia), mia = suya || hay || (ajena() && haciendo);
  // one that has an agent and has come in by another door, or that may have one: this browser doesn't know
  const g = suya && !hay && !canal && !ocupado && !sinEllo && W.guardada();
  if (g && g.agente !== false) sinEllo = g.agente ? "This wallet has an agent." : QUIZA;
  $("privado").hidden = !mia || !(hay || abierto || sinEllo || ocupado);
  // sent straight to it is the only way without an agent; with one, it waits folded
  $("directo").classList.toggle("mirar", !$("privado").hidden);
  if (mia) si(!$("privado").hidden, "directo", () => { $("directo").open = $("privado").hidden; });
  if (!mia) return;
  // one thing at a time: while something waits to be signed, or is being made, the rest steps aside
  const firmando = !$("pv-firma").hidden;
  $("pv-nuevo").hidden = hay || (sinEllo && sinEllo !== QUIZA) || firmando || !abierto || !suya || $("pv-pasos").hasChildNodes();
  $("pv-sin").hidden = hay || !sinEllo || !suya;
  $("pv-sin-t").textContent = sinEllo || "";
  $("pv-mio").hidden = !hay || firmando;
  if (!hay) return;
  $("pv-nym").checked = quiere();
  $("pv-nym").parentElement.hidden = !suya; // another wallet asks and signs by its own road
  $("pv-saldo").textContent = yo.saldo ? usd(tengo()) : "…";
  const d = E.de, listo = deLaWallet();
  // with what the wallet has already, or straight from here
  $("b-comprar-ya").hidden = !(d && suya && !suyas() && (listo >= 5 || (propuesta() && !vivos().length)) && !d.deuda && !d.colateral && !d.acciones);
  $("b-comprar-ya").textContent = listo >= 5 ? `Buy a share with your ${usd(listo)}` : "Buy a share with it";
  const fin = yo.hasta && Date.parse(yo.hasta) - Date.now() < 30 * 86_400_000 ? ` Your agent's key ends on ${new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" }).format(new Date(yo.hasta))}: take your money out before that day.` : "";
  $("pv-que").textContent = (tengo() >= 1 ? "Nobody can see it. What stays in it stands behind your loan." : "Nobody can see what you put here.") + fin;
  if (panel === "entra") pintarEntra();
  if (panel === "manda") pintarManda();
  if (panel === "sale") pintarSale();
  pintarMovimientos();
}
/** What is in the wallet already, in sight, and one button to hide it. Bringing it from somewhere else comes after. */
let escribio = false;
function pintarOcultar() {
  // what has been hidden takes a minute or two to be there, or longer if NEAR is slow: nobody waits for it in front of this
  if (escondido && (tengo() > escondido.habia + 0.5 || Date.now() - escondido.t > 15 * 60_000)) escondido = null;
  $("pv-entrando").hidden = !escondido;
  if (escondido) $("pv-entrando").textContent = `${usd(escondido.n)} on their way in. A minute or two, and you can leave this screen.`;
  const hay = E.cadena && !E.cadena.mira && !escondido ? cabe() : 0, en = $("oculto-n"), viene = yo.ingresos.some((d) => d.estado === "PROCESSING" || (d.visto && d.estado === "PENDING_DEPOSIT"));
  const antes = $("pv-fuera").classList.contains("mirar"), pliega = hay >= 1 || !!escondido;
  $("f-ocultar").hidden = hay < 1;
  $("pv-fuera").classList.toggle("mirar", pliega);
  if (antes !== pliega) $("pv-fuera").open = !pliega;
  if (hay < 1) { escribio = false; return; }
  const solo = num(E.de.dinero.USDC) < 0.5 ? "USDT" : num(E.de.dinero.USDT) < 0.5 ? "USDC" : "dollars";
  $("oculto-u").textContent = solo;
  if (!escribio && document.activeElement !== en) en.value = hay.toFixed(2);
  const n = Number(en.value.replace(/,(?=\d{3}\b)/g, "").replace(",", ".")), b = $("b-ocultar"), mal = !(n >= 1) ? "At least one." : n > hay + 0.005 ? (deLaWallet() > hay + 0.005 ? `Up to ${dos(hay)}: this is new, and it holds ${CABEN} dollars at the most.` : `This wallet has ${dos(hay)}.`) : "";
  $("ocultar-t").textContent = mal || (E.de.deuda ? "They are in this wallet, where everybody sees them. Hidden, they defend your loan." : "They are in this wallet, where everybody sees them. Once hidden, nobody knows how much there is, or when it pays.");
  b.textContent = mal ? "Hide it" : `Hide ${dos(n)} ${solo}`;
  b.disabled = !!mal || ocupado || E.ocupado || viene;
}
function pintarEntra() {
  pintarOcultar();
  const d = suya(entra), zec = entra === "zec";
  for (const x of $("pv-entra").querySelectorAll("input")) x.checked = x.value === entra;
  si([entra, d && d.direccion, ocupado], "qr", () => {
    $("pv-recibir").hidden = !d;
    if (!d) { $("pv-espera").textContent = ocupado ? "Asking NEAR Intents for an address…" : ""; return; }
    $("pv-qr").replaceChildren(U.qr(d.direccion));
    $("pv-dir").textContent = d.direccion;
    $("pv-donde").replaceChildren(...(zec
      ? ["Send ZEC here from a ", el("b", {}, "shielded balance"), ", in Zodl or another Zcash wallet. Not even Zcash says who sent it, and it lands as USDC."]
      : [`Send ${DE[entra]} here on `, el("b", {}, "BNB Smart Chain (BEP-20)"), ", from an exchange or another wallet. $40 is enough to try all of it. No more than $100: this is new."]));
    const minimo = Math.ceil(Number(d.minimo) * (zec ? 1e4 : 100)) / (zec ? 1e4 : 100); // NEAR says it to the last decimal
    $("pv-min").textContent = `${minimo > (zec ? 0.0001 : 0.01) ? `At least ${minimo} ${d.de}. ` : ""}One payment only, until ${new Intl.DateTimeFormat("en-US", { weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(d.caduca))}.`;
  });
  if (d) $("pv-espera").textContent = "Nothing has come to it yet. This page looks every few seconds.";
}
/** When something was, to put it in order: what hasn't ended yet goes last. */
const cuando = (iso) => (iso ? Date.parse(iso) : Infinity);
function pintarMovimientos() {
  const l = [
    ...yo.ingresos.filter((d) => d.visto || d.estado === "SUCCESS" || d.estado === "PROCESSING" || d.estado === "REFUNDED").map((d) => ({
      t: d.estado === "SUCCESS" ? `${d.llego ? dos(Number(d.llego)) : "The"} ${d.de === "USDT" ? "USDT" : "USDC"} came in${d.de === "ZEC" ? ", from ZEC" : ""}` : d.estado === "REFUNDED" ? `${d.de} that came back` : `${d.de} on its way in`, q: d.cuando ? hora(d.cuando) : "A minute more", c: d.estado === "SUCCESS" ? "si" : "ahora", o: cuando(d.cuando || d.visto),
    })),
    ...yo.pagos.filter((x) => x.estado !== "quitado").map((x) => ({
      t: `${x.cantidad} USDC to ${x.a ? "a loan of yours" : "this wallet"}`, c: x.estado === "hecho" ? "si" : x.estado === "fallido" ? "" : "ahora", o: cuando(x.cuando),
      q: x.estado === "hecho" ? (x.tx ? enlace(`https://bscscan.com/tx/${x.tx}`, "It is here") : "It is here") : x.estado === "fallido" ? `Not sent: ${x.fallo}` : x.estado === "enviando" ? (x.fallo ? `Trying again: ${x.fallo}` : "On its way") : x.antes
        ? el("span", {}, `Some time before ${hora(x.antes)}. `, (() => { const b = el("button", { class: "enlace", type: "button" }, "Take it back"); b.onclick = () => pedir({ op: "quitar", id: x.id }).catch((e) => fallo(dice(e))); return b; })()) : "On its way",
    })),
    ...(yo.salida ? [{ t: `${dos(Number(yo.salida.cantidad))} ${yo.salida.moneda} out, to ${corta(yo.salida.a)}`, c: yo.salida.estado === "hecha" ? "si" : "ahora", o: Infinity, q: yo.salida.estado !== "hecha" ? { abierta: "Signed", cambiando: "Becoming ZEC", cambiada: "Becoming ZEC" }[yo.salida.estado] || "On its way"
      : yo.salida.tx && yo.salida.red !== "zec" ? enlace(`https://bscscan.com/tx/${yo.salida.tx}`, "Sent") : `Sent${yo.salida.llego ? `: ${Number(yo.salida.llego)} ${yo.salida.red === "zec" ? "ZEC" : yo.salida.moneda}` : ""}` }] : []),
  ].sort((a, b) => (a.o === b.o ? 0 : a.o - b.o)).slice(-4);
  si([yo.ingresos, yo.pagos, yo.salida], "mov", () => $("pv-mov").replaceChildren(...l.map((x) => {
    const q = el("span", {}, x.q);
    return el("li", { class: `${x.c}${q.textContent.length > 24 ? " larga" : ""}` }, el("strong", {}, x.t), q);
  })));
}

// ----- behind the loan
const parrafo = (...x) => el("p", { class: "pista" }, ...x);
const boton = (t, f, clase = "boton") => { const b = el("button", { type: "button", class: clase }, t); b.addEventListener("click", f); return b; };
/** The agent's side of the loan that is on the screen, if it is at the address that it stands behind. */
const deEsta = () => { const x = yo && E.m && yo.prestamos.find((y) => y.mercado.toLowerCase() === E.m.id.toLowerCase()); return x && (!x.de || !E.de || !E.de.quien || x.de.toLowerCase() === E.de.quien.toLowerCase()) ? x : null; };
const defendida = () => { const x = deEsta(); return !!(x && x.vigilado); };
async function vigilar(si) {
  U.fallo("");
  try { await pedir({ op: "vigilar", mercado: deEsta().mercado, si }); } catch (e) { U.fallo(dice(e)); }
  U.pintar();
}
/** How far down the loan holds with what is hidden: Lista doesn't keep loans under its minimum, and on Venus what would be left
 * under some dollars is paid too, so it is all or down to that. */
function aguanta() {
  const d = E.de, r = tengo() * 0.97, paga = r >= d.deuda ? d.deuda : Math.min(r, Math.max(0, d.deuda - d.minimo));
  return { paga, limite: U.cuentas(0, -paga).limite };
}
/** Whether the agent has ever heard of that market. */
const conoce = (m) => !DEFIENDE[m.id.toLowerCase()] || !yo || yo.prestamos.some((y) => y.mercado.toLowerCase() === m.id.toLowerCase());
function defensa(caja) {
  const d = E.de, x = deEsta(), c = U.cuentas(), u = E.m.loanSymbol;
  // an agent of before knows nothing of Venus until its owner says so, with one signature
  if (!conoce(E.m)) return caja.replaceChildren(...(yo.reglas && yo.reglas.venus ? [parrafo(`Your agent was made before there were loans on ${U.lugar(E.m)} here. Sign it once, and it can stand behind them too.`), boton("Let it stand behind these too", () => { U.abrir("dinero", true); separar().then(() => U.leer()).then(() => U.abrir("defender")).catch(() => {}); })] : [parrafo("Your agent will be able to stand behind loans on Venus in a while: Shield's enclave has to be brought up to date first.")]));
  if (!x && DEFIENDE[E.m.id.toLowerCase()]) return caja.replaceChildren(parrafo("Your agent stands behind the loans that have an address of their own. This one is the wallet's, in sight of everybody: pay it back, and open it again with no name on it."));
  if (!x) return caja.replaceChildren(parrafo(`Your agent can't stand behind this one: it pays USDC, and only for ${yo.prestamos.map((y) => y.simbolo.replace(/B$/, "")).join(", ")}.`));
  const ultima = yo.rescates.filter((y) => y.market.toLowerCase() === x.mercado.toLowerCase()).at(-1);
  // with nothing owed there is nothing to pay, but it would stand behind the next one: whoever doesn't want it can say so
  if (!d.deuda) return caja.replaceChildren(ultima ? salvada(ultima) : parrafo("There is nothing to defend yet. Borrow first."), ...(x.vigilado ? [parrafo("Your agent is still watching. If you borrow again here, it will stand behind it."), boton("Stop watching it", () => vigilar(false), "enlace")] : []));
  const s = tengo(), h = aguanta();
  if (!x.vigilado) {
    return caja.replaceChildren(el("p", { class: "suceso" }, `Everyone can see that your loan breaks at ${usd(c.limite)}.`),
      parrafo("Put your agent behind it. It pays from your private balance, to a vault that nobody can find beforehand, and only if ", U.enFrase(E.m), " comes close. ", s >= 1 ? `There are ${usd(s)} in it.` : "There is nothing in it yet."),
      boton("Defend it", () => vigilar(true)));
  }
  // an agent with nothing to pay with defends nothing, and the page says it first. Unless it has just spent all of it here
  if (s < 1 && !(x.estado === "salvando" && Date.now() - conDinero < 5 * 60_000)) {
    return caja.replaceChildren(...(ultima ? [salvada(ultima)] : []), el("p", { class: "suceso" }, "Your agent is watching, and it has nothing to pay with."),
      parrafo(`Everyone sees your loan break at ${usd(c.limite)}, and right now that is where it breaks. `, el("b", {}, "Hide some money behind it"), ": with a few dollars it holds further down, and nobody knows how far."),
      boton(deLaWallet() >= 1 ? `Hide the ${usd(cabe())} of this wallet` : "Hide some money", () => { U.abrir("dinero", true); ir("entra"); }), boton("Stop watching it", () => vigilar(false), "enlace"));
  }
  const mira = x.mirado ? `It looked ${Math.max(1, Math.round((Date.now() - Date.parse(x.mirado)) / 1000)) < 90 ? "less than a minute ago" : `at ${hora(x.mirado)}`}` : "It looks at it once a minute";
  if (x.estado === "salvando") return caja.replaceChildren(el("p", { class: "suceso" }, "It is close, and your agent is paying."), parrafo(`From your private balance to a sealed vault, and from there to ${U.lugar(E.m)}. It takes a minute or two.`));
  caja.replaceChildren(
    ...(ultima ? [salvada(ultima)] : [el("p", { class: "suceso" }, "Your agent is behind it, and nothing on BNB Chain says so.")]),
    parrafo(`Everyone sees it break at ${usd(c.limite)}. `, h.paga >= 0.5 ? el("b", {}, h.paga >= d.deuda ? "What is hidden could pay all of it back." : `With what is hidden, it holds down to ${usd(h.limite)}.`)
      // so close to the least that Lista lends, there is no paying a part of it
      : d.deuda < d.minimo + 0.5 ? el("span", { class: "alta" }, `${E.m.casa ? `Less than ${usd(d.minimo)} isn't worth keeping` : `Lista keeps no loan under ${usd(d.minimo)}`}, so the next time your agent has to pay all ${usd(d.deuda)} of it, and there are ${usd(s)} hidden. Put some more in, or pay it back.`)
        : el("span", { class: "alta" }, "What is hidden is too little to hold it: put some more in.")),
    parrafo(`${mira}, and it steps in some points before the limit. `, x.fallo ? el("span", { class: "alta" }, `Last time: ${x.fallo}.`) : ""),
    boton("Stop defending it", () => vigilar(false), "enlace"));
}
function salvada(y) {
  const u = y.lastRescue, b = boton("Check it yourself", async () => {
    try {
      const { prueba } = await pedir({ op: "prueba", vault: y.vault });
      // the page that checks it is another one of this site: it finds it here, and nobody else has it
      localStorage.setItem("shield.mio", JSON.stringify(prueba));
      location.href = `verificar.html#vault=${y.vault}&mine`;
    } catch (e) { U.fallo(dice(e)); }
  }, "boton secundario");
  return el("div", { class: "salvada" }, el("p", { class: "suceso" }, `Your agent paid ${dos(Number(u.repaid))} ${u.asset} of your debt, at ${hora(u.at)}.`),
    parrafo("From money that nobody could see until then. ", enlace(`https://bscscan.com/tx/${u.rescueTx}`, "The rescue"), " is on BscScan. Nothing was sold."), b);
}

// ----- the page
$("b-agente").addEventListener("click", hacer);
$("b-reabrir").addEventListener("click", () => U.nueva({ agente: true }));
for (const x of ["entra", "manda", "sale"]) $("pt-" + x).addEventListener("click", () => ir(x));
$("pv-entra").addEventListener("change", (e) => { if (e.target.name === "de-que") direccion(e.target.value); });
$("pv-copiar").addEventListener("click", () => U.copiar($("pv-copiar"), $("pv-dir").textContent));
$("pv-manda").addEventListener("submit", mandar);
$("pv-manda").addEventListener("input", (e) => { if (e.target.id === "mando") eligio = true; pintarManda(); });
$("pv-sale").addEventListener("submit", salir);
$("salir-n").addEventListener("input", () => { parte = true; pintar(); });
$("b-volver").addEventListener("click", volver);
$("f-ocultar").addEventListener("submit", (e) => { e.preventDefault(); if ($("b-ocultar").disabled) return; escribio = false; esconder(Number($("oculto-n").value.replace(/,(?=\d{3}\b)/g, "").replace(",", "."))); });
$("oculto-n").addEventListener("input", () => { escribio = true; pintarOcultar(); });
$("b-olvidar").addEventListener("click", olvidar);
$("pv-nym").addEventListener("change", (e) => {
  try { localStorage.setItem(LUGAR, e.target.checked ? "si" : "no"); } catch { /* private browsing: it lasts as long as this page */ }
  desviar(e.target.checked);
});
$("b-comprar-ya").addEventListener("click", () => U.abrir("comprar", true));
$("b-fuera").addEventListener("click", () => { U.abrir("dinero", true); ir("sale"); });

window.shieldPrivado = {
  /** For what is done at the address of each loan (sinnombre.js). */
  yo: () => yo, suyas, separar, enMarcha, pedir, seguir, insiste, camino, libre, cuesta, dice,
  /** Whether the agent is doing something that has to end first. */
  ocupado: () => ocupado,
  abrir, cerrar, pintar, defensa, defendida, comprobada, volver,
  hay: suyo, abierto: () => abierto, lleno: () => sabido && !abierto, oculto: tengo,
  haciendo: () => haciendo, oferta, yaTengo,
  /** Puts the agent behind the loan that is on the screen. */
  /** Whether it can stand behind the loan that is on the screen: one that is at an address it knows, or will with one signature. */
  alcanza: () => !!deEsta() || !conoce(E.m),
  ponerse: () => (deEsta() && !deEsta().vigilado ? vigilar(true) : null),
  /** What could be hidden of the wallet that is open. */
  cabe,
  /** Another wallet comes in: what was open of somebody else's is closed. */
  soloDe: (a) => { if (de && de.toLowerCase() !== a.toLowerCase()) cerrar(); else if (!haciendo) fallo(""); },
  /** Somebody has opened a wallet that this browser didn't know: whether it has an agent, only its enclave can say. */
  puedeTener: () => { if (!yo) sinEllo = QUIZA; },
  /** To buy with it, without going through the wallet first by hand: what is suggested, what is wrong with an amount, what
   * happens before the purchase, and the step that does it. */
  propuesta, pega, traer,
  /** Whether the agent stands behind the loan of that market. */
  vigila: (mercado) => !!yo && yo.prestamos.some((x) => x.mercado.toLowerCase() === mercado.toLowerCase() && x.vigilado),
  /** What is on its way to the wallet, said; null if nothing is. */
  viene: () => { const x = vivos().find((y) => !y.a); return x ? (x.antes ? `${x.cantidad} USDC come here some time before ${hora(x.antes)}.` : `${x.cantidad} USDC are on their way here.`) : null; },
  antes: (v) => [`Your agent brings ${v} USDC to this wallet first${conGas() ? ", with a little BNB for the gas" : ""}: a minute or two, with this page open. `, queda(v)],
  /** Whether nothing on BNB Chain says whose the wallet is: its money came from NEAR Intents. */
  anonima: () => !!yo && yo.pagos.some((x) => x.estado === "hecho"),
  /** The markets that the agent can defend, in place of others of the same share. */
  mercados: (l, radar) => l.map((m) => { const x = yo && yo.prestamos.find((y) => y.simbolo === m.symbol); return (x && !m.casa && radar.markets.find((y) => y.id.toLowerCase() === x.mercado.toLowerCase())) || m; }),
  /** What is suggested to borrow: far enough from the line for the agent not to pay at once. */
  propone: (m) => (m.casa ? 0.98 * (Number(m.lltv) / 1e18 - 0.09) - 0.08 : 0.9 * (Number(m.lltv) / 1e18 - 0.06) - 0.05),
  /** Where the loan breaks with what is hidden behind it. */
  limite: () => aguanta().limite,
  /** Whether what was hidden from this phone a moment ago is still on its way in. */
  entrando: () => !!escondido || (!!yo && yo.ingresos.some((d) => d.estado === "PROCESSING" || (d.visto && d.estado === "PENDING_DEPOSIT"))),
  ir: (p, cuando) => {
    U.abrir("dinero");
    if (cuando) $("pv-manda").querySelector(`[value=${cuando}]`).checked = true;
    return ir(p);
  },
};
preguntar();
// one that opens with a tap has everything ready by then
if ((W.guardada() || {}).agente) comprobada().catch(() => {});
