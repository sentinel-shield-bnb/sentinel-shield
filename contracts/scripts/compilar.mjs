// Compiles ShieldVault, the test doubles and the real Moolah with solc 0.8.34 from npm (Lista's own
// settings: via-IR and 20 optimizer runs). Leaves one JSON per contract in artifacts/ with the ABI,
// bytecode and library references. If the sources have not changed, it does not recompile.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SALIDA = path.join(RAIZ, 'artifacts');
const MOOLAH = 'vendor/moolah/src/moolah/Moolah.sol';
const QUIERO = ['ShieldVault', 'ShieldVaultFactory', 'TrialDesk', 'TrialAccount', 'VenusAdapter', 'MockComptroller', 'MockVToken', 'MockRouter', 'MockGasPit', 'MockMulticall3', 'MockERC20', 'MockStockOracle', 'MockIrm', 'MockBroker', 'ERC1967Proxy', 'Moolah', 'PriceLib'];
const LIMITE_EIP170 = 24_576;

function solidity(dir) {
  const abs = path.join(RAIZ, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) return solidity(rel);
    return e.name.endsWith('.sol') ? [rel] : [];
  });
}

if (!fs.existsSync(path.join(RAIZ, MOOLAH))) {
  console.error('Moolah\'s code is missing: run `npm run moolah` first.');
  process.exit(1);
}

const entradas = [...solidity('src'), ...solidity('test/mocks'), MOOLAH].sort();
const ajustes = {
  viaIR: true,
  optimizer: { enabled: true, runs: 20 },
  evmVersion: 'cancun',
  remappings: [
    'moolah/=vendor/moolah/src/moolah/',
    '@openzeppelin/contracts/=node_modules/@openzeppelin/contracts/',
    '@openzeppelin/contracts-upgradeable/=node_modules/@openzeppelin/contracts-upgradeable/',
  ],
  outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.bytecode.linkReferences', 'evm.deployedBytecode.object'] } },
};

const huella = crypto.createHash('sha256');
huella.update(solc.version() + JSON.stringify(ajustes));
for (const f of entradas) huella.update(f + '\0' + fs.readFileSync(path.join(RAIZ, f)));
huella.update(fs.readFileSync(path.join(RAIZ, 'package-lock.json')));
const firma = huella.digest('hex');
const ficheroFirma = path.join(SALIDA, '.firma');
if (fs.existsSync(ficheroFirma) && fs.readFileSync(ficheroFirma, 'utf8') === firma && QUIERO.every((n) => fs.existsSync(path.join(SALIDA, n + '.json')))) {
  console.log('artifacts/ up to date: not recompiling');
  process.exit(0);
}

const fuentes = Object.fromEntries(entradas.map((f) => [f, { content: fs.readFileSync(path.join(RAIZ, f), 'utf8') }]));
function importar(ruta) {
  const abs = path.join(RAIZ, ruta);
  if (!abs.startsWith(RAIZ + path.sep) || !fs.existsSync(abs)) return { error: 'no encontrado: ' + ruta };
  return { contents: fs.readFileSync(abs, 'utf8') };
}

console.log(`solc ${solc.version()}: ${entradas.length} files (via-IR; Moolah takes a few minutes)...`);
const t0 = Date.now();
const salida = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: fuentes, settings: ajustes }), { import: importar }));
const errores = (salida.errors || []).filter((e) => e.severity === 'error');
for (const e of salida.errors || []) {
  if (e.severity === 'error' || !String(e.sourceLocation?.file || '').startsWith('vendor/')) console.error(e.formattedMessage);
}
if (errores.length) process.exit(1);

fs.mkdirSync(SALIDA, { recursive: true });
const vistos = new Map();
for (const [fichero, contratos] of Object.entries(salida.contracts)) {
  for (const [nombre, c] of Object.entries(contratos)) {
    if (!QUIERO.includes(nombre)) continue;
    if (vistos.has(nombre) && vistos.get(nombre) !== fichero) {
      console.error(`${nombre} appears in ${vistos.get(nombre)} and in ${fichero}`);
      process.exit(1);
    }
    vistos.set(nombre, fichero);
    const art = { nombre, fichero, abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, linkReferences: c.evm.bytecode.linkReferences };
    fs.writeFileSync(path.join(SALIDA, nombre + '.json'), JSON.stringify(art));
    const bytes = c.evm.deployedBytecode.object.length / 2;
    if (['ShieldVault', 'ShieldVaultFactory', 'Moolah'].includes(nombre)) {
      console.log(`  ${nombre.padEnd(20)} ${String(bytes).padStart(6)} deployed bytes${bytes > LIMITE_EIP170 ? ' (OVER THE 24,576 LIMIT)' : ''}`);
    }
  }
}
const faltan = QUIERO.filter((n) => !vistos.has(n));
if (faltan.length) {
  console.error('missing from the compiler output: ' + faltan.join(', '));
  process.exit(1);
}
fs.writeFileSync(ficheroFirma, firma);
console.log(`compiled in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
