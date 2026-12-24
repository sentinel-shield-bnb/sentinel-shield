// Builds the starting point of the website's sandbox (web/mundo.json): a chain with Lista's lending
// contract (the real Moolah these tests use), one market and Shield's vault factory, each at the
// address it has on BNB Chain. The page starts from this copy (web/mundo.js). With --comprobar
// (check), it fails if web/mundo.json is not what comes out now (`npm test` runs it).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';

const aqui = dirname(fileURLToPath(import.meta.url));
const WEB = join(aqui, '..', '..', 'web');
(0, eval)(readFileSync(join(WEB, 'evm.js'), 'utf8'));
const E18 = 10n ** 18n, MAX = 2n ** 256n - 1n;
const art = (n) => JSON.parse(readFileSync(join(aqui, '..', 'artifacts', `${n}.json`), 'utf8'));
// where each thing lives on BNB Chain
const D = {
  moolah: '0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C', fabrica: '0x93C4565eBB6996BC030525E4a87787A46AdDefED',
  usdc: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', nvdab: '0x02Fca66C1D1aFB4E2A7884261eB00F63598a7436',
  oraculo: '0x526D09c604A17D98cb1f260a7774A239990dbDfb', irm: '0xFe7dAe87Ebb11a7BEB9F534BB23267992d9cDe7c',
};
const LLTV = 75n * 10n ** 16n;
const CADENA = 5600; // not BNB Chain's 56: a signature made here is worth nothing there
const HORA = 1799442000; // Friday 8 January 2027, 16:00 in New York
// keys of nobody, made from a phrase anyone can read (web/mundo.js makes them too): only this copy knows their accounts
const clave = (n) => ethers.id(`shield sandbox: ${n}`);
const K = Object.fromEntries(['lista', 'prestamista', 'cazador', 'pagador', 'keeper'].map((n) => [n, clave(n)]));

const c = await shieldEvm.crear({ cadena: CADENA, hora: HORA - 3600 });
const dir = Object.fromEntries(Object.entries(K).map(([k, v]) => [k, c.direccion(v)]));
for (const d of Object.values(dir)) await c.dar(d, 100n * E18);
const mueve = {}; // where the constructor left it -> where it lives on BNB Chain
async function desplegar(nombre, args = [], { libs = {}, en = null } = {}) {
  const a = art(nombre);
  let codigo = a.bytecode;
  for (const refs of Object.values(a.linkReferences || {})) for (const [lib, sitios] of Object.entries(refs)) for (const { start, length } of sitios) codigo = codigo.slice(0, 2 + start * 2) + libs[lib].slice(2).toLowerCase() + codigo.slice(2 + (start + length) * 2);
  const I = new ethers.Interface(a.abi);
  const r = await c.enviar({ clave: K.lista, datos: ethers.concat([codigo, I.encodeDeploy(args)]) });
  if (!r.ok) throw new Error(`${nombre}: ${r.error}`);
  if (en) mueve[r.creado.toLowerCase()] = en.toLowerCase();
  return { d: r.creado, I };
}
const usdc = await desplegar('MockERC20', ['USD Coin', 'USDC', 18], { en: D.usdc });
const nvdab = await desplegar('MockERC20', ['NVIDIA bStock', 'NVDAB', 18], { en: D.nvdab });
const oraculo = await desplegar('MockStockOracle', [], { en: D.oraculo });
await desplegar('MockIrm', [], { en: D.irm });
const lib = await desplegar('PriceLib');
const impl = await desplegar('Moolah', [], { libs: { PriceLib: lib.d } });
await desplegar('ERC1967Proxy', [impl.d, impl.I.encodeFunctionData('initialize', [dir.lista, dir.lista, dir.lista, 15n * 10n ** 8n])], { en: D.moolah });
const fabrica = await desplegar('ShieldVaultFactory', [D.moolah], { en: D.fabrica });
const estado = c.volcar();
for (const [de, a] of Object.entries(mueve)) { estado[a] = estado[de]; delete estado[de]; }

// from here on everything is where it will be
const m = await shieldEvm.crear({ cadena: CADENA, estado, hora: HORA - 1800, bloque: c.bloque });
const llama = async (quien, a, I, f, args) => { const r = await m.enviar({ clave: K[quien], a, datos: I.encodeFunctionData(f, args) }); if (!r.ok) throw new Error(`${f}: ${r.error}`); return r; };
const p = [D.usdc, D.nvdab, D.oraculo, D.irm, LLTV];
await llama('lista', D.oraculo, oraculo.I, 'setPrice', [D.usdc, 10n ** 8n]);
await llama('lista', D.oraculo, oraculo.I, 'setPrice', [D.nvdab, 135n * 10n ** 8n]);
await llama('lista', D.moolah, impl.I, 'enableIrm', [D.irm]);
await llama('lista', D.moolah, impl.I, 'enableLltv', [LLTV]);
await llama('lista', D.moolah, impl.I, 'createMarket', [p]);
await llama('lista', D.usdc, usdc.I, 'mint', [dir.prestamista, 2_000_000n * E18]);
await llama('prestamista', D.usdc, usdc.I, 'approve', [D.moolah, MAX]);
await llama('prestamista', D.moolah, impl.I, 'supply', [p, 2_000_000n * E18, 0, dir.prestamista, '0x']);
for (const x of ['cazador', 'pagador']) await llama('lista', D.usdc, usdc.I, 'mint', [dir[x], 1_000_000n * E18]);
await llama('cazador', D.usdc, usdc.I, 'approve', [D.moolah, MAX]);
const mercado = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'address', 'address', 'address', 'uint256'], p));
const orden = (o) => Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)));
const final = orden(m.volcar());
for (const x of Object.values(final)) if (x.almacen) x.almacen = orden(x.almacen);
const salida = JSON.stringify({ cadena: CADENA, hora: HORA, bloque: m.bloque, mercado, lltv: LLTV.toString(), direcciones: D, cuentas: dir, estado: final }) + '\n';
const ruta = join(WEB, 'mundo.json');
if (process.argv.includes('--comprobar')) {
  if (readFileSync(ruta, 'utf8') !== salida) {
    console.error('  web/mundo.json is not what these contracts give now: node scripts/mundo.mjs');
    process.exit(1);
  }
  console.log('  web/mundo.json matches the build');
} else {
  writeFileSync(ruta, salida);
  console.log(`  market ${mercado.slice(0, 10)}…, block ${m.bloque}, ${salida.length} bytes -> web/mundo.json`);
}
