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
 * A key that claims to live in Shield's TEE: before the button works, this phone asks the enclave for
 * an attestation with a nonce of its own and checks it: Intel's signature, the key, the keeper, the
 * nonce, the boot log and the app (compose hash) published in Shield's repository.
 */
async function revisarTee(datos, r) {
  try {
    await Promise.all([cargarScript("tee.js"), cargarScript("dcap.js")]);
    const app = await (await fetch("tee-app.json", { cache: "no-store" })).json();
    const nonce = window.shieldTee.nonceNuevo();
    const url = String(datos.tee.url).replace(/\/+$/, "");
    if (!/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(url)) throw new Error(`the enclave's address is not a Phala Cloud one: ${url}`);
    // the server names the enclave; the page only accepts the one published with the app
    if (app.origen && url !== String(app.origen).replace(/\/+$/, "")) throw new Error(`the enclave's address (${url}) is not the published one (${app.origen})`);
    const atestacion = await (await fetch(`${url}/attestation?nonce=${nonce}`, { cache: "no-store" })).json();
    // the app pinned for the enclave: compose hash, measurements of its OS, key provider and, with
    // Phala's Onchain KMS, the app's contract (then the compose hash is also read from the chain)
    const t = await window.shieldTee.comprobarAtestacion({
      atestacion, jwk: datos.jwk, keeper: datos.tee.keeper, nonce, app,
      verificarCita: async (q, c) => window.shieldDcap.verificarCita(q, c),
    });
    r.hechos.push(...t.hechos);
    if (t.compose) r.hechos.push(`Compare the compose hash with Shield's repository (deploy/enclave/tee-app.json): ${t.compose}`);
    if (t.medidas) r.hechos.push(`MRTD of the enclave: ${t.medidas.mrtd.slice(0, 24)}…`);
    if (!t.ok) {
      r.fallos.push(...t.fallos);
      r.ok = false;
    } else if (r.politica) {
      r.politica.unshift("This key was created inside Shield's TEE (Intel TDX, Phala Cloud) and never leaves it: checked on this phone just now.");
    }
  } catch (e) {
    r.fallos.push(`The enclave's attestation cannot be checked: ${e.message}`);
    r.ok = false;
  }
  return r;
}

async function revisar(datos) {
  let r;
  try {
    r = await window.shieldReto.comprobar(datos, await contratoVault(datos));
    if (r.ok && datos.t === "grant_issue" && datos.tee) r = await revisarTee(datos, r);
  } catch (e) {
    r = { ok: false, fallos: [`The request cannot be checked: ${e.message}`], hechos: [], llamadas: [], politica: null, destinos: [] };
  }
  $("comprobando").hidden = true;
  lista("hechos", r.hechos);
  lista("llamadas", r.llamadas);
  if (r.politica) {
    lista("politica", r.politica);
    for (const d of r.destinos) {
      const li = document.createElement("li");
      if (d.nuevo) li.className = "nuevo";
      const dir = document.createElement("span");
      dir.className = "dir";
      dir.textContent = d.address;
      li.append(dir, document.createTextNode(d.etiqueta));
      $("destinos").append(li);
    }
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
