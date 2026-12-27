// TrialDesk and TrialAccount against Lista's real Moolah: what a visitor can do with the desk's money, and that
// none of it can leave.
const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('chai');
const { ethers, network } = require('hardhat');

const E18 = (x) => ethers.parseUnits(String(x), 18);
const USD8 = (x) => ethers.parseUnits(String(x), 8);
const MAX = ethers.MaxUint256;
const LLTV = 75n * 10n ** 16n, LLTV_CIRCLE = 60n * 10n ** 16n;
const MEDIA_HORA = 30 * 60;
const coder = ethers.AbiCoder.defaultAbiCoder();
const artefacto = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'artifacts', n + '.json'), 'utf8'));

async function desplegar(nombre, args = [], librerias = {}, firmante) {
  const a = artefacto(nombre);
  let codigo = a.bytecode;
  for (const refs of Object.values(a.linkReferences || {})) for (const [lib, sitios] of Object.entries(refs)) for (const { start, length } of sitios) codigo = codigo.slice(0, 2 + start * 2) + librerias[lib].slice(2).toLowerCase() + codigo.slice(2 + (start + length) * 2);
  const c = await new ethers.ContractFactory(a.abi, codigo, firmante).deploy(...args);
  await c.waitForDeployment();
  return c;
}
const interfaces = ['TrialDesk', 'TrialAccount', 'ShieldVault', 'MockERC20'].map((n) => new ethers.Interface(artefacto(n).abi));
async function falla(promesa, esperado) {
  let error;
  try { const tx = await promesa; if (tx && tx.wait) await tx.wait(); } catch (e) { error = e; }
  expect(error, `a failure was expected: ${esperado}`).to.exist;
  const datos = [error.data, error.info?.error?.data, error.error?.data].find((d) => typeof d === 'string' && d.length >= 10);
  let texto = [error.reason, error.shortMessage, error.message].filter(Boolean).join(' | ');
  if (datos) for (const i of interfaces) try { texto += ' | ' + i.parseError(datos).name; } catch {}
  expect(texto).to.include(esperado);
}
const pasan = async (s) => { await network.provider.send('evm_increaseTime', [s]); await network.provider.send('evm_mine'); };

async function entorno() {
  const [admin, prestamista, dueno, anfitrion, visitante, extrano, liquidador, vacio] = await ethers.getSigners();
  const usdc = await desplegar('MockERC20', ['USD Coin', 'USDC', 18], {}, admin);
  const usdt = await desplegar('MockERC20', ['Tether USD', 'USDT', 18], {}, admin);
  const tslab = await desplegar('MockERC20', ['Tesla bStock', 'TSLAB', 18], {}, admin);
  const crclb = await desplegar('MockERC20', ['Circle bStock', 'CRCLB', 18], {}, admin);
  const oraculo = await desplegar('MockStockOracle', [], {}, admin);
  const irm = await desplegar('MockIrm', [], {}, admin);
  for (const [t, p] of [[usdc, 1], [usdt, 1], [tslab, 400], [crclb, 50]]) await oraculo.setPrice(t.target, USD8(p));
  const priceLib = await desplegar('PriceLib', [], {}, admin);
  const impl = await desplegar('Moolah', [], { PriceLib: priceLib.target }, admin);
  const proxy = await desplegar('ERC1967Proxy', [impl.target, impl.interface.encodeFunctionData('initialize', [admin.address, admin.address, admin.address, USD8(15)])], {}, admin);
  const moolah = new ethers.Contract(proxy.target, artefacto('Moolah').abi, admin);
  await moolah.enableIrm(irm.target);
  await usdc.mint(prestamista.address, E18(20_000));
  await usdc.connect(prestamista).approve(moolah.target, MAX);
  const mercado = async (accion, lltv) => {
    await moolah.enableLltv(lltv);
    const params = { loanToken: usdc.target, collateralToken: accion.target, oracle: oraculo.target, irm: irm.target, lltv };
    await moolah.createMarket(params);
    await moolah.connect(prestamista).supply(params, E18(10_000), 0, prestamista.address, '0x');
    return [params, ethers.keccak256(coder.encode(['address', 'address', 'address', 'address', 'uint256'], Object.values(params)))];
  };
  const [params, id] = await mercado(tslab, LLTV), [, idCircle] = await mercado(crclb, LLTV_CIRCLE);
  // each share is bought on its own exchange
  const casa = await desplegar('MockRouter', [oraculo.target], {}, admin), otraCasa = await desplegar('MockRouter', [oraculo.target], {}, admin);
  const camino = (...x) => ethers.solidityPacked(x.map((y) => (typeof y === 'number' ? 'uint24' : 'address')), x);
  const ida = camino(usdc.target, 100, usdt.target, 500, tslab.target), vuelta = camino(tslab.target, 500, usdt.target, 100, usdc.target);
  const tesla = { marketId: id, amount: E18(25), router: casa.target, buyPath: ida, sellPath: vuelta };
  const circle = { marketId: idCircle, amount: E18(30), router: otraCasa.target, buyPath: camino(usdc.target, 100, usdt.target, 2500, crclb.target), sellPath: camino(crclb.target, 2500, usdt.target, 100, usdc.target) };
  const mesa = (await desplegar('TrialDesk', [moolah.target, usdc.target, dueno.address, anfitrion.address, [tesla, circle]], {}, admin)).connect(anfitrion);
  await usdc.mint(mesa.target, E18(100));
  const fabrica = await desplegar('ShieldVaultFactory', [moolah.target], {}, admin);
  const cuenta = (n, quien = visitante, cual = 0) => mesa.accountAt(cual, n).then((d) => new ethers.Contract(d, artefacto('TrialAccount').abi, quien));
  const abrir = async (quien = visitante, valor = 0n, cual = 0) => { const n = await mesa.opened(cual); await (await mesa.open(quien.address, cual, { value: valor })).wait(); return cuenta(n, quien, cual); };
  const prestamo = async (c, mio = id) => {
    const [, sh, col] = await moolah.position(mio, c.target), m = await moolah.market(mio), d = m[3] + 10n ** 6n;
    return { deuda: (sh * (m[2] + 1n) + d - 1n) / d, acciones: col };
  };
  return { admin, prestamista, dueno, anfitrion, visitante, extrano, liquidador, vacio, usdc, usdt, tslab, crclb, oraculo, irm, moolah, params, id, idCircle, casa, otraCasa, ida, vuelta, tesla, circle, mesa, fabrica, cuenta, abrir, prestamo };
}

describe('TrialDesk: real money to try Shield, that never leaves', function () {
  let foto;
  beforeEach(async () => { foto = await network.provider.send('evm_snapshot'); });
  afterEach(async () => { await network.provider.send('evm_revert', [foto]); });

  it('each account is known by its number before it exists, and only the host opens them', async () => {
    const e = await entorno();
    const dir = await e.mesa.accountAt(0, 0), sig = await e.mesa.accountAt(0, 1);
    expect(await ethers.provider.getCode(dir)).to.equal('0x');
    await falla(e.mesa.connect(e.extrano).open(e.extrano.address, 0), 'OnlyHost');
    await falla(e.mesa.connect(e.dueno).open(e.dueno.address, 0), 'OnlyHost');
    const antes = await ethers.provider.getBalance(e.visitante.address);
    const c = await e.abrir(e.visitante, 10n ** 14n);
    expect(c.target).to.equal(dir);
    expect(await ethers.provider.getBalance(e.visitante.address)).to.equal(antes + 10n ** 14n);
    expect([await c.visitor(), await c.finished(), await e.usdc.balanceOf(dir), await e.mesa.opened(0)]).to.deep.equal([e.visitante.address, false, E18(25), 1n]);
    expect(Number(await c.deadline()) - (await ethers.provider.getBlock('latest')).timestamp).to.equal(MEDIA_HORA);
    expect((await e.abrir(e.extrano)).target).to.equal(sig);
    for (let i = 0; i < 2; i++) await e.abrir();
    await falla(e.mesa.open(e.visitante.address, 0), 'ERC20InsufficientBalance'); // the desk is out of money
    // nobody starts one again, nor the code behind them all
    await falla(c.connect(e.anfitrion).start(e.extrano.address, 9_999_999_999, 0), 'OnlyDesk');
    await falla(new ethers.Contract(await e.mesa.ACCOUNT(), artefacto('TrialAccount').abi, e.visitante).buy(1n), 'OnlyVisitor');
  });

  it('a visitor buys, borrows, goes too far, Shield saves the loan from a sealed vault, and everything comes back', async () => {
    const e = await entorno();
    // the vault of account number 0, sealed before anybody has come
    const sello = ethers.hexlify(ethers.randomBytes(32));
    const vault = await e.fabrica.vaultAddress(e.id, await e.mesa.accountAt(0, 0), e.dueno.address, sello);
    const c = await e.abrir();
    await (await c.buy(E18('24.9'))).wait();
    const tiene = await e.tslab.balanceOf(c.target);
    expect(tiene).to.equal((E18('24.9') / 400n) * 9995n / 10_000n);
    expect(await e.casa.lastPath()).to.equal(e.ida);
    await (await c.borrow(tiene, E18('15.1'))).wait();
    expect(await e.prestamo(c)).to.deep.equal({ deuda: E18('15.1'), acciones: tiene });
    await falla(c.borrow(0, E18(10)), 'insufficient collateral');
    await (await c.borrow(0, E18('3.4'))).wait(); // 18.5 against 24.88: 74.3 % of a limit of 75 %
    // Shield pays the sealed address, and one transaction deploys it and repays
    await e.usdc.mint(vault, E18('1.1'));
    await (await e.fabrica.connect(e.extrano).createAndDefend(e.id, c.target, e.dueno.address, sello, MAX)).wait();
    expect((await e.prestamo(c)).deuda).to.equal(E18('17.4'));
    // and the end: what Shield paid is now the desk's
    const r = await (await c.finish()).wait();
    expect(await e.casa.lastPath()).to.equal(e.vuelta);
    expect(await e.prestamo(c)).to.deep.equal({ deuda: 0n, acciones: 0n });
    const queda = await e.usdc.balanceOf(e.mesa.target);
    expect(queda > E18('101.07') && queda < E18('101.1'), `${queda}`).to.equal(true);
    expect([await e.usdc.balanceOf(c.target), await e.tslab.balanceOf(c.target), await c.finished()]).to.deep.equal([0n, 0n, true]);
    const ev = r.logs.filter((l) => l.address === e.mesa.target).map((l) => e.mesa.interface.parseLog(l))[0];
    expect([ev.name, ev.args.account, ev.args.returned]).to.deep.equal(['Finished', c.target, queda - E18(75)]);
    for (const f of [c.buy(1n), c.borrow(0, 1n), c.payBack(1n), c.takeOut(1n), c.sell(1n), c.finish()]) await falla(f, 'Over');
    console.log(`      gas to finish: ${r.gasUsed}`);
  });

  it('only the visitor drives, and only while the time lasts; afterwards anyone closes it', async () => {
    const e = await entorno();
    const c = await e.abrir();
    for (const quien of [e.extrano, e.anfitrion, e.dueno]) for (const f of [['buy', 1n], ['borrow', 0n, 1n], ['payBack', 1n], ['takeOut', 1n], ['sell', 1n]]) await falla(c.connect(quien)[f[0]](...f.slice(1)), 'OnlyVisitor');
    await falla(c.connect(e.extrano).finish(), 'TooSoon');
    await falla(c.sellAll(), 'OnlySelf');
    await (await c.buy(E18(24))).wait();
    await (await c.borrow(await e.tslab.balanceOf(c.target), E18(16))).wait();
    await pasan(MEDIA_HORA + 1);
    await falla(c.payBack(MAX), 'Over');
    await (await c.connect(e.extrano).finish()).wait();
    expect((await e.usdc.balanceOf(e.mesa.target)) > E18('99.9')).to.equal(true);
    expect(await e.usdc.balanceOf(e.extrano.address)).to.equal(0n);
    // the host can close one before its time
    const otra = await e.abrir();
    await (await otra.connect(e.anfitrion).finish()).wait();
    expect(await otra.finished()).to.equal(true);
  });

  it('it pays back, takes the shares out and sells them by hand too', async () => {
    const e = await entorno();
    const c = await e.abrir();
    await (await c.buy(E18(24))).wait();
    const n = await e.tslab.balanceOf(c.target);
    await (await c.borrow(n, E18(17))).wait();
    await falla(c.buy(E18(5)), 'PayBackFirst');
    await falla(c.takeOut(n), 'insufficient collateral');
    await (await c.payBack(E18('1.5'))).wait();
    expect((await e.prestamo(c)).deuda).to.equal(E18('15.5'));
    await falla(c.payBack(E18(5)), 'remain borrow too low');
    await (await c.payBack(MAX)).wait();
    await (await c.takeOut(MAX)).wait();
    expect(await e.prestamo(c)).to.deep.equal({ deuda: 0n, acciones: 0n });
    await falla(c.sell(n + 1n), 'NotThatMuch');
    await (await c.sell(n / 2n)).wait();
    await (await c.sell(MAX)).wait();
    expect(await e.tslab.balanceOf(c.target)).to.equal(0n);
    await (await c.finish()).wait();
    expect((await e.usdc.balanceOf(e.mesa.target)) > E18('99.9')).to.equal(true);
  });

  it("no swap loses more than 5 % against Lista's price, and there are four at most", async () => {
    const e = await entorno();
    const c = await e.abrir();
    await e.casa.setSkew(600); // somebody has pushed the exchange's price 6 %
    await falla(c.buy(E18(10)), 'Too little received');
    await e.casa.setSkew(400);
    await (await c.buy(E18(10))).wait();
    await falla(c.buy(E18(15)), 'NotThatMuch'); // five cents stay for the interest
    await (await c.sell(MAX)).wait();
    await (await c.buy(E18(10))).wait();
    await (await c.sell(MAX)).wait();
    await falla(c.buy(E18(10)), 'NoMoreSwaps');
    await falla(c.sell(0n), 'NotThatMuch');
    await (await c.finish()).wait();
    expect((await e.usdc.balanceOf(e.mesa.target)) > E18('98.2')).to.equal(true);
  });

  it('a visitor chooses the share, and each one has its own accounts, market, exchange and amount', async () => {
    const e = await entorno();
    expect(await e.mesa.shares()).to.equal(2n);
    const [s, p] = await e.mesa.share(1);
    expect([s.marketId, s.amount, s.router, p.collateralToken, p.loanToken, p.lltv]).to.deep.equal([e.idCircle, E18(30), e.otraCasa.target, e.crclb.target, e.usdc.target, LLTV_CIRCLE]);
    const de = [await e.mesa.accountAt(0, 0), await e.mesa.accountAt(0, 1), await e.mesa.accountAt(1, 0), await e.mesa.accountAt(1, 1)];
    expect(new Set(de).size).to.equal(4);
    const a = await e.abrir(e.visitante, 0n, 1), b = await e.abrir(e.extrano, 0n, 0);
    expect([a.target, b.target, await a.share(), await b.share(), await e.mesa.opened(0), await e.mesa.opened(1)]).to.deep.equal([de[2], de[0], 1n, 0n, 1n, 1n]);
    await (await a.buy(E18('29.95'))).wait();
    expect([await e.crclb.balanceOf(a.target) > E18('0.59'), await e.tslab.balanceOf(a.target), await e.otraCasa.lastPath(), await e.casa.lastPath()]).to.deep.equal([true, 0n, e.circle.buyPath, '0x']);
    await (await a.borrow(await e.crclb.balanceOf(a.target), E18(17))).wait();
    await falla(a.borrow(0, E18(1)), 'insufficient collateral'); // 60 % of 29.9, and not 75 %
    expect(await e.prestamo(a, e.idCircle)).to.deep.include({ deuda: E18(17) });
    await (await b.buy(E18(24))).wait();
    expect(await e.tslab.balanceOf(b.target) > 0n).to.equal(true);
    for (const c of [a, b]) await (await c.finish()).wait();
    expect((await e.usdc.balanceOf(e.mesa.target)) > E18('99.9')).to.equal(true);
    // one that isn't there, a market that Lista doesn't have, one that lends something else, and nothing at all
    await falla(e.mesa.open(e.visitante.address, 2), 'panic');
    const d = e.mesa.connect(e.dueno);
    await falla(d.add({ ...e.tesla, marketId: ethers.id('no') }), 'UnknownMarket');
    const raro = { loanToken: e.usdt.target, collateralToken: e.tslab.target, oracle: e.oraculo.target, irm: e.irm.target, lltv: LLTV };
    await e.moolah.createMarket(raro);
    await falla(d.add({ ...e.tesla, marketId: ethers.keccak256(coder.encode(['address', 'address', 'address', 'address', 'uint256'], Object.values(raro))) }), 'UnknownMarket');
    await falla(d.add({ ...e.tesla, amount: 0 }), 'ZeroAmount');
    // the owner can add one later, and change where another is bought
    await (await d.add({ ...e.circle, amount: E18(35) })).wait();
    await (await d.setRoute(1, e.casa.target, e.circle.buyPath, e.circle.sellPath)).wait();
    const c = await e.abrir(e.visitante, 0n, 2), otra = await e.abrir(e.visitante, 0n, 1);
    expect([await e.usdc.balanceOf(c.target), await e.mesa.shares()]).to.deep.equal([E18(35), 3n]);
    await (await otra.buy(E18(20))).wait();
    expect(await e.casa.lastPath()).to.equal(e.circle.buyPath);
  });

  it('the keeper can hand the desk to the next one, and no address can spend its gas', async () => {
    const e = await entorno();
    await falla(e.mesa.connect(e.extrano).setHost(e.extrano.address), 'OnlyHost');
    await (await e.mesa.setHost(e.extrano.address)).wait();
    await falla(e.mesa.open(e.visitante.address, 0), 'OnlyHost');
    const nueva = e.mesa.connect(e.extrano);
    await (await nueva.open(e.visitante.address, 0, { value: 1n })).wait();
    await (await e.mesa.connect(e.dueno).setHost(e.anfitrion.address)).wait();
    await falla(nueva.setHost(e.extrano.address), 'OnlyHost');
    // the new host can't touch the way to the exchange, nor send the money anywhere but to its owner
    await falla(e.mesa.setRoute(0, e.casa.target, e.ida, e.vuelta), 'OnlyOwner');
    await falla(e.mesa.add(e.tesla), 'OnlyOwner');
    // an address whose code would burn all the gas it is given
    const pozo = await desplegar('MockGasPit', [], {}, e.admin);
    await falla(e.mesa.open(pozo.target, 0, { value: 1n, gasLimit: 1_000_000 }), 'GasNotDelivered');
    const r = await (await e.mesa.open(pozo.target, 0)).wait(); // with nothing sent, it isn't even called
    expect(r.gasUsed < 300_000n).to.equal(true);
  });

  it('an account that has used up its swaps, or whose shares have no fair price, still closes', async () => {
    const e = await entorno();
    const c = await e.abrir();
    for (let i = 0; i < 2; i++) { await (await c.buy(E18(20))).wait(); if (i < 1) await (await c.sell(MAX)).wait(); }
    await (await c.sell(1n)).wait();
    await (await c.finish()).wait(); // the fifth swap, by the end's own right
    expect(await e.tslab.balanceOf(e.mesa.target)).to.equal(0n);
    const d = await e.abrir();
    await (await d.buy(E18(20))).wait();
    const n = await e.tslab.balanceOf(d.target);
    await falla(d.borrow(n, E18(14)), 'remain borrow too low');
    await e.casa.setSkew(1000);
    await (await d.finish()).wait();
    expect(await e.tslab.balanceOf(e.mesa.target)).to.equal(n); // they wait at the desk, as shares
    await falla(e.mesa.connect(e.extrano).empty(e.tslab.target), 'OnlyHost');
    await (await e.mesa.empty(e.tslab.target)).wait(); // the host asks, and the owner gets them
    await (await e.mesa.connect(e.dueno).empty(e.usdc.target)).wait();
    expect(await e.tslab.balanceOf(e.dueno.address)).to.equal(n);
    expect((await e.usdc.balanceOf(e.dueno.address)) > E18(79)).to.equal(true);
  });

  it('interest, a liquidation and a closed market', async () => {
    const e = await entorno();
    await e.irm.setRate(10n ** 18n / (365n * 86_400n) / 10n); // 10 % a year
    const c = await e.abrir();
    await (await c.buy(E18('24.95'))).wait();
    await falla(c.borrow(MAX, 0n), 'max uint128');
    await falla(c.buy(MAX), 'NotThatMuch');
    await (await c.borrow(await e.tslab.balanceOf(c.target), E18(18))).wait();
    await pasan(7 * 86_400); // nobody came to close it for a week
    // Lista has the stock switched off, so it can't be sold at a price that anybody vouches for: the debt is paid
    // and the shares go back to the desk as they are
    await e.oraculo.setClosed(e.tslab.target, true);
    const acciones = (await e.prestamo(c)).acciones;
    await (await c.connect(e.extrano).finish()).wait();
    await e.oraculo.setClosed(e.tslab.target, false);
    expect([await e.tslab.balanceOf(e.mesa.target), (await e.prestamo(c)).deuda]).to.deep.equal([acciones, 0n]);
    expect((await e.usdc.balanceOf(e.mesa.target)) > E18('74.99')).to.equal(true); // the interest came out of the five cents
    // another one falls below its limit and is liquidated: the rest still comes back
    const d = await e.abrir();
    await (await d.buy(E18('24.9'))).wait();
    await (await d.borrow(await e.tslab.balanceOf(d.target), E18('18.5'))).wait();
    await e.oraculo.setPrice(e.tslab.target, USD8(380));
    await e.usdc.mint(e.liquidador.address, E18(100));
    await e.usdc.connect(e.liquidador).approve(e.moolah.target, MAX);
    const [, sh] = await e.moolah.position(e.id, d.target);
    await (await e.moolah.connect(e.liquidador).liquidate(e.params, d.target, 0, sh, '0x')).wait();
    await (await d.finish()).wait();
    expect(await e.usdc.balanceOf(d.target)).to.equal(0n);
  });

  it('whatever a visitor does, in any order, no token ever reaches them or anybody else', async function () {
    this.timeout(240_000);
    let semilla = Number(process.env.AZAR_SEMILLA ?? 7);
    const azar = (n) => { semilla = (semilla + 0x6d2b79f5) | 0; let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
    const e = await entorno();
    const cuentas = [];
    let hechas = 0;
    const cantidad = (max) => (azar(4) === 0 ? MAX : (max * BigInt(azar(1200))) / 1000n);
    for (let i = 0; i < Number(process.env.AZAR_PASOS ?? 400); i++) {
      const vivas = [];
      for (const x of cuentas.slice(-4)) if (!(await x.finished())) vivas.push(x);
      const que = azar(12), c = vivas.length ? vivas[azar(vivas.length)] : null;
      try {
        let tx;
        if (!c || (que === 0 && (await e.usdc.balanceOf(e.mesa.target)) >= E18(30))) {
          const cual = azar(2), n = await e.abrir(e.vacio, 0n, cual);
          cuentas.push(Object.assign(n, { accion: [e.tslab, e.crclb][cual], mercado: [e.id, e.idCircle][cual] }));
          hechas++;
          continue;
        }
        const m = c.connect(e.vacio);
        if (que <= 2) tx = await m.buy(cantidad(E18(30)));
        else if (que <= 5) tx = await m.borrow(azar(2) ? (await c.accion.balanceOf(c.target)) : 0n, (E18(19) * BigInt(azar(1000))) / 1000n);
        else if (que === 6) tx = await m.payBack(cantidad(E18(19)));
        else if (que === 7) tx = await m.takeOut(cantidad((await e.prestamo(c, c.mercado)).acciones));
        else if (que === 8) tx = await m.sell(cantidad(await c.accion.balanceOf(c.target)));
        else if (que === 9) tx = await c.connect([e.vacio, e.extrano][azar(2)]).finish();
        else if (que === 10) { await pasan(azar(400)); continue; } else { for (const casa of [e.casa, e.otraCasa]) await casa.setSkew(azar(500) - 200); await e.oraculo.setPrice(e.tslab.target, USD8(385 + azar(30))); await e.oraculo.setPrice(e.crclb.target, USD8(48 + azar(4))); continue; }
        await tx.wait();
        hechas++;
      } catch (x) { if (/panic|assert/i.test(x.message)) throw x; }
      for (const t of [e.usdc, e.usdt, e.tslab, e.crclb]) for (const q of [e.vacio, e.extrano, e.anfitrion]) expect(await t.balanceOf(q.address)).to.equal(0n);
    }
    await pasan(MEDIA_HORA + 1);
    await e.casa.setSkew(0);
    await e.otraCasa.setSkew(0);
    for (const c of cuentas) if (!(await c.finished())) await (await c.connect(e.extrano).finish()).wait();
    for (const c of cuentas) {
      const { deuda, acciones } = await e.prestamo(c, c.mercado);
      expect([await e.usdc.balanceOf(c.target), await c.accion.balanceOf(c.target), deuda, acciones]).to.deep.equal([0n, 0n, 0n, 0n]);
    }
    expect(hechas > 50, `${hechas}`).to.equal(true);
    console.log(`      ${cuentas.length} accounts, ${hechas} things done; the desk has ${ethers.formatEther(await e.usdc.balanceOf(e.mesa.target))} USDC of its 100, ${ethers.formatEther(await e.tslab.balanceOf(e.mesa.target))} TSLAB and ${ethers.formatEther(await e.crclb.balanceOf(e.mesa.target))} CRCLB`);
  });
});
