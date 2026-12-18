// The owner's page: creates the passkey and signs the owner's actions. No network: the data arrives in
// the URL fragment and goes back by copying a block of text to Shield's server.
import { desempaquetar, empaquetar, opcionesDeFirma, opcionesDeRegistro, respuestaDeFirma, respuestaDeRegistro } from "./webauthn.js";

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

function iniciar() {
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
  if (h.startsWith("#f=")) {
    let datos;
    try {
      datos = desempaquetar(h.slice(3));
      if (datos.v !== 1 || !datos.o?.challenge) throw new Error("This link is not a Shield signature request.");
      if (datos.o.rpId !== location.hostname) throw new Error(`This request is for ${datos.o.rpId}, not for this page.`);
    } catch (e) {
      mostrar("nada");
      return fallo(e);
    }
    $("tipo").textContent = datos.t;
    for (const linea of datos.r ?? []) {
      const li = document.createElement("li");
      li.textContent = linea;
      $("resumen").append(li);
    }
    if (datos.e) $("caduca").textContent = `Valid until ${new Date(datos.e).toLocaleString()}.`;
    if (typeof datos.s === "string" && datos.s.trim()) {
      $("avisotexto").textContent = datos.s;
      $("aviso").hidden = false;
    }
    mostrar("firma");
    $("firmar").addEventListener("click", () => firmar(datos));
    return;
  }
  mostrar("nada");
}

iniciar();
