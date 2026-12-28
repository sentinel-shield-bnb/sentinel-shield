// Real money to try Shield with, for whoever has none of their own («trial»). A contract of ours, the desk
// (contracts/src/ShieldTrial.sol), lends each visitor a few dollars for half an hour. With them they buy the share
// they choose, borrow against it on Lista and put Shield behind that loan, and nothing can leave the contract but back
// to its owner. This is the agent's half: it opens the accounts, stands behind the loans that ask for it, with the
// owner's reserve and a sealed vault as with any other loan, and closes what visitors leave open.
//
// Each share's accounts are numbered and their addresses are known before they exist. So the owner signs the vaults of
// the next ones ahead of time, all with one Face ID, and no visitor waits for a signature.
//
// As with the guests' rescues (invitados.mjs), the enclave's server only writes orders down, a small file each, and
// the defense takes them between two passes. So nothing of this ever runs beside another rescue.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Contract, Interface, Wallet, getAddress, solidityPacked } from "ethers";
import { Aviso, describirError } from "./agente.mjs";
import { MONEDAS, monedaDeToken } from "./config.mjs";
import { RESTO_RESERVA } from "./invitados.mjs";
import { GAS_RESCATE, MESA, motivo as porque } from "./keeper.mjs";
import { aAtomico, deAtomico } from "./politica.mjs";

const HORA = 3600_000;
const DIA = 24 * HORA;

/** The exchanges where the desk buys and sells: Uniswap v3's router and PancakeSwap v3's, which take the same call. */
const CASAS = { Uniswap: "0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2", PancakeSwap: "0x13f4EA83D0bd40E75C8222255bc855a974568Dd4" };
/**
 * What visitors choose from, in the desk's order: the shares that Lista lends USDC against today, which is not all it
 * lists. Each one is bought with USDT in the pool of `casa` with that fee (`tramo`), the one that gives most for this
 * little. Lista never lends less than 15, so whoever chooses a share it lends less against gets more to buy it with.
 */
export const ACCIONES_MESA = [
  { simbolo: "TSLAB", nombre: "Tesla", token: "0x5b1910eAaD6450E50f816082Aa078C41F10C292f", mercado: "0x2c5ae93255b92d59b25cafc9d735eb4c7f45bf5701b4eb71513aa6f1bb4d1a45", casa: "Uniswap", tramo: 500, cantidad: "25" },
  { simbolo: "NVDAB", nombre: "NVIDIA", token: "0x02Fca66C1D1aFB4E2A7884261eB00F63598a7436", mercado: "0x0f0b5f3b7b57e54b0cc23cff602a83ae1eb6080a0c6d7fb58e9523888b0fc17a", casa: "Uniswap", tramo: 500, cantidad: "25" },
  { simbolo: "GOOGLB", nombre: "Google", token: "0x3F53De71c126BdaBAe20f9cD64848d317f6C3238", mercado: "0x7a65955ee178e358a5a28b5485be9d58ea6b2f8f3f211f961b8ce8fbf7d9728d", casa: "Uniswap", tramo: 500, cantidad: "25" },
  { simbolo: "METAB", nombre: "Meta", token: "0x7425889FE94F9d693E8daefE88BCCed6AcFEf4c0", mercado: "0xb2417cd4f8b62a1a06f43efc0ec7f6c4c6cbe8db65b55717c066b29c96524006", casa: "PancakeSwap", tramo: 2500, cantidad: "25" },
  { simbolo: "SPYB", nombre: "S&P 500", token: "0x7138b48df7D98D7e3cc221BfE7192D0a178182D8", mercado: "0x9986fc26a854d69991a695fadf6e6f93e49a39ea7d9528c7b12caf7a5da523da", casa: "Uniswap", tramo: 500, cantidad: "25" },
  { simbolo: "QQQB", nombre: "Nasdaq 100", token: "0x205812CdBed920aFf76C6580abD681a46D11efc7", mercado: "0x3af25f66f76bd1024a1d5165bef8a49c30d7c6ef1a2292821551a3adf998e387", casa: "PancakeSwap", tramo: 100, cantidad: "25" },
  { simbolo: "CRCLB", nombre: "Circle", token: "0x80f3D493EBCe97e343c53D29a137942416B4ffC0", mercado: "0xadaf17b1970910e49b5c0ec75fcea3ecd52e97de4ca90531b41e4c4cbaf60ba1", casa: "PancakeSwap", tramo: 2500, cantidad: "30" },
  { simbolo: "SPCXB", nombre: "SpaceX", token: "0xbe9D156892E55e7154BcD3cB0FEA677F9D3103E1", mercado: "0xe52b068bb5b6225de1800b434bdd465246faea79352000acad88bdff312eab95", casa: "Uniswap", tramo: 500, cantidad: "35" },
];
/** What the desk needs for one visitor at a time, with most of the shares: what each trial costs leaves it a little under. */
export const BASTA_MESA = Number(ACCIONES_MESA[0].cantidad) + 1;
/** The rules every trial is defended with. Nothing is assumed about the price: it is the visitor who takes the loan
 * to the edge. Shield steps in at 2.5 points from the limit and pays until it is 5 away. */
export const REGLAS_MESA = { caida: 0, disparo: 2.5, objetivo: 5 };
/** What the reserve has to have for each, in dollars: a rescue with those rules takes five points of what was lent. */
export const porPrueba = (cantidad) => Number(cantidad) * 0.052;
/** And the most it may ever take: over it, something is not as it should be. */
const TOPE_PRUEBA = 5;
/** Vaults that one signature adds, at most: the phone recomputes each of them. */
const POR_FIRMA = 40;
/** An order that has not moved for this long belongs to a visitor who left, or to a process that stopped. */
const PERDIDA_MS = 5 * 60_000;
/** How often the loans that Shield is behind are looked at, and the rest. */
const MIRAR_MS = 7000;
/** And how often it is seen whether a visitor has asked for something. */
const TURNO_MS = 700;
const REPASAR_MS = 30_000;
/** A visitor's first minutes, when they go too far and Shield saves them: the pass over everybody else's loans waits for that
 * (`apurado`, and `bucle` in defensa.mjs). */
const APURO_MS = 6 * 60_000;
/** An account whose time is up is closed from here, unless its visitor did it. */
const CORTESIA_MS = 20_000;
/** And one whose visitor has gone away, for this long: somebody else may be waiting. Their page asks how it goes every
 * few seconds while it is in sight, and what the server writes down of that is good to within `ANOTAR_MS`. */
const AUSENTE_MS = 6 * 60_000;
const ANOTAR_MS = 20_000;
/** What a visitor's own transactions take, and between what limits it is given to them. The four of them burn some 1.95
 * million, but a wallet has to have all that it signs for beforehand, and the last one is signed for almost a million: with
 * 2.4 there was too little left to give the money back. */
const GAS_VISITANTE = 3_200_000n;
const REGALO = { min: 80_000_000_000_000n, max: 600_000_000_000_000n };
/** What opening an account may take. It took 194,922 on BNB Chain, for the first one of a share and a visitor with no BNB. */
const GAS_ABRIR = 320_000n;
/** The keeper's BNB that no visitor takes: the gas of five rescues of the owner's loan. */
const RESTO_GAS = 5n * GAS_RESCATE;
/** What is read for the next opening is good for this long, if the keeper sends nothing in between. */
const LISTO_MS = 3 * 60_000;
const ID = /^[A-Za-z0-9_-]{22}$/;
const DIRECCION = /^0x[0-9a-fA-F]{40}$/;

const leer = (ruta, porDefecto) => (existsSync(ruta) ? JSON.parse(readFileSync(ruta, "utf8")) : porDefecto);
function guardar(ruta, valor, modo = 0o600) {
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(valor, null, 2)}\n`, { mode: modo });
  renameSync(`${ruta}.tmp`, ruta);
}
const carpeta = (datos) => join(datos, "pruebas");
const corta = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// ----- what both processes read
/** The desk, as its owner left it: where it is, whether it is open and how many visitors it takes. */
export const leerMesa = (datos) => leer(join(datos, "mesa.json"), null);
export const guardarMesa = (datos, m) => guardar(join(datos, "mesa.json"), m);
/** The accounts whose vaults have been sealed, used or not: the share (`accion`), its number among that share's and its
 * address (`prestatario`), which no other has. Those of a desk that was replaced are `vieja`. */
export const leerCuentas = (datos) => leer(join(datos, "cuentas.json"), []);
const guardarCuentas = (datos, l) => guardar(join(datos, "cuentas.json"), l);
/** Changes some of them, or adds them, and leaves the rest. */
export function guardarCuentasDe(datos, xs) {
  const suyas = new Map(xs.map((x) => [x.prestatario, x]));
  const antes = leerCuentas(datos).map((y) => { const x = suyas.get(y.prestatario); suyas.delete(y.prestatario); return x ?? y; });
  guardarCuentas(datos, [...antes, ...suyas.values()]);
}
export const guardarCuenta = (datos, x) => guardarCuentasDe(datos, [x]);
/** The ones that wait for a visitor, with their vault signed. `abiertas`: how many of each share have been opened. */
const esperan = (l, abiertas = {}) => l.filter((x) => !x.vieja && !x.cerrada && !x.revelado && x.estado === "armado" && x.visita === undefined && x.n >= (abiertas[x.accion] ?? 0));
export const enEspera = (datos) => esperan(leerCuentas(datos));
/** The vaults that may still be needed: the signed rules have to go on allowing them. */
export const vaultsDeMesa = (datos) => leerCuentas(datos).filter((x) => !x.revelado && !x.cerrada).map((x) => x.vault);

/** Every visitor, oldest first: what they asked for (the server's file) and how it goes (the defense's). */
export function visitas(datos) {
  const d = carpeta(datos);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => /^[A-Za-z0-9_-]{22}\.json$/.test(f)).map((f) => visita(datos, f.slice(0, 22)))
    .filter(Boolean).sort((a, b) => String(a.pedido).localeCompare(String(b.pedido)));
}
export function visita(datos, id) {
  if (!ID.test(String(id))) return null;
  const p = leer(join(carpeta(datos), `${id}.json`), null);
  return p && { estado: "asked", ...p, ...leer(join(carpeta(datos), `${id}.va.json`), {}) };
}
/** Whether it is still going on. One that nobody moves any more isn't, unless it is open: that ends on its own. */
export const viva = (p, ahora) => p.estado === "open" || p.estado === "closing" || (["asked", "opening"].includes(p.estado) && ahora - Date.parse(p.movido ?? p.pedido) < PERDIDA_MS);
/** One that was never opened took nobody's place. */
const cuenta = (p, ahora) => p.estado !== "failed" && (viva(p, ahora) || p.estado === "closed");
/** How many have come in since the first desk. */
const cuantas = (l) => Math.max(0, ...l.map((p) => p.numero ?? 0));

/** The page of a visitor has just asked how it goes: they are there. The server's file, as the orders are. */
const rutaAqui = (datos, id) => join(carpeta(datos), `${id}.aqui`);
const visto = (datos, id) => Number(existsSync(rutaAqui(datos, id)) && readFileSync(rutaAqui(datos, id), "utf8")) || 0;
export function anotarVisto({ datos, id, ahora = Date.now() }) {
  if (visita(datos, id)?.estado === "open" && ahora - visto(datos, id) >= ANOTAR_MS) writeFileSync(rutaAqui(datos, id), String(ahora), { mode: 0o600 });
}
/** Whether they left without giving the money back. Never in the middle of a rescue. */
const seFue = (datos, p, ahora) => (!p.rescate || ["done", "failed"].includes(p.rescate.estado)) && ahora - Math.max(visto(datos, p.id), Date.parse(p.entro ?? p.pedido)) > AUSENTE_MS;

/** What there is for the next ones. The defense writes it down on each pass, and the server reads it. */
const rutaSitio = (datos) => join(datos, "mesa-sitio.json");
export const anotarSitio = (datos, x, ahora) => guardar(rutaSitio(datos), { ...x, visto: ahora });
/** What is at the desk now, for its owner: null while it hasn't been read. */
export const dineroEnMesa = (datos) => leer(rutaSitio(datos), null)?.dinero ?? null;

/**
 * Whether somebody can come in now, and with which shares. `reason`, the desk's and each share's: null if they can,
 * «full» (somebody is in, or the money is lent, and there is a place in `wait` minutes at the most), «wait» (too many
 * in the last hour) or «closed», which is all that is said of the rest: it would tell something about the reserve.
 */
export function sitioEnMesa({ datos, ahora = Date.now() }) {
  const m = leerMesa(datos);
  if (!m) return { open: false, reason: "closed", wait: 0 };
  const visitantes = visitas(datos), todas = visitantes.filter((p) => cuenta(p, ahora)), en = (ms) => todas.filter((p) => ahora - Date.parse(p.pedido) < ms);
  /** `por`: the reason of each share, when they aren't all in the same case. */
  const responde = (open, reason, wait = 0, por = null) => ({
    open, reason, wait, tried: cuantas(visitantes), minutes: m.minutos, each: m.cadaUno ?? 1, desk: m.mesa,
    shares: m.acciones.map((a) => ({ symbol: a.simbolo, name: a.nombre, amount: a.cantidad, exchange: a.casa, id: a.mercado, token: a.token, oracle: a.oraculo, irm: a.irm, lltv: a.lltv, reason: por ? por[a.simbolo] : reason })),
  });
  if (!m.abierta || ahora > Date.parse(m.hasta)) return responde(false, "closed");
  const s = leer(rutaSitio(datos), null), fresco = s && ahora - s.visto < PERDIDA_MS;
  const hora = en(HORA), minutos = (t) => Math.max(1, Math.ceil((t - ahora) / 60_000));
  if (todas.length - (m.antes ?? 0) >= m.total || en(DIA).length >= m.porDia || !fresco || s.cerrada) return responde(true, "closed");
  if (hora.length >= m.porHora) return responde(true, "wait", minutos(Date.parse(hora.at(-m.porHora).pedido) + HORA));
  // those who have asked and wait for their account have theirs set apart
  const pendientes = todas.filter((p) => ["asked", "opening"].includes(p.estado)), de = Object.fromEntries(m.acciones.map((a) => [a.simbolo, Number(a.cantidad)]));
  const suma = (f) => pendientes.reduce((t, p) => t + f(de[p.accion] ?? 0), 0), dinero = s.dinero - suma((x) => x), reserva = s.reserva - suma(porPrueba);
  // so many at a time, one unless the owner says otherwise: the next one comes in once the money is back
  const lleno = todas.filter((p) => p.estado !== "closed").length >= (m.aLaVez ?? 1);
  // and what there will be then: a share that takes more than that isn't worth waiting for
  const habra = s.dinero + todas.filter((p) => ["open", "closing"].includes(p.estado)).reduce((t, p) => t + (de[p.accion] ?? 0), 0);
  const por = Object.fromEntries(m.acciones.map((a) => {
    const cuentas = (s.vaults[a.simbolo] ?? 0) - pendientes.filter((p) => p.accion === a.simbolo).length;
    return [a.simbolo, cuentas < 1 || !s.presta[a.simbolo] || reserva < porPrueba(a.cantidad) || habra < Number(a.cantidad) ? "closed" : lleno || dinero < Number(a.cantidad) ? "full" : null];
  }));
  const l = Object.values(por), plazos = todas.filter((p) => p.estado === "open").map((p) => Date.parse(p.plazo));
  const wait = l.includes("full") ? (plazos.length ? minutos(Math.min(...plazos) + 2 * CORTESIA_MS) : lleno ? m.minutos + 1 : 1) : 0;
  return responde(true, l.includes(null) ? null : l.includes("full") ? "full" : "closed", wait, por);
}

/** Somebody wants to try it, with this address of theirs and this share. `gas`: they have BNB enough already. */
export function pedirCuenta({ datos, to, share, gas = false, ahora = Date.now() }) {
  const s = sitioEnMesa({ datos, ahora });
  if (typeof to !== "string" || !DIRECCION.test(to) || /^0x0{40}$/.test(to)) return { ...s, reason: "address" };
  const visitante = getAddress(to.toLowerCase());
  const suyas = visitas(datos).filter((p) => p.visitante === visitante && cuenta(p, ahora));
  // whoever loads the page again finds the account they already have
  const suya = suyas.find((p) => viva(p, ahora) && p.estado !== "closing");
  if (suya) return { ...s, open: true, reason: null, wait: 0, trial: visitaPublica(suya) };
  if (!s.open) return s;
  // so many times each, one unless the owner says otherwise. What counts is having seen Shield save the loan: whoever
  // had to leave halfway, or was left without a rescue by us, can come back
  if (suyas.filter((p) => p.rescate?.estado === "done").length >= (leerMesa(datos).cadaUno ?? 1)) return { ...s, reason: "had" };
  if (s.reason) return s;
  const elegida = s.shares.find((a) => a.symbol === share);
  if (!elegida || elegida.reason) return { ...s, reason: elegida ? elegida.reason : "share" };
  if (suyas.filter((p) => ahora - Date.parse(p.pedido) < DIA).length >= 3) return { ...s, reason: "yours" };
  const p = { id: randomBytes(16).toString("base64url"), visitante, accion: elegida.symbol, pedido: new Date(ahora).toISOString(), ...(gas === true ? { gas } : {}) };
  mkdirSync(carpeta(datos), { recursive: true, mode: 0o700 });
  guardar(join(carpeta(datos), `${p.id}.json`), p);
  return { ...s, trial: visitaPublica({ estado: "asked", ...p }) };
}

/** What a visitor asks for later, with the number of their trial: Shield behind the loan, or a look at it now. */
export function pedirAlgo({ datos, id, que }) {
  // whoever took the opening to the chain themselves (`raw`) may ask before the enclave has seen it there
  if (!["defend", "look"].includes(que) || !["open", "opening"].includes(visita(datos, id)?.estado)) return false;
  writeFileSync(join(carpeta(datos), `${id}.${que}`), "", { mode: 0o600 });
  return true;
}

/** What the page reads of a trial while it lasts. The vault only once it exists, as with any other loan. */
export function visitaPublica(p) {
  const r = p.rescate;
  return {
    id: p.id, state: p.estado, visitor: p.visitante, share: p.accion, number: p.numero ?? null, account: p.cuenta ?? null, deadline: p.plazo ?? null, openTx: p.tx ?? null,
    // the opening, signed by the keeper: the page can take it to the chain itself, and sooner than through the mixnet
    raw: p.estado === "opening" ? p.cruda ?? null : null,
    defended: p.defendida ?? null,
    rescue: r ? { state: r.estado, steps: r.pasos, ...(r.estado === "done" ? { vault: r.vault, paymentTx: r.tx_pago, rescueTx: r.tx_rescate, nearOperation: r.op, asset: r.moneda, repaid: r.repagado, debtBefore: r.deuda_antes, debtAfter: r.deuda_despues } : {}) } : null,
    closeTx: p.tx_cierre ?? null, closedBy: p.cerrada_por ?? null, left: Boolean(p.se_fue),
  };
}

// ----- the defense's half
const iMultis = new Interface(["function aggregate3((address target,bool allowFailure,bytes callData)[]) payable returns ((bool success,bytes returnData)[])", "function getEthBalance(address) view returns (uint256)"]);
export const iMoolah = new Interface([
  "function position(bytes32,address) view returns (uint256 supplyShares,uint128 borrowShares,uint128 collateral)",
  "function market(bytes32) view returns (uint128 totalSupplyAssets,uint128 a,uint128 totalBorrowAssets,uint128 totalBorrowShares,uint128 b,uint128 c)",
  "function getPrice((address,address,address,address,uint256)) view returns (uint256)",
  "function idToMarketParams(bytes32) view returns (address,address,address,address,uint256)",
]);
const iCuenta = new Interface(["function finished() view returns (bool)", "function deadline() view returns (uint64)", "function visitor() view returns (address)", "function finish() returns (uint256)"]);
const iDesk = new Interface(MESA.abi);
const iToken = new Interface(["function balanceOf(address) view returns (uint256)"]);
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
/** A share's market, as Lista's contract takes it. */
const params = (a) => [MONEDAS.usdc.token, a.token, a.oraculo, a.irm, a.lltv];

export class Mesa {
  /** @param {{defensa: import("./defensa.mjs").Defensa, datos: string, ahora?: () => number}} o */
  constructor({ defensa, datos, ahora = Date.now }) {
    Object.assign(this, { defensa, datos, ahora });
    this._mirado = 0;
    this._barrido = 0;
  }

  get keeper() {
    return this.defensa.keeper;
  }

  get agente() {
    return this.defensa.agente;
  }

  decir(...l) {
    this.agente.decir(...l);
  }

  contrato(m = leerMesa(this.datos)) {
    return new Contract(m.mesa, MESA.abi, this.keeper.cartera());
  }

  /** Several reads in one question to the node: [[to, interface, function, args]] -> what each says, or null. */
  async leerVarias(l) {
    const mc = new Contract(MULTICALL, iMultis, this.keeper.proveedor);
    const r = await mc.aggregate3.staticCall(l.map(([to, i, f, a = []]) => ({ target: to, allowFailure: true, callData: i.encodeFunctionData(f, a) })));
    return r.map((x, k) => (x.success && x.returnData !== "0x" ? l[k][1].decodeFunctionResult(l[k][2], x.returnData) : null));
  }

  /** Writes down how a visit goes, for its page to read. */
  anotar(p, estado, mas = {}) {
    Object.assign(p, mas, { estado, movido: new Date(this.ahora()).toISOString() });
    const { id, visitante, accion, pedido, gas, ...va } = p;
    guardar(join(carpeta(this.datos), `${id}.va.json`), va);
  }

  /** The contract, once: whose money it is, the shares there are to choose from, and where each one is bought. */
  async desplegar({ dueno }) {
    const usdc = MONEDAS.usdc.token, usdt = MONEDAS.usdt.token;
    const camino = (...x) => solidityPacked(x.map((y) => (typeof y === "number" ? "uint24" : "address")), x);
    const de = await this.leerVarias(ACCIONES_MESA.map((a) => [this.keeper.moolah, iMoolah, "idToMarketParams", [a.mercado]]));
    const acciones = ACCIONES_MESA.map((a, i) => {
      const [prestado, accion, oraculo, irm, lltv] = de[i] ?? [];
      if (!accion || getAddress(accion) !== a.token || getAddress(prestado) !== getAddress(usdc)) throw new Error(`Lista doesn't have ${a.nombre}'s market in USDC where it was`);
      return { ...a, oraculo: getAddress(oraculo), irm: getAddress(irm), lltv: String(lltv) };
    });
    const r = await this.keeper.desplegarMesa({
      dueno, moneda: usdc,
      acciones: acciones.map((a) => ({ marketId: a.mercado, amount: aAtomico(a.cantidad, 18), router: CASAS[a.casa], buyPath: camino(usdc, 100, usdt, a.tramo, a.token), sellPath: camino(a.token, a.tramo, usdt, 100, usdc) })),
    });
    const [[tiempo]] = await this.leerVarias([[r.mesa, iDesk, "TIME"]]);
    const antes = leerMesa(this.datos);
    guardarMesa(this.datos, {
      mesa: r.mesa, tx: r.tx, bloque: r.bloque, acciones, moneda: "usdc", dueno: getAddress(dueno), minutos: Number(tiempo) / 60, abierta: false,
      anteriores: [...(antes?.anteriores ?? []), ...(antes ? [antes.mesa] : [])],
    });
    // the accounts of another desk are at other addresses: their vaults are of no use here
    if (antes) guardarCuentas(this.datos, leerCuentas(this.datos).filter((x) => x.revelado).map((x) => ({ ...x, vieja: true, cerrada: true })));
    return r;
  }

  /** How many accounts of each share have been opened, and with it, what else is asked in the same question. */
  async abiertasDe(m, mas = []) {
    const r = await this.leerVarias([...m.acciones.map((a, i) => [m.mesa, iDesk, "opened", [i]]), ...mas]);
    if (r.slice(0, m.acciones.length).some((x) => !x)) throw new Error("the node doesn't know the desk");
    return { abiertas: Object.fromEntries(m.acciones.map((a, i) => [a.simbolo, Number(r[i][0])])), mas: r.slice(m.acciones.length) };
  }

  /**
   * Opens the desk. It seals the vaults of the accounts to come until each share has `vaults` ready, which the owner
   * signs at once, with what the agent may spend in a day and how many payments an hour.
   */
  async abrirMesa({ vaults = 5, porHora = 6, porDia = 15, total = 100, dias = 30, aLaVez = 1, cadaUno = 1, presupuesto = 40, pagos = 20 }) {
    const m = leerMesa(this.datos);
    if (!m) throw new Aviso("there is no desk yet: «trial deploy»");
    const { abiertas } = await this.abiertasDe(m), listas = esperan(leerCuentas(this.datos), abiertas);
    const faltan = m.acciones.flatMap((a, i) => {
      const suyas = listas.filter((x) => x.accion === a.simbolo), desde = Math.max(abiertas[a.simbolo], ...suyas.map((x) => x.n + 1));
      return Array.from({ length: Math.max(0, vaults - suyas.length) }, (_, k) => ({ a, i, n: desde + k }));
    });
    const dirs = faltan.length ? await this.leerVarias(faltan.map(({ i, n }) => [m.mesa, iDesk, "accountAt", [i, n]])) : [];
    if (dirs.some((x) => !x)) throw new Error("the node doesn't know the desk");
    const nuevas = [];
    for (const [k, { a, n }] of faltan.entries()) {
      const pr = getAddress(dirs[k][0]);
      const [v] = await this.defensa.sellarVaults({ mercado: a.mercado, pr, du: m.dueno, base: { ...REGLAS_MESA, exactas: true }, n: 1 });
      nuevas.push({ accion: a.simbolo, n, mercado: a.mercado, prestatario: pr, dueno: m.dueno, simbolo: `${a.simbolo}/USDC`, moneda: m.moneda, ...v, estado: "pendiente" });
    }
    const nombre = Object.fromEntries(m.acciones.map((a) => [a.simbolo, a.nombre]));
    for (let k = 0; k < nuevas.length; k += POR_FIRMA) {
      const l = nuevas.slice(k, k + POR_FIRMA);
      // saved before asking for the signature, so that no seal is lost if something breaks halfway
      guardarCuentasDe(this.datos, l);
      await this.agente.agregarDestinos({
        destinos: l.map((x) => x.vault), moneda: m.moneda, propios: this.defensa.destinosPropios(), alMenos: { porHora: pagos, porDia: presupuesto },
        vaults: l.map((x) => this.defensa.constructor.paraFirmar(x, x)),
        lineas: [`Let Shield defend the next ${l.length} loans that visitors make with the money of your desk, one sealed vault each. It pays a dollar or two in each one, and they end up at the desk, which is yours:`, ...l.map((x) => `  ${x.vault} (${nombre[x.accion]}, account ${x.n + 1})`)],
      });
      for (const x of l) x.estado = "armado";
      guardarCuentasDe(this.datos, l);
    }
    const t = this.ahora();
    guardarMesa(this.datos, { ...m, abierta: true, porHora, porDia, total, aLaVez, cadaUno, antes: visitas(this.datos).filter((p) => cuenta(p, t)).length, desde: new Date(t).toISOString(), hasta: new Date(t + dias * DIA).toISOString() });
    return { nuevas: nuevas.length, listas: listas.length + nuevas.length };
  }

  /** The desk's money, to the owner's wallet: what is in it now, and the shares of a trial that could not sell them.
   * And what may have been left in the desks before this one. */
  async vaciar() {
    const m = leerMesa(this.datos), out = [], cosas = [["USDC", MONEDAS.usdc.token], ...m.acciones.map((a) => [a.simbolo, a.token])];
    for (const mesa of [m.mesa, ...(m.anteriores ?? [])]) {
      const hay = await this.leerVarias(cosas.map(([, token]) => [token, iToken, "balanceOf", [mesa]]));
      for (const [i, [simbolo, token]] of cosas.entries()) if (hay[i]?.[0] > 0n) out.push({ simbolo, cantidad: deAtomico(hay[i][0], 18), hash: (await this.keeper.enviarYa(this.contrato({ mesa }), "empty", [token])).hash });
    }
    return out;
  }

  /**
   * After every pass: what there is for the next visitors. The desk's money, the sealed vaults of each share, whether
   * Lista has a price for it and enough to lend, and what the reserve and the day's budget can spare. The owner's own
   * loan always comes first. It never throws.
   */
  async revisarSitio() {
    const m = leerMesa(this.datos);
    if (!m || !this.keeper) return;
    const t = this.ahora(), yo = (this._vez = (this._vez ?? 0) + 1);
    if (t - this._barrido > HORA) await this.barrer();
    if (!m.abierta) return this.mirarDinero(m, t);
    let sitio = { cerrada: true }, listo = null;
    try {
      // with the rest, what the next account will take to be opened: whoever asks for it doesn't wait for these questions
      const turno = this.keeper.leerTurno().catch(() => null);
      const { abiertas, mas: [anfitrion, dinero, bnb, ...lista] } = await this.abiertasDe(m, [
        [m.mesa, iDesk, "host"], [MONEDAS[m.moneda].token, iToken, "balanceOf", [m.mesa]], [MULTICALL, iMultis, "getEthBalance", [this.keeper.direccion()]],
        ...m.acciones.flatMap((a) => [[this.keeper.moolah, iMoolah, "market", [a.mercado]], [this.keeper.moolah, iMoolah, "getPrice", [params(a)]]]),
      ]);
      if (!anfitrion || !dinero) throw new Error("the node doesn't know the desk");
      if (getAddress(anfitrion[0]) !== getAddress(this.keeper.direccion())) await this.heredar(m, anfitrion[0]);
      const listas = esperan(leerCuentas(this.datos), abiertas), vaults = Object.fromEntries(m.acciones.map((a) => [a.simbolo, listas.filter((x) => x.accion === a.simbolo).length]));
      const presta = Object.fromEntries(m.acciones.map((a, i) => {
        const [mk, precio] = [lista[2 * i], lista[2 * i + 1]], pide = (aAtomico(a.cantidad, 18) * BigInt(a.lltv)) / 10n ** 18n;
        return [a.simbolo, Boolean(mk && precio?.[0] > 0n && mk.totalSupplyAssets - mk.totalBorrowAssets >= pide)];
      }));
      // each one that is in may still need its rescue
      const enCurso = visitas(this.datos).filter((p) => viva(p, t) && p.rescate?.estado !== "done").reduce((x, p) => x + porPrueba(m.acciones.find((a) => a.simbolo === p.accion)?.cantidad ?? 0), 0);
      // the reserve as it was read some minutes ago will do, unless the owner has opened the desk since
      const [saldos, politica] = await Promise.all([this.defensa.leerSaldos({ yaMismo: !(this.defensa._saldos?.t >= Date.parse(m.desde)) }), this.agente.politicaActual()]);
      const hay = Number(saldos?.disponible?.[m.moneda] ?? 0) - RESTO_RESERVA - enCurso;
      const dia = politica?.usage?.budget?.daily;
      const queda = dia?.limit_usd && dia.remaining_usd != null ? Number(dia.remaining_usd) - Number(dia.limit_usd) / 2 - enCurso : hay;
      const gas = await turno, sinGas = gas && bnb && bnb[0] < (RESTO_GAS + GAS_ABRIR + GAS_VISITANTE + GAS_RESCATE) * gas.precio;
      sitio = { cerrada: this.defensa.modo() !== "real" || Boolean(sinGas), dinero: Number(deAtomico(dinero[0], 18)), reserva: Math.max(0, Math.min(hay, queda)), vaults, presta };
      listo = { t, abiertas, turno: gas };
    } catch (e) {
      this.decir(`The desk could not be looked at: ${describirError(e)}`);
    }
    // somebody has begun to look after this did, and what they see is newer
    if (yo !== this._vez) return;
    this._listo = listo;
    anotarSitio(this.datos, sitio, t);
  }

  /** While it is closed, only what is in it: its owner sees that what they sent has come. */
  async mirarDinero(m, t) {
    try {
      const [hay] = await this.leerVarias([[MONEDAS[m.moneda].token, iToken, "balanceOf", [m.mesa]]]);
      if (hay) anotarSitio(this.datos, { cerrada: true, dinero: Number(deAtomico(hay[0], 18)) }, t);
    } catch { /* the next pass asks again */ }
  }

  /** The keeper has changed since the desk was made: the old one, whose key is still here, hands it over. */
  async heredar(m, anfitrion) {
    const viejo = this.keeper.anteriores().find((k) => getAddress(k.address) === getAddress(anfitrion));
    if (!viejo) throw new Aviso(`it answers to ${anfitrion}, which is not this keeper: call setHost(${this.keeper.direccion()}) from your wallet`);
    const c = new Contract(m.mesa, MESA.abi, new Wallet(JSON.parse(readFileSync(viejo.archivo, "utf8")).clave, this.keeper.proveedor));
    await (await c.setHost(this.keeper.direccion())).wait(1);
    this.decir("The visitors' desk answers to the new keeper now.");
  }

  /** The visitors are attended while a pass is going on too: this ends when it does. */
  async mientras(pasada) {
    let fin = false;
    const p = Promise.resolve(pasada).finally(() => { fin = true; }), acaba = p.catch(() => {});
    while (!fin) {
      await Promise.race([acaba, new Promise((ok) => setTimeout(ok, TURNO_MS))]);
      if (!fin) await this.atender();
    }
    return p;
  }

  /**
   * Every second: the orders of the visitors, one at a time, and the loans that Shield is behind. It never throws.
   * Returns whether it did something long, and then the next pass comes at once.
   */
  async atender() {
    if (!this.keeper || !leerMesa(this.datos)) return false;
    try {
      const t = this.ahora(), todas = visitas(this.datos);
      const nueva = todas.find((p) => p.estado === "asked" && viva(p, t));
      if (nueva) return await this.abrir(nueva);
      const abiertas = todas.filter((p) => p.estado === "open");
      if (!abiertas.length) return false;
      let ya = false;
      for (const p of abiertas) {
        for (const que of ["defend", "look"]) {
          const pedido = join(carpeta(this.datos), `${p.id}.${que}`);
          if (!existsSync(pedido)) continue;
          unlinkSync(pedido);
          ya = true;
          if (que === "defend" && !p.defendida) this.anotar(p, "open", { defendida: new Date(t).toISOString() });
        }
      }
      const vencida = abiertas.find((p) => t > (p.cierreTras ?? 0) && (t > Date.parse(p.plazo) + CORTESIA_MS || seFue(this.datos, p, t)));
      if (vencida) return await this.cerrar(vencida, { seFue: t <= Date.parse(vencida.plazo) });
      const cada = abiertas.some((p) => p.defendida && p.rescate?.estado !== "done") ? MIRAR_MS : REPASAR_MS;
      if (ya || t - this._mirado >= cada) return await this.mirar(abiertas);
    } catch (e) {
      this._mirado = this.ahora();
      this.decir(`The visitors' desk: ${describirError(e)}`);
    }
    return false;
  }

  /** Opens the next account of the share a visitor chose, with the desk's money in it and a little BNB for them to sign
   * with. */
  async abrir(p) {
    try {
      const m = leerMesa(this.datos), c = this.contrato(m), i = m.acciones.findIndex((a) => a.simbolo === p.accion), a = m.acciones[i];
      if (!a) throw new Aviso(`the desk has no ${p.accion}`);
      // what the last look left ready, unless the keeper has sent something since
      const l = this._listo, listo = l?.turno && this.ahora() - l.t < LISTO_MS && l.turno.enviadas === (this.keeper.enviadas ?? 0) ? l : null;
      const n = (listo ?? (await this.abiertasDe(m))).abiertas[a.simbolo];
      const x = esperan(leerCuentas(this.datos)).find((y) => y.accion === a.simbolo && y.n === n);
      if (!x) throw new Aviso(`the next account for ${a.nombre} has no sealed vault: «trial open» signs more`);
      const numero = cuantas(visitas(this.datos)) + 1;
      this.anotar(p, "opening", { cuenta: x.prestatario });
      const turno = listo?.turno ?? (await this.keeper.leerTurno());
      const justo = turno.precio * GAS_VISITANTE, value = p.gas ? 0n : justo < REGALO.min ? REGALO.min : justo > REGALO.max ? REGALO.max : justo;
      const { hash, r } = await this.keeper.enviarRapido(c, "open", [p.visitante, i], { value, gas: GAS_ABRIR, turno, alFirmar: (cruda) => this.anotar(p, "opening", { cruda }) });
      const ev = r.logs.filter((l) => getAddress(l.address) === getAddress(m.mesa)).map((l) => c.interface.parseLog(l)).find((e) => e?.name === "Opened");
      if (Number(ev?.args.share) !== i || Number(ev.args.number) !== n || getAddress(ev.args.account) !== getAddress(x.prestatario)) throw new Error("the desk opened another account than the one expected");
      delete p.cruda;
      this.anotar(p, "open", { numero, entro: new Date(this.ahora()).toISOString(), plazo: new Date(Number(ev.args.deadline) * 1000).toISOString(), tx: hash });
      guardarCuenta(this.datos, { ...x, visita: numero });
      this.decir(`Visitor ${numero}: ${a.cantidad} USDC of the desk lent for ${m.minutos} minutes, to buy ${a.nombre}, in ${x.prestatario}`);
    } catch (e) {
      this.anotar(p, "failed", { error: e instanceof Aviso ? e.message : porque(e) });
      this.decir(`A visitor's account was not opened: ${p.error}`);
      this._barrido = 0; // if it did open after all, the next look finds it
    }
    await this.revisarSitio();
    return true;
  }

  /** Reads all the open accounts in one question, and rescues the first loan that has crossed its line. */
  async mirar(abiertas) {
    const moolah = this.keeper.moolah, cuentas = leerCuentas(this.datos), acciones = leerMesa(this.datos).acciones;
    const suyas = abiertas.map((p) => ({ p, a: acciones.find((a) => a.simbolo === p.accion), x: cuentas.find((x) => x.prestatario === p.cuenta) }));
    const usadas = [...new Set(suyas.map(({ a }) => a).filter(Boolean))];
    const r = await this.leerVarias([
      ...usadas.flatMap((a) => [[moolah, iMoolah, "market", [a.mercado]], [moolah, iMoolah, "getPrice", [params(a)]]]),
      ...suyas.flatMap(({ p, a }) => [[p.cuenta, iCuenta, "finished"], [moolah, iMoolah, "position", [(a ?? usadas[0] ?? acciones[0]).mercado, p.cuenta]]]),
    ]);
    this._mirado = this.ahora();
    let vuelve = false;
    for (const [k, { p, a, x }] of suyas.entries()) {
      const [fin, pos] = r.slice(2 * (usadas.length + k)), [mk, precio] = a ? r.slice(2 * usadas.indexOf(a)) : [];
      if (fin?.[0]) { this.cerrada(p, { cerrada_por: "visitor" }); vuelve = true; continue; }
      if (!x || !pos || !mk || !precio || !p.defendida || p.rescate?.estado === "done" || p.rescate?.estado === "failed" || this.ahora() < (p.reintento ?? 0)) continue;
      const total = mk.totalBorrowShares + 10n ** 6n;
      const deuda = (pos.borrowShares * (mk.totalBorrowAssets + 1n) + total - 1n) / total, vale = (pos.collateral * precio[0]) / 10n ** 36n;
      if (vale > 0n && Number((deuda * 1_000_000n) / vale) / 1e4 >= Number(a.lltv) / 1e16 - REGLAS_MESA.disparo) return this.salvar(p, x);
    }
    if (vuelve) await this.revisarSitio(); // somebody may be waiting for that money
    return false;
  }

  /** Whether somebody is in and on their way to being saved. Nothing else should fill the mixnet meanwhile. */
  apurado() {
    const t = this.ahora();
    return visitas(this.datos).some((p) => viva(p, t) && !["done", "failed"].includes(p.rescate?.estado) && t - Date.parse(p.pedido) < APURO_MS);
  }

  /** The rescue of a visitor's loan. The watcher's own plan decides, as for any other loan, and the same steps follow. */
  async salvar(p, x) {
    const paso = (estado, mas = {}) => this.anotar(p, "open", { rescate: { ...p.rescate, ...mas, estado, pasos: { ...p.rescate?.pasos, [estado]: new Date(this.ahora()).toISOString() } } });
    try {
      // the rules are read meanwhile: it opens the connection to NEAR too, which through the mixnet takes some five seconds
      const politica = this.agente.politicaActual().catch(() => null);
      const q = await this.agente.plan({ mercado: x.mercado, prestatario: x.prestatario, caida: x.caida, soloCerrada: true, disparo: x.disparo, objetivo: x.objetivo, callado: true, lecturas: 3, cubierta: null });
      if (q.decision !== "defender") return false; // it was on the line, and the watcher sees it under
      const m = monedaDeToken(q.prestado.token), repago = BigInt(q.repago_raw), cuanto = Number(deAtomico(repago, m.decimales));
      paso("seen", { ltv: q.ltv_pct });
      if (cuanto > TOPE_PRUEBA) throw new Aviso(`it would take ${q.repago} ${m.simbolo}, more than any visitor's loan should`);
      const motivo = `Visitor ${p.numero}'s loan: LTV ${q.ltv_pct} %, over its ${q.disparo_pct} % trigger: repay ${q.repago} ${m.simbolo} to go back to ${q.objetivo_pct} %`;
      const u = await this.defensa.aSuTurno(async () => {
        // once its turn has come: what was read some minutes ago, unless something has been paid since. Then it is asked again
        const { disponible } = await this.defensa.leerSaldos();
        if (!disponible) throw new Error("NEAR doesn't say what there is in the reserve");
        if (!x.revelado && !(Number(disponible[m.clave] ?? 0) - cuanto >= RESTO_RESERVA)) throw new Aviso("the reserve has to be kept for its owner's loan");
        this.decir(motivo);
        return this.defensa.pagarRescate(x, { repago, token: q.prestado.token, m, p: q, motivo, soloDolares: true, alPaso: paso, sinPagar: !p.fallos && !p.rescate?.pasos?.paying, politica });
      });
      x.ultima = u;
      guardarCuenta(this.datos, x);
      this.defensa._saldos = null;
      this.defensa.publicarAhora();
      paso("done", { vault: x.vault, op: u.op, tx_pago: u.tx_pago, tx_rescate: u.tx_rescate, moneda: u.moneda, repagado: u.repagado, deuda_antes: u.deuda_antes, deuda_despues: u.deuda_despues });
    } catch (e) {
      // what may have been paid waits in its vault, and the next try uses it. Three tries, or one if it can't be
      const fallos = (p.fallos ?? 0) + 1, fin = e instanceof Aviso || fallos >= 3;
      this.decir(`Visitor ${p.numero}'s loan was not rescued: ${describirError(e)}`);
      this.anotar(p, "open", { fallos, reintento: this.ahora() + (e.pagoDudoso ? 3 * 60_000 : 20_000), rescate: { ...p.rescate, estado: fin ? "failed" : "seen" } });
    }
    await this.revisarSitio();
    return true;
  }

  /** It is over: the page is told, and its vault, if nobody needed it, leaves the rules with the next signature. */
  cerrada(p, mas = {}) {
    this.anotar(p, "closed", mas);
    const x = leerCuentas(this.datos).find((y) => y.prestatario === p.cuenta);
    if (x) guardarCuenta(this.datos, { ...x, cerrada: true });
  }

  /** Its time is up, or its visitor went away (`seFue`): everything back to the desk. */
  async cerrar(p, { seFue = false } = {}) {
    this.anotar(p, "closing");
    try {
      if ((await this.leerVarias([[p.cuenta, iCuenta, "finished"]]))[0]?.[0]) this.cerrada(p, { cerrada_por: "visitor" });
      else {
        const { hash } = await this.keeper.enviarYa(new Contract(p.cuenta, iCuenta, this.keeper.cartera()), "finish", []);
        this.cerrada(p, { tx_cierre: hash, cerrada_por: "shield", ...(seFue ? { se_fue: true } : {}) });
        this.decir(`Visitor ${p.numero} ${seFue ? "went away" : "had their time"}: the money is back at the desk.`);
      }
    } catch (e) {
      // the node may not answer, or Lista have the share switched off: it is tried again
      this.anotar(p, "open", { cierreTras: this.ahora() + 2 * 60_000 });
      this.decir(`Visitor ${p.numero}'s account could not be closed yet: ${porque(e)}`);
    }
    await this.revisarSitio();
    return true;
  }

  /** At the start: what was half done when the process stopped. */
  async retomar() {
    for (const p of visitas(this.datos)) {
      if (p.estado === "opening") this.anotar(p, "failed", { error: "the defense stopped halfway" });
      if (p.estado === "closing") this.anotar(p, "open");
      if (p.estado === "open" && p.rescate && !["done", "failed"].includes(p.rescate.estado)) this.anotar(p, "open", { reintento: this.ahora() + 60_000 });
    }
  }

  /** Once an hour, and after anything odd: accounts that nobody here is following are closed when their time is up. */
  async barrer() {
    this._barrido = this.ahora();
    try {
      const { abiertas } = await this.abiertasDe(leerMesa(this.datos));
      const seguidas = new Set(visitas(this.datos).filter((p) => p.estado === "open").map((p) => p.cuenta));
      const sueltas = leerCuentas(this.datos).filter((x) => !x.vieja && !x.cerrada && x.n < abiertas[x.accion] && !seguidas.has(x.prestatario));
      if (!sueltas.length) return;
      const r = await this.leerVarias(sueltas.flatMap((x) => [[x.prestatario, iCuenta, "finished"], [x.prestatario, iCuenta, "deadline"]]));
      for (const [i, x] of sueltas.entries()) {
        if (!r[2 * i]) continue;
        if (!r[2 * i][0]) {
          if (this.ahora() / 1000 < Number(r[2 * i + 1][0]) + 30) { this._barrido = this.ahora() - HORA + 5 * 60_000; continue; }
          await this.keeper.enviarYa(new Contract(x.prestatario, iCuenta, this.keeper.cartera()), "finish", []);
          this.decir(`An account that nobody was following (${corta(x.prestatario)}) is closed: its money is back at the desk.`);
        }
        guardarCuenta(this.datos, { ...x, cerrada: true });
      }
    } catch (e) {
      this.decir(`The desk's old accounts could not be looked at: ${describirError(e)}`);
    }
  }
}
