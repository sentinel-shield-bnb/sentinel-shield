// Publishes the source code of Shield's contracts on Sourcify and BscScan (verification).
// First it checks on BNB Smart Chain that what is deployed is exactly this version's bytecode.
// No dependencies: it uses Node's fetch. Run by deploy/verificar.sh, which asks for the Etherscan
// key without showing it and passes it in ETHERSCAN_API_KEY (it is not stored anywhere).
//
//   node verificar.mjs              the factory the agent deployed (data/agente/contratos.json)
//   node verificar.mjs 0xADDRESS    the factory, a Shield vault, or the visitors' desk with the code of its accounts
//   node verificar.mjs venus        the contract that speaks to Venus and the factory of its vaults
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

const SEL = {
  MOOLAH: "0x195be17a", MARKET_ID: "0x454dab23", BORROWER: "0x065d570f", OWNER: "0x117803e3",
  ACCOUNT: "0xe90524f2", LOAN_TOKEN: "0x6ebcd5e2", host: "0xf437bc59", shares: "0x03314efa", share: "0xc3d9c4b4",
};
const corta = (x) => `${x.slice(0, 6)}…${x.slice(-4)}`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const bien = (t) => console.log(`  [ok] ${t}`);
const aviso = (t) => console.log(`  [warning] ${t}`);
const leerJson = (ruta) => JSON.parse(readFileSync(ruta, "utf8"));

function deEnv(ruta, nombre) {
  for (const linea of readFileSync(ruta, "utf8").split("\n")) {
    const m = new RegExp(`^\\s*${nombre}\\s*=\\s*"?([^"\\s]+)"?\\s*$`).exec(linea);
    if (m) return m[1];
  }
  throw new Error(`${ruta} has no ${nombre}`);
}

// --- BSC RPC (the URL carries the provider's key: it is never shown) ---
const RPC = process.env.SHIELD_VERIFICAR_RPC ?? deEnv(ENV_BSC, "BSC_RPC_URL");
let id = 0;
async function rpc(metodo, params) {
  let r;
  try {
    r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: metodo, params }) });
  } catch (e) {
    throw new Error(`the BSC RPC does not answer (${e.cause?.code ?? e.message})`);
  }
  const j = await r.json();
  if (j.error) throw new Error(`${metodo}: ${j.error.message}`);
  return j.result;
}
const leerDir = async (a, sel) => "0x" + (await rpc("eth_call", [{ to: a, data: sel }, "latest"])).slice(-40);
const palabra = (hex) => hex.replace(/^0x/, "").toLowerCase().padStart(64, "0");

// --- what is verified: the standard JSON input and this version's bytecode ---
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
  // Venus's two: their address is the hash of their code and of what they were made with, so being there says what they are
  const venus = leerJson(join(RAIZ, "agente", "contratos", "Venus.json"));
  if (pedido === "venus" || [venus.moolah, venus.fabrica].some((a) => a.toLowerCase() === pedido?.toLowerCase())) {
    const l = [["VenusAdapter", venus.moolah], ["ShieldVaultFactory", venus.fabrica]];
    for (const [nombre, dir] of l) if ((await rpc("eth_getCode", [dir, "latest"])) === "0x") throw new Error(`${nombre} isn't on this chain yet: the enclave puts it there by itself, once, when it starts with 0.31.3`);
    bien(`the contract that speaks to Venus, ${corta(venus.moolah)}, and the factory of its vaults, ${corta(venus.fabrica)}`);
    return l.map(([nombre, dir]) => ({ nombre, dir, args: venus.argumentos[nombre] }));
  }
  if (pedido && !/^0x[0-9a-fA-F]{40}$/.test(pedido)) throw new Error(`${pedido} is not an address`);
  const dir = (pedido ?? guardado.fabrica ?? "").toLowerCase();
  if (!dir) throw new Error("no factory saved in data/agente/contratos.json: give the address");
  if ((await rpc("eth_getCode", [dir, "latest"])) === "0x") throw new Error(`${dir} has no code on this chain`);

  if (guardado.fabrica && dir === guardado.fabrica.toLowerCase()) {
    // The factory: its deploy transaction must carry exactly this bytecode and Moolah.
    const moolah = await leerDir(dir, SEL.MOOLAH);
    const args = palabra(moolah);
    if (!guardado.fabrica_tx) throw new Error("contratos.json has no factory deploy transaction");
    const tx = await rpc("eth_getTransactionByHash", [guardado.fabrica_tx]);
    const rc = await rpc("eth_getTransactionReceipt", [guardado.fabrica_tx]);
    if (!tx || !rc) throw new Error(`transaction ${guardado.fabrica_tx} not found`);
    if ((rc.contractAddress ?? "").toLowerCase() !== dir) throw new Error("that transaction did not deploy this address");
    if (tx.input.toLowerCase() !== bytecode("ShieldVaultFactory") + args) {
      throw new Error("the deployed factory is not this version's bytecode: it cannot be verified with this input");
    }
    bien(`deploy transaction ${corta(guardado.fabrica_tx)} carries exactly this version's bytecode`);
    bien(`the factory points to Moolah ${corta(moolah)}`);
    return { nombre: "ShieldVaultFactory", dir, args, tx: guardado.fabrica_tx };
  }

  // The visitors' desk: what it was made with is in it, unless its keeper, its shares or their routes have changed since.
  const cuenta = await rpc("eth_call", [{ to: dir, data: SEL.ACCOUNT }, "latest"]).catch(() => "0x");
  if (cuenta.length === 66) {
    const una = (sel) => rpc("eth_call", [{ to: dir, data: sel }, "latest"]).then((x) => x.slice(2));
    const [moolah, moneda, dueno, anfitrion, n] = await Promise.all([una(SEL.MOOLAH), una(SEL.LOAN_TOKEN), una(SEL.OWNER), una(SEL.host), una(SEL.shares)]);
    // each share as the constructor took it: `share(i)` gives it after a word that says where it starts and its market
    const acciones = await Promise.all(Array.from({ length: Number(BigInt(`0x${n}`)) }, (_, i) => una(SEL.share + palabra(i.toString(16))).then((x) => x.slice(6 * 64))));
    let donde = 32 * acciones.length;
    const sitios = acciones.map((x) => { const d = palabra(donde.toString(16)); donde += x.length / 2; return d; });
    const args = moolah + moneda + dueno + anfitrion + palabra((5 * 32).toString(16)) + n + sitios.join("") + acciones.join("");
    bien(`the visitors' desk: ${acciones.length} shares to choose from, and its money can only go back to ${corta(`0x${dueno.slice(-40)}`)}`);
    return [{ nombre: "TrialDesk", dir, args }, { nombre: "TrialAccount", dir: `0x${cuenta.slice(-40)}`, args: moolah + moneda }];
  }

  // A vault: its constructor arguments come from its own immutable values.
  let v;
  try {
    v = {
      moolah: await leerDir(dir, SEL.MOOLAH),
      mercado: await rpc("eth_call", [{ to: dir, data: SEL.MARKET_ID }, "latest"]),
      prestatario: await leerDir(dir, SEL.BORROWER),
      dueno: await leerDir(dir, SEL.OWNER),
    };
  } catch {
    throw new Error(`${dir} does not look like a Shield vault (no answer to BORROWER or OWNER)`);
  }
  bien(`vault of borrower ${corta(v.prestatario)} (owner ${corta(v.dueno)}) in market ${v.mercado.slice(0, 10)}…`);
  return { nombre: "ShieldVault", dir, args: palabra(v.moolah) + palabra(v.mercado) + palabra(v.prestatario) + palabra(v.dueno) };
}

// --- Sourcify: no key ---
async function sourcify(o) {
  console.log("\nSourcify (no key):");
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
    bien(`already verified on Sourcify: ${enlace}`);
    return true;
  }
  if (r.status !== 202 || !j.verificationId) {
    aviso(`Sourcify does not accept it (${r.status}): ${j.message ?? j.customCode ?? "no detail"}`);
    return false;
  }
  console.log(`  submitted; waiting for it to recompile...`);
  for (let i = 0; i < 60; i++) {
    await dormir(ESPERA);
    const e = await (await fetch(`${SOURCIFY}/v2/verify/${j.verificationId}`)).json().catch(() => ({}));
    if (!e.isJobCompleted) continue;
    const m = e.contract?.match;
    if (m) {
      bien(`verified on Sourcify (${m === "exact_match" ? "exact match" : "match"}): ${enlace}`);
      return true;
    }
    aviso(`Sourcify does not verify it: ${e.error?.message ?? e.error?.customCode ?? "no detail"}`);
    return false;
  }
  aviso("Sourcify did not finish in 4 minutes; run the command again later");
  return false;
}

// --- BscScan: with the free Etherscan key (one key works for every chain) ---
function aMano(o) {
  console.log("  It can also be done by hand from a phone:");
  console.log(`    1. Open https://bscscan.com/verifyContract?a=${o.dir}`);
  console.log(`    2. Type «Solidity (Standard-Json-Input)», compiler ${resumen.compilador_bscscan}, MIT license`);
  console.log("    3. Upload the file entrada-estandar.json");
  console.log(`    4. Constructor arguments: ${o.args}`);
}

async function bscscan(o, otra = false) {
  if (!otra) console.log("\nBscScan (with your Etherscan key):");
  if (!CLAVE) {
    console.log("  no key: skipping it");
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
    // the field name (with the typo) that Hardhat and Foundry send
    constructorArguements: o.args,
    licenseType: String(resumen.licencia_bscscan),
  });
  let j;
  try {
    j = await (await fetch(url, { method: "POST", body: cuerpo })).json();
  } catch (e) {
    aviso(`BscScan does not answer (${e.cause?.code ?? e.message})`);
    return false;
  }
  const enlace = `https://bscscan.com/address/${o.dir}#code`;
  if (j.status !== "1") {
    if (/already verified/i.test(j.result ?? "")) {
      bien(`already verified on BscScan: ${enlace}`);
      return true;
    }
    aviso(`BscScan does not accept it: ${j.result ?? j.message}`);
    aMano(o);
    return false;
  }
  console.log("  submitted; waiting for it to recompile...");
  for (let i = 0; i < 60; i++) {
    await dormir(ESPERA);
    const q = new URLSearchParams({ chainid: String(CADENA), module: "contract", action: "checkverifystatus", guid: j.result, apikey: CLAVE });
    const e = await (await fetch(`${ETHERSCAN}?${q}`)).json().catch(() => ({}));
    const res = String(e.result ?? "");
    if (/pending|queue/i.test(res)) continue;
    if (/pass|already verified/i.test(res)) {
      bien(`verified on BscScan: ${enlace}`);
      return true;
    }
    // Sourcify sends BscScan whatever it verifies, and when both get there at once BscScan gives this and no reason
    if (/other exception/i.test(res) && !otra) {
      console.log("  BscScan could not take it now, maybe because Sourcify was sending it too: once more in a minute...");
      await dormir(ESPERA * 15);
      return bscscan(o, true);
    }
    aviso(`BscScan does not verify it: ${res || "no detail"}`);
    aMano(o);
    return false;
  }
  aviso("BscScan did not finish in 4 minutes; check the link later");
  return false;
}

try {
  const cadena = BigInt(await rpc("eth_chainId", []));
  if (cadena !== CADENA) throw new Error(`the RPC is for chain ${cadena}, not ${CADENA}`);
  console.log(`Verifying Shield's code on BNB Smart Chain (chain ${cadena})`);
  let mal = 0;
  for (const o of [await objetivo()].flat()) {
    console.log(`  ${o.nombre} ${o.dir} · solc ${resumen.compilador} · ${resumen.ficheros.length} source files`);
    const s = await sourcify(o);
    const b = await bscscan(o);
    console.log(`\n${s || b ? "Done" : "Not verified yet"}: Sourcify ${s ? "yes" : "no"} · BscScan ${b ? "yes" : "no"}`);
    if (!s && !b) mal++;
  }
  process.exitCode = mal ? 1 : 0;
} catch (e) {
  console.error(`ERROR: ${e.message}`);
  process.exitCode = 1;
}
