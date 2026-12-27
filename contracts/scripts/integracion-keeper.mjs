// Integration test of the agent's keeper against a local Hardhat chain with the real Moolah: the
// agent deploys the factory with the bytecode it carries, seals a loan's invisible-vault address, and
// in the rescue deploys it and repays in one transaction, as it will on BNB Smart Chain. Then it
// verifies the code against fake Sourcify and Etherscan servers that recompile.
// Usage: node scripts/integracion-keeper.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, '..');
const PUERTO = Number(process.env.PUERTO ?? 8547);
const RPC = `http://127.0.0.1:${PUERTO}`;
const art = (n) => JSON.parse(readFileSync(join(raiz, 'artifacts', `${n}.json`), 'utf8'));
const E18 = 10n ** 18n;

// in its own process group, to stop all of it at the end (otherwise npx leaves the child alive)
const nodo = spawn('npx', ['hardhat', 'node', '--port', String(PUERTO)], { cwd: raiz, detached: true, env: { ...process.env, HARDHAT_DISABLE_TELEMETRY_PROMPT: 'true' } });
let salida = '';
nodo.stdout.on('data', (d) => (salida += d));
const listo = new Promise((ok, mal) => {
  const t = setInterval(() => { if (salida.includes('Started HTTP')) { clearInterval(t); ok(); } }, 200);
  setTimeout(() => mal(new Error('the Hardhat node does not start')), 60000);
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
  console.log('  node ready');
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
  console.log(`  local chain: real Moolah at ${moolah.target}, market ${id.slice(0, 10)}…, debt 85,000 USDT`);

  // the agent, with its own copy of ethers and the contracts it carries in agente/contratos
  const { Keeper } = await import('../../agente/src/keeper.mjs');
  const datos = mkdtempSync(join(tmpdir(), 'shield-keeper-'));
  const k = new Keeper({ rpc: RPC, datos, cadena: 31337n, moolah: moolah.target, usdt: usdt.target });
  const direccion = k.crear();
  assert.equal(k.crear(), direccion, 'creating twice does not change the wallet');
  await (await admin.sendTransaction({ to: direccion, value: E18 })).wait();

  // as on the server before v0.6: an old factory recorded without a version
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(datos, 'contratos.json'), JSON.stringify({ fabrica: usdt.target, fabrica_tx: '0x' + '00'.repeat(32), fabrica_bloque: 1, moolah: moolah.target }));
  await assert.rejects(async () => k.fabrica(), /older version/);
  const f = await k.desplegarFabrica();
  assert.equal(f.nueva, true);
  assert.equal(f.sustituye, usdt.target, 'the old one stays recorded');
  assert.equal(k.contratos().fabrica_version, 2);
  assert.deepEqual(k.contratos().anteriores.map((x) => x.fabrica), [usdt.target]);
  assert.equal((await k.desplegarFabrica()).nueva, false, 'the factory is not deployed twice');
  console.log(`  invisible-vault factory deployed by the keeper: ${f.fabrica} (${f.gas} gas)`);

  // protect: the sealed address is computed without touching the chain
  const { nuevoSello, sellar } = await import('../../agente/src/sello.mjs');
  const s = nuevoSello({ caida: 10, disparo: 5, objetivo: 10 });
  const prestamo = { mercado: id, prestatario: await prestatario.getAddress(), dueno: await dueno.getAddress(), sello: s.sello };
  const vault = await k.direccionSellada(prestamo);
  assert.equal(vault, await k.direccionSellada(prestamo));
  assert.notEqual(vault, await k.direccionSellada({ ...prestamo, sello: nuevoSello({ caida: 10, disparo: 5, objetivo: 10 }).sello }), 'otro sello, otra direccion');
  assert.equal(await prov.getCode(vault), '0x', 'it does not exist on-chain');
  assert.equal(sellar(s.nonce, s.texto), s.sello);
  await assert.rejects(k.crearYDefender(prestamo), /NoFunds/);
  assert.equal(await prov.getCode(vault), '0x', 'a rescue with no money leaves nothing deployed');
  console.log(`  the loan's invisible vault: ${vault} (no code on-chain)`);

  // the agent's payment reaches the sealed address (minted here) and the keeper rescues in one transaction
  await (await usdt.mint(vault, 8_875n * E18)).wait();
  assert.equal(await k.saldoEn(vault, usdt.target), 8_875n * E18);
  assert.equal(await k.esperarSaldoEn(vault, usdt.target, 8_875n * E18, 10000), 8_875n * E18);
  const d = await k.crearYDefender(prestamo);
  assert.equal(d.creada, true);
  assert.equal(d.vault, vault);
  assert.equal(d.repagado, 8_875n * E18);
  assert.ok(d.deudaAntes - d.deudaDespues >= 8_875n * E18 - 2n);
  let e = await k.estadoVault(vault);
  assert.equal(e.prestatario, await prestatario.getAddress());
  assert.equal(e.dueno, await dueno.getAddress());
  assert.equal(e.saldo, 0n);
  // the rescue transaction reveals the seal: with it, anyone can recompute the address
  const rc = await prov.getTransactionReceipt(d.tx);
  const iFab = new ethers.Interface(JSON.parse(readFileSync(join(raiz, '..', 'agente', 'contratos', 'ShieldVaultFactory.json'), 'utf8')).abi);
  const ev = rc.logs.map((l) => { try { return iFab.parseLog(l); } catch { return null; } }).find((x) => x?.name === 'VaultCreated');
  assert.equal(ev.args.seal, s.sello);
  console.log(`  rescue: vault deployed and ${ethers.formatUnits(d.repagado, 18)} USDT repaid in one transaction, debt ${ethers.formatUnits(d.deudaAntes, 18)} -> ${ethers.formatUnits(d.deudaDespues, 18)} (${d.gas} gas)`);
  // the second time it only repays
  await (await usdt.mint(vault, 100n * E18)).wait();
  const d2 = await k.crearYDefender({ ...prestamo, maximo: 40n * E18 });
  assert.equal(d2.creada, false);
  assert.equal(d2.repagado, 40n * E18);
  assert.equal(await k.estadoVault(usdt.target), null, 'a token is not a vault');
  await assert.rejects(k.vault({ ...prestamo, mercado: ethers.id('does not exist') }), /UnknownMarket/);
  const vk = await k.vault(prestamo);
  assert.deepEqual([vk.vault, vk.nueva], [vault, false]);
  // and the keeper can still call defend on a vault that already exists
  const d3 = await k.defend(vault);
  assert.equal(d3.repagado, 60n * E18);
  console.log(`  second rescue (${d2.gas} gas) and direct defend (${d3.gas} gas)`);
  assert.equal(d.ruta, 'public', 'without a private RPC it goes through the public mempool');

  // a new keeper that has never touched the owner's wallets: it takes over only once it has gas
  const viejo = k.direccion();
  const nuevo = k.prepararNuevo();
  assert.equal(k.prepararNuevo(), nuevo, 'preparing twice gives the same next keeper');
  assert.notEqual(nuevo, viejo);
  const coste = await k.costeRescate();
  assert.ok(coste > 0n);
  assert.equal((await k.promover()).esperando, true, 'without gas it does not take over');
  assert.equal(k.direccion(), viejo);
  await (await admin.sendTransaction({ to: nuevo, value: coste * 2n })).wait();
  assert.equal((await k.promover()).esperando, true, 'gas for two rescues is not enough');
  await (await admin.sendTransaction({ to: nuevo, value: coste * 2n })).wait();
  const p = await k.promover();
  assert.deepEqual([p.anterior, p.nueva], [viejo, nuevo]);
  assert.equal(k.direccion(), nuevo);
  assert.equal(k.siguiente(), null);
  assert.deepEqual(k.anteriores().map((x) => x.address), [viejo]);
  // the same Keeper object, as in the running service, now signs with the new wallet on the same vault
  await (await usdt.mint(vault, 10n * E18)).wait();
  const d4 = await k.defend(vault);
  assert.equal((await prov.getTransaction(d4.tx)).from, nuevo);
  assert.equal(d4.repagado, 10n * E18);
  // the old keeper's BNB goes back to the owner, never to the new keeper
  await assert.rejects(k.vaciarAnteriores(nuevo), /link the two/);
  await assert.rejects(k.vaciarAnteriores(viejo), /replaced keeper/);
  // read through the keeper's provider: it has no response cache
  const antes = await k.saldo(await dueno.getAddress());
  const v = await k.vaciarAnteriores(await dueno.getAddress());
  assert.equal(v.length, 1);
  assert.equal(v[0].desde, viejo);
  assert.equal(await k.saldo(await dueno.getAddress()) - antes, v[0].valor);
  assert.equal(await k.saldo(viejo), 0n, 'nothing is left in the old keeper');
  assert.deepEqual(await k.vaciarAnteriores(await dueno.getAddress()), [], 'nothing left to move');
  // the day Shield is switched off, the current keeper is emptied too; here it goes on right after
  const deVuelta = await k.saldo(nuevo);
  const u = await k.vaciarAnteriores(await dueno.getAddress(), { todos: true });
  assert.deepEqual([u.length, u[0].desde, await k.saldo(nuevo)], [1, nuevo, 0n]);
  assert.ok(u[0].valor < deVuelta);
  await (await admin.sendTransaction({ to: nuevo, value: E18 })).wait();
  console.log(`  new keeper: takes over once it has gas (${ethers.formatEther(coste)} BNB a rescue), defends the same vault, the old one emptied to the owner`);

  // private submission: the signed transaction goes to the private RPC first
  const { createServer } = await import('node:http');
  const kPriv = new Keeper({ rpc: RPC, envio: RPC, datos, cadena: 31337n, moolah: moolah.target, usdt: usdt.target });
  await (await usdt.mint(vault, 5n * E18)).wait();
  const p1 = await kPriv.defend(vault);
  assert.deepEqual([p1.ruta, p1.repagado], ['private', 5n * E18]);
  // an unreachable private RPC: the same transaction goes public at once
  const kCaida = new Keeper({ rpc: RPC, envio: 'http://127.0.0.1:9', datos, cadena: 31337n, moolah: moolah.target, usdt: usdt.target });
  await (await usdt.mint(vault, 6n * E18)).wait();
  const p2 = await kCaida.defend(vault);
  assert.deepEqual([p2.ruta, p2.repagado], ['public', 6n * E18]);
  // a private RPC that accepts it but never gets it into a block: after the wait, the same signed
  // transaction goes public (one hash, so it cannot run twice)
  const tragados = [];
  const pedidos = [];
  const sumidero = createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (c) => (cuerpo += c));
    req.on('end', () => {
      const { id: n, method, params: q } = JSON.parse(cuerpo);
      const responder = (x) => res.end(JSON.stringify({ jsonrpc: '2.0', id: n, ...x }));
      res.setHeader('content-type', 'application/json');
      if (method === 'eth_chainId') return responder({ result: '0x7a69' });
      if (method === 'eth_sendRawTransaction') {
        tragados.push(q[0]);
        return responder({ result: ethers.keccak256(q[0]) });
      }
      // a send-only private RPC: it cannot simulate or estimate the rescue, and says so
      pedidos.push(method);
      responder({ error: { code: -32601, message: `the method ${method} does not exist/is not available` } });
    });
  });
  await new Promise((r) => sumidero.listen(0, '127.0.0.1', r));
  const kLenta = new Keeper({ rpc: RPC, envio: `http://127.0.0.1:${sumidero.address().port}`, esperaPrivadaMs: 1500, datos, cadena: 31337n, moolah: moolah.target, usdt: usdt.target });
  await (await usdt.mint(vault, 7n * E18)).wait();
  const p3 = await kLenta.defend(vault);
  assert.deepEqual([p3.ruta, p3.repagado, tragados.length], ['public', 7n * E18, 1]);
  assert.equal(ethers.keccak256(tragados[0]), p3.tx, 'the public one is the very transaction the private RPC got');
  assert.ok(pedidos.includes('eth_call') && pedidos.includes('eth_estimateGas'), 'it is asked to simulate and estimate before the shared RPC sees anything');
  // nothing to repay any more: it fails before sending anything
  await assert.rejects(kLenta.defend(vault), /defend cannot be done now/);
  // a whole rescue through a private RPC that only sends. With no money it would fail: the shared RPC
  // says so before it goes public, and neither the transaction nor its seal reach the chain
  const s3 = nuevoSello({ caida: 10, disparo: 5, objetivo: 10 });
  const vault3 = await kLenta.direccionSellada({ ...prestamo, sello: s3.sello });
  const nonce = await prov.getTransactionCount(nuevo);
  await assert.rejects(kLenta.crearYDefender({ ...prestamo, sello: s3.sello }), /it would fail now: NoFunds/);
  assert.equal(await prov.getTransactionCount(nuevo), nonce, 'a failing rescue never reaches the chain');
  // with money, it deploys the vault and repays
  await (await usdt.mint(vault3, 50n * E18)).wait();
  const p4 = await kLenta.crearYDefender({ ...prestamo, sello: s3.sello });
  assert.deepEqual([p4.creada, p4.vault, p4.repagado, p4.simulada, p4.ruta], [true, vault3, 50n * E18, false, 'public']);
  sumidero.close();
  for (const x of [kPriv, kCaida, kLenta]) x.cerrar();
  console.log('  private submission: private route, unreachable private RPC (public at once), a private RPC that never includes it (the same transaction goes public), and one that only sends (the rescue still works)');

  // the shield-agente command, as on the server: each one ends on its own with exit code 0
  const { execFile } = await import('node:child_process');
  const conf = mkdtempSync(join(tmpdir(), 'shield-cli-'));
  writeFileSync(join(conf, 'shield.env'), `BSC_RPC_URL=${RPC}\nBSC_SEND_RPC_URL=public\n`);
  writeFileSync(join(conf, 'agente.env'), 'NEAR_INTENTS_AGENT_API_KEY=clave-de-prueba\n');
  const datosCli = mkdtempSync(join(tmpdir(), 'shield-cli-datos-'));
  const cli = (args) => new Promise((ok) => execFile(process.execPath, [join(raiz, '..', 'agente', 'src', 'cli.mjs'), ...args], {
    env: { ...process.env, SHIELD_ENV: join(conf, 'shield.env'), SHIELD_AGENTE_ENV: join(conf, 'agente.env'), SHIELD_AGENTE_DATOS: datosCli, SHIELD_CADENA: '31337', SHIELD_MOOLAH: moolah.target },
    timeout: 60000,
  }, (e, stdout, stderr) => ok({ codigo: e ? (e.code ?? 1) : 0, salida: stdout + stderr })));
  let r = await cli(['keeper', 'create']);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /Fund it from another network/);
  const dirCli = r.salida.match(/0x[0-9a-fA-F]{40}/)[0];
  await (await admin.sendTransaction({ to: dirCli, value: E18 })).wait();
  r = await cli(['factory']);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /Invisible-vault factory deployed: 0x/);
  assert.ok(!/provider destroyed|ERROR/.test(r.salida), r.salida);
  // a protected loan (what «protect» leaves after the owner signs) and its vault deployed by hand
  const s2 = nuevoSello({ caida: 10, disparo: 5, objetivo: 10 });
  const kCli = new Keeper({ rpc: RPC, datos: datosCli, cadena: 31337n, moolah: moolah.target });
  const vaultCli = await kCli.direccionSellada({ ...prestamo, sello: s2.sello });
  writeFileSync(join(datosCli, 'prestamos.json'), JSON.stringify([{ ...prestamo, sello: s2.sello, nonce: s2.nonce, estrategia: s2.texto, vault: vaultCli, fabrica: kCli.contratos().fabrica, estado: 'armado', simbolo: 'NVDAB/USDT', caida: 10, disparo: 5, objetivo: 10, moneda: 'usdt' }]));
  kCli.cerrar();
  r = await cli(['seal', '--market', id, '--borrower', prestamo.prestatario]);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, new RegExp(`invisible: do not share this[\\s\\S]*seal ${s2.sello}`));
  r = await cli(['vault', '--market', id, '--borrower', prestamo.prestatario]);
  assert.equal(r.codigo, 0, r.salida);
  assert.equal(r.salida.match(/(?:Vault deployed|The vault already existed): (0x[0-9a-fA-F]{40})/)[1], vaultCli);
  assert.match(r.salida, /debt \d/);
  // the Spanish names still work
  r = await cli(['sello', '--mercado', id, '--prestatario', prestamo.prestatario]);
  assert.match(r.salida, /already deployed: its seal is public/);
  await (await usdt.mint(vaultCli, 100n * E18)).wait();
  r = await cli(['defend', '--vault', vaultCli]);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /Defend: 100 [A-Z]* ?repaid on Lista/);
  r = await cli(['keeper']);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /Factory: 0x/);
  // a new keeper from the terminal: prepared, funded (here by hand), it takes over, the old one is emptied
  r = await cli(['keeper', 'new']);
  assert.equal(r.codigo, 0, r.salida);
  const sigCli = r.salida.match(/Next keeper: (0x[0-9a-fA-F]{40})/)[1];
  r = await cli(['keeper']);
  assert.match(r.salida, new RegExp(`Next keeper: ${sigCli} · 0.0 BNB, it takes over at`));
  await (await admin.sendTransaction({ to: sigCli, value: E18 / 100n })).wait();
  r = await cli(['keeper']);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, new RegExp(`The new keeper ${sigCli} has gas: it is the keeper now`));
  assert.match(r.salida, new RegExp(`Keeper: ${sigCli} · 0.01 BNB · enough for about \\d+ rescues`));
  assert.match(r.salida, new RegExp(`Replaced keeper: ${dirCli} · 0.9`));
  r = await cli(['keeper', 'retire', '--to', sigCli]);
  assert.notEqual(r.codigo, 0);
  assert.match(r.salida, /link the two/);
  r = await cli(['keeper', 'retire', '--to', await dueno.getAddress()]);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, new RegExp(`0.9\\d+ BNB from ${dirCli} to ${await dueno.getAddress()} · https://bscscan.com/tx/0x`));
  console.log('  shield-agente commands: keeper (new, retire), factory, seal, vault and defend finish on their own');

  // code verification (deploy/verificar.mjs) against fake Sourcify and Etherscan servers that recompile
  const { arrancarExploradores } = await import('./exploradores-falsos.mjs');
  const ex = await arrancarExploradores({ rpc: RPC });
  const verificar = (args, clave = 'clave-falsa') => new Promise((ok) => execFile(process.execPath, [join(raiz, '..', 'deploy', 'verificar.mjs'), ...args], {
    env: { ...process.env, SHIELD_ENV: join(conf, 'shield.env'), SHIELD_AGENTE_DATOS: datosCli, SHIELD_CADENA: '31337', SHIELD_SOURCIFY_URL: ex.sourcifyUrl, SHIELD_ETHERSCAN_URL: ex.etherscanUrl, SHIELD_VERIFICAR_ESPERA_MS: '20', ETHERSCAN_API_KEY: clave },
    timeout: 120000,
  }, (e, stdout, stderr) => ok({ codigo: e ? (e.code ?? 1) : 0, salida: stdout + stderr })));
  try {
    r = await verificar([]);
    assert.equal(r.codigo, 0, r.salida);
    assert.match(r.salida, /carries exactly this version's bytecode/);
    assert.match(r.salida, /verified on Sourcify \(exact match\)/);
    assert.match(r.salida, /verified on BscScan/);
    assert.ok(!r.salida.includes('clave-falsa'), 'the key must not be printed');
    const env = ex.registro.find((x) => x.servicio === 'etherscan');
    assert.equal(env.chainid, '31337');
    r = await verificar([]);
    assert.equal(r.codigo, 0, r.salida);
    assert.match(r.salida, /already verified on Sourcify/);
    r = await verificar([vault]);
    assert.equal(r.codigo, 0, r.salida);
    assert.match(r.salida, /vault of borrower/);
    assert.match(r.salida, /verified on Sourcify \(exact match\)/);
    assert.match(r.salida, /verified on BscScan/);
    r = await verificar([vaultCli], '');
    assert.equal(r.codigo, 0, r.salida);
    assert.match(r.salida, /no key: skipping it/);
    assert.match(r.salida, /Constructor arguments: [0-9a-f]{256}\n/);
    r = await verificar([vaultCli], 'otra-clave');
    assert.match(r.salida, /BscScan does not accept it: Invalid API Key/);
    r = await verificar([await prestatario.getAddress()]);
    assert.equal(r.codigo, 1, r.salida);
    assert.match(r.salida, /has no code/);
    console.log('  verification: Sourcify and BscScan recompile the input and it matches the factory and the vault');
  } finally {
    ex.cerrar();
  }

  // a keeper on another chain does nothing
  const malo = new Keeper({ rpc: RPC, datos, cadena: 56n, moolah: moolah.target, usdt: usdt.target });
  await assert.rejects(malo.defend(vault), /chain 31337, not chain 56/);
  k.cerrar();
  malo.cerrar();
  console.log('  keeper integration: all good');
} catch (e) {
  console.error('FAILED:', e);
  process.exitCode = 1;
} finally {
  try { process.kill(-nodo.pid, 'SIGTERM'); } catch { nodo.kill(); }
  setTimeout(() => process.exit(), 500);
}
