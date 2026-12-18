// Prepara la entrada estandar de solc (standard JSON input) con la que BscScan y Sourcify recompilan
// ShieldVault y su fabrica para publicar el codigo verificado. Lleva solo las fuentes que usan esos
// dos contratos y los mismos ajustes que scripts/compilar.mjs (los ajustes entran en los metadatos,
// y su huella va al final del bytecode). Recompila esa entrada sin leer nada mas del disco y falla
// si el bytecode no es identico byte a byte al de agente/contratos, que es el que se despliega.
// Con --comprobar no escribe nada: solo comprueba que lo guardado sigue al dia (lo usa `npm test`).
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
};
// Iguales que en scripts/compilar.mjs, tambien los que estos contratos no usan: los metadatos
// guardan la lista entera.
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
  // La salida completa que pide Hardhat: BscScan compara el codigo desplegado con ella, inmutables
  // incluidos, y no se fia de una seleccion corta. No entra en los metadatos ni cambia el bytecode.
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

// 1. Que ficheros hacen falta: se compila con un lector que apunta cada import que pide solc.
const pedidos = new Set();
const base = Object.fromEntries(Object.values(CONTRATOS).map((f) => [f, { content: leer(f) }]));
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

// 2. La entrada se basta sola: se recompila sin lector y se compara con lo que se despliega.
const salida = compilar(entrada, null);
const largo = solc.version(); // 0.8.34+commit.80d5c536.Emscripten.clang
const version = largo.split('.Emscripten')[0];
let mal = 0;
const contratos = {};
for (const [nombre, fichero] of Object.entries(CONTRATOS)) {
  const c = salida.contracts[fichero]?.[nombre];
  const desplegado = JSON.parse(fs.readFileSync(path.join(AGENTE, `${nombre}.json`), 'utf8')).bytecode;
  const igual = c && '0x' + c.evm.bytecode.object === desplegado;
  console.log(`  ${nombre}: ${igual ? 'mismo bytecode que agente/contratos' : 'BYTECODE DISTINTO del de agente/contratos'}`);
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
    console.error('  contracts/verificacion no esta al dia: ejecuta `npm run verificacion`');
    process.exit(1);
  }
  console.log(`  contracts/verificacion al dia (${ficheros.length} ficheros, solc ${version})`);
} else {
  fs.mkdirSync(SALIDA, { recursive: true });
  fs.writeFileSync(rutaEntrada, textoEntrada);
  fs.writeFileSync(rutaResumen, textoResumen);
  console.log(`  ${ficheros.length} ficheros y solc ${version} -> contracts/verificacion/`);
}
