// The agent's ID on BNB Chain (ERC-8004): an entry of the public registry of agents, which the keeper
// registers for itself, so the one who holds it is a key that lives in the enclave. The ID points to
// datos/agente.json, written in there too: who the agent is, where to check it, and a signature over the ID
// and its wallet by the agent's own key, the one every attestation commits to. From the ID anyone reaches
// the machine, and from the machine its ID: enclave.html does both in the visitor's browser.
import { createPrivateKey, sign } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Contract, Interface, getAddress } from "ethers";
import { Aviso } from "./agente.mjs";
import { ORIGEN } from "./config.mjs";

export const REGISTRO_ERC8004 = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432";
export const FICHA = "agente.json";
export const URI_FICHA = `${ORIGEN}/datos/${FICHA}`;
const ETIQUETA = "shield-agent-id-v1";
const REGISTRO_CAIP = `eip155:56:${REGISTRO_ERC8004}`;
const ABI = [
  "function register(string agentURI) returns (uint256)",
  "function ownerOf(uint256) view returns (address)",
  "function tokenURI(uint256) view returns (string)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
];
const iface = new Interface(ABI);

const leer = (r, def = null) => (existsSync(r) ? JSON.parse(readFileSync(r, "utf8")) : def);
function guardar(r, v, modo = 0o600) {
  writeFileSync(`${r}.tmp`, `${JSON.stringify(v, null, 2)}\n`, { mode: modo });
  renameSync(`${r}.tmp`, r);
}

/** What the agent's key signs: this ID, in this registry, held by this wallet. */
export const declaracion = ({ agentId, wallet }) => [ETIQUETA, REGISTRO_CAIP, String(agentId), getAddress(wallet)].join("|");

/** The registration file the ID points to (ERC-8004), with the agent's proof beside it. */
export function ficha({ agentId, wallet, privateJwk = null, publicJwk = null }) {
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "Sentinel Shield",
    description: "Watches loans backed by tokenized stocks on Lista Lending (BNB Chain) and, before they are liquidated, pays part of the debt from a confidential balance. It runs in an Intel TDX enclave with no network of its own: everything it asks leaves through the Nym mixnet. It takes orders from its owner's passkey only.",
    image: `${ORIGEN}/icono-512.png`,
    services: [
      { name: "web", endpoint: `${ORIGEN}/` },
      { name: "attestation", endpoint: `${ORIGEN}/enclave.html` },
      { name: "enclave", endpoint: `${ORIGEN}/tee-app.json` },
      { name: "email", endpoint: "info@h10xindex.xyz" },
    ],
    x402Support: false,
    active: true,
    registrations: [{ agentId: Number(agentId), agentRegistry: REGISTRO_CAIP }],
    supportedTrust: ["tee-attestation"],
    wallet: `eip155:56:${getAddress(wallet)}`,
    ...(privateJwk ? { proof: { type: ETIQUETA, jwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x }, signature: sign(null, Buffer.from(declaracion({ agentId, wallet })), createPrivateKey({ key: privateJwk, format: "jwk" })).toString("base64url") } } : {}),
  };
}

/** Writes the file for the website when there is an ID, and again when the agent's key changes. */
export function publicarFicha({ datos, web }) {
  const id = leer(join(datos, "identidad.json"));
  if (!web || !id?.agentId) return false;
  const k = leer(join(datos, "clave-grant.json"));
  const ruta = join(web, FICHA);
  const hay = leer(ruta);
  if (hay && hay.registrations?.[0]?.agentId === Number(id.agentId) && (hay.proof?.jwk?.x ?? null) === (k?.publicJwk?.x ?? null)) return false;
  guardar(ruta, ficha({ ...id, privateJwk: k?.privateJwk, publicJwk: k?.publicJwk }), 0o640);
  return true;
}

export class Identidad {
  constructor({ datos, web, keeper, decir }) {
    Object.assign(this, { ruta: join(datos, "identidad.json"), datos, web, keeper, decir });
    this.registro = new Contract(REGISTRO_ERC8004, ABI, keeper?.proveedor);
  }

  /** The ID a transaction or a stretch of blocks gave to this keeper, if any. */
  deLogs(logs) {
    for (const l of logs ?? []) {
      if (l.address.toLowerCase() !== REGISTRO_ERC8004.toLowerCase()) continue;
      const e = iface.parseLog(l);
      if (e?.name === "Registered" && e.args.owner === this.keeper.direccion() && e.args.agentURI === URI_FICHA) return { agentId: e.args.agentId.toString(), tx: l.transactionHash };
    }
    return null;
  }

  guardada() {
    const x = leer(this.ruta);
    return x?.agentId ? x : null;
  }

  async registrar() {
    const ya = this.guardada();
    if (ya) return { ...ya, nueva: false };
    if (!this.keeper.existe()) throw new Aviso("there is no keeper yet: run «keeper create» first");
    const wallet = this.keeper.direccion();
    const antes = leer(this.ruta);
    let r = null;
    if (antes?.desde !== undefined && antes.wallet === wallet) {
      // cut halfway the last time: it may be registered already, and once is enough
      r = this.deLogs(await this.keeper.proveedor.getLogs({ address: REGISTRO_ERC8004, fromBlock: antes.desde, toBlock: "latest", topics: [iface.getEvent("Registered").topicHash, null, `0x${wallet.slice(2).toLowerCase().padStart(64, "0")}`] }));
    }
    if (!r) {
      guardar(this.ruta, { wallet, desde: await this.keeper.proveedor.getBlockNumber() });
      this.decir("Registering the agent in BNB Chain's ERC-8004 registry…");
      const t = await this.keeper.enviar(this.registro.connect(this.keeper.cartera()), "register", [URI_FICHA]);
      r = { agentId: this.deLogs(t.r.logs)?.agentId, tx: t.hash };
      if (!r.agentId) throw new Error(`transaction ${t.hash} registered no agent`);
    }
    const x = { ...r, wallet, cuando: new Date().toISOString() };
    guardar(this.ruta, x);
    publicarFicha({ datos: this.datos, web: this.web });
    return { ...x, nueva: true };
  }

  /** What the registry says of it now. */
  async comprobar(x = this.guardada()) {
    const [dueno, uri] = await Promise.all([this.registro.ownerOf(x.agentId), this.registro.tokenURI(x.agentId)]);
    return { dueno: getAddress(dueno), uri, bien: getAddress(dueno) === getAddress(x.wallet) && uri === URI_FICHA };
  }
}
