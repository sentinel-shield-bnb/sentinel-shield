// Shield's keeper: a BNB Smart Chain wallet that only pays gas. It deploys the factory and, at each
// rescue, deploys the loan's invisible vault and repays in the same transaction (`createAndDefend`).
// Even if someone steals it, it can take nothing: `defend` only repays the borrower's debt and
// `withdraw` only pays the vault's owner.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AbiCoder, Contract, ContractFactory, Interface, JsonRpcProvider, MaxUint256, Network, NonceManager, Wallet, concat, formatEther, getAddress, getCreate2Address, isAddress, keccak256 } from "ethers";
import { CADENA_ID, MOOLAH, USDT_BSC_CONTRATO } from "./config.mjs";
import { deAtomico } from "./politica.mjs";

const leer = (n) => JSON.parse(readFileSync(new URL(`../contratos/${n}.json`, import.meta.url), "utf8"));
export const VAULT = leer("ShieldVault");
export const FABRICA = leer("ShieldVaultFactory");
const ERC20 = new Interface(["function balanceOf(address) view returns (uint256)"]);
const iVault = new Interface(VAULT.abi);
const iFabrica = new Interface(FABRICA.abi);
const abi = AbiCoder.defaultAbiCoder();
/** Factory version this code ships: version 2 seals each vault's address. */
export const FABRICA_VERSION = 2;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;

function guardar(ruta, valor, modo = 0o600) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: modo });
  renameSync(`${ruta}.tmp`, ruta);
}

/** A Shield contract error by name (NoFunds, NotEnoughToRepay...), or Moolah's revert reason. */
export function motivo(e) {
  const datos = e?.data ?? e?.info?.error?.data ?? e?.error?.data;
  if (typeof datos === "string" && datos.length >= 10) {
    for (const i of [iVault, iFabrica]) {
      try {
        const x = i.parseError(datos);
        if (x) return `${x.name}(${x.args.map(String).join(", ")})`;
      } catch {}
    }
  }
  return e?.reason ?? e?.shortMessage ?? e?.message ?? String(e);
}

export class Keeper {
  /** @param {{rpc: string, datos: string, cadena?: bigint, moolah?: string, confirmaciones?: number}} o */
  constructor(o) {
    // no response cache: nonces and balances are always read from the chain
    this.proveedor = new JsonRpcProvider(o.rpc, undefined, { staticNetwork: true, batchMaxCount: 1, cacheTimeout: -1 });
    this.datos = o.datos;
    this.cadena = o.cadena ?? CADENA_ID;
    this.moolah = getAddress(o.moolah ?? MOOLAH);
    this.usdt = getAddress(o.usdt ?? USDT_BSC_CONTRATO);
    this.confirmaciones = o.confirmaciones ?? 1;
    // rescues go first through a private RPC (straight to block builders, no public mempool)
    this.envioUrl = o.envio ?? null;
    // the chain is given, not asked: a private RPC is only used to send
    this.envio = o.envio ? new JsonRpcProvider(o.envio, Network.from(this.cadena), { staticNetwork: true, batchMaxCount: 1, cacheTimeout: -1 }) : null;
    this.esperaPrivadaMs = o.esperaPrivadaMs ?? 90_000;
  }

  /** Where a sent transaction went: "private" or "public". */
  static rutaTexto(ruta) {
    return ruta === "private" ? "sent privately, straight to block builders (no public mempool)" : "sent through the public mempool";
  }

  async recibo(hash, ms) {
    try {
      return await this.proveedor.waitForTransaction(hash, this.confirmaciones, ms);
    } catch {
      return null;
    }
  }

  /**
   * Sends a contract call. With a private RPC, the signed transaction goes there first, so nobody
   * sees it before a block includes it. If that RPC cannot be reached, or does not get it included in
   * time and the call would still succeed, the same signed transaction goes to the public network
   * (it cannot run twice: same nonce, same hash).
   */
  async enviar(contrato, metodo, args) {
    if (!this.envio) {
      const tx = await contrato[metodo](...args);
      return { hash: tx.hash, r: await tx.wait(this.confirmaciones), ruta: "public" };
    }
    const w = this.cartera().signer;
    const pet = await contrato[metodo].populateTransaction(...args);
    const nonce = await this.proveedor.getTransactionCount(w.address, "pending");
    const firmado = await w.signTransaction(await w.populateTransaction({ ...pet, nonce, chainId: this.cadena }));
    const hash = keccak256(firmado);
    let ruta = "private";
    try {
      await this.envio.send("eth_sendRawTransaction", [firmado]);
    } catch {
      ruta = "public"; // the private RPC is unreachable or refused it: public at once
    }
    let r = ruta === "private" ? await this.recibo(hash, this.esperaPrivadaMs) : null;
    if (!r) {
      r = await this.proveedor.getTransactionReceipt(hash);
      if (!r) {
        try {
          await contrato[metodo].staticCall(...args);
        } catch (e) {
          r = await this.proveedor.getTransactionReceipt(hash);
          if (!r) throw new Error(`not included through the private RPC, and it would fail now: ${motivo(e)}`);
        }
      }
      if (!r) {
        ruta = "public";
        try {
          await this.proveedor.broadcastTransaction(firmado);
        } catch (e) {
          if (!/already known|nonce too low|known transaction|nonce has already been used/i.test(String(e?.message ?? e))) throw e;
        }
        r = await this.recibo(hash, 180_000);
        if (!r) throw new Error(`transaction ${hash} was not included`);
      }
    }
    this.cartera().reset();
    if (r.status !== 1) throw new Error(`transaction ${hash} reverted`);
    return { hash, r, ruta };
  }

  ruta(n) {
    return join(this.datos, n);
  }

  existe() {
    return existsSync(this.ruta("keeper.json"));
  }

  /** Creates the keeper wallet if it does not exist. Returns only its address. */
  crear() {
    if (this.existe()) return this.direccion();
    const w = Wallet.createRandom();
    guardar(this.ruta("keeper.json"), { address: w.address, clave: w.privateKey, creada: new Date().toISOString() });
    return w.address;
  }

  direccion() {
    return JSON.parse(readFileSync(this.ruta("keeper.json"), "utf8")).address;
  }

  cartera() {
    if (!this.existe()) throw new Error("there is no keeper: create it with «keeper create»");
    // a single wallet per keeper, with its own nonce counter
    this._cartera ??= new NonceManager(new Wallet(JSON.parse(readFileSync(this.ruta("keeper.json"), "utf8")).clave, this.proveedor));
    return this._cartera;
  }

  cerrar() {
    this.proveedor.destroy();
    this.envio?.destroy();
  }

  contratos() {
    return existsSync(this.ruta("contratos.json")) ? JSON.parse(readFileSync(this.ruta("contratos.json"), "utf8")) : {};
  }

  async comprobarRed() {
    const id = (await this.proveedor.getNetwork()).chainId;
    if (id !== this.cadena) throw new Error(`the RPC is for chain ${id}, not chain ${this.cadena}`);
  }

  async saldo() {
    return this.proveedor.getBalance(this.direccion());
  }

  async tieneCodigo(a) {
    return (await this.proveedor.getCode(a)) !== "0x";
  }

  /** Deploys the factory once (anyone may use it afterwards). If the saved one is an older version,
   * deploys the new one and records the old one in `anteriores`. */
  async desplegarFabrica() {
    await this.comprobarRed();
    const c = this.contratos();
    if (c.fabrica && c.fabrica_version === FABRICA_VERSION && (await this.tieneCodigo(c.fabrica))) return { fabrica: c.fabrica, nueva: false };
    const anteriores = [...(c.anteriores ?? [])];
    if (c.fabrica && c.fabrica_version !== FABRICA_VERSION) anteriores.push({ fabrica: c.fabrica, fabrica_tx: c.fabrica_tx ?? null, fabrica_bloque: c.fabrica_bloque ?? null, version: c.fabrica_version ?? 1 });
    const f = new ContractFactory(FABRICA.abi, FABRICA.bytecode, this.cartera());
    const contrato = await f.deploy(this.moolah);
    const tx = contrato.deploymentTransaction();
    const r = await tx.wait(this.confirmaciones);
    const fabrica = await contrato.getAddress();
    if (getAddress(await new Contract(fabrica, FABRICA.abi, this.proveedor).MOOLAH()) !== this.moolah) throw new Error("the deployed factory does not point to Moolah");
    guardar(this.ruta("contratos.json"), { ...c, fabrica, fabrica_tx: tx.hash, fabrica_bloque: r.blockNumber, fabrica_version: FABRICA_VERSION, moolah: this.moolah, anteriores });
    return { fabrica, nueva: true, tx: tx.hash, gas: r.gasUsed, sustituye: anteriores.at(-1)?.fabrica ?? null };
  }

  fabrica() {
    const c = this.contratos();
    if (!c.fabrica) throw new Error("there is no factory: deploy it with «factory»");
    if (c.fabrica_version !== FABRICA_VERSION) throw new Error(`the saved factory (${c.fabrica}) is an older version: deploy the new one with «factory»`);
    return new Contract(c.fabrica, FABRICA.abi, this.cartera());
  }

  /** Address of a loan's invisible vault for its seal. Both the factory and this code compute it with
   * CREATE2, and they must match. Deploys nothing. */
  async direccionSellada({ mercado, prestatario, dueno, sello }) {
    for (const [n, a] of [["prestatario", prestatario], ["dueno", dueno]]) if (!isAddress(a)) throw new Error(`${n === "prestatario" ? "borrower" : "owner"} is not an address: ${a}`);
    if (!HEX32.test(mercado)) throw new Error(`invalid market: ${mercado}`);
    if (!HEX32.test(sello)) throw new Error("invalid seal");
    const f = this.fabrica();
    const enCadena = getAddress(await f.vaultAddress(mercado, getAddress(prestatario), getAddress(dueno), sello));
    const sal = keccak256(abi.encode(["bytes32", "address", "address", "bytes32"], [mercado, getAddress(prestatario), getAddress(dueno), sello]));
    const init = concat([VAULT.bytecode, abi.encode(["address", "bytes32", "address", "address"], [this.moolah, mercado, getAddress(prestatario), getAddress(dueno)])]);
    const local = getCreate2Address(getAddress(f.target), sal, keccak256(init));
    if (local !== enCadena) throw new Error("the factory computes a different vault address: it does not match this version's bytecode");
    return enCadena;
  }

  /** Deploys a loan's sealed vault (so the owner can withdraw what it holds), or returns it if it exists. */
  async vault({ mercado, prestatario, dueno, sello }) {
    await this.comprobarRed();
    const vault = await this.direccionSellada({ mercado, prestatario, dueno, sello });
    if (await this.tieneCodigo(vault)) return { vault, nueva: false };
    const f = this.fabrica();
    try {
      await f.createVault.staticCall(mercado, getAddress(prestatario), getAddress(dueno), sello);
    } catch (e) {
      throw new Error(`the factory cannot deploy that vault: ${motivo(e)}`);
    }
    const { hash, r, ruta } = await this.enviar(f, "createVault", [mercado, getAddress(prestatario), getAddress(dueno), sello]);
    return { vault, nueva: true, tx: hash, gas: r.gasUsed, ruta };
  }

  /** Token balance of any address, with or without code (an invisible vault has none yet). */
  async saldoEn(direccion, token) {
    return new Contract(token, ERC20, this.proveedor).balanceOf(direccion);
  }

  /** Waits until `direccion` holds at least `minimo` of `token` (the agent's payment settled on BSC). */
  async esperarSaldoEn(direccion, token, minimo, maxMs = 180_000) {
    const fin = Date.now() + maxMs;
    for (;;) {
      const s = await this.saldoEn(direccion, token);
      if (s >= minimo || Date.now() > fin) return s;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  /** The rescue: deploys the invisible vault if needed and repays from it, in a single transaction. */
  async crearYDefender({ mercado, prestatario, dueno, sello, maximo = MaxUint256 }) {
    await this.comprobarRed();
    const vault = await this.direccionSellada({ mercado, prestatario, dueno, sello });
    const f = this.fabrica();
    const args = [mercado, getAddress(prestatario), getAddress(dueno), sello, maximo];
    try {
      await f.createAndDefend.staticCall(...args);
    } catch (e) {
      throw new Error(`the rescue cannot be done now: ${motivo(e)}`);
    }
    const { hash, r, ruta } = await this.enviar(f, "createAndDefend", args);
    let creada = false;
    let ev = null;
    for (const l of r.logs) {
      if (l.address.toLowerCase() === String(f.target).toLowerCase()) {
        try { if (iFabrica.parseLog(l)?.name === "VaultCreated") creada = true; } catch {}
      } else if (l.address.toLowerCase() === vault.toLowerCase()) {
        try { const x = iVault.parseLog(l); if (x?.name === "Defended") ev = x; } catch {}
      }
    }
    return {
      tx: hash,
      ruta,
      gas: r.gasUsed,
      bloque: r.blockNumber,
      vault,
      creada,
      repagado: ev?.args.assets ?? 0n,
      deudaAntes: ev?.args.debtBefore ?? 0n,
      deudaDespues: ev?.args.debtAfter ?? 0n,
    };
  }

  /** What a vault holds: if it is Shield's, its debt and its balance in the loan token. */
  async estadoVault(vault) {
    if (!(await this.tieneCodigo(vault))) return null;
    const v = new Contract(vault, VAULT.abi, this.proveedor);
    let prestatario;
    try {
      prestatario = await v.BORROWER();
    } catch {
      return null; // not a Shield vault
    }
    const [dueno, mercado, deuda, token] = await Promise.all([v.OWNER(), v.MARKET_ID(), v.debt(), v.LOAN_TOKEN()]);
    const saldo = await new Contract(token, ERC20, this.proveedor).balanceOf(vault);
    return { vault: getAddress(vault), prestatario, dueno, mercado, deuda, token, saldo };
  }

  /** Waits until the vault holds at least `minimo` of the loan token (the agent's payment settled). */
  async esperarSaldo(vault, minimo, maxMs = 180_000) {
    const token = await new Contract(vault, VAULT.abi, this.proveedor).LOAN_TOKEN();
    const usdt = new Contract(token, ERC20, this.proveedor);
    const fin = Date.now() + maxMs;
    for (;;) {
      const s = await usdt.balanceOf(vault);
      if (s >= minimo || Date.now() > fin) return s;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  /** Calls defend: repays the borrower's debt with whatever the vault holds. */
  async defend(vault, maximo = MaxUint256) {
    await this.comprobarRed();
    const v = new Contract(vault, VAULT.abi, this.cartera());
    try {
      await v.defend.staticCall(maximo);
    } catch (e) {
      throw new Error(`defend cannot be done now: ${motivo(e)}`);
    }
    const { hash, r, ruta } = await this.enviar(v, "defend", [maximo]);
    const ev = r.logs.map((l) => { try { return iVault.parseLog(l); } catch { return null; } }).find((x) => x?.name === "Defended");
    return {
      tx: hash,
      ruta,
      gas: r.gasUsed,
      repagado: ev?.args.assets ?? 0n,
      deudaAntes: ev?.args.debtBefore ?? 0n,
      deudaDespues: ev?.args.debtAfter ?? 0n,
    };
  }
}

export const importeTexto = (x, simbolo = "") => `${deAtomico(x)}${simbolo ? ` ${simbolo}` : ""}`;
export const bnbTexto = (x) => `${formatEther(x)} BNB`;
