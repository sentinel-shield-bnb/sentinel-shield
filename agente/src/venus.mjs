// Loans on Venus: the other lending market of BNB Chain, where what backs a loan is BNB, bitcoin or ether and not a share.
// What stands behind them is the same as on Lista: the sealed vaults, unchanged, over a small contract that answers Lista's
// questions with what Venus says and passes the payment on (contracts/src/VenusAdapter.sol).
//
// Two things are different. In Venus an account is judged as a whole, all that it has against all that it owes, so that is
// what is looked at. And these coins trade day and night: there is no hour of New York's to be ready for, and a fall can be
// quicker than any share's, so the agent steps in earlier.
//
// The adapter and its factory have the same address wherever they are deployed from, because it comes out of their own code
// (CREATE2). It is worked out here from the bytecode that is shipped: another code would be at another address.
import { readFileSync } from "node:fs";
import { AbiCoder, Interface, ZeroAddress, ZeroHash, concat, getAddress, getCreate2Address, keccak256 } from "ethers";
import { MONEDAS } from "./config.mjs";
import { deAtomico } from "./politica.mjs";

const leer = (n) => JSON.parse(readFileSync(new URL(`../contratos/${n}.json`, import.meta.url), "utf8"));
const abi = AbiCoder.defaultAbiCoder();
const ADAPTADOR = leer("VenusAdapter"), FABRICA = leer("ShieldVaultFactory");

/** The contract that anybody on BNB Chain deploys with when the address has to be known beforehand. */
export const DESPLEGADOR = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
export const COMPTROLLER = "0xfD36E2c2a6789Db23113685031d7F16329158384";
/** What can be owed, and what can back it: Venus's contract for each (Core Pool). */
export const DEBEN = { USDC: "0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8", USDT: "0xfD5840Cd36d94D7229439859C0112a4185BC0255" };
export const DEJAN = { WBNB: "0x6bCa74586218dB34cdB402295796b79663d816e9", BTCB: "0x882C173bC7Ff3b7786CA16dfeD3DFFfb9Ee7847B", ETH: "0xf508fCD89b8bd15579dc79A6827cB4686A3592c8" };
const TOKENS = { WBNB: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", BTCB: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c", ETH: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8" };
const NOMBRES = { WBNB: "BNB", BTCB: "Bitcoin", ETH: "Ether" };
const TUPLA = ["address", "address", "address", "address", "uint256"];

const paramsDe = (debe, deja) => [MONEDAS[debe.toLowerCase()].token, deja ? TOKENS[deja] : ZeroAddress, DEBEN[debe], deja ? DEJAN[deja] : ZeroAddress, 0n];
export const idDe = (params) => keccak256(abi.encode(TUPLA, params));
const en = (inicial) => getCreate2Address(DESPLEGADOR, ZeroHash, keccak256(inicial));
const INICIAL = concat([ADAPTADOR.bytecode, abi.encode(["address", "address[]", "address[]"], [COMPTROLLER, Object.values(DEBEN), [...Object.values(DEJAN), ZeroAddress]])]);
/** The contract that stands in for Lista's, and the factory of its vaults. */
export const VENUS = { moolah: en(INICIAL), inicial: INICIAL };
VENUS.fabricaInicial = concat([FABRICA.bytecode, abi.encode(["address"], [VENUS.moolah])]);
VENUS.fabrica = en(VENUS.fabricaInicial);

/** What an agent can stand behind there: a loan in USDC against each of these. They go after Lista's shares, in this order
 * (the place is the number of the address where its loan lives: web/lista.js). */
export const MERCADOS_VENUS = Object.keys(DEJAN).map((s) => ({ simbolo: s, nombre: NOMBRES[s], mercado: idDe(paramsDe("USDC", s)), token: TOKENS[s], venus: true, cobra: DEBEN.USDC, guarda: DEJAN[s] }));
const SUYOS = new Set(MERCADOS_VENUS.map((m) => m.mercado));
export const esVenus = (mercado) => SUYOS.has(String(mercado).toLowerCase());
/** Where the vaults of that market are made, if it isn't on Lista. */
export const casaDe = (mercado) => (esVenus(mercado) ? VENUS : null);

/** The rules a loan is defended with there: points under its limit where the agent steps in and where it leaves it. No fall is
 * taken for granted beforehand, and the line is further from the limit than on Lista: a coin can fall in an hour what a share takes days to. */
export const REGLAS_VENUS = { caida: 0, disparo: 8, objetivo: 15 };
/** Venus keeps loans of any size; what would be left under this is paid too, so that no rescue is of cents. */
export const PISO = 5n * 10n ** 18n;

const E18 = 10n ** 18n, E36 = 10n ** 36n;
export const iVenus = new Interface([
  "function account(address) view returns (uint256 vale,uint256 limite,uint256 debe)",
  "function getPrice((address,address,address,address,uint256)) view returns (uint256)",
  "function borrowBalanceStored(address) view returns (uint256)",
  "function getBlockNumber() view returns (uint256)",
]);
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
/** So many accounts in each question: Venus asks several sources for every price, and a node gives up on a long one. */
const A_LA_VEZ = 6;

const arriba = (x, y, d) => (x * y + d - 1n) / d;
const puntos = (n) => (E18 * BigInt(Math.round(Math.max(Number(n), 0) * 1e6))) / 100_000_000n;
const pct = (x) => Math.round((Number(x) / 1e18) * 1e6) / 1e4;

/**
 * What is known of some accounts: a Map from each to {vale, limite, debe, usdc, dolar, bloque}, or to null for one that Venus
 * says nothing of. In USD with 18 decimals, but `usdc`, what it owes of it, and `dolar`, what a dollar is in USDC (1e36).
 * `varias`: several reads in one question (mesa.mjs). `otros`: accounts that are nobody's here, asked about together with them.
 */
export async function leerCuentas(varias, cuentas, otros = []) {
  const todas = [...new Set([...cuentas, ...otros].map((a) => getAddress(a)))].sort(), out = new Map();
  const comun = [[VENUS.moolah, iVenus, "getPrice", [paramsDe("USDC", null)]], [MULTICALL, iVenus, "getBlockNumber"]];
  const tandas = Array.from({ length: Math.ceil(todas.length / A_LA_VEZ) }, (_, i) => todas.slice(i * A_LA_VEZ, (i + 1) * A_LA_VEZ));
  for (const [l, r] of await Promise.all(tandas.map(async (l) => [l, await varias([...comun, ...l.flatMap((a) => [[VENUS.moolah, iVenus, "account", [a]], [DEBEN.USDC, iVenus, "borrowBalanceStored", [a]]])])]))) {
    for (const [i, a] of l.entries()) {
      const c = r[2 + 2 * i], usdc = r[3 + 2 * i];
      out.set(a, c && usdc && r[0] && r[1] ? { vale: c.vale, limite: c.limite, debe: c.debe, usdc: usdc[0], dolar: r[0][0], bloque: Number(r[1][0]) } : null);
    }
  }
  return out;
}

/** The same that the watcher says of a loan on Lista (bin/shield/src/plan.rs), with the same arithmetic. The collateral is the
 * whole account, in dollars. */
export function planDe({ vale, limite, debe, usdc, dolar, bloque }, { mercado, prestatario, caida = 0, disparo, objetivo }) {
  const m = MERCADOS_VENUS.find((x) => x.mercado === mercado), lltv = vale > 0n ? (limite * E18) / vale : 0n;
  // other debts count too, for how close it is; what can be paid is the one in USDC
  const todo = arriba(debe, dolar, E36), cerca = todo > usdc ? todo - usdc : usdc - todo, deuda = cerca <= usdc / 1_000_000_000n + 1000n ? usdc : todo;
  const sube = lltv - puntos(disparo), baja = lltv - puntos(objetivo);
  const p = {
    formato: 1, casa: "Venus", bloque, mercado, prestatario,
    colateral: { token: m.token, simbolo: m.nombre, decimales: 18, cantidad: deAtomico(vale, 18), cantidad_raw: vale.toString() },
    prestado: { token: MONEDAS.usdc.token, simbolo: "USDC", decimales: 18 },
    accion_abierta: null, fuera_de_horario: null, deuda: deAtomico(deuda, 18), deuda_raw: deuda.toString(), suya_raw: usdc.toString(), precio_raw: dolar.toString(), caida_pct: Number(caida),
    lltv_pct: pct(lltv), lltv_raw: lltv.toString(), disparo_pct: pct(sube), objetivo_pct: pct(baja), ltv_pct: null, ltv_previsto_pct: null, prestamo_minimo_raw: PISO.toString(), broker: null, senal: null,
    repago: "0", repago_raw: "0", repago_total: false, decision: "vigilar",
  };
  const valor = (vale * dolar) / E36, previsto = (vale * ((dolar * BigInt(10_000 - Math.round(Number(caida) * 100))) / 10_000n)) / E36;
  if (!usdc) return { ...p, decision: "sin_deuda" };
  if (!previsto) return { ...p, decision: "sin_precio" };
  const ltvPrevisto = arriba(deuda, E18, previsto), queda = (previsto * baja) / E18;
  let repago = deuda > queda ? deuda - queda : 0n;
  if (repago && deuda - repago < PISO) repago = deuda;
  if (repago > usdc) repago = usdc;
  return { ...p, ltv_pct: pct(arriba(deuda, E18, valor)), ltv_previsto_pct: pct(ltvPrevisto), repago: deAtomico(repago, 18), repago_raw: repago.toString(), repago_total: repago === usdc, decision: ltvPrevisto >= sube && repago > 0n ? "defender" : "vigilar" };
}
