// Prueba de integracion del keeper del agente contra una cadena local de Hardhat con el Moolah real:
// el agente despliega la fabrica con el bytecode que lleva, crea la vault de un prestamo y llama a
// defend, como hara en BNB Smart Chain. Uso: node scripts/integracion-keeper.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, '..');
const PUERTO = 8547;
const RPC = `http://127.0.0.1:${PUERTO}`;
const art = (n) => JSON.parse(readFileSync(join(raiz, 'artifacts', `${n}.json`), 'utf8'));
const E18 = 10n ** 18n;

// en su propio grupo de procesos, para pararlo entero al terminar (npx deja vivo al hijo si no)
const nodo = spawn('npx', ['hardhat', 'node', '--port', String(PUERTO)], { cwd: raiz, detached: true, env: { ...process.env, HARDHAT_DISABLE_TELEMETRY_PROMPT: 'true' } });
let salida = '';
nodo.stdout.on('data', (d) => (salida += d));
const listo = new Promise((ok, mal) => {
  const t = setInterval(() => { if (salida.includes('Started HTTP')) { clearInterval(t); ok(); } }, 200);
  setTimeout(() => mal(new Error('el nodo de Hardhat no arranca')), 60000);
});

async function desplegar(firmante, nombre, args = [], libs = {}) {
  const a = art(nombre);
  let codigo = a.bytecode;
  for (const refs of Object.values(a.linkReferences || {})) for (const [lib, sitios] of Object.entries(refs)) for (const { start, length } of sitios) codigo = codigo.slice(0, 2 + start * 2) + libs[lib].slice(2).toLowerCase() + codigo.slice(2 + (start + length) * 2);
  const c = await new ethers.ContractFactory(a.abi, codigo, firmante).deploy(...args);
  await c.waitForDeployment();
  return c;
}

try {
  await listo;
  console.log('  nodo listo');
  const prov = new ethers.JsonRpcProvider(RPC, undefined, { staticNetwork: true });
  const [admin, prestamista, prestatario, dueno] = await Promise.all([0, 1, 2, 3].map((i) => prov.getSigner(i)));
  const usdt = await desplegar(admin, 'MockERC20', ['Tether USD', 'USDT', 18]);
  const nvdab = await desplegar(admin, 'MockERC20', ['NVIDIA bStock', 'NVDAB', 18]);
  const oraculo = await desplegar(admin, 'MockStockOracle');
  const irm = await desplegar(admin, 'MockIrm');
  await (await oraculo.setPrice(usdt.target, 10n ** 8n)).wait();
  await (await oraculo.setPrice(nvdab.target, 145n * 10n ** 8n)).wait();
  const lib = await desplegar(admin, 'PriceLib');
  const impl = await desplegar(admin, 'Moolah', [], { PriceLib: lib.target });
  const init = impl.interface.encodeFunctionData('initialize', [await admin.getAddress(), await admin.getAddress(), await admin.getAddress(), 15n * 10n ** 8n]);
  const proxy = await desplegar(admin, 'ERC1967Proxy', [impl.target, init]);
  const moolah = new ethers.Contract(proxy.target, art('Moolah').abi, admin);
  const LLTV = 625n * 10n ** 15n;
  await (await moolah.enableIrm(irm.target)).wait();
  await (await moolah.enableLltv(LLTV)).wait();
  const params = { loanToken: usdt.target, collateralToken: nvdab.target, oracle: oraculo.target, irm: irm.target, lltv: LLTV };
  await (await moolah.createMarket(params)).wait();
  const id = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'address', 'address', 'address', 'uint256'], [params.loanToken, params.collateralToken, params.oracle, params.irm, params.lltv]));
  await (await usdt.mint(await prestamista.getAddress(), 1_000_000n * E18)).wait();
  await (await usdt.connect(prestamista).approve(moolah.target, ethers.MaxUint256)).wait();
  await (await moolah.connect(prestamista).supply(params, 1_000_000n * E18, 0, await prestamista.getAddress(), '0x')).wait();
  await (await nvdab.mint(await prestatario.getAddress(), 1000n * E18)).wait();
  await (await nvdab.connect(prestatario).approve(moolah.target, ethers.MaxUint256)).wait();
  await (await moolah.connect(prestatario).supplyCollateral(params, 1000n * E18, await prestatario.getAddress(), '0x')).wait();
  await (await moolah.connect(prestatario).borrow(params, 85_000n * E18, 0, await prestatario.getAddress(), await prestatario.getAddress())).wait();
  console.log(`  cadena local: Moolah real en ${moolah.target}, mercado ${id.slice(0, 10)}…, deuda 85.000 USDT`);

  // el agente, con su propia copia de ethers y los contratos que lleva en agente/contratos
  const { Keeper } = await import('../../agente/src/keeper.mjs');
  const datos = mkdtempSync(join(tmpdir(), 'shield-keeper-'));
  const k = new Keeper({ rpc: RPC, datos, cadena: 31337n, moolah: moolah.target, usdt: usdt.target });
  const direccion = k.crear();
  assert.equal(k.crear(), direccion, 'crear dos veces no cambia la cartera');
  await (await admin.sendTransaction({ to: direccion, value: E18 })).wait();

  const f = await k.desplegarFabrica();
  assert.equal(f.nueva, true);
  assert.equal((await k.desplegarFabrica()).nueva, false, 'la fabrica no se despliega dos veces');
  console.log(`  fabrica desplegada por el keeper: ${f.fabrica} (${f.gas} de gas)`);

  const v = await k.vault({ mercado: id, prestatario: await prestatario.getAddress(), dueno: await dueno.getAddress() });
  assert.equal(v.nueva, true);
  const otra = await k.vault({ mercado: id, prestatario: await prestatario.getAddress(), dueno: await dueno.getAddress() });
  assert.equal(otra.vault, v.vault);
  assert.equal(otra.nueva, false);
  console.log(`  vault del prestamo: ${v.vault} (${v.gas} de gas)`);
  await assert.rejects(k.vault({ mercado: ethers.id('no existe'), prestatario: await prestatario.getAddress(), dueno: await dueno.getAddress() }), /UnknownMarket/);

  let e = await k.estadoVault(v.vault);
  assert.equal(e.prestatario, await prestatario.getAddress());
  assert.equal(e.dueno, await dueno.getAddress());
  assert.equal(e.saldo, 0n);
  assert.ok(e.deuda >= 85_000n * E18);
  assert.equal(await k.estadoVault(usdt.target), null, 'un token no es una vault');
  await assert.rejects(k.defend(v.vault), /NoFunds/);

  // llega el pago del agente (aqui, acunado) y el keeper defiende
  await (await usdt.mint(v.vault, 8_875n * E18)).wait();
  assert.equal(await k.esperarSaldo(v.vault, 8_875n * E18, 10000), 8_875n * E18);
  const d = await k.defend(v.vault);
  assert.equal(d.repagado, 8_875n * E18);
  assert.ok(d.deudaAntes - d.deudaDespues >= 8_875n * E18 - 2n);
  e = await k.estadoVault(v.vault);
  assert.equal(e.saldo, 0n);
  console.log(`  defend: ${ethers.formatUnits(d.repagado, 18)} USDT repagados, deuda ${ethers.formatUnits(d.deudaAntes, 18)} -> ${ethers.formatUnits(d.deudaDespues, 18)} (${d.gas} de gas)`);

  // la orden shield-agente, como en el VPS: cada una termina sola y con codigo 0
  const { execFile } = await import('node:child_process');
  const { writeFileSync } = await import('node:fs');
  const conf = mkdtempSync(join(tmpdir(), 'shield-cli-'));
  writeFileSync(join(conf, 'shield.env'), `BSC_RPC_URL=${RPC}\n`);
  writeFileSync(join(conf, 'agente.env'), 'NEAR_INTENTS_AGENT_API_KEY=clave-de-prueba\n');
  const datosCli = mkdtempSync(join(tmpdir(), 'shield-cli-datos-'));
  const cli = (args) => new Promise((ok) => execFile(process.execPath, [join(raiz, '..', 'agente', 'src', 'cli.mjs'), ...args], {
    env: { ...process.env, SHIELD_ENV: join(conf, 'shield.env'), SHIELD_AGENTE_ENV: join(conf, 'agente.env'), SHIELD_AGENTE_DATOS: datosCli, SHIELD_CADENA: '31337', SHIELD_MOOLAH: moolah.target },
    timeout: 60000,
  }, (e, stdout, stderr) => ok({ codigo: e ? (e.code ?? 1) : 0, salida: stdout + stderr })));
  let r = await cli(['keeper', 'crear']);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /Envia a esa direccion unos 0,003 BNB/);
  const dirCli = r.salida.match(/0x[0-9a-fA-F]{40}/)[0];
  await (await admin.sendTransaction({ to: dirCli, value: E18 })).wait();
  r = await cli(['fabrica']);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /Fabrica desplegada: 0x/);
  assert.ok(!/provider destroyed|ERROR/.test(r.salida), r.salida);
  r = await cli(['vault', '--mercado', id, '--prestatario', await prestatario.getAddress(), '--dueno', await dueno.getAddress()]);
  assert.equal(r.codigo, 0, r.salida);
  const vaultCli = r.salida.match(/Vault (?:creada|ya existia): (0x[0-9a-fA-F]{40})/)[1];
  assert.match(r.salida, /deuda \d/);
  await (await usdt.mint(vaultCli, 100n * E18)).wait();
  r = await cli(['defend', '--vault', vaultCli]);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /Defend: 100 [A-Z]* ?repagados en Lista/);
  r = await cli(['keeper']);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /Fabrica: 0x/);
  console.log('  orden shield-agente: keeper, fabrica, vault y defend terminan solas y bien');

  // verificacion del codigo (deploy/verificar.mjs) contra un Sourcify y un Etherscan de mentira que recompilan
  const { arrancarExploradores } = await import('./exploradores-falsos.mjs');
  const ex = await arrancarExploradores({ rpc: RPC });
  const verificar = (args, clave = 'clave-falsa') => new Promise((ok) => execFile(process.execPath, [join(raiz, '..', 'deploy', 'verificar.mjs'), ...args], {
    env: { ...process.env, SHIELD_ENV: join(conf, 'shield.env'), SHIELD_AGENTE_DATOS: datosCli, SHIELD_CADENA: '31337', SHIELD_SOURCIFY_URL: ex.sourcifyUrl, SHIELD_ETHERSCAN_URL: ex.etherscanUrl, SHIELD_VERIFICAR_ESPERA_MS: '20', ETHERSCAN_API_KEY: clave },
    timeout: 120000,
  }, (e, stdout, stderr) => ok({ codigo: e ? (e.code ?? 1) : 0, salida: stdout + stderr })));
  try {
    r = await verificar([]);
    assert.equal(r.codigo, 0, r.salida);
    assert.match(r.salida, /lleva exactamente el bytecode de esta version/);
    assert.match(r.salida, /verificada en Sourcify \(coincidencia exacta\)/);
    assert.match(r.salida, /verificada en BscScan/);
    assert.ok(!r.salida.includes('clave-falsa'), 'la clave no debe salir en pantalla');
    const env = ex.registro.find((x) => x.servicio === 'etherscan');
    assert.equal(env.chainid, '31337');
    r = await verificar([]);
    assert.equal(r.codigo, 0, r.salida);
    assert.match(r.salida, /ya estaba verificada en Sourcify/);
    r = await verificar([vaultCli]);
    assert.equal(r.codigo, 0, r.salida);
    assert.match(r.salida, /vault del prestatario/);
    assert.match(r.salida, /verificada en Sourcify \(coincidencia exacta\)/);
    assert.match(r.salida, /verificada en BscScan/);
    r = await verificar([vaultCli], '');
    assert.equal(r.codigo, 0, r.salida);
    assert.match(r.salida, /sin clave: me lo salto/);
    assert.match(r.salida, /Argumentos del constructor: [0-9a-f]{256}\n/);
    r = await verificar([vaultCli], 'otra-clave');
    assert.match(r.salida, /BscScan no la acepta: Invalid API Key/);
    r = await verificar([await prestatario.getAddress()]);
    assert.equal(r.codigo, 1, r.salida);
    assert.match(r.salida, /no tiene codigo/);
    console.log('  verificacion: Sourcify y BscScan recompilan la entrada y coincide con la fabrica y la vault');
  } finally {
    ex.cerrar();
  }

  // un keeper en otra cadena no hace nada
  const malo = new Keeper({ rpc: RPC, datos, cadena: 56n, moolah: moolah.target, usdt: usdt.target });
  await assert.rejects(malo.defend(v.vault), /cadena 31337, no de la 56/);
  k.cerrar();
  malo.cerrar();
  console.log('  integracion del keeper: todo bien');
} catch (e) {
  console.error('FALLO:', e);
  process.exitCode = 1;
} finally {
  try { process.kill(-nodo.pid, 'SIGTERM'); } catch { nodo.kill(); }
  setTimeout(() => process.exit(), 500);
}
