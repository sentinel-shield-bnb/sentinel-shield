// The secrets the owner types into the enclave from the phone. On the server they are files that only
// root writes (deploy/instalar.sh asks for them without echo); inside the enclave they arrive through
// the owner's channel and stay on its encrypted disk, so neither the server nor Phala ever holds them.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { deEnv, rutas } from "./config.mjs";

/** What is wrong with a key as it was typed, or null. NEAR asks not to assume their shape: the Agent API's
 * have more than 500 characters. Only what could not be a key, or would break the file, is refused. */
const claveMal = (x) => (/[\s"]/.test(x) ? "that does not look like a key: it has a space or a quote inside" : x.length < 12 ? "that does not look like a key: it is too short" : x.length > 8000 ? "that does not look like a key: it is too long" : null);

export const SECRETOS = {
  "agent-api": {
    variable: "NEAR_INTENTS_AGENT_API_KEY", ruta: () => rutas().env, que: "NEAR Intents Agent API key",
    mal: claveMal,
  },
  "near-ai": {
    variable: "NEAR_AI_API_KEY", ruta: () => rutas().envCopiloto, que: "NEAR AI Cloud key, for the AI that visitors talk to and the risk copilot",
    mal: claveMal,
  },
  "bsc-rpc": {
    variable: "BSC_RPC_URL", ruta: () => rutas().envBsc, que: "BNB Smart Chain RPC URL",
    mal: (x) => (/^https:\/\/[^\s"]{4,2000}$/.test(x) ? null : "the URL must start with https:// and hold no spaces"),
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
  const mal = s.mal(v);
  if (mal) throw new Error(mal);
  const ruta = s.ruta();
  const otras = (existsSync(ruta) ? readFileSync(ruta, "utf8").split("\n") : []).filter((l) => l.trim() && !new RegExp(`^\\s*${s.variable}\\s*=`).test(l));
  mkdirSync(dirname(ruta), { recursive: true, mode: 0o700 });
  writeFileSync(`${ruta}.tmp`, `${[...otras, `${s.variable}=${v}`].join("\n")}\n`, { mode: 0o600 });
  renameSync(`${ruta}.tmp`, ruta);
}
