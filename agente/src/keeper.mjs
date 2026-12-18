// El keeper de Shield: una cartera de BNB Smart Chain que solo paga gas. Despliega la fabrica y, en
// cada rescate, crea la vault invisible del prestamo y repaga en la misma transaccion
// (`createAndDefend`). Aunque alguien la robe, no puede llevarse nada: `defend` solo repaga la deuda
// del prestatario y `withdraw` solo envia al dueno de la vault.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AbiCoder, Contract, ContractFactory, Interface, JsonRpcProvider, MaxUint256, NonceManager, Wallet, concat, formatEther, getAddress, getCreate2Address, isAddress, keccak256 } from "ethers";
import { CADENA_ID, MOOLAH, USDT_BSC_CONTRATO } from "./config.mjs";
import { deAtomico } from "./politica.mjs";

const leer = (n) => JSON.parse(readFileSync(new URL(`../contratos/${n}.json`, import.meta.url), "utf8"));
export const VAULT = leer("ShieldVault");
export const FABRICA = leer("ShieldVaultFactory");
const ERC20 = new Interface(["function balanceOf(address) view returns (uint256)"]);
const iVault = new Interface(VAULT.abi);
const iFabrica = new Interface(FABRICA.abi);
const abi = AbiCoder.defaultAbiCoder();
/** Version de la fabrica que lleva este codigo: la 2 sella la direccion de cada vault. */
export const FABRICA_VERSION = 2;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;

function guardar(ruta, valor, modo = 0o600) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: modo });
  renameSync(`${ruta}.tmp`, ruta);
}

/** Error de un contrato de Shield, por su nombre (NoFunds, NotEnoughToRepay...), o el motivo de Moolah. */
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
    // sin cache de respuestas: el nonce y los saldos se leen siempre de la cadena
    this.proveedor = new JsonRpcProvider(o.rpc, undefined, { staticNetwork: true, batchMaxCount: 1, cacheTimeout: -1 });
    this.datos = o.datos;
    this.cadena = o.cadena ?? CADENA_ID;
    this.moolah = getAddress(o.moolah ?? MOOLAH);
    this.usdt = getAddress(o.usdt ?? USDT_BSC_CONTRATO);
    this.confirmaciones = o.confirmaciones ?? 1;
  }

  ruta(n) {
    return join(this.datos, n);
  }

  existe() {
    return existsSync(this.ruta("keeper.json"));
  }

  /** Crea la cartera del keeper si no existe. Solo devuelve su direccion. */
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
    if (!this.existe()) throw new Error("no hay keeper: crealo con «keeper crear»");
    // una sola cartera por keeper, con su propio contador de nonce
    this._cartera ??= new NonceManager(new Wallet(JSON.parse(readFileSync(this.ruta("keeper.json"), "utf8")).clave, this.proveedor));
    return this._cartera;
  }

  cerrar() {
    this.proveedor.destroy();
  }

  contratos() {
    return existsSync(this.ruta("contratos.json")) ? JSON.parse(readFileSync(this.ruta("contratos.json"), "utf8")) : {};
  }

  async comprobarRed() {
    const id = (await this.proveedor.getNetwork()).chainId;
    if (id !== this.cadena) throw new Error(`el RPC es de la cadena ${id}, no de la ${this.cadena}`);
  }

  async saldo() {
    return this.proveedor.getBalance(this.direccion());
  }

  async tieneCodigo(a) {
    return (await this.proveedor.getCode(a)) !== "0x";
  }

  /** Despliega la fabrica una sola vez (cualquiera puede usarla despues). Si la guardada es de una
   * version anterior, despliega la nueva y apunta la vieja en `anteriores`. */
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
    if (getAddress(await new Contract(fabrica, FABRICA.abi, this.proveedor).MOOLAH()) !== this.moolah) throw new Error("la fabrica desplegada no apunta a Moolah");
    guardar(this.ruta("contratos.json"), { ...c, fabrica, fabrica_tx: tx.hash, fabrica_bloque: r.blockNumber, fabrica_version: FABRICA_VERSION, moolah: this.moolah, anteriores });
    return { fabrica, nueva: true, tx: tx.hash, gas: r.gasUsed, sustituye: anteriores.at(-1)?.fabrica ?? null };
  }

  fabrica() {
    const c = this.contratos();
    if (!c.fabrica) throw new Error("no hay fabrica: despliegala con «fabrica»");
    if (c.fabrica_version !== FABRICA_VERSION) throw new Error(`la fabrica guardada (${c.fabrica}) es de una version anterior: despliega la nueva con «fabrica»`);
    return new Contract(c.fabrica, FABRICA.abi, this.cartera());
  }

  /** Direccion de la vault invisible de un prestamo con su sello. La calcula la fabrica y tambien
   * este codigo, con CREATE2, y tienen que coincidir. No despliega nada. */
  async direccionSellada({ mercado, prestatario, dueno, sello }) {
    for (const [n, a] of [["prestatario", prestatario], ["dueno", dueno]]) if (!isAddress(a)) throw new Error(`${n} no es una direccion: ${a}`);
    if (!HEX32.test(mercado)) throw new Error(`mercado no valido: ${mercado}`);
    if (!HEX32.test(sello)) throw new Error("sello no valido");
    const f = this.fabrica();
    const enCadena = getAddress(await f.vaultAddress(mercado, getAddress(prestatario), getAddress(dueno), sello));
    const sal = keccak256(abi.encode(["bytes32", "address", "address", "bytes32"], [mercado, getAddress(prestatario), getAddress(dueno), sello]));
    const init = concat([VAULT.bytecode, abi.encode(["address", "bytes32", "address", "address"], [this.moolah, mercado, getAddress(prestatario), getAddress(dueno)])]);
    const local = getCreate2Address(getAddress(f.target), sal, keccak256(init));
    if (local !== enCadena) throw new Error("la fabrica calcula otra direccion para la vault: no coincide con el bytecode de esta version");
    return enCadena;
  }

  /** Despliega la vault sellada de un prestamo (para que el dueno retire lo que haya), o la devuelve si ya existe. */
  async vault({ mercado, prestatario, dueno, sello }) {
    await this.comprobarRed();
    const vault = await this.direccionSellada({ mercado, prestatario, dueno, sello });
    if (await this.tieneCodigo(vault)) return { vault, nueva: false };
    const f = this.fabrica();
    try {
      await f.createVault.staticCall(mercado, getAddress(prestatario), getAddress(dueno), sello);
    } catch (e) {
      throw new Error(`la fabrica no puede crear esa vault: ${motivo(e)}`);
    }
    const tx = await f.createVault(mercado, getAddress(prestatario), getAddress(dueno), sello);
    const r = await tx.wait(this.confirmaciones);
    return { vault, nueva: true, tx: tx.hash, gas: r.gasUsed };
  }

  /** Saldo de un token en cualquier direccion, tenga codigo o no (una vault invisible aun no lo tiene). */
  async saldoEn(direccion, token) {
    return new Contract(token, ERC20, this.proveedor).balanceOf(direccion);
  }

  /** Espera a que `direccion` tenga al menos `minimo` de `token` (el pago del agente ya liquidado en BSC). */
  async esperarSaldoEn(direccion, token, minimo, maxMs = 180_000) {
    const fin = Date.now() + maxMs;
    for (;;) {
      const s = await this.saldoEn(direccion, token);
      if (s >= minimo || Date.now() > fin) return s;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  /** El rescate: despliega la vault invisible si aun no existe y repaga desde ella, en una sola transaccion. */
  async crearYDefender({ mercado, prestatario, dueno, sello, maximo = MaxUint256 }) {
    await this.comprobarRed();
    const vault = await this.direccionSellada({ mercado, prestatario, dueno, sello });
    const f = this.fabrica();
    const args = [mercado, getAddress(prestatario), getAddress(dueno), sello, maximo];
    try {
      await f.createAndDefend.staticCall(...args);
    } catch (e) {
      throw new Error(`el rescate no se puede hacer ahora: ${motivo(e)}`);
    }
    const tx = await f.createAndDefend(...args);
    const r = await tx.wait(this.confirmaciones);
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
      tx: tx.hash,
      gas: r.gasUsed,
      bloque: r.blockNumber,
      vault,
      creada,
      repagado: ev?.args.assets ?? 0n,
      deudaAntes: ev?.args.debtBefore ?? 0n,
      deudaDespues: ev?.args.debtAfter ?? 0n,
    };
  }

  /** Lo que hay en una vault: si es de Shield, su deuda y su saldo en la moneda del prestamo. */
  async estadoVault(vault) {
    if (!(await this.tieneCodigo(vault))) return null;
    const v = new Contract(vault, VAULT.abi, this.proveedor);
    let prestatario;
    try {
      prestatario = await v.BORROWER();
    } catch {
      return null; // no es una vault de Shield
    }
    const [dueno, mercado, deuda, token] = await Promise.all([v.OWNER(), v.MARKET_ID(), v.debt(), v.LOAN_TOKEN()]);
    const saldo = await new Contract(token, ERC20, this.proveedor).balanceOf(vault);
    return { vault: getAddress(vault), prestatario, dueno, mercado, deuda, token, saldo };
  }

  /** Espera a que la vault tenga al menos `minimo` de la moneda del prestamo (el pago del agente ya liquidado). */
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

  /** Llama a defend: repaga la deuda del prestatario con lo que haya en la vault. */
  async defend(vault, maximo = MaxUint256) {
    await this.comprobarRed();
    const v = new Contract(vault, VAULT.abi, this.cartera());
    try {
      await v.defend.staticCall(maximo);
    } catch (e) {
      throw new Error(`defend no se puede hacer ahora: ${motivo(e)}`);
    }
    const tx = await v.defend(maximo);
    const r = await tx.wait(this.confirmaciones);
    const ev = r.logs.map((l) => { try { return iVault.parseLog(l); } catch { return null; } }).find((x) => x?.name === "Defended");
    return {
      tx: tx.hash,
      gas: r.gasUsed,
      repagado: ev?.args.assets ?? 0n,
      deudaAntes: ev?.args.debtBefore ?? 0n,
      deudaDespues: ev?.args.debtAfter ?? 0n,
    };
  }
}

export const importeTexto = (x, simbolo = "") => `${deAtomico(x)}${simbolo ? ` ${simbolo}` : ""}`;
export const bnbTexto = (x) => `${formatEther(x)} BNB`;
