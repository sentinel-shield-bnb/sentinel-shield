// Copies the ABI and bytecode of ShieldVault, its factory, Venus's adapter and the visitors' desk to the agent, so it can deploy and
// use them without compiling there. With --comprobar (check), it fails if the agent's copy is not
// what compiling now produces (`npm test` runs it).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const destino = join(aqui, '..', '..', 'agente', 'contratos');
const comprobar = process.argv.includes('--comprobar');
let mal = 0;
mkdirSync(destino, { recursive: true });
for (const nombre of ['ShieldVault', 'ShieldVaultFactory', 'VenusAdapter', 'TrialDesk']) {
  const a = JSON.parse(readFileSync(join(aqui, '..', 'artifacts', `${nombre}.json`), 'utf8'));
  const salida = { nombre, fichero: a.fichero, compilador: 'solc 0.8.34', ajustes: { viaIR: true, optimizer: { enabled: true, runs: 20 }, evmVersion: 'cancun' }, abi: a.abi, bytecode: a.bytecode };
  const ruta = join(destino, `${nombre}.json`);
  const texto = `${JSON.stringify(salida, null, 1)}\n`;
  if (comprobar) {
    let actual = '';
    try { actual = readFileSync(ruta, 'utf8'); } catch {}
    if (actual !== texto) { console.error(`  ${nombre}: the agent's copy does not match the build`); mal++; }
    else console.log(`  ${nombre}: the agent's copy matches the build`);
  } else {
    writeFileSync(ruta, texto);
    console.log(`  ${nombre}: ${(a.bytecode.length - 2) / 2} deploy bytes -> agente/contratos/`);
  }
}
// the verification page recomputes each vault's address with this bytecode, and with who stands for Lista in it: Lista itself
// or, for the vaults of the other factory, Venus's adapter (agente/src/venus.mjs works both out from their code)
{
  const v = JSON.parse(readFileSync(join(aqui, '..', 'artifacts', 'ShieldVault.json'), 'utf8'));
  const ruta = join(aqui, '..', '..', 'web', 'shieldvault.json');
  const texto = `${JSON.stringify({ nombre: 'ShieldVault', moolah: '0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C', venus: { fabrica: '0x9Ef929eb6e644D0771271987884d89c3a7e0553D', moolah: '0x1a312C86a6B325FB0951934B3fEcD3a20221CC7a' }, bytecode: v.bytecode })}\n`;
  if (comprobar) {
    let actual = '';
    try { actual = readFileSync(ruta, 'utf8'); } catch {}
    if (actual !== texto) { console.error('  web/shieldvault.json does not match the build'); mal++; }
    else console.log('  web/shieldvault.json matches the build');
  } else {
    writeFileSync(ruta, texto);
    console.log('  ShieldVault -> web/shieldvault.json');
  }
}
if (mal) process.exit(1);
