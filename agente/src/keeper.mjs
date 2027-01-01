// Shield's keeper: a BNB Smart Chain wallet that only pays gas. It deploys the factory and, at each
// rescue, deploys the loan's invisible vault and repays in the same transaction (`createAndDefend`).
// Even if someone steals it, it can take nothing: `defend` only repays the borrower's debt and
// `withdraw` only pays the vault's owner.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AbiCoder, Contract, ContractFactory, FetchRequest, Interface, JsonRpcProvider, MaxUint256, Network, NonceManager, Wallet, ZeroHash, concat, formatEther, getAddress, getCreate2Address, isAddress, keccak256 } from "ethers";
import { CADENA_ID, MOOLAH, USDT_BSC_CONTRATO } from "./config.mjs";
import { deAtomico } from "./politica.mjs";
import { DESPLEGADOR, VENUS, casaDe } from "./venus.mjs";

const leer = (n) => JSON.parse(readFileSync(new URL(`../contratos/${n}.json`, import.meta.url), "utf8"));
export const VAULT = leer("ShieldVault");
export const FABRICA = leer("ShieldVaultFactory");
/** The desk that lends visitors real money to try it with (contracts/src/ShieldTrial.sol, mesa.mjs). */
export const MESA = leer("TrialDesk");
const ERC20 = new Interface(["function balanceOf(address) view returns (uint256)"]);
const iVault = new Interface(VAULT.abi);
const iFabrica = new Interface(FABRICA.abi);
const iMesa = new Interface(MESA.abi);
const abi = AbiCoder.defaultAbiCoder();
/** Factory version this code ships: version 2 seals each vault's address. */
export const FABRICA_VERSION = 2;
/** Gas a rescue may use: deploying the vault and repaying in one transaction took 1.22 million
 * gas on mainnet on 1 January; later defends of the same vault take about 150,000. */
export const GAS_RESCATE = 1_200_000n;
/** Gas limit of a private send when the private RPC cannot estimate it: estimating on the shared RPC
 * would show it the transaction (seal, loan and amount) before any block includes it. Unused gas is
 * not charged. On Lista a rescue has taken up to 1.22 million, and Venus does more on each repayment. */
export const GAS_ENVIO_PRIVADO = 2_500_000n;
/** What putting the contracts for Venus on the chain may take, each: once, and for everybody. */
const GAS_VENUS = 6_000_000n;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;
/** What a node says of a transaction that it has already, or whose number is spent. */
const YA_ESTA = /already known|nonce too low|known transaction|already exists|nonce has already been used/i;

function guardar(ruta, valor, modo = 0o600) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: modo });
  renameSync(`${ruta}.tmp`, ruta);
}

/** A Shield contract error by name (NoFunds, NotEnoughToRepay...), or Moolah's revert reason. */
export function motivo(e) {
  const datos = e?.data ?? e?.info?.error?.data ?? e?.error?.data;
  if (typeof datos === "string" && datos.length >= 10) {
    for (const i of [iVault, iFabrica, iMesa]) {
      try {
        const x = i.parseError(datos);
        if (x) return `${x.name}(${x.args.map(String).join(", ")})`;
      } catch {}
    }
  }
  return e?.reason ?? e?.shortMessage ?? e?.message ?? String(e);
}

/**
 * Whether an error is the contract's answer (it would revert) or only an RPC that cannot say. ethers
 * reports every failed eth_call and eth_estimateGas as a CALL_EXCEPTION, even when the RPC does not
 * offer the method or limits it: a revert brings revert data, code 3 or a message that says so.
 */
export function revierte(e) {
  if (e?.code !== "CALL_EXCEPTION") return false;
  const datos = e.data ?? e.info?.error?.data;
  if (typeof datos === "string" && datos.length >= 10) return true;
  const rpc = e.info?.error;
  if (rpc) return rpc.code === 3 || /revert/i.test(String(rpc.message ?? ""));
  return !/missing revert data/i.test(String(e.message));
}

export class Keeper {
  /** @param {{rpc: string, datos: string, cadena?: bigint, moolah?: string, confirmaciones?: number}} o */
  constructor(o) {
    this.cadena = o.cadena ?? CADENA_ID;
    this.usarNodo(o.rpc);
    this.datos = o.datos;
    this.moolah = getAddress(o.moolah ?? MOOLAH);
    this.usdt = getAddress(o.usdt ?? USDT_BSC_CONTRATO);
    this.confirmaciones = o.confirmaciones ?? 1;
    // rescues go first through a private RPC (straight to block builders, no public mempool)
    this.envioUrl = o.envio ?? null;
    // the chain is given, not asked: a private RPC is only used to send
    this.envio = o.envio ? new JsonRpcProvider(o.envio, Network.from(this.cadena), { staticNetwork: true, batchMaxCount: 1, cacheTimeout: -1 }) : null;
    this.esperaPrivadaMs = o.esperaPrivadaMs ?? 90_000;
  }

  /**
   * Reads and sends through this BNB Chain node from now on. The chain is given, not asked: ethers
   * would hold every call until a node that is down says which chain it is, and the pass with them. A
   * node that does not answer has to fail soon, so that the next one gets its turn. No response cache:
   * nonces and balances are always read from the chain.
   */
  usarNodo(rpc) {
    this.proveedor?.destroy();
    const c = new FetchRequest(rpc);
    c.timeout = 30_000;
    c.setThrottleParams({ maxAttempts: 4 });
    this.proveedor = new JsonRpcProvider(c, Network.from(this.cadena), { staticNetwork: true, batchMaxCount: 1, cacheTimeout: -1 });
    this._carteraDe = null;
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
   * One transaction at a time, in the order they are asked for: the number of each is known once the one before is in a
   * block. The visitors' desk sends its own while a pass is going on.
   */
  enFila(f) {
    const r = (this._fila ?? Promise.resolve()).then(f);
    this._fila = r.then(() => {}, () => {});
    this.enviadas = (this.enviadas ?? 0) + 1;
    return r;
  }

  /**
   * Sends a contract call. With a private RPC, the signed transaction goes there first, so nobody
   * sees it before a block includes it. If that RPC cannot be reached, or does not get it included in
   * time and the call would still succeed, the same signed transaction goes to the public network
   * (it cannot run twice: same nonce, same hash).
   */
  enviar(contrato, metodo, args) {
    return this.enFila(() => this.enviarUna(contrato, metodo, args));
  }

  async enviarUna(contrato, metodo, args) {
    if (!this.envio) {
      const tx = await contrato[metodo](...args);
      return { hash: tx.hash, r: await tx.wait(this.confirmaciones), ruta: "public" };
    }
    const w = this.cartera().signer;
    const pet = await contrato[metodo].populateTransaction(...args);
    // the gas limit is set here: left to ethers, it would be estimated on the shared RPC, which would
    // then see the whole transaction before the private RPC sends it
    const [nonce, gasLimit] = await Promise.all([this.proveedor.getTransactionCount(w.address, "pending"), this.gasPrivado(pet, w.address)]);
    const firmado = await w.signTransaction(await w.populateTransaction({ ...pet, nonce, chainId: this.cadena, gasLimit }));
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
          // it is about to go public: if the private RPC cannot simulate it, the shared one does, so
          // a failing transaction is not broadcast with its seal
          if ((await this.simular(contrato, metodo, args)) === null) await contrato[metodo].staticCall(...args);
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
          if (!YA_ESTA.test(String(e?.message ?? e))) throw e;
        }
        r = await this.recibo(hash, 180_000);
        if (!r) throw new Error(`transaction ${hash} was not included`);
      }
    }
    this.cartera().reset();
    if (r.status !== 1) throw new Error(`transaction ${hash} reverted`);
    return { hash, r, ruta };
  }

  /**
   * Sends a call that hides nothing, such as those of the visitors' desk: tried first on the node, and then to the
   * public network at once. `tope`: the most gas it may take, for calls that end in somebody else's address.
   */
  enviarYa(contrato, metodo, args, o = {}) {
    return this.enFila(() => this.enviarYaUna(contrato, metodo, args, o));
  }

  async enviarYaUna(contrato, metodo, args, { value = 0n, tope = 1_500_000n } = {}) {
    await this.comprobarRed();
    const w = this.cartera();
    try {
      const gas = await contrato[metodo].estimateGas(...args, { value });
      if (gas > tope) throw new Error(`it would take ${gas} of gas, and it should take less than ${tope}`);
      const tx = await contrato[metodo](...args, { value, gasLimit: (gas * 13n) / 10n });
      const r = await this.recibo(tx.hash, 120_000);
      if (!r) throw new Error(`transaction ${tx.hash} was not included`);
      if (r.status !== 1) throw new Error(`transaction ${tx.hash} reverted`);
      return { hash: tx.hash, r };
    } finally {
      w.reset(); // the next one counts from what the chain says
    }
  }

  /** What it takes to sign without asking anybody anything: this wallet's next number and the price of gas. It serves until
   * something else is sent. */
  async leerTurno() {
    const direccion = this.direccion(), enviadas = this.enviadas ?? 0;
    const [precio, numero] = await Promise.all([this.proveedor.send("eth_gasPrice", []), this.proveedor.getTransactionCount(direccion, "pending")]);
    return { direccion, enviadas, numero, precio: BigInt(precio) };
  }

  /**
   * Sends a call that hides nothing, signed with what `turno` read beforehand: whoever is waiting for it gets it at once
   * (`alFirmar`) and can take it to the chain themselves, with no need to go round by the mixnet as this does. `gas`: what it
   * may take, that isn't asked either. If no block has it soon it is signed again, with what the chain says then and the same
   * number, so that only one of the two can ever get in.
   */
  enviarRapido(contrato, metodo, args, { value = 0n, gas, turno = null, alFirmar = () => {}, esperaMs = 20_000 }) {
    return this.enFila(async () => {
      const w = this.cartera(), pet = await contrato[metodo].populateTransaction(...args), hechas = [];
      const probar = async (numero, precio, ms) => {
        const cruda = await w.signer.signTransaction({ to: pet.to, data: pet.data, value, nonce: numero, gasPrice: precio, gasLimit: gas, chainId: this.cadena, type: 0 });
        hechas.push(keccak256(cruda));
        alFirmar(cruda, hechas.at(-1));
        // whoever was waiting for it may have taken it already. If the node doesn't want it, no block will have it
        await this.proveedor.broadcastTransaction(cruda).catch((e) => { if (/insufficient funds/i.test(String(e?.message ?? e))) throw new Error("the keeper is out of BNB"); });
        return this.reciboDe(hechas, ms);
      };
      try {
        // this one is the last that `enviadas` has counted: what was read serves if nothing else was sent in between
        const sirve = turno && turno.precio > 0n && turno.direccion === this.direccion() && turno.enviadas + 1 === this.enviadas;
        const t = sirve ? turno : await this.leerTurno(), precio = (t.precio * 11n) / 10n;
        let x = await probar(t.numero, precio, esperaMs);
        if (!x) {
          // with its number spent by another one it can't get in any more, and the next takes a new one
          const gastado = (await this.proveedor.getTransactionCount(t.direccion, "latest")) > t.numero, y = await this.leerTurno();
          const mas = (y.precio * 11n) / 10n, menos = (precio * 5n) / 4n;
          x = (gastado && (await this.reciboDe(hechas, Math.min(5000, esperaMs)))) || (await probar(gastado ? y.numero : t.numero, mas > menos ? mas : menos, 90_000));
        }
        if (!x) throw new Error(`transaction ${hechas.at(-1)} was not included`);
        if (x.r.status !== 1) throw new Error(`transaction ${x.hash} reverted`);
        return x;
      } finally {
        w.reset();
      }
    });
  }

  /** The receipt of whichever of these gets into a block first, asked for every second. */
  async reciboDe(hashes, ms) {
    for (const fin = Date.now() + ms; ;) {
      for (const hash of hashes) {
        const r = await this.proveedor.getTransactionReceipt(hash).catch(() => null);
        if (r) return { hash, r };
      }
      if (Date.now() > fin) return null;
      await new Promise((ok) => setTimeout(ok, 1000));
    }
  }

  /** Deploys a desk that lends `moneda` to visitors, with the shares they can choose: {marketId, amount, router, buyPath,
   * sellPath} each. Its money can only go back to `dueno`. */
  async desplegarMesa({ dueno, moneda, acciones }) {
    await this.comprobarRed();
    const f = new ContractFactory(MESA.abi, MESA.bytecode, this.cartera());
    const c = await f.deploy(this.moolah, getAddress(moneda), getAddress(dueno), this.direccion(), acciones);
    const tx = c.deploymentTransaction();
    const r = await tx.wait(this.confirmaciones);
    this.cartera().reset();
    return { mesa: getAddress(await c.getAddress()), tx: tx.hash, bloque: r.blockNumber, gas: r.gasUsed };
  }

  /**
   * Tries a contract call before sending it. With a private RPC configured, only there: the shared
   * RPC would see a rescue (seal, loan and amount) before any block includes it. Returns true if the
   * call would succeed and throws the contract's error if it would revert. Returns null if the
   * private RPC cannot simulate: the private RPC's revert protection then keeps a failing
   * transaction out of the chain, so its calldata is never published.
   */
  async simular(contrato, metodo, args) {
    if (!this.envio) {
      await contrato[metodo].staticCall(...args);
      return true;
    }
    const c = new Contract(contrato.target, contrato.interface, this.envio);
    try {
      await c[metodo].staticCall(...args, { from: this.cartera().signer.address });
      return true;
    } catch (e) {
      if (revierte(e)) throw e;
      return null;
    }
  }

  /** Gas limit for a private send: estimated by the private RPC, with a 20 % margin, or the fixed
   * limit if it cannot estimate. Never estimated on the shared RPC. */
  async gasPrivado(pet, desde) {
    try {
      return ((await this.envio.estimateGas({ ...pet, from: desde })) * 12n) / 10n;
    } catch (e) {
      if (revierte(e)) throw e;
      return GAS_ENVIO_PRIVADO;
    }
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
    // a single wallet per keeper, with its own nonce counter; if «keeper new» replaced the keeper
    // while the service runs, the next transaction already uses the new one
    const k = JSON.parse(readFileSync(this.ruta("keeper.json"), "utf8"));
    if (this._carteraDe !== k.address) {
      this._cartera = new NonceManager(new Wallet(k.clave, this.proveedor));
      this._carteraDe = k.address;
    }
    return this._cartera;
  }

  /**
   * Prepares the next keeper: a new wallet that has never touched the borrower's. It takes over only
   * once it has gas (see «promover»), so there is never a moment without a keeper able to pay.
   * Returns its address (the same one if it was already prepared).
   */
  prepararNuevo() {
    const r = this.ruta("keeper.siguiente.json");
    if (existsSync(r)) return JSON.parse(readFileSync(r, "utf8")).address;
    const w = Wallet.createRandom();
    guardar(r, { address: w.address, clave: w.privateKey, creada: new Date().toISOString() });
    return w.address;
  }

  /** The prepared next keeper's address, or null. */
  siguiente() {
    const r = this.ruta("keeper.siguiente.json");
    return existsSync(r) ? JSON.parse(readFileSync(r, "utf8")).address : null;
  }

  /**
   * If the next keeper holds BNB for at least `rescates` rescues, it becomes the keeper: the current
   * one moves to keepers-anteriores/ (its key too, so «keeper retire» can empty it). The factory and
   * the vaults do not change: anyone may call them, so the new keeper rescues the same loans.
   * Returns null (nothing prepared), {esperando, saldo, necesita} or {anterior, nueva}.
   */
  async promover({ rescates = 3n } = {}) {
    const sig = this.siguiente();
    if (!sig) return null;
    const saldo = await this.proveedor.getBalance(sig);
    const necesita = (await this.costeRescate()) * rescates;
    if (saldo === 0n || saldo < necesita) return { esperando: true, saldo, necesita, nueva: sig };
    let anterior = null;
    if (this.existe()) {
      const dir = this.ruta("keepers-anteriores");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      anterior = this.direccion();
      renameSync(this.ruta("keeper.json"), join(dir, `keeper-${new Date().toISOString().replace(/[:.]/g, "-")}-${anterior.slice(2, 10)}.json`));
    }
    renameSync(this.ruta("keeper.siguiente.json"), this.ruta("keeper.json"));
    return { anterior, nueva: sig };
  }

  /** The keepers replaced by a new one: [{address, archivo}], oldest first. */
  anteriores() {
    const dir = this.ruta("keepers-anteriores");
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((n) => n.endsWith(".json")).sort().map((n) => ({ address: JSON.parse(readFileSync(join(dir, n), "utf8")).address, archivo: join(dir, n) }));
  }

  /** BNB a rescue costs now, at the network's gas price. */
  async costeRescate() {
    const f = await this.proveedor.getFeeData();
    return (f.gasPrice ?? 0n) * GAS_RESCATE;
  }

  /**
   * Sends all the BNB of the replaced keepers, less the gas of each transfer, to `destino`. It
   * refuses the current keeper as `destino`: that would tie the new keeper to the old one. With
   * `todos`, it empties the current and the next keeper too: for the day Shield is switched off.
   * Returns [{desde, valor, hash}] (wallets with too little to pay for the transfer are skipped).
   */
  async vaciarAnteriores(destino, { todos = false } = {}) {
    if (!isAddress(destino)) throw new Error(`invalid address: ${destino}`);
    const a = getAddress(destino);
    if ((this.existe() && a === getAddress(this.direccion())) || (this.siguiente() && a === getAddress(this.siguiente()))) throw new Error("that is the current or the next keeper: sending the old keeper's BNB there would link the two");
    if (this.anteriores().some((k) => getAddress(k.address) === a)) throw new Error("that is a replaced keeper: give an address of yours");
    await this.comprobarRed();
    const archivos = this.anteriores().map((k) => k.archivo);
    if (todos) archivos.push(...["keeper.json", "keeper.siguiente.json"].map((n) => this.ruta(n)).filter((r) => existsSync(r)));
    const out = [];
    for (const r of archivos) {
      const w = new Wallet(JSON.parse(readFileSync(r, "utf8")).clave, this.proveedor);
      const saldo = await this.proveedor.getBalance(w.address);
      const precio = (await this.proveedor.getFeeData()).gasPrice ?? 0n;
      const coste = precio * 21_000n;
      if (saldo <= coste) continue;
      const tx = await w.sendTransaction({ to: a, value: saldo - coste, gasLimit: 21_000n, gasPrice: precio, type: 0 });
      await tx.wait(this.confirmaciones);
      out.push({ desde: w.address, valor: saldo - coste, hash: tx.hash });
    }
    return out;
  }

  cerrar() {
    this.proveedor.destroy();
    this.envio?.destroy();
  }

  contratos() {
    return existsSync(this.ruta("contratos.json")) ? JSON.parse(readFileSync(this.ruta("contratos.json"), "utf8")) : {};
  }

  /** Asks this node, once, which chain it is. */
  async comprobarRed() {
    if (this._comprobado === this.proveedor) return;
    const p = this.proveedor;
    const id = BigInt(await p.send("eth_chainId", []));
    if (id !== this.cadena) throw new Error(`the RPC is for chain ${id}, not chain ${this.cadena}`);
    this._comprobado = p;
  }

  async saldo(direccion = this.direccion()) {
    return this.proveedor.getBalance(direccion);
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

  /** The saved factory's address, if it is this version's. */
  direccionFabrica() {
    const c = this.contratos();
    if (!c.fabrica) throw new Error("there is no factory: deploy it with «factory»");
    if (c.fabrica_version !== FABRICA_VERSION) throw new Error(`the saved factory (${c.fabrica}) is an older version: deploy the new one with «factory»`);
    return getAddress(c.fabrica);
  }

  /** The factory of the vaults of a market: Lista's, or the one over Venus's adapter. */
  fabricaDe(mercado) {
    return casaDe(mercado)?.fabrica ?? this.direccionFabrica();
  }

  fabrica(mercado) {
    return new Contract(this.fabricaDe(mercado), FABRICA.abi, this.cartera());
  }

  /** Whether the contracts for the loans on Venus are on the chain. Once they are, they are for ever. */
  async hayVenus() {
    this._hayVenus ||= (await this.tieneCodigo(VENUS.moolah)) && (await this.tieneCodigo(VENUS.fabrica));
    return this._hayVenus;
  }

  /** Puts them there, the first time. Their addresses come out of their code, whoever sends it: the vaults of those loans
   * are sealed and signed without waiting for it. Returns the transactions. */
  async desplegarVenus() {
    await this.comprobarRed();
    const txs = [];
    for (const [a, inicial] of [[VENUS.moolah, VENUS.inicial], [VENUS.fabrica, VENUS.fabricaInicial]]) {
      if (await this.tieneCodigo(a)) continue;
      txs.push(await this.enFila(async () => {
        const w = this.cartera(), pide = { to: DESPLEGADOR, data: concat([ZeroHash, inicial]) };
        try {
          const gas = await this.proveedor.estimateGas({ ...pide, from: this.direccion() });
          if (gas > GAS_VENUS) throw new Error(`it would take ${gas} of gas, and it should take less than ${GAS_VENUS}`);
          const tx = await w.sendTransaction({ ...pide, gasLimit: (gas * 12n) / 10n }), x = await this.recibo(tx.hash, 180_000);
          if (x?.status !== 1) throw new Error(`transaction ${tx.hash} ${x ? "reverted" : "was not included"}`);
          return tx.hash;
        } finally {
          w.reset();
        }
      }));
      // the node that answers may be a block behind
      for (let i = 0; !(await this.tieneCodigo(a)); i++) {
        if (i >= 10) throw new Error(`there is nothing at ${a} after deploying it`);
        await new Promise((ok) => setTimeout(ok, 1000));
      }
    }
    return txs;
  }

  /** CREATE2 address of a vault, computed here: the factory's salt and init code, as in Solidity. */
  direccionLocal(fabrica, { mercado, prestatario, dueno, sello }) {
    const sal = keccak256(abi.encode(["bytes32", "address", "address", "bytes32"], [mercado, getAddress(prestatario), getAddress(dueno), sello]));
    const init = concat([VAULT.bytecode, abi.encode(["address", "bytes32", "address", "address"], [casaDe(mercado)?.moolah ?? this.moolah, mercado, getAddress(prestatario), getAddress(dueno)])]);
    return getCreate2Address(getAddress(fabrica), sal, keccak256(init));
  }

  /**
   * Checks, once per factory, that the deployed factory computes vault addresses exactly like this
   * code. It asks with a made-up market, borrower, owner and seal: asking with a real loan's seal
   * would hand the RPC the link between the loan and its invisible vault.
   */
  async comprobarFabrica(fabrica) {
    if (this._fabricaComprobada === fabrica) return;
    const azar = (n) => `0x${randomBytes(n).toString("hex")}`;
    const prueba = { mercado: azar(32), prestatario: getAddress(azar(20)), dueno: getAddress(azar(20)), sello: azar(32) };
    const f = new Contract(fabrica, FABRICA.abi, this.proveedor);
    const enCadena = getAddress(await f.vaultAddress(prueba.mercado, prueba.prestatario, prueba.dueno, prueba.sello));
    if (enCadena !== this.direccionLocal(fabrica, prueba)) throw new Error("the factory computes a different vault address: it does not match this version's bytecode");
    this._fabricaComprobada = fabrica;
  }

  /** Address of a loan's invisible vault for its seal. Computed here with CREATE2: the seal never
   * leaves this server before a rescue. Deploys nothing. */
  async direccionSellada({ mercado, prestatario, dueno, sello }) {
    for (const [n, a] of [["prestatario", prestatario], ["dueno", dueno]]) if (!isAddress(a)) throw new Error(`${n === "prestatario" ? "borrower" : "owner"} is not an address: ${a}`);
    if (!HEX32.test(mercado)) throw new Error(`invalid market: ${mercado}`);
    if (!HEX32.test(sello)) throw new Error("invalid seal");
    const fabrica = this.fabricaDe(mercado);
    // the address of Venus's comes out of its code: there is nothing to ask
    if (!casaDe(mercado)) await this.comprobarFabrica(fabrica);
    return this.direccionLocal(fabrica, { mercado, prestatario, dueno, sello });
  }

  /** Deploys a loan's sealed vault (so the owner can withdraw what it holds), or returns it if it exists. */
  async vault({ mercado, prestatario, dueno, sello }) {
    await this.comprobarRed();
    const vault = await this.direccionSellada({ mercado, prestatario, dueno, sello });
    if (await this.tieneCodigo(vault)) return { vault, nueva: false };
    const f = this.fabrica(mercado);
    try {
      await this.simular(f, "createVault", [mercado, getAddress(prestatario), getAddress(dueno), sello]);
    } catch (e) {
      throw new Error(`the factory cannot deploy that vault: ${motivo(e)}`);
    }
    const { hash, r, ruta } = await this.enviar(f, "createVault", [mercado, getAddress(prestatario), getAddress(dueno), sello]);
    return { vault, nueva: true, tx: hash, gas: r.gasUsed, ruta };
  }

  /**
   * Token balance of any address, with or without code (an invisible vault has none yet). The
   * defense asks for a sealed vault's balance only once a rescue is due; with `privado`, it asks the
   * private RPC first, so the shared RPC does not see the vault's address before the rescue.
   */
  async saldoEn(direccion, token, { privado = false } = {}) {
    if (privado && this.envio) {
      try {
        return await new Contract(token, ERC20, this.envio).balanceOf(direccion);
      } catch {
        // the private RPC does not answer reads: the shared one, with the rescue moments away
      }
    }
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
    const f = this.fabrica(mercado);
    const args = [mercado, getAddress(prestatario), getAddress(dueno), sello, maximo];
    // simulated on the private RPC only (see «simular»): the seal stays off the shared RPC
    let simulada;
    try {
      simulada = await this.simular(f, "createAndDefend", args);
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
      // false: the private RPC could not simulate it; its revert protection covered the send
      simulada: simulada !== null,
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
