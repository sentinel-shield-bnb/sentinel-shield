#!/usr/bin/env node
// What deploy/enclave/enclave.sh needs a program for: finding the published image and who built it,
// filling in the compose, the wallet that owns the app's contract, and the enclave's address. Each
// order prints its answer and nothing else. It never sees the agent's keys: the script runs it apart
// from everything on the server, with only what each order needs.
import { readFileSync } from "node:fs";
import { Contract, JsonRpcProvider, NonceManager, Wallet, formatEther, getAddress, isAddress, parseEther } from "ethers";
import { huellaDueno } from "./canal.mjs";
import { medirEnclave } from "./tee.mjs";

const REPO = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const MANIFIESTOS = ["application/vnd.oci.image.index.v1+json", "application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json", "application/vnd.docker.distribution.manifest.v2+json"].join(", ");

/** The digest of a public image on GitHub's registry, asked for as anyone would: without an account. */
export async function digestDe(repo, tag, pedir = fetch) {
  if (!REPO.test(repo)) throw new Error(`not a repository: ${repo}`);
  const p = await pedir(`https://ghcr.io/token?service=ghcr.io&scope=repository:${repo}:pull`);
  const { token } = p.ok ? await p.json() : {};
  const r = token ? await pedir(`https://ghcr.io/v2/${repo}/manifests/${tag}`, { method: "HEAD", headers: { authorization: `Bearer ${token}`, accept: MANIFIESTOS } }) : p;
  if ([401, 403].includes(r.status)) throw Object.assign(new Error(`ghcr.io/${repo} is private: the enclave cannot download it`), { codigo: 3 });
  if (r.status === 404) throw Object.assign(new Error(`ghcr.io/${repo} has no image ${tag} yet`), { codigo: 4 });
  const d = r.headers.get("docker-content-digest") ?? "";
  if (!r.ok || !DIGEST.test(d)) throw new Error(`ghcr.io answered HTTP ${r.status} for ${repo}:${tag}`);
  return d;
}

/** GitHub's signed statement about that image: which commit and workflow it was built from; null if none. */
export async function procedencia(repo, digest, pedir = fetch) {
  const r = await pedir(`https://api.github.com/repos/${repo}/attestations/${digest}`, { headers: { accept: "application/vnd.github+json" } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub answered HTTP ${r.status}`);
  for (const a of (await r.json()).attestations ?? []) {
    const s = JSON.parse(Buffer.from(a.bundle?.dsseEnvelope?.payload ?? "", "base64").toString("utf8") || "{}");
    if (!(s.subject ?? []).some((x) => `sha256:${x.digest?.sha256}` === digest)) continue;
    const w = s.predicate?.buildDefinition?.externalParameters?.workflow ?? {};
    const commit = (s.predicate?.buildDefinition?.resolvedDependencies ?? []).map((x) => x.digest?.gitCommit).find(Boolean) ?? null;
    if (w.repository !== `https://github.com/${repo}`) throw new Error(`GitHub says that image was built by ${w.repository}, not by ${repo}`);
    return { commit, workflow: w.path ?? null, ref: w.ref ?? null };
  }
  return null;
}

/** The compose with its two values in place, and nothing left to fill. */
export function rellenarCompose(plantilla, { imagen, dueno }) {
  if (!/^ghcr\.io\/[a-z0-9_./-]+@sha256:[0-9a-f]{64}$/.test(imagen)) throw new Error(`the image must be pinned by digest: ${imagen}`);
  if (!/^[0-9a-f]{64}$/.test(dueno)) throw new Error("the owner's hash must be 64 hex characters");
  const t = plantilla.replaceAll("__IMAGEN__", imagen).replaceAll("__DUENO__", dueno);
  if (/__[A-Z]+__/.test(t)) throw new Error("the compose still has a value to fill in");
  return t;
}

/** The enclave's public address from Phala's description of the machine; null while it has none. */
export function direccionDe(cvm, puerto = 8080) {
  const app = String(cvm.app_id ?? "").replace(/^(app_|0x)/, "").toLowerCase();
  const dominio = cvm.gateway?.base_domain ?? cvm.gateway_domain ?? null;
  if (!/^[0-9a-f]{40}$/.test(app) || !dominio) return null;
  const u = `https://${app}-${puerto}.${String(dominio).replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  if (!/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(u)) throw new Error(`Phala gave an address that is not its own: ${u}`);
  return u;
}

const APP = ["function owner() view returns (address)", "function pendingOwner() view returns (address)", "function transferOwnership(address)", "function renounceOwnership()", "function allowedComposeHashes(bytes32) view returns (bool)"];
/** Left behind when the contract changes hands: more than any transfer on Base costs, its L1 fee included. */
const RESERVA_GAS = parseEther("0.00005");
const proveedor = (rpc) => new JsonRpcProvider(rpc, undefined, { batchMaxCount: 1 });

/** Waits until an address holds at least `minimo` ETH. `aviso` hears each reading. */
export async function esperarSaldo({ direccion, minimo, rpc, cadaMs = 10_000, hastaMs = 60 * 60_000, aviso = () => {} }) {
  const p = proveedor(rpc);
  const fin = Date.now() + hastaMs;
  try {
    for (;;) {
      const s = await p.getBalance(direccion).catch(() => null);
      if (s !== null && s >= parseEther(minimo)) return formatEther(s);
      if (Date.now() > fin) throw new Error(`${direccion} still holds ${s === null ? "an unknown balance" : `${formatEther(s)} ETH`}`);
      aviso(s);
      await new Promise((ok) => setTimeout(ok, cadaMs));
    }
  } finally {
    p.destroy();
  }
}

/** Hands the app's contract to another wallet, which must accept it (`null`: nobody, for ever). */
export async function cambiarPropietario({ app, nuevo, clave, rpc }) {
  if (!isAddress(app) || (nuevo !== null && !isAddress(nuevo))) throw new Error("an address is missing or wrong");
  const p = proveedor(rpc);
  try {
    const w = new Wallet(clave, p);
    // counts its own transactions: a public node may still give the old number right after the first one
    const firma = new NonceManager(w);
    const c = new Contract(app, APP, firma);
    const actual = await c.owner();
    if (getAddress(actual) !== getAddress(w.address)) throw new Error(`the contract already belongs to ${actual}`);
    const tx = nuevo === null ? await c.renounceOwnership() : await c.transferOwnership(getAddress(nuevo));
    await tx.wait(1);
    // what is left of the ETH goes to the new owner, who needs a little to accept the contract
    let resto = null;
    if (nuevo !== null) {
      const queda = (await p.getBalance(w.address)) - RESERVA_GAS;
      if (queda > 0n) {
        const r = await firma.sendTransaction({ to: getAddress(nuevo), value: queda });
        await r.wait(1);
        resto = formatEther(queda);
      }
    }
    return { tx: tx.hash, owner: await c.owner(), pending: nuevo === null ? null : await c.pendingOwner(), returned: resto };
  } finally {
    p.destroy();
  }
}

/** Who can change which code the enclave runs, read from the chain. */
export async function propietario({ app, rpc }) {
  const p = proveedor(rpc);
  try {
    return await new Contract(app, APP, p).owner();
  } finally {
    p.destroy();
  }
}

const RPC = process.env.SHIELD_BASE_RPC ?? "https://mainnet.base.org";
const entrada = () => readFileSync(0, "utf8");
const ORDENES = {
  "owner-hash": async () => huellaDueno(JSON.parse(entrada()).public_key),
  digest: async ([repo, tag]) => digestDe(repo, tag),
  provenance: async ([repo, digest]) => JSON.stringify(await procedencia(repo, digest)),
  compose: async ([imagen, dueno]) => rellenarCompose(entrada(), { imagen, dueno }).trimEnd(),
  wallet: async () => { const w = Wallet.createRandom(); return JSON.stringify({ address: w.address, clave: w.privateKey }); },
  "wait-balance": async ([direccion, minimo]) => esperarSaldo({ direccion, minimo, rpc: RPC }),
  address: async () => direccionDe(JSON.parse(entrada())) ?? "",
  /** {app, vm_config, compose, publicada}: the enclave measured and checked, against the computed measurements. */
  measure: async ([url, esperadas]) => JSON.stringify(await medirEnclave({ url, esperadas: esperadas ? JSON.parse(esperadas).medidas : [] })),
  "contract-owner": async ([app]) => propietario({ app, rpc: RPC }),
  "give-contract": async ([app, nuevo]) => JSON.stringify(await cambiarPropietario({ app, nuevo: nuevo === "nobody" ? null : nuevo, clave: process.env.PRIVATE_KEY, rpc: RPC })),
};

if (process.argv[1]?.endsWith("/despliegue.mjs")) {
  const [orden, ...args] = process.argv.slice(2);
  try {
    if (!ORDENES[orden]) throw new Error(`unknown order: ${orden}`);
    console.log(await ORDENES[orden](args));
    process.exit(0);
  } catch (e) {
    console.error(e.message);
    process.exit(e.codigo ?? 1);
  }
}
