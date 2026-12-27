// The owner's page: creates the passkey and signs the owner's actions. The data arrives in the URL
// fragment and goes back by copying a block of text to Shield's server. Before the button works, the
// page recomputes here what the passkey would sign (reto.js), so a hacked server cannot show one
// thing and get a signature for another.
import { descomprimir, desempaquetar, empaquetar, opcionesDeFirma, opcionesDeRegistro, respuestaDeFirma, respuestaDeRegistro } from "./webauthn.js";

const $ = (id) => document.getElementById(id);

function mostrar(id) {
  for (const s of document.querySelectorAll("section.paso")) s.hidden = s.id !== id;
}

function fallo(e) {
  const t = e?.name === "NotAllowedError" ? "Cancelled, or the passkey was not allowed." : (e?.message ?? String(e));
  $("error").textContent = t;
  $("error").hidden = false;
}

function resultado(texto) {
  $("salida").value = texto;
  $("resultado").hidden = false;
  // opened from the enclave's console (console.js), this tab hands its answer back by itself
  if (window.opener && location.origin !== "null") {
    window.opener.postMessage({ shield: "bloque", texto }, location.origin);
    $("vuelta").hidden = false;
    setTimeout(() => window.close(), 1500);
  }
  $("resultado").scrollIntoView({ behavior: "smooth" });
}

async function copiar() {
  try {
    await navigator.clipboard.writeText($("salida").value);
    $("copiar").textContent = "Copied";
  } catch {
    $("salida").select();
  }
}

async function crear() {
  $("error").hidden = true;
  $("crear").disabled = true;
  try {
    const rpId = location.hostname;
    const cred = await navigator.credentials.create({ publicKey: opcionesDeRegistro({ rpId, usuario: "Shield owner" }) });
    resultado(empaquetar(respuestaDeRegistro(cred, rpId, location.origin)));
  } catch (e) {
    fallo(e);
    $("crear").disabled = false;
  }
}

async function firmar(datos) {
  $("error").hidden = true;
  $("firmar").disabled = true;
  try {
    const cred = await navigator.credentials.get({ publicKey: opcionesDeFirma(datos.o) });
    resultado(empaquetar({ tipo: "firma", c: datos.c, credential: respuestaDeFirma(cred) }));
  } catch (e) {
    fallo(e);
    $("firmar").disabled = false;
  }
}

function lista(id, lineas) {
  for (const linea of lineas) {
    const li = document.createElement("li");
    li.textContent = linea;
    $(id).append(li);
  }
}

/** The vault contract, only when the request adds a vault (this site's own file). */
async function contratoVault(datos) {
  if (!Array.isArray(datos.vs) || !datos.vs.length) return null;
  try {
    const r = await fetch("shieldvault.json", { cache: "no-store" });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

/** Checks on this phone what the passkey would sign; the button only works if everything matches. */
/** Loads a script of this site (the CSP allows only those), once. */
function cargarScript(src) {
  return new Promise((ok, mal) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const e = document.createElement("script");
    e.src = src;
    e.onload = ok;
    e.onerror = () => mal(new Error(`${src} did not load`));
    document.head.append(e);
  });
}

/**
 * A key that claims to live in Shield's enclave: before the button works, this phone asks the enclave
 * published with this website for an attestation with a nonce of its own, and checks it (tee.js).
 */
async function revisarTee(datos, r) {
  try {
    await Promise.all([cargarScript("tee.js"), cargarScript("dcap.js")]);
    const { app, resultado: t } = await window.shieldTee.comprobarPublicado({ jwk: datos.jwk });
    if (!app) throw new Error("this website publishes no enclave (tee-app.json)");
    r.hechos.push(...t.hechos);
    if (!t.ok) {
      r.fallos.push(...t.fallos);
      r.ok = false;
    } else if (r.politica) {
      r.politica.unshift("This key was created inside Shield's enclave (Intel TDX, on Phala Cloud) and never leaves it: checked on this phone just now.");
    }
  } catch (e) {
    r.fallos.push(`The enclave's attestation cannot be checked: ${e.message}`);
    r.ok = false;
  }
  return r;
}

/**
 * The addresses typed in the console on this phone in the last half hour (console.js writes them down). Only
 * if the console opened this page: a link pasted from the server's terminal has nothing to be compared with.
 */
function escritas() {
  if (!window.opener) return null;
  try {
    return JSON.parse(localStorage.getItem("shield.escritas") ?? "[]").filter((x) => Date.now() - x.t < 30 * 60_000).map((x) => String(x.a).toLowerCase());
  } catch {
    return [];
  }
}

async function revisar(datos) {
  let r;
  try {
    r = await window.shieldReto.comprobar(datos, await contratoVault(datos), escritas());
    if (r.ok && datos.t === "grant_issue" && datos.tee) r = await revisarTee(datos, r);
  } catch (e) {
    r = { ok: false, fallos: [`The request cannot be checked: ${e.message}`], hechos: [], llamadas: [], politica: null, destinos: [] };
  }
  $("comprobando").hidden = true;
  lista("hechos", r.hechos);
  lista("llamadas", r.llamadas);
  if (r.politica) {
    lista("politica", r.politica);
    // many new vaults at once, each of them checked above, wait folded: what has to be recognised stays in sight
    const nuevos = r.destinos.filter((d) => d.nuevo && !d.salida), pliega = nuevos.length > 6;
    for (const d of r.destinos) {
      const li = document.createElement("li");
      if (d.nuevo) li.className = "nuevo";
      const dir = document.createElement("span");
      dir.className = "dir";
      dir.textContent = d.address;
      li.append(dir, document.createTextNode(d.etiqueta));
      $(pliega && nuevos.includes(d) ? "destinos-nuevos" : "destinos").append(li);
    }
    $("nuevos").hidden = !pliega;
    $("nuevos-t").textContent = `And the ${nuevos.length} new vaults, one by one`;
  } else if (r.ok) {
    lista("politica", ["No change of rules: see what the signed message does below."]);
  }
  if (!r.ok) {
    // nothing from this request is shown as if it were true, and the button goes away
    $("comprobacion").classList.add("mal");
    lista("fallos", r.fallos);
    $("firmar").hidden = true;
    return fallo(new Error("Do not sign: this request does not match what the passkey would sign."));
  }
  $("enclaro").hidden = false;
  $("firmar").disabled = false;
}

async function iniciar() {
  $("copiar").addEventListener("click", copiar);
  if (!window.PublicKeyCredential) {
    mostrar("nada");
    return fallo(new Error("This browser does not support passkeys."));
  }
  const h = location.hash;
  if (h === "#registro") {
    mostrar("registro");
    $("crear").addEventListener("click", crear);
    return;
  }
  if (h.startsWith("#z=") || h.startsWith("#f=")) {
    let datos;
    try {
      datos = h.startsWith("#z=") ? await descomprimir(h.slice(3)) : desempaquetar(h.slice(3));
      if (datos.v === 1) throw new Error("This link comes from an older Shield version, which this page can no longer check. Run the command on the server again.");
      if (datos.v !== 2 || !datos.o?.challenge) throw new Error("This link is not a Shield signature request.");
      if (datos.o.rpId !== location.hostname) throw new Error(`This request is for ${datos.o.rpId}, not for this page.`);
    } catch (e) {
      mostrar("nada");
      return fallo(e);
    }
    $("tipo").textContent = window.shieldReto.nombreTipo[datos.t] ?? datos.t;
    lista("resumen", datos.r ?? []);
    if (datos.e) $("caduca").textContent = `Valid until ${new Date(datos.e).toLocaleString()}.`;
    if (typeof datos.s === "string" && datos.s.trim()) {
      $("avisotexto").textContent = datos.s;
      $("aviso").hidden = false;
    }
    mostrar("firma");
    $("firmar").addEventListener("click", () => firmar(datos));
    revisar(datos);
    return;
  }
  mostrar("nada");
}

iniciar();
