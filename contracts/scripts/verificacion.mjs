// Builds the solc standard JSON input that BscScan and Sourcify recompile to publish the verified
// source of ShieldVault, its factory, Venus's adapter and the visitors' desk. It holds only the sources those contracts use and the
// same settings as scripts/compilar.mjs (settings go into the metadata, whose hash ends the bytecode).
// It recompiles that input without reading anything else from disk, and fails unless the bytecode is
// identical, byte for byte, to agente/contratos, which is what gets deployed. (The desk deploys the code of its
// accounts itself: that one is compared with artifacts/.)
// With --comprobar (check) it writes nothing: it only checks the saved input is up to date (`npm test`).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AGENTE = path.join(RAIZ, '..', 'agente', 'contratos');
const SALIDA = path.join(RAIZ, 'verificacion');
const comprobar = process.argv.includes('--comprobar');

const CONTRATOS = {
  ShieldVaultFactory: 'src/ShieldVaultFactory.sol',
  ShieldVault: 'src/ShieldVault.sol',
  VenusAdapter: 'src/VenusAdapter.sol',
  TrialDesk: 'src/ShieldTrial.sol',
  TrialAccount: 'src/ShieldTrial.sol',
};
// The same as in scripts/compilar.mjs, including those these contracts do not use: the metadata
// stores the whole list.
const REMAPEOS = [
  'moolah/=vendor/moolah/src/moolah/',
  '@openzeppelin/contracts/=node_modules/@openzeppelin/contracts/',
  '@openzeppelin/contracts-upgradeable/=node_modules/@openzeppelin/contracts-upgradeable/',
];
const AJUSTES = {
  viaIR: true,
  optimizer: { enabled: true, runs: 20 },
  evmVersion: 'cancun',
  remappings: REMAPEOS,
  // The full output Hardhat asks for: BscScan compares the deployed code against it, immutables
  // included, and does not trust a short selection. It is not in the metadata and does not change the bytecode.
  outputSelection: { '*': { '*': ['abi', 'evm.bytecode', 'evm.deployedBytecode', 'evm.methodIdentifiers', 'metadata'], '': ['ast'] } },
};

function leer(rel) {
  return fs.readFileSync(path.join(RAIZ, rel), 'utf8');
}

function compilar(entrada, importar) {
  const salida = JSON.parse(importar ? solc.compile(JSON.stringify(entrada), { import: importar }) : solc.compile(JSON.stringify(entrada)));
  const errores = (salida.errors || []).filter((e) => e.severity === 'error');
  if (errores.length) {
    for (const e of errores) console.error(e.formattedMessage);
    process.exit(1);
  }
  return salida;
}

// 1. Which files are needed: compile with a reader that records every import solc asks for.
const pedidos = new Set();
const base = Object.fromEntries([...new Set(Object.values(CONTRATOS))].map((f) => [f, { content: leer(f) }]));
compilar({ language: 'Solidity', sources: base, settings: AJUSTES }, (ruta) => {
  const abs = path.join(RAIZ, ruta);
  if (!abs.startsWith(RAIZ + path.sep) || !fs.existsSync(abs)) return { error: 'no encontrado: ' + ruta };
  pedidos.add(ruta);
  return { contents: fs.readFileSync(abs, 'utf8') };
});
const ficheros = [...new Set([...Object.values(CONTRATOS), ...pedidos])].sort();
const entrada = {
  language: 'Solidity',
  sources: Object.fromEntries(ficheros.map((f) => [f, { content: leer(f) }])),
  settings: AJUSTES,
};

// 2. The input stands alone: recompile without a reader and compare with what is deployed.
const salida = compilar(entrada, null);
const largo = solc.version(); // 0.8.34+commit.80d5c536.Emscripten.clang
const version = largo.split('.Emscripten')[0];
let mal = 0;
const contratos = {};
for (const [nombre, fichero] of Object.entries(CONTRATOS)) {
  const c = salida.contracts[fichero]?.[nombre];
  const donde = nombre === 'TrialAccount' ? 'artifacts' : 'agente/contratos';
  const desplegado = JSON.parse(fs.readFileSync(path.join(nombre === 'TrialAccount' ? path.join(RAIZ, 'artifacts') : AGENTE, `${nombre}.json`), 'utf8')).bytecode;
  const igual = c && '0x' + c.evm.bytecode.object === desplegado;
  console.log(`  ${nombre}: ${igual ? `same bytecode as ${donde}` : `BYTECODE DIFFERS from ${donde}`}`);
  if (!igual) mal++;
  contratos[nombre] = { identificador: `${fichero}:${nombre}`, bytes_despliegue: (desplegado.length - 2) / 2 };
}
if (mal) process.exit(1);

const resumen = {
  compilador: version,
  compilador_bscscan: 'v' + version,
  licencia: 'MIT',
  licencia_bscscan: 3,
  ficheros,
  contratos,
};
const textoEntrada = `${JSON.stringify(entrada)}\n`;
const textoResumen = `${JSON.stringify(resumen, null, 1)}\n`;
const rutaEntrada = path.join(SALIDA, 'entrada-estandar.json');
const rutaResumen = path.join(SALIDA, 'verificacion.json');
if (comprobar) {
  const actual = (r) => (fs.existsSync(r) ? fs.readFileSync(r, 'utf8') : '');
  if (actual(rutaEntrada) !== textoEntrada || actual(rutaResumen) !== textoResumen) {
    console.error('  contracts/verificacion is out of date: run `npm run verificacion`');
    process.exit(1);
  }
  console.log(`  contracts/verificacion up to date (${ficheros.length} files, solc ${version})`);
} else {
  fs.mkdirSync(SALIDA, { recursive: true });
  fs.writeFileSync(rutaEntrada, textoEntrada);
  fs.writeFileSync(rutaResumen, textoResumen);
  console.log(`  ${ficheros.length} files and solc ${version} -> contracts/verificacion/`);
}
