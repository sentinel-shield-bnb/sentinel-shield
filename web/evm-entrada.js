// The sandbox's chain: an Ethereum virtual machine that lives in the page (ethereumjs, MPL-2.0), with
// its accounts in memory. It signs, runs and hashes transactions as a node would, one per block. And, for
// the wallet that a passkey opens, it signs them for the real BNB Chain.
/*! ethereumjs 10.2.0 (Mozilla Public License 2.0). Its source: https://github.com/ethereumjs/ethereumjs-monorepo */
import { createEVM } from '@ethereumjs/evm';
import { runTx, createVM } from '@ethereumjs/vm';
import { Hardfork, Mainnet, createCustomCommon } from '@ethereumjs/common';
import { SimpleStateManager } from '@ethereumjs/statemanager';
import { createLegacyTx } from '@ethereumjs/tx';
import { createBlock } from '@ethereumjs/block';
import { Account, bytesToHex, createAccount, createAddressFromPrivateKey, createAddressFromString, hexToBytes } from '@ethereumjs/util';

const TEXTO = new TextDecoder();
const NADA = '0x0000000000000000000000000000000000000000';

/** Why a call was refused, in the contract's own words. */
function motivo(r) {
  const d = r.returnValue || new Uint8Array();
  if (d.length >= 68 && bytesToHex(d.subarray(0, 4)) === '0x08c379a0') return TEXTO.decode(d.subarray(68, 68 + Number(BigInt(bytesToHex(d.subarray(36, 68))))));
  if (d.length >= 4) return bytesToHex(d.subarray(0, 4));
  return r.exceptionError.error;
}

/** `estado`: what a former `volcar()` gave, or nothing for an empty chain. */
async function crear({ cadena, estado = null, bloque = 1, hora = 0 }) {
  const common = createCustomCommon({ chainId: cadena }, Mainnet, { hardfork: Hardfork.Cancun });
  const sm = new SimpleStateManager({ common });
  const nadie = createAccount({});
  for (const [d, c] of Object.entries(estado || {})) {
    const a = createAddressFromString(d);
    await sm.putAccount(a, createAccount({ nonce: BigInt(c.nonce || 0), balance: BigInt(c.saldo || 0) }));
    if (c.codigo) await sm.putCode(a, hexToBytes(c.codigo));
    for (const [k, v] of Object.entries(c.almacen || {})) await sm.putStorage(a, hexToBytes(k), hexToBytes(v));
  }
  const evm = await createEVM({ common, stateManager: sm, allowUnlimitedContractSize: true, allowUnlimitedInitCodeSize: true });
  const vm = await createVM({ common, stateManager: sm, evm });
  const yo = { bloque: BigInt(bloque), hora: BigInt(hora) };
  const cabecera = () => createBlock({ header: { number: yo.bloque, timestamp: yo.hora, gasLimit: 100_000_000n, baseFeePerGas: 0n } }, { common, skipConsensusFormatValidation: true });

  /** Signs a transaction with a key, runs it in a block of its own and says what came of it. */
  async function enviar({ clave, a = null, datos = '0x', gas = 12_000_000n }) {
    const pk = hexToBytes(clave), de = createAddressFromPrivateKey(pk);
    const cuenta = (await sm.getAccount(de)) || nadie;
    const tx = createLegacyTx({ nonce: cuenta.nonce, gasPrice: 50_000_000n, gasLimit: gas, to: a ? createAddressFromString(a) : undefined, data: hexToBytes(datos) }, { common, allowUnlimitedInitCodeSize: true }).sign(pk);
    const block = cabecera();
    const r = await runTx(vm, { tx, block });
    const mal = r.execResult.exceptionError;
    const hecha = {
      ok: !mal, error: mal ? motivo(r.execResult) : null, hash: bytesToHex(tx.hash()), de: de.toString(), a, datos,
      gas: r.totalGasSpent, bloque: Number(yo.bloque), hora: Number(yo.hora), creado: r.createdAddress ? r.createdAddress.toString() : null,
      registros: (r.execResult.logs || []).map(([d, temas, x]) => ({ direccion: bytesToHex(d), temas: temas.map((t) => bytesToHex(t)), datos: bytesToHex(x) })),
      devuelto: bytesToHex(r.execResult.returnValue),
    };
    yo.bloque += 1n;
    return hecha;
  }

  /** A question, or a try: nothing it does stays. */
  async function leer({ a, datos, de = NADA }) {
    await sm.checkpoint();
    try {
      const r = await vm.evm.runCall({ to: createAddressFromString(a), caller: createAddressFromString(de), origin: createAddressFromString(de), data: hexToBytes(datos), gasLimit: 30_000_000n, block: cabecera() });
      return r.execResult.exceptionError ? { ok: false, error: motivo(r.execResult) } : { ok: true, datos: bytesToHex(r.execResult.returnValue) };
    } finally {
      await sm.revert();
    }
  }

  return {
    enviar, leer,
    avanzar(segundos) { yo.hora += BigInt(segundos); },
    get bloque() { return Number(yo.bloque); },
    get hora() { return Number(yo.hora); },
    direccion: (clave) => createAddressFromPrivateKey(hexToBytes(clave)).toString(),
    async dar(d, wei) { const a = createAddressFromString(d), c = (await sm.getAccount(a)) || new Account(); c.balance += BigInt(wei); await sm.putAccount(a, c); },
    async codigo(d) { return bytesToHex(await sm.getCode(createAddressFromString(d))); },
    /** Everything the chain holds, to start another one from here. */
    volcar() {
      const x = {};
      for (const [d, c] of sm.topAccountStack()) if (c) x[d] = { nonce: Number(c.nonce), saldo: c.balance.toString() };
      for (const [d, c] of sm.topCodeStack()) if (c && c.length) (x[d] ||= {}).codigo = bytesToHex(c);
      for (const [k, v] of sm.topStorageStack()) if (v && v.some((b) => b)) { const [d, s] = k.split('_'); ((x[d] ||= {}).almacen ||= {})[s.startsWith('0x') ? s : '0x' + s] = bytesToHex(v); }
      return x;
    },
  };
}

/**
 * For the wallet that a passkey opens (cartera.js): signs one transaction for a real chain, here in the page.
 * Returns it ready to be sent, and its hash.
 */
function firmar({ clave, cadena, nonce, precioGas, gas, a, valor = 0n, datos = '0x' }) {
  const common = createCustomCommon({ chainId: cadena }, Mainnet, { hardfork: Hardfork.Cancun });
  const tx = createLegacyTx({ nonce, gasPrice: precioGas, gasLimit: gas, to: createAddressFromString(a), value: valor, data: hexToBytes(datos) }, { common }).sign(hexToBytes(clave));
  return { cruda: bytesToHex(tx.serialize()), hash: bytesToHex(tx.hash()) };
}
const direccion = (clave) => createAddressFromPrivateKey(hexToBytes(clave)).toString();

globalThis.shieldEvm = { crear, firmar, direccion };
