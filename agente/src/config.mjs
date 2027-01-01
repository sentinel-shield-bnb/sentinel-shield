// Constants and paths of Shield's agent. Environment variables can change the paths for tests only;
// on the server the /srv/shield paths apply.
import { readFileSync } from "node:fs";
import { nodoPublico } from "./puerta.mjs";

/** BNB Smart Chain USDT on NEAR Intents (GET /v1/tokens, blockchain "bsc", 18 decimals). */
export const USDT_BSC = "nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near";
export const USDT_DECIMALES = 18;
export const CADENA = "bsc";

/** BNB Smart Chain USDC on NEAR Intents (18 decimals, as on BSC). */
export const USDC_BSC = "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near";

/** Native ZEC on NEAR Intents (blockchain "zec", 8 decimals): a way to top up the reserve, and what the
 * invisible collateral is kept in (garantia.mjs). It is not one of the currencies the agent pays with. */
export const ZEC_ASSET = "nep141:zec.omft.near";
export const ZEC = { clave: "zec", simbolo: "ZEC", asset: ZEC_ASSET, decimales: 8 };

/** BNB itself on NEAR Intents, for the gas of a wallet that has none yet (personas.mjs). */
export const BNB_ASSET = "nep141:bnb.omdep.near";
export const BNB = { clave: "bnb", simbolo: "BNB", asset: BNB_ASSET, decimales: 18 };

/** Currencies the agent can pay: their BSC token and their NEAR Intents asset. Lista's bStock markets
 *  lend USDT, USD1, U and USDC; NEAR Intents has BSC USDT and USDC. */
export const MONEDAS = {
  usdt: { clave: "usdt", simbolo: "USDT", asset: USDT_BSC, token: "0x55d398326f99059fF775485246999027B3197955", decimales: 18 },
  usdc: { clave: "usdc", simbolo: "USDC", asset: USDC_BSC, token: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimales: 18 },
};

export function moneda(clave = "usdt") {
  const m = MONEDAS[String(clave).toLowerCase()];
  if (!m) throw new Error(`unsupported currency: ${clave} (usdt or usdc)`);
  return m;
}

export const monedaDeToken = (token) => Object.values(MONEDAS).find((m) => m.token.toLowerCase() === String(token).toLowerCase()) ?? null;
export const monedaDeAsset = (asset) => Object.values(MONEDAS).find((m) => m.asset === asset) ?? null;

/** Where the owner's passkey lives: Shield's signing page. */
export const RP_ID = "shield.h10xindex.xyz";
export const ORIGEN = "https://shield.h10xindex.xyz";
export const PAGINA_DUENO = `${ORIGEN}/dueno.html`;

/** The Agent API, its transparency log and the key of the log's witness (pinned in recibo.mjs, which
 * the website bundles too). */
export { API_URL, LOG_ORIGEN, LOG_URL, TESTIGO_CLAVE } from "./recibo.mjs";

export const rutas = () => ({
  env: process.env.SHIELD_AGENTE_ENV ?? "/srv/shield/config/agente.env",
  envCopiloto: process.env.SHIELD_COPILOTO_ENV ?? "/srv/shield/config/copiloto.env",
  envBsc: process.env.SHIELD_ENV ?? "/srv/shield/config/shield.env",
  datos: process.env.SHIELD_AGENTE_DATOS ?? "/srv/shield/data/agente",
  shield: process.env.SHIELD_BIN ?? "/srv/shield/bin/shield",
  web: process.env.SHIELD_WEB_DATOS ?? "/srv/shield-web/datos",
  // the radar's list of every bStock market and borrower, read together with each protected loan
  cubierta: process.env.SHIELD_CUBIERTA ?? "/srv/shield/data/compartido/cubierta.json",
});

/** BNB Smart Chain contracts. */
export const MOOLAH = "0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C";
/** The exchanges where the shares trade: Uniswap v3's router and PancakeSwap v3's, which take the same call. */
export const CASAS = { Uniswap: "0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2", PancakeSwap: "0x13f4EA83D0bd40E75C8222255bc855a974568Dd4" };
export const USDT_BSC_CONTRATO = "0x55d398326f99059fF775485246999027B3197955";
export const CADENA_ID = 56n;

/** Reads a variable from a .env file (without passing it through the environment or showing it). */
export function deEnv(ruta, nombre) {
  let texto;
  try {
    texto = readFileSync(ruta, "utf8");
  } catch (e) {
    throw new Error(`cannot read ${ruta}: ${e.code ?? e.message}`);
  }
  for (const linea of texto.split("\n")) {
    const m = new RegExp(`^\\s*${nombre}\\s*=\\s*"?([^"\\s]+)"?\\s*$`).exec(linea);
    if (m) return m[1];
  }
  throw new Error(`${ruta} has no ${nombre}`);
}

/** Shield's BSC RPC URL (the watcher's). Behind the door, a public node: one of the owner's own only
 * if the door was told to let its host through (DOOR_NODE_HOST, in the enclave's public compose). */
export function rpcBsc(ruta = rutas().envBsc) {
  if (!process.env.SHIELD_PUERTA) return deEnv(ruta, "BSC_RPC_URL");
  if (process.env.DOOR_NODE_HOST) {
    const propio = deEnv(ruta, "BSC_RPC_URL");
    if (new URL(propio).host === process.env.DOOR_NODE_HOST.toLowerCase()) return propio;
  }
  return nodoPublico(rutas().datos);
}

/** Where rescue transactions go first: a private BSC RPC that forwards them straight to block
 * builders, so they never sit in the public mempool. BlockRazor's free endpoint by default;
 * BSC_SEND_RPC_URL in shield.env changes it, and `public` turns it off. */
export const ENVIO_PRIVADO = "https://bsc.blockrazor.xyz/fullprivacy";
export function rpcEnvio(ruta = rutas().envBsc) {
  let v;
  try {
    v = deEnv(ruta, "BSC_SEND_RPC_URL");
  } catch {
    return ENVIO_PRIVADO;
  }
  return ["public", "none", "off"].includes(v.toLowerCase()) ? null : v;
}

/** Reads the Agent API key from the config file, without passing it through the environment or showing it. */
export function claveApi(ruta = rutas().env) {
  let texto;
  try {
    texto = readFileSync(ruta, "utf8");
  } catch (e) {
    throw new Error(`cannot read ${ruta}: ${e.code ?? e.message}`);
  }
  for (const linea of texto.split("\n")) {
    const m = /^\s*NEAR_INTENTS_AGENT_API_KEY\s*=\s*"?([^"\s]+)"?\s*$/.exec(linea);
    if (m) return m[1];
  }
  throw new Error(`${ruta} has no NEAR_INTENTS_AGENT_API_KEY`);
}

/** NEAR AI Cloud: private inference in a TEE (Intel TDX + NVIDIA GPU), OpenAI-compatible API. */
export const NEAR_AI_URL = "https://cloud-api.near.ai";
/** NVIDIA's GPU attestation service. */
export const NRAS_URL = "https://nras.attestation.nvidia.com";
/** The copilot model: from NEAR AI's own fleet (confidential TEE), with structured JSON output. */
export const MODELO_COPILOTO = "z-ai/glm-5.3-flash";

/** The copilot's NEAR AI Cloud key, without passing it through the environment or showing it. */
export const claveCopiloto = (ruta = rutas().envCopiloto) => deEnv(ruta, "NEAR_AI_API_KEY");
