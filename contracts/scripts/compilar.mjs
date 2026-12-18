// Compila ShieldVault, los dobles de prueba y el Moolah real con solc 0.8.34 de npm (los mismos
// ajustes que Lista: via-IR y optimizador con 20 pasadas). Deja un JSON por contrato en artifacts/
// con abi, bytecode y referencias a librerias. Si las fuentes no cambian, no recompila.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SALIDA = path.join(RAIZ, 'artifacts');
const MOOLAH = 'vendor/moolah/src/moolah/Moolah.sol';
const QUIERO = ['ShieldVault', 'ShieldVaultFactory', 'MockERC20', 'MockStockOracle', 'MockIrm', 'MockBroker', 'ERC1967Proxy', 'Moolah', 'PriceLib'];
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
  console.error('Falta el codigo de Moolah: ejecuta antes `npm run moolah`.');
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
  console.log('artifacts/ al dia: no recompilo');
  process.exit(0);
}

const fuentes = Object.fromEntries(entradas.map((f) => [f, { content: fs.readFileSync(path.join(RAIZ, f), 'utf8') }]));
function importar(ruta) {
  const abs = path.join(RAIZ, ruta);
  if (!abs.startsWith(RAIZ + path.sep) || !fs.existsSync(abs)) return { error: 'no encontrado: ' + ruta };
  return { contents: fs.readFileSync(abs, 'utf8') };
}

console.log(`solc ${solc.version()}: ${entradas.length} ficheros (via-IR; Moolah tarda unos minutos)...`);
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
      console.error(`${nombre} aparece en ${vistos.get(nombre)} y en ${fichero}`);
      process.exit(1);
    }
    vistos.set(nombre, fichero);
    const art = { nombre, fichero, abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, linkReferences: c.evm.bytecode.linkReferences };
    fs.writeFileSync(path.join(SALIDA, nombre + '.json'), JSON.stringify(art));
    const bytes = c.evm.deployedBytecode.object.length / 2;
    if (['ShieldVault', 'ShieldVaultFactory', 'Moolah'].includes(nombre)) {
      console.log(`  ${nombre.padEnd(20)} ${String(bytes).padStart(6)} bytes desplegados${bytes > LIMITE_EIP170 ? ' (MAS DEL LIMITE DE 24.576)' : ''}`);
    }
  }
}
const faltan = QUIERO.filter((n) => !vistos.has(n));
if (faltan.length) {
  console.error('no salieron del compilador: ' + faltan.join(', '));
  process.exit(1);
}
fs.writeFileSync(ficheroFirma, firma);
console.log(`compilado en ${((Date.now() - t0) / 1000).toFixed(0)} s`);
