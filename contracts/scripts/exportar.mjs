// Copia al agente el ABI y el bytecode de ShieldVault y su fabrica, para desplegarlos y usarlos
// desde el VPS sin compilar alli. Con --comprobar, falla si la copia del agente no es la que sale
// de compilar ahora (lo ejecuta `npm test`).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const destino = join(aqui, '..', '..', 'agente', 'contratos');
const comprobar = process.argv.includes('--comprobar');
let mal = 0;
mkdirSync(destino, { recursive: true });
for (const nombre of ['ShieldVault', 'ShieldVaultFactory']) {
  const a = JSON.parse(readFileSync(join(aqui, '..', 'artifacts', `${nombre}.json`), 'utf8'));
  const salida = { nombre, fichero: a.fichero, compilador: 'solc 0.8.34', ajustes: { viaIR: true, optimizer: { enabled: true, runs: 20 }, evmVersion: 'cancun' }, abi: a.abi, bytecode: a.bytecode };
  const ruta = join(destino, `${nombre}.json`);
  const texto = `${JSON.stringify(salida, null, 1)}\n`;
  if (comprobar) {
    let actual = '';
    try { actual = readFileSync(ruta, 'utf8'); } catch {}
    if (actual !== texto) { console.error(`  ${nombre}: la copia del agente no coincide con lo compilado`); mal++; }
    else console.log(`  ${nombre}: la copia del agente coincide con lo compilado`);
  } else {
    writeFileSync(ruta, texto);
    console.log(`  ${nombre}: ${(a.bytecode.length - 2) / 2} bytes de despliegue -> agente/contratos/`);
  }
}
if (mal) process.exit(1);
