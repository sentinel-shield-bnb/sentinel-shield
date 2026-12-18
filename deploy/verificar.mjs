// Publica el codigo fuente de los contratos de Shield en Sourcify y en BscScan (verificacion).
// Antes comprueba en BNB Smart Chain que lo desplegado es exactamente el bytecode de esta version.
// Sin dependencias: usa el fetch de Node. Lo lanza deploy/verificar.sh, que pide la clave de
// Etherscan sin mostrarla y la pasa en ETHERSCAN_API_KEY (no se guarda en ningun sitio).
//
//   node verificar.mjs              la fabrica que desplego el agente (data/agente/contratos.json)
//   node verificar.mjs 0xDIRECCION  la fabrica o una vault de Shield
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_BSC = process.env.SHIELD_ENV ?? "/srv/shield/config/shield.env";
const DATOS = process.env.SHIELD_AGENTE_DATOS ?? "/srv/shield/data/agente";
const CADENA = BigInt(process.env.SHIELD_CADENA ?? "56");
const SOURCIFY = process.env.SHIELD_SOURCIFY_URL ?? "https://sourcify.dev/server";
const ETHERSCAN = process.env.SHIELD_ETHERSCAN_URL ?? "https://api.etherscan.io/v2/api";
const ESPERA = Number(process.env.SHIELD_VERIFICAR_ESPERA_MS ?? 4000);
const CLAVE = (process.env.ETHERSCAN_API_KEY ?? "").trim();
delete process.env.ETHERSCAN_API_KEY;

const SEL = { MOOLAH: "0x195be17a", MARKET_ID: "0x454dab23", BORROWER: "0x065d570f", OWNER: "0x117803e3" };
const corta = (x) => `${x.slice(0, 6)}…${x.slice(-4)}`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const bien = (t) => console.log(`  [bien] ${t}`);
const aviso = (t) => console.log(`  [aviso] ${t}`);
const leerJson = (ruta) => JSON.parse(readFileSync(ruta, "utf8"));

function deEnv(ruta, nombre) {
  for (const linea of readFileSync(ruta, "utf8").split("\n")) {
    const m = new RegExp(`^\\s*${nombre}\\s*=\\s*"?([^"\\s]+)"?\\s*$`).exec(linea);
    if (m) return m[1];
  }
  throw new Error(`${ruta} no tiene ${nombre}`);
}

// --- RPC de BSC (la URL lleva la clave del proveedor: nunca se muestra) ---
const RPC = process.env.SHIELD_VERIFICAR_RPC ?? deEnv(ENV_BSC, "BSC_RPC_URL");
let id = 0;
async function rpc(metodo, params) {
  let r;
  try {
    r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: metodo, params }) });
  } catch (e) {
    throw new Error(`el RPC de BSC no responde (${e.cause?.code ?? e.message})`);
  }
  const j = await r.json();
  if (j.error) throw new Error(`${metodo}: ${j.error.message}`);
  return j.result;
}
const leerDir = async (a, sel) => "0x" + (await rpc("eth_call", [{ to: a, data: sel }, "latest"])).slice(-40);
const palabra = (hex) => hex.replace(/^0x/, "").toLowerCase().padStart(64, "0");

// --- lo que se verifica: la entrada estandar y el bytecode de esta version ---
const entrada = leerJson(join(RAIZ, "contracts", "verificacion", "entrada-estandar.json"));
const resumen = leerJson(join(RAIZ, "contracts", "verificacion", "verificacion.json"));
const bytecode = (n) => leerJson(join(RAIZ, "agente", "contratos", `${n}.json`)).bytecode.toLowerCase();

async function objetivo() {
  const guardado = (() => {
    try {
      return leerJson(join(DATOS, "contratos.json"));
    } catch {
      return {};
    }
  })();
  const pedido = process.argv[2];
  if (pedido && !/^0x[0-9a-fA-F]{40}$/.test(pedido)) throw new Error(`${pedido} no es una direccion`);
  const dir = (pedido ?? guardado.fabrica ?? "").toLowerCase();
  if (!dir) throw new Error("no hay fabrica guardada en data/agente/contratos.json: indica la direccion");
  if ((await rpc("eth_getCode", [dir, "latest"])) === "0x") throw new Error(`${dir} no tiene codigo en esta cadena`);

  if (guardado.fabrica && dir === guardado.fabrica.toLowerCase()) {
    // La fabrica: su transaccion de despliegue debe llevar exactamente este bytecode y Moolah.
    const moolah = await leerDir(dir, SEL.MOOLAH);
    const args = palabra(moolah);
    if (!guardado.fabrica_tx) throw new Error("contratos.json no tiene la transaccion de despliegue de la fabrica");
    const tx = await rpc("eth_getTransactionByHash", [guardado.fabrica_tx]);
    const rc = await rpc("eth_getTransactionReceipt", [guardado.fabrica_tx]);
    if (!tx || !rc) throw new Error(`no encuentro la transaccion ${guardado.fabrica_tx}`);
    if ((rc.contractAddress ?? "").toLowerCase() !== dir) throw new Error("esa transaccion no desplego esta direccion");
    if (tx.input.toLowerCase() !== bytecode("ShieldVaultFactory") + args) {
      throw new Error("la fabrica desplegada no es el bytecode de esta version: no se puede verificar con esta entrada");
    }
    bien(`la transaccion de despliegue ${corta(guardado.fabrica_tx)} lleva exactamente el bytecode de esta version`);
    bien(`la fabrica apunta a Moolah ${corta(moolah)}`);
    return { nombre: "ShieldVaultFactory", dir, args, tx: guardado.fabrica_tx };
  }

  // Una vault: sus argumentos de construccion salen de sus propios valores inmutables.
  let v;
  try {
    v = {
      moolah: await leerDir(dir, SEL.MOOLAH),
      mercado: await rpc("eth_call", [{ to: dir, data: SEL.MARKET_ID }, "latest"]),
      prestatario: await leerDir(dir, SEL.BORROWER),
      dueno: await leerDir(dir, SEL.OWNER),
    };
  } catch {
    throw new Error(`${dir} no parece una vault de Shield (no responde a BORROWER u OWNER)`);
  }
  bien(`vault del prestatario ${corta(v.prestatario)} (dueno ${corta(v.dueno)}) en el mercado ${v.mercado.slice(0, 10)}…`);
  return { nombre: "ShieldVault", dir, args: palabra(v.moolah) + palabra(v.mercado) + palabra(v.prestatario) + palabra(v.dueno) };
}

// --- Sourcify: sin clave ---
async function sourcify(o) {
  console.log("\nSourcify (sin clave):");
  const r = await fetch(`${SOURCIFY}/v2/verify/${CADENA}/${o.dir}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      stdJsonInput: entrada,
      compilerVersion: resumen.compilador,
      contractIdentifier: resumen.contratos[o.nombre].identificador,
      ...(o.tx ? { creationTransactionHash: o.tx } : {}),
    }),
  });
  const j = await r.json().catch(() => ({}));
  const enlace = `https://repo.sourcify.dev/${CADENA}/${o.dir}`;
  if (r.status === 409) {
    bien(`ya estaba verificada en Sourcify: ${enlace}`);
    return true;
  }
  if (r.status !== 202 || !j.verificationId) {
    aviso(`Sourcify no la acepta (${r.status}): ${j.message ?? j.customCode ?? "sin detalle"}`);
    return false;
  }
  console.log(`  enviada; esperando a que recompile...`);
  for (let i = 0; i < 60; i++) {
    await dormir(ESPERA);
    const e = await (await fetch(`${SOURCIFY}/v2/verify/${j.verificationId}`)).json().catch(() => ({}));
    if (!e.isJobCompleted) continue;
    const m = e.contract?.match;
    if (m) {
      bien(`verificada en Sourcify (${m === "exact_match" ? "coincidencia exacta" : "coincidencia"}): ${enlace}`);
      return true;
    }
    aviso(`Sourcify no la verifica: ${e.error?.message ?? e.error?.customCode ?? "sin detalle"}`);
    return false;
  }
  aviso("Sourcify no termino en 4 minutos; vuelve a lanzar la orden mas tarde");
  return false;
}

// --- BscScan: con la clave gratuita de Etherscan (una clave sirve para todas las cadenas) ---
function aMano(o) {
  console.log("  Tambien se puede hacer a mano desde el movil:");
  console.log(`    1. Abre https://bscscan.com/verifyContract?a=${o.dir}`);
  console.log(`    2. Tipo «Solidity (Standard-Json-Input)», compilador ${resumen.compilador_bscscan}, licencia MIT`);
  console.log("    3. Sube el fichero entrada-estandar.json");
  console.log(`    4. Argumentos del constructor: ${o.args}`);
}

async function bscscan(o) {
  console.log("\nBscScan (con tu clave de Etherscan):");
  if (!CLAVE) {
    console.log("  sin clave: me lo salto");
    aMano(o);
    return false;
  }
  const url = `${ETHERSCAN}?chainid=${CADENA}`;
  const cuerpo = new URLSearchParams({
    module: "contract",
    action: "verifysourcecode",
    apikey: CLAVE,
    contractaddress: o.dir,
    sourceCode: JSON.stringify(entrada),
    codeformat: "solidity-standard-json-input",
    contractname: resumen.contratos[o.nombre].identificador,
    compilerversion: resumen.compilador_bscscan,
    // Etherscan documenta los dos nombres; se mandan ambos
    constructorArguments: o.args,
    constructorArguements: o.args,
    licenseType: String(resumen.licencia_bscscan),
  });
  let j;
  try {
    j = await (await fetch(url, { method: "POST", body: cuerpo })).json();
  } catch (e) {
    aviso(`BscScan no responde (${e.cause?.code ?? e.message})`);
    return false;
  }
  const enlace = `https://bscscan.com/address/${o.dir}#code`;
  if (j.status !== "1") {
    if (/already verified/i.test(j.result ?? "")) {
      bien(`ya estaba verificada en BscScan: ${enlace}`);
      return true;
    }
    aviso(`BscScan no la acepta: ${j.result ?? j.message}`);
    aMano(o);
    return false;
  }
  console.log("  enviada; esperando a que recompile...");
  for (let i = 0; i < 60; i++) {
    await dormir(ESPERA);
    const q = new URLSearchParams({ chainid: String(CADENA), module: "contract", action: "checkverifystatus", guid: j.result, apikey: CLAVE });
    const e = await (await fetch(`${ETHERSCAN}?${q}`)).json().catch(() => ({}));
    const res = String(e.result ?? "");
    if (/pending|queue/i.test(res)) continue;
    if (/pass|already verified/i.test(res)) {
      bien(`verificada en BscScan: ${enlace}`);
      return true;
    }
    aviso(`BscScan no la verifica: ${res || "sin detalle"}`);
    aMano(o);
    return false;
  }
  aviso("BscScan no termino en 4 minutos; mira el enlace mas tarde");
  return false;
}

try {
  const cadena = BigInt(await rpc("eth_chainId", []));
  if (cadena !== CADENA) throw new Error(`el RPC es de la cadena ${cadena}, no de la ${CADENA}`);
  console.log(`Verificacion del codigo de Shield en BNB Smart Chain (cadena ${cadena})`);
  const o = await objetivo();
  console.log(`  ${o.nombre} ${o.dir} · solc ${resumen.compilador} · ${resumen.ficheros.length} ficheros fuente`);
  const s = await sourcify(o);
  const b = await bscscan(o);
  console.log(`\n${s || b ? "Hecho" : "Sin verificar todavia"}: Sourcify ${s ? "si" : "no"} · BscScan ${b ? "si" : "no"}`);
  process.exitCode = s || b ? 0 : 1;
} catch (e) {
  console.error(`ERROR: ${e.message}`);
  process.exitCode = 1;
}
