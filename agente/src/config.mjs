// Constantes y rutas del agente de Shield. Las rutas se pueden cambiar por variables de entorno
// solo para las pruebas; en el VPS valen las de /srv/shield.
import { readFileSync } from "node:fs";

/** USDT de BNB Smart Chain en NEAR Intents (GET /v1/tokens, blockchain "bsc", 18 decimales). */
export const USDT_BSC = "nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near";
export const USDT_DECIMALES = 18;
export const CADENA = "bsc";

/** USDC de BNB Smart Chain en NEAR Intents (18 decimales, como en BSC). */
export const USDC_BSC = "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near";

/** Monedas que el agente puede pagar: su token en BSC y su activo en NEAR Intents. Los mercados de
 *  bStocks de Lista prestan USDT, USD1, U y USDC; NEAR Intents tiene USDT y USDC de BSC. */
export const MONEDAS = {
  usdt: { clave: "usdt", simbolo: "USDT", asset: USDT_BSC, token: "0x55d398326f99059fF775485246999027B3197955", decimales: 18 },
  usdc: { clave: "usdc", simbolo: "USDC", asset: USDC_BSC, token: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimales: 18 },
};

export function moneda(clave = "usdt") {
  const m = MONEDAS[String(clave).toLowerCase()];
  if (!m) throw new Error(`moneda no admitida: ${clave} (usdt o usdc)`);
  return m;
}

export const monedaDeToken = (token) => Object.values(MONEDAS).find((m) => m.token.toLowerCase() === String(token).toLowerCase()) ?? null;
export const monedaDeAsset = (asset) => Object.values(MONEDAS).find((m) => m.asset === asset) ?? null;

/** Donde vive la passkey del dueno: la pagina de firma de Shield. */
export const RP_ID = "shield.h10xindex.xyz";
export const ORIGEN = "https://shield.h10xindex.xyz";
export const PAGINA_DUENO = `${ORIGEN}/dueno.html`;

/** Registro de transparencia de la Agent API y clave del testigo, fijados aqui y no leidos de la API. */
export const LOG_ORIGEN = "api.agentsonintents.com/log";
export const TESTIGO_CLAVE = "598165a18b588f504e159c0e2573d73983ae22bf15cf80d36902276d63a11101";
export const API_URL = "https://api.agentsonintents.com";

export const rutas = () => ({
  env: process.env.SHIELD_AGENTE_ENV ?? "/srv/shield/config/agente.env",
  envCopiloto: process.env.SHIELD_COPILOTO_ENV ?? "/srv/shield/config/copiloto.env",
  envBsc: process.env.SHIELD_ENV ?? "/srv/shield/config/shield.env",
  datos: process.env.SHIELD_AGENTE_DATOS ?? "/srv/shield/data/agente",
  shield: process.env.SHIELD_BIN ?? "/srv/shield/bin/shield",
  web: process.env.SHIELD_WEB_DATOS ?? "/srv/shield-web/datos",
});

/** Contratos de BNB Smart Chain. */
export const MOOLAH = "0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C";
export const USDT_BSC_CONTRATO = "0x55d398326f99059fF775485246999027B3197955";
export const CADENA_ID = 56n;

/** Lee una variable de un fichero .env (sin pasarla por el entorno ni mostrarla). */
export function deEnv(ruta, nombre) {
  let texto;
  try {
    texto = readFileSync(ruta, "utf8");
  } catch (e) {
    throw new Error(`no puedo leer ${ruta}: ${e.code ?? e.message}`);
  }
  for (const linea of texto.split("\n")) {
    const m = new RegExp(`^\\s*${nombre}\\s*=\\s*"?([^"\\s]+)"?\\s*$`).exec(linea);
    if (m) return m[1];
  }
  throw new Error(`${ruta} no tiene ${nombre}`);
}

/** La URL del RPC de BSC de Shield (la misma del vigia). */
export const rpcBsc = (ruta = rutas().envBsc) => deEnv(ruta, "BSC_RPC_URL");

/** Lee la clave de la Agent API del fichero de configuracion, sin pasarla por el entorno ni mostrarla. */
export function claveApi(ruta = rutas().env) {
  let texto;
  try {
    texto = readFileSync(ruta, "utf8");
  } catch (e) {
    throw new Error(`no puedo leer ${ruta}: ${e.code ?? e.message}`);
  }
  for (const linea of texto.split("\n")) {
    const m = /^\s*NEAR_INTENTS_AGENT_API_KEY\s*=\s*"?([^"\s]+)"?\s*$/.exec(linea);
    if (m) return m[1];
  }
  throw new Error(`${ruta} no tiene NEAR_INTENTS_AGENT_API_KEY`);
}

/** NEAR AI Cloud: inferencia privada en TEE (Intel TDX + GPU NVIDIA), compatible con la API de OpenAI. */
export const NEAR_AI_URL = "https://cloud-api.near.ai";
/** Servicio de atestacion de GPU de NVIDIA. */
export const NRAS_URL = "https://nras.attestation.nvidia.com";
/** Modelo del copiloto: de la flota propia de NEAR AI (TEE confidencial), con salida JSON estructurada. */
export const MODELO_COPILOTO = "z-ai/glm-5.3-flash";

/** La clave de NEAR AI Cloud del copiloto, sin pasarla por el entorno ni mostrarla. */
export const claveCopiloto = (ruta = rutas().envCopiloto) => deEnv(ruta, "NEAR_AI_API_KEY");
