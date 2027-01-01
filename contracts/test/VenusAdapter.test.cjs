// The same vaults, with a loan on Venus: ShieldVault and its factory, unchanged, over VenusAdapter. Venus is played by
// two small contracts here (test/mocks); scripts/venus-real.mjs asks the real one, on BNB Chain.
const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('chai');
const { ethers } = require('hardhat');

const E18 = (x) => ethers.parseUnits(String(x), 18), MAX = ethers.MaxUint256, SELLO = ethers.id('a seal for the test');
const artefacto = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'artifacts', n + '.json'), 'utf8'));
const errores = ['VenusAdapter', 'ShieldVault', 'ShieldVaultFactory'].map((n) => new ethers.Interface(artefacto(n).abi));
async function pon(n, ...args) { const a = artefacto(n), c = await new ethers.ContractFactory(a.abi, a.bytecode, (await ethers.getSigners())[0]).deploy(...args); await c.waitForDeployment(); return c; }
const cerca = (a, b, d) => expect((a > b ? a - b : b - a) <= d, `${a} and ${b}`).to.equal(true);
async function falla(p, que) {
  try { await p; } catch (e) {
    const d = e.data ?? e.info?.error?.data, x = typeof d === 'string' && errores.map((i) => { try { return i.parseError(d); } catch { return null; } }).find(Boolean);
    return expect(`${x ? `${x.name}(${x.args.join()})` : ''} ${e.message}`).to.include(que);
  }
  throw new Error(`it should have failed: ${que}`);
}

describe('VenusAdapter', () => {
  let usdc, usdt, wbnb, eth, comp, vUsdc, vUsdt, vBnb, vEth, ad, fab, quien, dueno, otro, ids;
  const par = (debe, deja) => ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'address', 'address', 'address', 'uint256'], [debe[0].target, deja ? deja[0].target : ethers.ZeroAddress, debe[1].target, deja ? deja[1].target : ethers.ZeroAddress, 0]));
  beforeEach(async () => {
    [, quien, dueno, otro] = await ethers.getSigners();
    [usdc, usdt, wbnb, eth] = await Promise.all([['USD Coin', 'USDC'], ['Tether', 'USDT'], ['Wrapped BNB', 'WBNB'], ['Ether', 'ETH']].map(([n, s]) => pon('MockERC20', n, s, 18)));
    comp = await pon('MockComptroller');
    [vUsdc, vUsdt, vBnb, vEth] = await Promise.all([usdc, usdt, wbnb, eth].map((t) => pon('MockVToken', t.target, comp.target)));
    for (const [v, p, f] of [[vUsdc, '0.9995', '0.825'], [vUsdt, '0.999', '0.8'], [vBnb, '463.07', '0.8'], [vEth, '2100', '0.8']]) await comp.set(v.target, E18(p), E18(f), E18(f));
    for (const [t, v] of [[usdc, vUsdc], [usdt, vUsdt]]) await t.mint(v.target, E18(1_000_000));
    ad = await pon('VenusAdapter', comp.target, [vUsdc.target, vUsdt.target], [vBnb.target, vEth.target, ethers.ZeroAddress]);
    fab = await pon('ShieldVaultFactory', ad.target);
    ids = await ad.ids();
  });
  /** A loan of `n` USDC against `bnb`. */
  async function prestamo(bnb = '0.1', n = '30') {
    await wbnb.mint(quien.address, E18(bnb));
    await wbnb.connect(quien).approve(vBnb.target, MAX);
    await vBnb.connect(quien).mint(E18(bnb));
    await comp.connect(quien).enterMarkets([vBnb.target]);
    await vUsdc.connect(quien).borrow(E18(n));
    return par([usdc, vUsdc], [wbnb, vBnb]);
  }

  it('has one market for each debt and each collateral, with the hash of its parameters as its name', async () => {
    expect(ids.length).to.equal(6);
    expect(ids[0]).to.equal(par([usdc, vUsdc], [wbnb, vBnb]));
    expect(ids[2]).to.equal(par([usdc, vUsdc], null));
    expect(ids[4]).to.equal(par([usdt, vUsdt], [eth, vEth]));
    for (const id of ids) { const p = await ad.idToMarketParams(id); expect(ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'address', 'address', 'address', 'uint256'], [...p]))).to.equal(id); }
    expect((await ad.idToMarketParams(ethers.ZeroHash)).loanToken).to.equal(ethers.ZeroAddress);
    await falla(fab.createVault(ethers.id('no such market'), quien.address, dueno.address, SELLO), 'UnknownMarket');
  });

  it('says of a loan what Venus says', async () => {
    const id = await prestamo(), p = [...(await ad.idToMarketParams(id))], pos = await ad.position(id, quien.address), m = await ad.market(id);
    expect(pos.borrowShares).to.equal(E18(30) * 10n ** 6n);
    cerca(pos.collateral, E18('0.1'), 2n);
    expect(m[0]).to.equal(E18(1_000_000));
    expect(m[2]).to.equal(E18(30));
    expect(await ad.getPrice(p)).to.equal((E18('463.07') * 10n ** 36n) / E18('0.9995'));
    expect([...(await ad.factors(id))]).to.deep.equal([E18('0.8'), E18('0.8')]);
    const [vale, limite, debe] = await ad.account(quien.address);
    cerca(vale, E18('46.307'), 10n ** 4n);
    cerca(limite, E18('37.0456'), 10n ** 4n);
    expect(debe).to.equal(E18('29.985'));
    const todo = await ad.position(par([usdc, vUsdc], null), quien.address);
    expect(todo.collateral).to.equal(vale);
    expect(todo.borrowShares).to.equal(pos.borrowShares);
  });

  it('counts all that an account has, and all that it owes', async () => {
    await prestamo('0.1', '20');
    await eth.mint(quien.address, E18('0.01'));
    await eth.connect(quien).approve(vEth.target, MAX);
    await vEth.connect(quien).mint(E18('0.01'));
    await comp.connect(quien).enterMarkets([vEth.target]);
    await vUsdt.connect(quien).borrow(E18(10));
    const [vale, limite, debe] = await ad.account(quien.address);
    cerca(vale, E18('67.307'), 10n ** 4n);
    cerca(limite, E18('53.8456'), 10n ** 4n);
    expect(debe).to.equal(E18('29.98'));
    // one that could be liquidated already: what it owes is over what it may owe
    await comp.set(vBnb.target, E18('200'), E18('0.8'), E18('0.8'));
    await comp.set(vEth.target, E18('900'), E18('0.8'), E18('0.8'));
    const [, limite2, debe2] = await ad.account(quien.address);
    cerca(limite2, E18('23.2'), 10n ** 4n);
    expect(debe2).to.equal(debe);
    await comp.setCode(9);
    await falla(ad.account(quien.address), 'VenusRefused(9)');
    expect([...(await ad.account(otro.address).catch(() => [0n, 0n, 0n]))]).to.deep.equal([0n, 0n, 0n]);
  });

  it('a sealed vault pays a part, with the interest up to that second, in one transaction', async () => {
    const id = await prestamo('0.1', '30'), v = await fab.vaultAddress(id, quien.address, dueno.address, SELLO);
    await usdc.mint(v, E18(12));
    await vUsdc.setPending(E18('0.01')); // 1 % that nobody had accrued
    await fab.connect(otro).createAndDefend(id, quien.address, dueno.address, SELLO, MAX);
    expect(await vUsdc.borrowBalanceStored(quien.address)).to.equal(E18('18.3'));
    expect(await usdc.balanceOf(v)).to.equal(0n);
    expect(await usdc.balanceOf(ad.target)).to.equal(0n);
    expect(await usdc.allowance(ad.target, vUsdc.target)).to.equal(0n);
    const boveda = new ethers.Contract(v, artefacto('ShieldVault').abi, ethers.provider);
    expect(await boveda.debt()).to.equal(E18('18.3'));
  });

  it('pays all of it to the last unit when there is enough, and the rest is its owner\'s', async () => {
    const id = await prestamo('0.1', '30'), v = await fab.vaultAddress(id, quien.address, dueno.address, SELLO);
    await usdc.mint(v, E18(40));
    await vUsdc.setPending(333_333_333_333_333n);
    await fab.createAndDefend(id, quien.address, dueno.address, SELLO, MAX);
    expect(await vUsdc.borrowBalanceStored(quien.address)).to.equal(0n);
    const sobra = await usdc.balanceOf(v), boveda = new ethers.Contract(v, artefacto('ShieldVault').abi, dueno);
    expect(sobra).to.equal(E18(40) - E18(30) - (E18(30) * 333_333_333_333_333n) / E18(1));
    await falla(new ethers.Contract(v, artefacto('ShieldVault').abi, otro).withdraw(usdc.target), 'OnlyOwner');
    await boveda.withdraw(usdc.target);
    expect(await usdc.balanceOf(dueno.address)).to.equal(sobra);
    await falla(fab.createAndDefend(id, quien.address, dueno.address, SELLO, MAX), 'NoDebt');
  });

  it('pays for a loan that is over its limit, whoever owes it and whatever backs it', async () => {
    await prestamo('0.1', '35');
    const todo = par([usdc, vUsdc], null), v = await fab.vaultAddress(todo, quien.address, dueno.address, SELLO);
    await comp.set(vBnb.target, E18('420'), E18('0.8'), E18('0.8'));
    const [, limite, debe] = await ad.account(quien.address);
    expect(debe > limite).to.equal(true);
    await usdc.mint(v, E18(9));
    await fab.createAndDefend(todo, quien.address, dueno.address, SELLO, MAX);
    const [, limite2, debe2] = await ad.account(quien.address);
    expect(debe2 < limite2).to.equal(true);
  });

  it('when Venus says no with a number, nothing moves', async () => {
    const id = await prestamo(), v = await fab.vaultAddress(id, quien.address, dueno.address, SELLO);
    await usdc.mint(v, E18(12));
    await vUsdc.setRefuses(3);
    await falla(fab.createAndDefend(id, quien.address, dueno.address, SELLO, MAX), 'VenusRefused(3)');
    await vUsdc.setRefuses(99);
    await falla(fab.createAndDefend(id, quien.address, dueno.address, SELLO, MAX), 'VenusRefused(99)');
    expect(await usdc.balanceOf(v)).to.equal(E18(12));
  });

  it('gives back what Venus doesn\'t take, keeps nothing, and takes no market that isn\'t one of its own', async () => {
    const id = await prestamo(), p = [...(await ad.idToMarketParams(id))];
    await usdc.mint(otro.address, E18(10));
    await usdc.mint(ad.target, 7n); // somebody's mistake is nobody's prize
    await usdc.connect(otro).approve(ad.target, MAX);
    await vUsdc.setLeaves(E18(1));
    const [pagado, partes] = await ad.connect(otro).repay.staticCall(p, E18(10), 0, quien.address, '0x');
    expect(pagado).to.equal(E18(9));
    expect(partes).to.equal(E18(9) * 10n ** 6n);
    await ad.connect(otro).repay(p, E18(10), 0, quien.address, '0x');
    expect(await usdc.balanceOf(otro.address)).to.equal(E18(1));
    expect(await usdc.balanceOf(ad.target)).to.equal(7n);
    await falla(ad.connect(otro).repay(p, 1, 1, quien.address, '0x'), 'ExactlyOneAmount');
    await falla(ad.connect(otro).repay(p, 0, 0, quien.address, '0x'), 'ExactlyOneAmount');
    await falla(ad.connect(otro).repay([p[0], p[1], otro.address, p[3], 0], 1, 0, quien.address, '0x'), 'UnknownMarket');
    await falla(ad.accrueInterest([p[0], p[1], otro.address, p[3], 0]), 'UnknownMarket');
    await falla(ad.position(ethers.ZeroHash, quien.address), 'UnknownMarket');
  });
});
