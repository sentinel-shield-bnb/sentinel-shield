// «Yours», with an agent of your own. The passkey that makes the wallet (cartera.js) owns an agent on NEAR Intents too,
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

let canal = null, yo = null, abierto = false, enclave = null, contrato = null;
/** Whose this session is, if it is anybody's yet: the wallet that opened it. */
let de = null;
let panel = "entra", entra = "usdc", ocupado = false, eligio = false;
/** Why whoever has an agent can't talk to it now, in their words; null while nothing is wrong. */
let sinEllo = null;
const NO_CONTESTA = "Your agent doesn't answer: its enclave may be restarting. The wallet works without it.";
const mostrados = new Map(); // what each part shows now, so that it is only painted again when it changes

// ----- the enclave
const cargar = async () => {
  // reto.js needs comprobar.js, and both what app.html has brought already
  await Promise.all([U.guion("tee.js"), U.guion("dcap.js"), U.guion("comprobar.js")]);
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
function saber(r) {
  const antes = JSON.stringify(yo), vacia = tengo() < 1;
  yo = r.yo;
  W.anotarAgente(!!yo);
  if (JSON.stringify(yo) === antes) return;
  // the money they were waiting for has come: what comes next is sending some to the wallet
  if (vacia && tengo() >= 1 && panel === "entra") ir("manda");
  else pintar();
  // a payment that has got here, or a rescue, have changed what BNB Chain says too
  const hechos = (x) => (x ? x.pagos.filter((y) => y.estado === "hecho").length + x.rescates.length : 0);
  if (hechos(yo) > hechos(JSON.parse(antes)) && !E.ocupado) U.leer().catch(() => {});
  else if (E.de) U.pintar();
}
/** Whether somebody new can have one. The page offers it only then. */
async function preguntar() {
  try {
    const r = await fetch("tee-app.json", { cache: "no-store" }), o = r.ok ? String((await r.json()).origen).replace(/\/+$/, "") : "";
    if (/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(o)) abierto = (await (await fetch(`${o}/people`, { cache: "no-store" })).json()).open === true;
  } catch { abierto = false; }
  pintar();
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
    await hablar(async (reto) => {
      w = await W.abrir(U.direccionDe, { reto });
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
    if (/not one this enclave knows/.test(e.message)) { W.anotarAgente(false); desviar(false); } else sola();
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
const pendientes = () => (yo ? yo.pagos.filter((x) => x.estado === "enviando" || (x.estado === "espera" && !x.antes)) : []);
const enCamino = () => (yo ? yo.ingresos.filter((d) => d.estado === "PENDING_DEPOSIT" || d.estado === "PROCESSING") : []);
const saliendo = () => !!(yo && yo.salida && yo.salida.estado !== "hecha");
const moviendo = () => !!yo && (pendientes().length > 0 || saliendo() || yo.moviendo || (panel === "entra" && $("mia").open && enCamino().length > 0) || yo.prestamos.some((x) => x.estado === "salvando"));
const tengo = () => (yo && yo.saldo ? Number(yo.saldo.usdc) + Number(yo.saldo.usdt) : 0);

// ----- making it, and everything that is signed
const paso = (t, i, que = "") => { $("pv-pasos").replaceChildren(...t.map((x, k) => el("li", { class: k < i ? "si" : k === i ? "ahora" : null }, el("strong", {}, x), el("span", {}, k === i ? que : "")))); pintar(); };

/** What the page itself asks of some rules, besides what reto.js works out: who they let the agent pay. */
function deQuienes(p, vs, { wallet, salida = null }) {
  const suyos = new Set([wallet, ...vs.filter((x) => x.prestatario.toLowerCase() === wallet && x.dueno.toLowerCase() === wallet).map((x) => x.v)].map((a) => a.toLowerCase()));
  const l = p.destinations.mode === "only" ? p.destinations.list : [{}];
  const otros = l.filter((d) => !(d.action === "withdraw" && (suyos.has(String(d.address).toLowerCase()) || (salida && String(d.address).toLowerCase() === salida.toLowerCase()))));
  return { otros, vaults: suyos.size - 1, bien: p.confidential === true && p.actions.every((a) => ["withdraw", "swap"].includes(a)) };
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
  if (!(await responda(`Sign with ${CON}`, "Not now"))) throw Object.assign(new Error("cancelled"), { name: "NotAllowedError" });
  const cred = await navigator.credentials.get({ publicKey: opcionesDeFirma(firma.o) });
  return empaquetar({ tipo: "firma", c: firma.c, credential: respuestaDeFirma(cred) });
}
/** Waits for one of the two buttons under what is asked. */
async function responda(si, no) {
  $("b-firmar").textContent = si;
  $("b-no-firmar").textContent = no;
  $("pv-firma").hidden = false;
  pintar();
  $("pv-firma").scrollIntoView({ block: "nearest", behavior: U.quieto ? "auto" : "smooth" });
  try {
    return await new Promise((ok) => { $("b-firmar").onclick = () => ok(true); $("b-no-firmar").onclick = () => ok(false); });
  } finally { $("pv-firma").hidden = true; pintar(); }
}
/** Follows a task until it ends: what the enclave asks for on the way is signed or answered here. */
async function terminar(r, como) {
  while (r.tarea && !r.tarea.fin) {
    if (r.tarea.firma) {
      const bloque = await firmar(r.tarea.firma, como);
      if (como.firmada) como.firmada();
      r = await pedir({ op: "firma", bloque });
    } else if (r.tarea.pregunta) {
      $("pv-firma-t").textContent = r.tarea.pregunta;
      $("pv-reglas").replaceChildren();
      $("pv-aviso").replaceChildren();
      r = await pedir({ op: "respuesta", si: await responda("Yes", "No") });
    } else { await pausa(1500); r = await pedir({ op: "estado" }); }
  }
  if (r.tarea && !r.tarea.fin.ok) throw new Error(r.tarea.fin.error);
  return r;
}

const PASOS = ["Check the enclave", "It writes your agent's rules", "You sign them", "NEAR Intents opens it"];
async function hacer() {
  if (ocupado) return;
  const g = W.guardada(), wallet = E.cadena.quien;
  ocupado = true;
  fallo("");
  $("b-agente").disabled = true;
  try {
    if (!g || g.direccion.toLowerCase() !== wallet.toLowerCase()) throw new Error("Open the wallet of this device first.");
    if (!g.publica) { $("pv-otra").hidden = false; throw new Error("This wallet was made before there were agents, or on another device, and its passkey only gives what an agent needs when it is made."); }
    paso(PASOS, 0, "A few seconds");
    await hablar();
    paso(PASOS, 1);
    const r = await pedir({ op: "crear", credential_id: g.id, public_key: g.publica, wallet });
    if (r.tarea && r.tarea.firma) paso(PASOS, 2);
    await terminar(r, {
      titulo: `These are its rules. Only ${CON} can change them.`,
      firmada: () => paso(PASOS, 3, "Some ten seconds"),
      reglas: (f) => {
        const { vaults } = deQuienes(f.p, f.vs || [], { wallet: wallet.toLowerCase() }), max = Object.values(f.p.limits.per_transaction).map((x) => num(BigInt(x))).reduce((a, b) => Math.max(a, b));
        return [`It can send money to this wallet, and to ${vaults} sealed vaults that can only pay your own loans. To nobody else.`, `At most ${usd(max)} at once, and ${usd(Number(f.p.budget.daily_usd))} a day.`, "The key it acts with was made inside the enclave, can't leave it, and lasts 90 days. Shield's owner can't use it, or see your money."];
      },
      revisar: (f) => {
        const q = deQuienes(f.p, f.vs || [], { wallet: wallet.toLowerCase() });
        return !q.bien || q.otros.length || f.o.allowCredentials.some((c) => c.id !== g.id) ? "These rules would let the agent do more than it should." : null;
      },
    });
    de = wallet;
    $("pv-pasos").replaceChildren();
    seguir();
    // Lista has several markets for some shares: from now on, the ones that the agent can defend
    ocupado = false;
    await U.entrar(E.cadena, "Your wallet");
    $("mia").open = true;
    await ir("entra");
  } catch (e) {
    $("pv-pasos").replaceChildren();
    if (!yo) canal = null;
    fallo(dice(e));
  } finally { ocupado = false; $("b-agente").disabled = false; pintar(); }
}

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
const suya = (que) => yo && yo.ingresos.findLast((d) => d.de === DE[que] && d.estado === "PENDING_DEPOSIT" && !d.visto && Date.parse(d.caduca) - Date.now() > 30 * 60_000);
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
const pide = (n) => n * 1.02 + 0.05 + (conGas() ? 1.5 : 0);
/** What is suggested to send: round, and leaving something behind to defend the loan with. */
function propuesta() {
  const s = tengo();
  let tope = MAXIMO;
  while (tope >= 5 && pide(tope) > s) tope -= 5;
  return Math.max(0, tope < 5 ? 0 : Math.min(tope, Math.max(5, Math.floor((s * 0.78) / 5) * 5)));
}
const conGas = () => !E.de || E.de.dinero.BNB < POCO_BNB;
function pintarManda() {
  const s = tengo(), n = Number($("mando").value.replace(/,/g, "")), luego = $("pv-manda").querySelector(":checked").value === "luego", gas = conGas();
  if (!eligio && document.activeElement !== $("mando")) $("mando").value = propuesta() || "";
  const v = eligio || document.activeElement === $("mando") ? n : propuesta(), t = $("mandar-t"), b = $("b-mandar");
  const mal = s < 1 ? "There is nothing in your private balance yet." : !v ? (propuesta() ? "Write how much." : `There is too little to send: ${dos(s)} USDC.`) : v % 5 || v < 5 ? "Round amounts look like anybody's: 5, 10, 15, 20…" : v > MAXIMO ? `At most ${MAXIMO} at once: with NEAR's fee, that is what your rules let through.`
    : pide(v) > s ? `There are ${dos(s)} USDC${gas ? ", and some $1.50 of them become BNB for the gas" : ""}.` : null;
  t.replaceChildren(...(mal ? [mal] : [
    luego ? "It goes out by itself some time in the next six hours, even with this page closed. " : "It gets here in a minute or two. Somebody who looks at everything NEAR Intents pays could still guess, by the hour and the amount: later is safer. ",
    gas ? "A little BNB goes with it, for the gas. " : "", s - v >= 1 ? el("b", {}, `The other ${usd(s - v - (gas ? 1.5 : 0))} stay hidden, and defend your loan.`) : "Leave something behind: what stays hidden is what defends your loan."]));
  b.textContent = mal ? "Send it to this wallet" : `Send ${v} USDC to this wallet`;
  b.disabled = !!mal || ocupado;
}
async function mandar(e) {
  e.preventDefault();
  if (ocupado) return;
  const cantidad = Number($("mando").value.replace(/,/g, "")), cuando = $("pv-manda").querySelector(":checked").value;
  ocupado = true;
  fallo("");
  pintar();
  try { await pedir({ op: "mandar", cantidad, cuando, gas: conGas() }); eligio = false; } catch (x) { fallo(dice(x)); } finally { ocupado = false; pintar(); }
}

function pintarSale() {
  const s = tengo(), d = E.de, enWallet = d ? num(d.dinero.USDC) + num(d.dinero.USDT) : 0, resta = d && (d.deuda > 0 || d.colateral > 0 || d.acciones > 0);
  $("b-volver").hidden = !(enWallet >= 1) || !!resta;
  $("b-volver").textContent = `First bring back the ${usd(enWallet)} of this wallet`;
  $("b-volver").disabled = ocupado || E.ocupado;
  const pend = saliendo();
  $("salir-t").textContent = pend ? `${dos(Number(yo.salida.cantidad))} ${yo.salida.moneda} on their way to ${corta(yo.salida.a)}.`
    : s < 1 ? (resta ? "First pay your loan back, take your shares out and sell them, in «Pay back»." : enWallet >= 1 ? "" : "There is nothing to take out.")
      : `${resta ? "Your loan would be left with nothing behind it. " : ""}To a new address of yours, or to a shielded one of Zcash (u1…), and nothing ties it to this wallet.`;
  $("salir-a").hidden = pend || s < 1;
  $("b-salida").hidden = !pend && s < 1;
  $("b-salida").textContent = pend ? "Go on with it" : `Take the ${usd(s)} out`;
  $("b-salida").disabled = ocupado || (pend && yo.moviendo);
  $("pv-olvidar").hidden = pend || s >= 1 || resta || pendientes().length > 0;
}
async function olvidar() {
  if (ocupado) return;
  ocupado = true;
  fallo("");
  try { await pedir({ op: "olvidar" }); canal = null; desviar(false); vuelta++; mostrados.clear(); } catch (e) { fallo(dice(e)); } finally { ocupado = false; pintar(); }
}
async function salir(e) {
  e.preventDefault();
  if (ocupado) return;
  const a = saliendo() ? yo.salida.a : $("salir-a").value.trim(), wallet = de.toLowerCase();
  if (!a) return fallo("Where to? An address of BNB Chain (0x…), or of Zcash (u1…).");
  if (a.toLowerCase() === wallet) return fallo("That is this wallet. To send it here, use «To this wallet».");
  ocupado = true;
  fallo("");
  pintar();
  try {
    const cuanto = tengo();
    await terminar(await pedir({ op: "salir", a }), {
      titulo: "Your agent will be able to pay one more address: this one.", escritas: [a.toLowerCase()],
      reglas: () => [`${a}, on ${/^0x/i.test(a) ? "BNB Chain" : "Zcash"}.`, `Then it sends all of it there: ${usd(cuanto)}, less NEAR's fee.`],
      revisar: (f) => {
        const q = deQuienes(f.p || JSON.parse(f.m.payload).policy, f.vs || [], { wallet, salida: a });
        return !q.bien || q.otros.length ? "These rules would let the agent pay somebody else too." : null;
      },
    });
    $("salir-a").value = "";
  } catch (x) { fallo(dice(x)); } finally { ocupado = false; pintar(); }
}
/** What the wallet has, back to the private balance: the wallet signs it here, to an address of NEAR's that is only this
 * agent's. */
async function volver() {
  if (ocupado || E.ocupado) return;
  const pasos = [];
  try {
    for (const que of ["usdc", "usdt"]) {
      const n = E.de.dinero[DE[que]];
      if (num(n) < 0.5) continue;
      await direccion(que);
      const d = suya(que);
      if (!d) return;
      pasos.push({ t: `Send ${dos(num(n))} ${DE[que]} back to your private balance`, tx: () => ({ to: L.DINERO[DE[que]].token, data: A.llamada("transfer(address,uint256)", d.direccion, n) }) });
    }
    if (pasos.length) { await U.firmar(pasos); pedir({ op: "estado" }).catch(() => {}); }
  } catch (e) { fallo(dice(e)); }
}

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
  const k = E.cadena, mia = !!(k && k.propia), hay = mia && !!yo;
  // one that has an agent, and has come in by another door (prestado.js)
  if (mia && !hay && !canal && !ocupado && (W.guardada() || {}).agente) sinEllo = sinEllo || "This wallet has an agent.";
  $("privado").hidden = !mia || !(hay || abierto || sinEllo || ocupado);
  // sent straight to it is the only way without an agent; with one, it waits folded
  $("directo").classList.toggle("mirar", !$("privado").hidden);
  if (mia) si(!$("privado").hidden, "directo", () => { $("directo").open = $("privado").hidden; });
  if (!mia) return;
  // one thing at a time: while something waits to be signed, or is being made, the rest steps aside
  const firmando = !$("pv-firma").hidden;
  $("pv-nuevo").hidden = hay || sinEllo || firmando || $("pv-pasos").hasChildNodes();
  $("pv-sin").hidden = hay || !sinEllo;
  $("pv-sin-t").textContent = sinEllo || "";
  $("pv-mio").hidden = !hay || firmando;
  if (!hay) return;
  $("pv-nym").checked = quiere();
  $("pv-saldo").textContent = yo.saldo ? usd(tengo()) : "…";
  const d = E.de, listo = d ? num(d.dinero.USDC) + num(d.dinero.USDT) : 0;
  $("b-comprar-ya").hidden = !(listo >= 5 && !d.deuda && !d.colateral && !d.acciones);
  $("b-comprar-ya").textContent = `Buy a share with the ${usd(listo)} in this wallet`;
  const fin = yo.hasta && Date.parse(yo.hasta) - Date.now() < 30 * 86_400_000 ? ` Your agent's key ends on ${new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" }).format(new Date(yo.hasta))}: take your money out before that day.` : "";
  $("pv-que").textContent = (tengo() >= 1 ? "Nobody can see it. What stays in it stands behind your loan." : "Nobody can see what you put here.") + fin;
  if (panel === "entra") pintarEntra();
  if (panel === "manda") pintarManda();
  if (panel === "sale") pintarSale();
  pintarMovimientos();
}
function pintarEntra() {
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
    $("pv-min").textContent = `${d.minimo ? `At least ${Number(d.minimo)} ${d.de}. ` : ""}One payment only, until ${new Intl.DateTimeFormat("en-US", { weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(d.caduca))}.`;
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
      t: `${x.cantidad} USDC to this wallet`, c: x.estado === "hecho" ? "si" : x.estado === "fallido" ? "" : "ahora", o: cuando(x.cuando),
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
const deEsta = () => yo && E.m && yo.prestamos.find((x) => x.mercado.toLowerCase() === E.m.id.toLowerCase());
const defendida = () => { const x = deEsta(); return !!(x && x.vigilado); };
async function vigilar(si) {
  U.fallo("");
  try { await pedir({ op: "vigilar", mercado: deEsta().mercado, si }); } catch (e) { U.fallo(dice(e)); }
  U.pintar();
}
/** How far down the loan holds with what is hidden: Lista doesn't keep loans under its minimum, so it is all or down to that. */
function aguanta() {
  const d = E.de, r = tengo() * 0.97, paga = r >= d.deuda ? d.deuda : Math.min(r, Math.max(0, d.deuda - d.minimo));
  return { paga, limite: U.cuentas(0, -paga).limite };
}
function defensa(caja) {
  const d = E.de, x = deEsta(), c = U.cuentas(), u = E.m.loanSymbol;
  if (!x) return caja.replaceChildren(parrafo(`Your agent can't stand behind this one: it pays USDC, and only for ${yo.prestamos.map((y) => y.simbolo.replace(/B$/, "")).join(", ")}.`));
  const ultima = yo.rescates.filter((y) => y.market.toLowerCase() === x.mercado.toLowerCase()).at(-1);
  if (!d.deuda) return caja.replaceChildren(ultima ? salvada(ultima) : parrafo("There is nothing to defend yet. Borrow first."));
  const s = tengo(), h = aguanta();
  if (!x.vigilado) {
    return caja.replaceChildren(el("p", { class: "suceso" }, `Everyone can see that your loan breaks at ${usd(c.limite)}.`),
      parrafo("Put your agent behind it. It pays from your private balance, to a vault that nobody can find beforehand, and only if ", U.enFrase(E.m), " comes close. ", s >= 1 ? `There are ${usd(s)} in it.` : "There is nothing in it yet: put some money in first."),
      boton("Defend it", () => vigilar(true)));
  }
  const mira = x.mirado ? `It looked ${Math.max(1, Math.round((Date.now() - Date.parse(x.mirado)) / 1000)) < 90 ? "less than a minute ago" : `at ${hora(x.mirado)}`}` : "It looks at it once a minute";
  if (x.estado === "salvando") return caja.replaceChildren(el("p", { class: "suceso" }, "It is close, and your agent is paying."), parrafo("From your private balance to a sealed vault, and from there to Lista. It takes a minute or two."));
  caja.replaceChildren(
    ...(ultima ? [salvada(ultima)] : [el("p", { class: "suceso" }, "Your agent is behind it, and nothing on BNB Chain says so.")]),
    parrafo(`Everyone sees it break at ${usd(c.limite)}. `, h.paga >= 0.5 ? el("b", {}, h.paga >= d.deuda ? "What is hidden could pay all of it back." : `With what is hidden, it holds down to ${usd(h.limite)}.`)
      // so close to the least that Lista lends, there is no paying a part of it
      : s >= 1 && d.deuda < d.minimo + 0.5 ? el("span", { class: "alta" }, `Lista keeps no loan under ${usd(d.minimo)}, so the next time your agent has to pay all ${usd(d.deuda)} of it, and there are ${usd(s)} hidden. Put some more in, or pay it back.`)
        : el("span", { class: "alta" }, "But there is nothing hidden to hold it: put some money in.")),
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
    parrafo("From money that nobody could see until then. ", enlace(`https://bscscan.com/tx/${u.rescueTx}`, "The rescue"), " is on BscScan. No share was sold."), b);
}

// ----- the page
$("b-agente").addEventListener("click", hacer);
$("b-otra").addEventListener("click", () => { $("pv-otra").hidden = true; U.nueva(true); });
$("b-reabrir").addEventListener("click", () => U.nueva());
for (const x of ["entra", "manda", "sale"]) $("pt-" + x).addEventListener("click", () => ir(x));
$("pv-entra").addEventListener("change", (e) => { if (e.target.name === "de-que") direccion(e.target.value); });
$("pv-copiar").addEventListener("click", () => U.copiar($("pv-copiar"), $("pv-dir").textContent));
$("pv-manda").addEventListener("submit", mandar);
$("pv-manda").addEventListener("input", (e) => { if (e.target.id === "mando") eligio = true; pintarManda(); });
$("pv-sale").addEventListener("submit", salir);
$("b-volver").addEventListener("click", volver);
$("b-olvidar").addEventListener("click", olvidar);
$("pv-nym").addEventListener("change", (e) => {
  try { localStorage.setItem(LUGAR, e.target.checked ? "si" : "no"); } catch { /* private browsing: it lasts as long as this page */ }
  desviar(e.target.checked);
});
$("b-comprar-ya").addEventListener("click", () => { $("mia").open = false; U.abrir("comprar", true); });
$("b-fuera").addEventListener("click", () => { $("mia").open = true; ir("sale"); $("mia").scrollIntoView({ block: "start", behavior: U.quieto ? "auto" : "smooth" }); });

window.shieldPrivado = {
  abrir, cerrar, pintar, defensa, defendida, comprobada, volver,
  hay: () => !!yo, abierto: () => abierto, oculto: tengo,
  /** Whether nothing on BNB Chain says whose the wallet is: its money came from NEAR Intents. */
  anonima: () => !!yo && yo.pagos.some((x) => x.estado === "hecho"),
  /** The markets that the agent can defend, in place of others of the same share. */
  mercados: (l, radar) => l.map((m) => { const x = yo && yo.prestamos.find((y) => y.simbolo === m.symbol); return (x && radar.markets.find((y) => y.id.toLowerCase() === x.mercado.toLowerCase())) || m; }),
  /** What is suggested to borrow: far enough from the line for the agent not to pay at once. */
  propone: (m) => 0.9 * (Number(m.lltv) / 1e18 - 0.06) - 0.05,
  ir: (p) => { $("mia").open = true; return ir(p); },
};
preguntar();
// one that opens with a tap has everything ready by then
if ((W.guardada() || {}).agente) comprobada().catch(() => {});
