// The secrets the owner types into the enclave from the phone. On the server they are files that only
// root writes (deploy/instalar.sh asks for them without echo); inside the enclave they arrive through
// the owner's channel and stay on its encrypted disk, so neither the server nor Phala ever holds them.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { deEnv, rutas } from "./config.mjs";

export const SECRETOS = {
  "agent-api": {
    variable: "NEAR_INTENTS_AGENT_API_KEY", ruta: () => rutas().env, que: "NEAR Intents Agent API key",
    vale: (x) => /^[^\s"]{12,512}$/.test(x),
  },
  "near-ai": {
    variable: "NEAR_AI_API_KEY", ruta: () => rutas().envCopiloto, que: "NEAR AI Cloud key, for the risk copilot",
    vale: (x) => /^[^\s"]{12,512}$/.test(x),
  },
  "bsc-rpc": {
    variable: "BSC_RPC_URL", ruta: () => rutas().envBsc, que: "BNB Smart Chain RPC URL",
    vale: (x) => /^https:\/\/[^\s"]{4,500}$/.test(x),
  },
};

export const hay = (nombre) => {
  const s = SECRETOS[nombre];
  try {
    return Boolean(deEnv(s.ruta(), s.variable));
  } catch {
    return false;
  }
};

/** Saves one, in place of any earlier value; the file's other lines stay. Never prints it. */
export function guardarSecreto(nombre, valor) {
  const s = SECRETOS[nombre];
  if (!s) throw new Error(`unknown secret: ${nombre} (${Object.keys(SECRETOS).join(", ")})`);
  const v = String(valor ?? "").trim();
  if (!s.vale(v)) throw new Error(nombre === "bsc-rpc" ? "the URL must start with https:// and hold no spaces" : "that does not look like a key: it has spaces or is too short");
  const ruta = s.ruta();
  const otras = (existsSync(ruta) ? readFileSync(ruta, "utf8").split("\n") : []).filter((l) => l.trim() && !new RegExp(`^\\s*${s.variable}\\s*=`).test(l));
  mkdirSync(dirname(ruta), { recursive: true, mode: 0o700 });
  writeFileSync(`${ruta}.tmp`, `${[...otras, `${s.variable}=${v}`].join("\n")}\n`, { mode: 0o600 });
  renameSync(`${ruta}.tmp`, ruta);
}
