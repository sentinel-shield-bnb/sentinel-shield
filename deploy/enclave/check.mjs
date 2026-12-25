#!/usr/bin/env node
// Checks Shield's enclave from any computer, with nothing to install: node deploy/enclave/check.mjs
// It is the verifier of enclave.html (web/tee.js and web/dcap.js) against what this repository publishes of
// the enclave (tee-app.json, beside this file). GitHub runs it every hour, away from our server and from
// Phala's: .github/workflows/enclave-watch.yml. With --once it doesn't try again.
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

const aqui = (r) => new URL(r, import.meta.url);
for (const f of ["keccak", "tee", "dcap"]) vm.runInThisContext(readFileSync(aqui(`../../web/${f}.js`), "utf8"), { filename: `web/${f}.js` });
const T = globalThis.shieldTee;
if (!existsSync(aqui("tee-app.json"))) {
  console.log("This repository publishes no enclave yet: there is no deploy/enclave/tee-app.json.");
  process.exit(0);
}
const app = JSON.parse(readFileSync(aqui("tee-app.json"), "utf8"));
const origen = String(app.origen).replace(/\/+$/, "");
const pedir = async (u) => {
  const r = await fetch(`${origen}${u}`, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};

async function mirar() {
  const nonce = T.nonceNuevo();
  let atestacion;
  try {
    atestacion = await pedir(`/attestation?nonce=${nonce}`);
  } catch (e) {
    return { hechos: [], fallos: [`The enclave does not answer (${e.message}).`] };
  }
  const { hechos, fallos } = await T.comprobarAtestacion({ atestacion, nonce, app, verificarCita: async (q, c) => globalThis.shieldDcap.verificarCita(q, c) });
  try {
    const d = await pedir("/datos/defensa.json");
    const s = Math.round((Date.now() - Date.parse(d.generatedAt)) / 1000);
    if (s < 300) hechos.push(`Shield ${d.version} in there read its loans ${Math.max(0, s)} seconds ago${d.mode === "live" ? ", and it pays when one needs it" : ", in simulation"}.`);
    else fallos.push(`The defense in there has not read its loans since ${d.generatedAt}.`);
  } catch (e) {
    fallos.push(`The defense in there does not say when it last read its loans (${e.message}).`);
  }
  return { hechos, fallos };
}

const VECES = process.argv.includes("--once") ? 1 : 5;
for (let i = 1; ; i++) {
  const { hechos, fallos } = await mirar();
  if (!fallos.length || i === VECES) {
    console.log(`${origen}\n`);
    for (const t of hechos) console.log(`  ok  ${t}`);
    for (const t of fallos) console.log(`  NO  ${t}`);
    console.log(fallos.length ? "\nDo not trust this machine until this is explained." : `\nIt runs the code published here, and it is awake (${new Date().toISOString()}).`);
    process.exit(fallos.length ? 1 : 0);
  }
  // a restart takes two or three minutes
  console.log(`Try ${i}: ${fallos[0]} Again in a minute.`);
  await new Promise((ok) => setTimeout(ok, 60_000));
}
