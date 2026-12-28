// Integration test of the visitors' desk (agente/src/mesa.mjs) against a local Hardhat chain with the real Moolah, at
// mainnet's own addresses, so that the eight markets have the very ids they have there. The agent deploys the desk,
// seals the vaults of the accounts to come and has them signed, opens an account for a visitor who buys, borrows and
// goes too far, saves the loan from its sealed vault, and closes the account of another who leaves; and then the whole
// way once with each of the other shares. NEAR Intents and the watcher are played: the first by the agent's own test
// double, the second by the same sums the browser does.
// Usage: node scripts/integracion-mesa.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUERTO = Number(process.env.PUERTO ?? 8549);
const RPC = `http://127.0.0.1:${PUERTO}`;
const art = (n) => JSON.parse(readFileSync(join(raiz, 'artifacts', `${n}.json`), 'utf8'));
const E18 = 10n ** 18n;
const $ = (x) => ethers.parseEther(String(x));
const USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', USDT = '0x55d398326f99059fF775485246999027B3197955';
const ORACULO = '0x526D09c604A17D98cb1f260a7774A239990dbDfb', IRM = '0xFe7dAe87Ebb11a7BEB9F534BB23267992d9cDe7c', ROUTERS = ['0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2', '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4'], MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';
/** What Lista lends against each share, in %, and a price near today's. */
const MUNDO = { TSLAB: [75, 391.84], NVDAB: [75, 142.04], GOOGLB: [70, 320.19], METAB: [70, 733.1], SPYB: [85, 742.12], QQQB: [75, 680.6], CRCLB: [60, 48.32], SPCXB: [50, 155.3] };

const nodo = spawn('npx', ['hardhat', 'node', '--port', String(PUERTO)], { cwd: raiz, detached: true, env: { ...process.env, HARDHAT_DISABLE_TELEMETRY_PROMPT: 'true' } });
let salida = '';
nodo.stdout.on('data', (d) => (salida += d));
const listo = new Promise((ok, mal) => {
  const t = setInterval(() => { if (salida.includes('Started HTTP')) { clearInterval(t); ok(); } }, 200);
  setTimeout(() => mal(new Error('the Hardhat node does not start')), 60000);
});

try {
  await listo;
  const prov = new ethers.JsonRpcProvider(RPC, undefined, { staticNetwork: true, cacheTimeout: -1 });
  const [admin, prestamista, dueno] = await Promise.all([0, 1, 2].map((i) => prov.getSigner(i)));
  const hecho = async (t) => (await t).wait();
  const desplegar = async (nombre, args = [], libs = {}) => {
    const a = art(nombre);
    let codigo = a.bytecode;
    for (const refs of Object.values(a.linkReferences || {})) for (const [lib, sitios] of Object.entries(refs)) for (const { start, length } of sitios) codigo = codigo.slice(0, 2 + start * 2) + libs[lib].slice(2).toLowerCase() + codigo.slice(2 + (start + length) * 2);
    const c = await new ethers.ContractFactory(a.abi, codigo, admin).deploy(...args);
    await c.waitForDeployment();
    return c;
  };
  /** The same contract at the address it has on mainnet. */
  const enSuSitio = async (sitio, nombre, args = []) => {
    const c = await desplegar(nombre, args);
    await prov.send('hardhat_setCode', [sitio, await prov.getCode(c.target)]);
    return new ethers.Contract(sitio, art(nombre).abi, admin);
  };
  const [{ ApiFalsa, Autenticador, registrar, firmarEnlace }, { Agente }, { Defensa }, { Keeper }, { ACCIONES_MESA, enEspera, leerCuentas }, { ORIGEN }, { deVisitante }] = await Promise.all(['test/falso.mjs', 'src/agente.mjs', 'src/defensa.mjs', 'src/keeper.mjs', 'src/mesa.mjs', 'src/config.mjs', 'src/enclave.mjs'].map((x) => import(`../../agente/${x}`)));
  const usdc = await enSuSitio(USDC, 'MockERC20', ['USD Coin', 'USDC', 18]);
  await enSuSitio(USDT, 'MockERC20', ['Tether USD', 'USDT', 18]);
  const oraculo = await enSuSitio(ORACULO, 'MockStockOracle');
  await enSuSitio(IRM, 'MockIrm');
  for (const r of ROUTERS) await enSuSitio(r, 'MockRouter', [ORACULO]);
  await enSuSitio(MULTICALL, 'MockMulticall3');
  for (const t of [USDC, USDT]) await hecho(oraculo.setPrice(t, 10n ** 8n));
  const lib = await desplegar('PriceLib'), impl = await desplegar('Moolah', [], { PriceLib: lib.target }), a0 = await admin.getAddress();
  const proxy = await desplegar('ERC1967Proxy', [impl.target, impl.interface.encodeFunctionData('initialize', [a0, a0, a0, 15n * 10n ** 8n])]);
  const moolah = new ethers.Contract(proxy.target, art('Moolah').abi, admin);
  await hecho(moolah.enableIrm(IRM));
  await hecho(usdc.mint(await prestamista.getAddress(), $(80_000)));
  await hecho(usdc.connect(prestamista).approve(moolah.target, ethers.MaxUint256));
  const acciones = {};
  for (const a of ACCIONES_MESA) {
    const [limite, usd] = MUNDO[a.simbolo], params = { loanToken: USDC, collateralToken: a.token, oracle: ORACULO, irm: IRM, lltv: BigInt(limite) * 10n ** 16n };
    const token = await enSuSitio(a.token, 'MockERC20', [`${a.nombre} bStock`, a.simbolo, 18]);
    await hecho(oraculo.setPrice(a.token, BigInt(Math.round(usd * 1e8))));
    if (!(await moolah.isLltvEnabled(params.lltv))) await hecho(moolah.enableLltv(params.lltv));
    await hecho(moolah.createMarket(params));
    await hecho(moolah.connect(prestamista).supply(params, $(10_000), 0, await prestamista.getAddress(), '0x'));
    assert.equal((await moolah.market(a.mercado))[0], 10_000n * E18, `the market of ${a.nombre} is the one with these five parameters, here and on mainnet`);
    acciones[a.simbolo] = { ...a, limite, params, contrato: token };
  }
  const tslab = acciones.TSLAB.contrato, deMercado = (id) => Object.values(acciones).find((a) => a.mercado === id);
  console.log(`  local chain: real Moolah, and Lista's eight markets with their own ids`);

  // the agent, with an owner who signs what arrives in the last link, and a NEAR whose payments land here
  const datos = mkdtempSync(join(tmpdir(), 'shield-mesa-')), web = mkdtempSync(join(tmpdir(), 'shield-mesa-web-'));
  const dicho = [], llave = new Autenticador(), falsa = new ApiFalsa({});
  falsa.saldoUsdc = 20n * E18;
  let pagadas = 0;
  const { createAgentApi } = await import('../../agente/node_modules/@near-intents-agent-api/sdk/dist/index.mjs');
  const api = createAgentApi({ apiKey: 'clave-de-prueba', baseUrl: 'http://localhost:9', fetch: async (...x) => {
    const r = await falsa.fetch(...x);
    for (; pagadas < falsa.retiradas.length; pagadas++) await hecho(usdc.mint(falsa.retiradas[pagadas].recipient, BigInt(falsa.retiradas[pagadas].amount_out ?? falsa.retiradas[pagadas].amount)));
    return r;
  } });
  const io = { decir: (t) => dicho.push(String(t)), preguntar: async () => { const e = [...dicho].reverse().find((l) => l.startsWith(`${ORIGEN}/dueno.html#`)); return e.endsWith('#registro') ? registrar(llave) : firmarEnlace(e, llave); } };
  const prestamo = async (c, a = acciones.TSLAB) => {
    const [, sh, col] = await moolah.position(a.mercado, c), m = await moolah.market(a.mercado), d = m[3] + 10n ** 6n;
    return { deuda: (sh * (m[2] + 1n) + d - 1n) / d, vale: (col * (await moolah.getPrice(a.params))) / 10n ** 36n };
  };
  const pct = (x, y) => Number((x * 1_000_000n) / y) / 1e4;
  const vigia = async (bin, args) => {
    const de = (k) => args[args.indexOf(k) + 1], a = deMercado(de('--mercado')), { deuda, vale } = await prestamo(de('--prestatario'), a), disparo = a.limite - Number(de('--disparo-puntos')), objetivo = a.limite - Number(de('--objetivo-puntos'));
    const repago = deuda - (vale * BigInt(Math.round(objetivo * 1e4))) / 1_000_000n, va = pct(deuda, vale) >= disparo;
    return { stdout: JSON.stringify({ bloque: 1, prestado: { token: USDC, simbolo: 'USDC' }, colateral: { simbolo: a.simbolo }, accion_abierta: true, deuda_raw: String(deuda), prestamo_minimo_raw: String($(15)), ltv_pct: pct(deuda, vale), ltv_previsto_pct: pct(deuda, vale), caida_pct: 0, disparo_pct: disparo, objetivo_pct: objetivo, lltv_pct: a.limite, decision: va ? 'defender' : 'esperar', repago: va ? ethers.formatEther(repago) : '0', repago_raw: va ? String(repago) : '0' }) };
  };
  const ag = new Agente({ api, io, datos, shield: '/no/existe', ejecutar: vigia, esperaMaxMs: 5000, tee: true });
  await ag.registrarDueno();
  await ag.crear({ destinos: ['0x' + 'ab'.repeat(20)], presupuesto: '20', maximo: '10', porHora: 6, monedas: ['usdc'] });
  const k = new Keeper({ rpc: RPC, datos, cadena: 31337n, moolah: moolah.target, usdt: USDT });
  await hecho(admin.sendTransaction({ to: k.crear(), value: E18 }));
  await k.desplegarFabrica();
  let mas = 0; // the chain's clock goes ahead of this one's
  const d = new Defensa({ agente: ag, keeper: k, datos, web, ahora: () => Date.now() + mas });
  d.ponerModo('real');

  const u = await d.mesa.desplegar({ dueno: await dueno.getAddress() });
  const mesa = new ethers.Contract(u.mesa, art('TrialDesk').abi, dueno);
  assert.deepEqual([await mesa.OWNER(), await mesa.host(), await mesa.shares()], [await dueno.getAddress(), k.direccion(), 8n]);
  for (const [i, a] of ACCIONES_MESA.entries()) assert.deepEqual([(await mesa.share(i))[0].amount, (await mesa.share(i))[1].collateralToken], [$(a.cantidad), a.token]);
  await hecho(usdc.mint(u.mesa, $(75)));
  assert.deepEqual(await d.mesa.abrirMesa({ vaults: 3, porHora: 30, porDia: 30, aLaVez: 2 }), { nuevas: 24, listas: 24 });
  await d.mesa.revisarSitio();
  const pedir = (m) => deVisitante({ datos, m, ahora: Date.now() + mas });
  assert.deepEqual(pedir({}).shares.map((a) => a.reason), ACCIONES_MESA.map(() => null));
  console.log(`  the desk: ${u.mesa} (${u.gas} gas), with 24 vaults sealed and signed at once`);

  // a visitor
  const ana = ethers.Wallet.createRandom().connect(prov);
  const { trial } = pedir({ to: ana.address, share: 'TSLAB' });
  assert.equal(await d.mesa.atender(), true);
  let v = pedir({ id: trial.id }).trial;
  assert.deepEqual([v.state, v.account, await usdc.balanceOf(v.account)], ['open', await mesa.accountAt(0, 0), 25n * E18]);
  assert.ok((await prov.getBalance(ana.address)) > 0n, 'with a little BNB for the gas');
  await prov.send('hardhat_setBalance', [ana.address, '0x2386f26fc10000']); // gas is dearer here
  const c = new ethers.Contract(v.account, art('TrialAccount').abi, ana);
  await hecho(c.buy($('24.95')));
  await hecho(c.borrow(await tslab.balanceOf(v.account), $('15.5')));
  const x = leerCuentas(datos).find((y) => y.prestatario === v.account);
  assert.equal(await prov.getCode(x.vault), '0x', 'its vault does not exist yet');
  assert.equal(pedir({ id: v.id, ask: 'defend' }).asked, true);
  assert.equal(await d.mesa.atender(), false, 'the loan is fine');
  await hecho(c.borrow(0, $('2.95')));
  const antes = await prestamo(v.account);
  assert.ok(pct(antes.deuda, antes.vale) > 73.9 && pct(antes.deuda, antes.vale) < 75);
  pedir({ id: v.id, ask: 'look' });
  assert.equal(await d.mesa.atender(), true, dicho.at(-1));
  v = pedir({ id: v.id }).trial;
  const despues = await prestamo(v.account);
  assert.deepEqual([v.rescue.state, v.rescue.vault], ['done', x.vault]);
  assert.ok(Math.abs(pct(despues.deuda, despues.vale) - 70) < 0.01, 'back to its target');
  assert.notEqual(await prov.getCode(x.vault), '0x');
  assert.equal(await usdc.balanceOf(x.vault), 0n);
  console.log(`  a visitor's loan, saved from its sealed vault: ${pct(antes.deuda, antes.vale).toFixed(2)} % -> ${pct(despues.deuda, despues.vale).toFixed(2)} %, ${v.rescue.repaid} USDC`);
  await hecho(c.finish());
  assert.deepEqual([await usdc.balanceOf(ana.address), await tslab.balanceOf(ana.address)], [0n, 0n]);

  // and one who buys, borrows and leaves
  const luis = ethers.Wallet.createRandom().connect(prov), t2 = pedir({ to: luis.address, share: 'TSLAB' }).trial;
  await d.mesa.atender();
  const v2 = pedir({ id: t2.id }).trial, c2 = new ethers.Contract(v2.account, art('TrialAccount').abi, luis);
  await prov.send('hardhat_setBalance', [luis.address, '0x2386f26fc10000']);
  await hecho(c2.buy($('24.95')));
  await hecho(c2.borrow(await tslab.balanceOf(v2.account), $('15.1')));
  mas = 36 * 60_000; // this chain's clock runs a little ahead: a second at least for each block
  await prov.send('evm_increaseTime', [36 * 60]);
  await prov.send('evm_mine', []);
  for (let i = 0; i < 2; i++) assert.equal(await d.mesa.atender(), true, dicho.at(-1)); // one account at a time
  assert.deepEqual([v, t2].map(({ id }) => { const y = pedir({ id }).trial; return [y.state, y.closedBy]; }), [['closed', 'visitor'], ['closed', 'shield']]);
  assert.equal(await c2.finished(), true);
  assert.ok((await usdc.balanceOf(u.mesa)) > $('75.9') && (await usdc.balanceOf(u.mesa)) < $('76.1'), 'its money, and what Shield paid');

  // each of the other shares, with what the page suggests: borrow, too far, a rescue, and everything back
  for (const a of Object.values(acciones).slice(1)) {
    const eva = ethers.Wallet.createRandom().connect(prov), t = pedir({ to: eva.address, share: a.simbolo }).trial;
    assert.ok(t, `${a.simbolo}: ${JSON.stringify(pedir({}).shares.map((y) => y.reason))}`);
    await d.mesa.atender();
    const y = pedir({ id: t.id }).trial, k3 = new ethers.Contract(y.account, art('TrialAccount').abi, eva);
    await prov.send('hardhat_setBalance', [eva.address, '0x2386f26fc10000']);
    await hecho(k3.buy($(a.cantidad) - 5n * 10n ** 16n));
    const { vale } = await (async () => ({ vale: ((await a.contrato.balanceOf(y.account)) * (await moolah.getPrice(a.params))) / 10n ** 36n }))();
    const de = (p) => (vale * BigInt(Math.round(p * 100))) / 10_000n, pide = de(a.limite * 0.83) > $('15.01') ? de(a.limite * 0.83) : $('15.01');
    await hecho(k3.borrow(await a.contrato.balanceOf(y.account), pide));
    assert.ok(pide < de(a.limite - 2.5), `${a.simbolo} starts under Shield's line`);
    pedir({ id: y.id, ask: 'defend' });
    assert.equal(await d.mesa.atender(), false);
    await hecho(k3.borrow(0, de(a.limite - 0.8) - pide));
    pedir({ id: y.id, ask: 'look' });
    assert.equal(await d.mesa.atender(), true, dicho.at(-1));
    const r = pedir({ id: y.id }).trial.rescue, p = await prestamo(y.account, a);
    assert.equal(r?.state, 'done', `${a.simbolo}: ${dicho.at(-1)}`);
    assert.ok(Math.abs(pct(p.deuda, p.vale) - (a.limite - 5)) < 0.01 && p.deuda > $('15.0025'), `${a.simbolo}: ${pct(p.deuda, p.vale)} %, ${ethers.formatEther(p.deuda)} USDC`);
    await hecho(k3.finish());
    mas += 40_000;
    await d.mesa.atender();
    assert.equal(pedir({ id: y.id }).trial.state, 'closed');
    console.log(`  ${a.nombre.padEnd(10)} ${a.cantidad} USDC: ${Number(ethers.formatEther(pide)).toFixed(2)} borrowed, taken to ${(a.limite - 0.8).toFixed(1)} %, saved with ${Number(r.repaid).toFixed(2)}`);
  }
  assert.deepEqual(ACCIONES_MESA.map((a) => enEspera(datos).filter((y) => y.accion === a.simbolo).length), [1, 2, 2, 2, 2, 2, 2, 2]);
  const queda = await usdc.balanceOf(u.mesa);
  assert.deepEqual((await d.mesa.vaciar()).map((y) => y.simbolo), ['USDC']);
  assert.equal(await usdc.balanceOf(await dueno.getAddress()), queda);
  console.log(`  closed when its time was up; the desk's ${ethers.formatEther(queda).slice(0, 7)} USDC are back with their owner`);

  // the explorers' check of both contracts, as deploy/verificar.sh does it
  const { arrancarExploradores } = await import('./exploradores-falsos.mjs');
  const ex = await arrancarExploradores({ rpc: RPC, creadas: { [u.mesa.toLowerCase()]: u.tx } });
  try {
    writeFileSync(join(datos, 'contratos.json'), JSON.stringify(k.contratos()));
    const r = await new Promise((ok) => {
      const p = spawn(process.execPath, [join(raiz, '..', 'deploy', 'verificar.mjs'), u.mesa], { env: { ...process.env, SHIELD_VERIFICAR_RPC: RPC, SHIELD_AGENTE_DATOS: datos, SHIELD_CADENA: '31337', SHIELD_SOURCIFY_URL: ex.sourcifyUrl, SHIELD_ETHERSCAN_URL: ex.etherscanUrl, SHIELD_VERIFICAR_ESPERA_MS: '50', ETHERSCAN_API_KEY: 'clave-falsa' } });
      let t = '';
      for (const s of [p.stdout, p.stderr]) s.on('data', (y) => (t += y));
      p.on('close', (codigo) => ok({ codigo, t }));
    });
    assert.equal(r.codigo, 0, r.t);
    assert.equal(r.t.match(/verified on BscScan/g).length, 2, r.t);
    console.log('  verification: the desk and the code of its accounts');
  } finally { ex.cerrar(); }
  k.cerrar();
  console.log("  visitors' desk integration: all good");
} catch (e) {
  console.error('FAILED:', e);
  process.exitCode = 1;
} finally {
  try { process.kill(-nodo.pid, 'SIGTERM'); } catch { nodo.kill(); }
  setTimeout(() => process.exit(), 500);
}
