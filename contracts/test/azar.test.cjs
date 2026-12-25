// Random sequences against Lista's real Moolah: borrowers, lenders, liquidators, strangers and the owner
// act in any order, prices and rates move, markets close, and after every step the vaults must still keep
// what Shield promises. Same seed, same sequence: AZAR_SEMILLA=7 AZAR_PASOS=20000 npx hardhat test --no-compile test/azar.test.cjs
const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('chai');
const { ethers, network } = require('hardhat');

const PASOS = Number(process.env.AZAR_PASOS || 1500), SEMILLA = BigInt(process.env.AZAR_SEMILLA || 20261225);
const E18 = (x) => ethers.parseUnits(String(x), 18), USD8 = (x) => ethers.parseUnits(String(x), 8), MAX = ethers.MaxUint256;
const LLTV = 75n * 10n ** 16n, MIN_LOAN = E18(15);
const artefacto = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'artifacts', n + '.json'), 'utf8'));
const coder = ethers.AbiCoder.defaultAbiCoder();

async function desplegar(nombre, args, librerias = {}) {
  const a = artefacto(nombre); let codigo = a.bytecode;
  for (const refs of Object.values(a.linkReferences || {})) for (const [lib, sitios] of Object.entries(refs)) for (const { start, length } of sitios) {
    codigo = codigo.slice(0, 2 + start * 2) + librerias[lib].slice(2).toLowerCase() + codigo.slice(2 + (start + length) * 2);
  }
  const [admin] = await ethers.getSigners(), c = await new ethers.ContractFactory(a.abi, codigo, admin).deploy(...args);
  await c.waitForDeployment(); return c;
}

describe('ShieldVault under random sequences', function () {
  this.timeout(0);
  it(`keeps its promises over ${PASOS} random steps`, async () => {
    let s = SEMILLA;
    const azar = (n) => { s = (s * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n; return Number((s >> 20n) % BigInt(n)); };
    const uno = (l) => l[azar(l.length)], hasta = (n) => n <= 0n ? 0n : (BigInt(azar(1_000_001)) * n) / 1_000_000n;

    const firmantes = await ethers.getSigners(), [admin, prestamista, ana, luis, dueno, otroDueno, liquidador, extrano] = firmantes;
    const usdt = await desplegar('MockERC20', ['Tether USD', 'USDT', 18]), nvdab = await desplegar('MockERC20', ['NVIDIA bStock', 'NVDAB', 18]);
    const oraculo = await desplegar('MockStockOracle', []), irm = await desplegar('MockIrm', []);
    await oraculo.setPrice(usdt.target, USD8(1)); await oraculo.setPrice(nvdab.target, USD8(145));
    const priceLib = await desplegar('PriceLib', []), impl = await desplegar('Moolah', [], { PriceLib: priceLib.target });
    const proxy = await desplegar('ERC1967Proxy', [impl.target, impl.interface.encodeFunctionData('initialize', [admin.address, admin.address, admin.address, USD8(15)])]);
    const moolah = new ethers.Contract(proxy.target, artefacto('Moolah').abi, admin);
    await moolah.enableIrm(irm.target); await moolah.enableLltv(LLTV);
    const mercado = { loanToken: usdt.target, collateralToken: nvdab.target, oracle: oraculo.target, irm: irm.target, lltv: LLTV };
    await moolah.createMarket(mercado);
    const id = ethers.keccak256(coder.encode(['address', 'address', 'address', 'address', 'uint256'], [usdt.target, nvdab.target, oraculo.target, irm.target, LLTV]));
    const fabrica = await desplegar('ShieldVaultFactory', [moolah.target]);
    for (const q of [prestamista, ana, luis, liquidador, extrano]) {
      await usdt.mint(q.address, E18(1_000_000)); await nvdab.mint(q.address, E18(10_000));
      await usdt.connect(q).approve(moolah.target, MAX); await nvdab.connect(q).approve(moolah.target, MAX);
    }
    await moolah.connect(prestamista).supply(mercado, E18(500_000), 0, prestamista.address, '0x');
    for (const [q, col, deb] of [[ana, 10, 700], [luis, 1, 60]]) {
      await moolah.connect(q).supplyCollateral(mercado, E18(col), q.address, '0x'); await moolah.connect(q).borrow(mercado, E18(deb), 0, q.address, q.address);
    }

    // four sealed vaults: two for each loan, with two owners; they exist only once somebody uses them
    const abi = artefacto('ShieldVault').abi, iv = new ethers.Interface(abi), ie = new ethers.Interface(artefacto('MockERC20').abi), bovedas = [];
    for (const [q, d] of [[ana, dueno], [ana, otroDueno], [luis, dueno], [luis, otroDueno]]) {
      const sello = ethers.id(`seal ${bovedas.length}`), dir = await fabrica.vaultAddress(id, q.address, d.address, sello);
      bovedas.push({ prestatario: q, dueno: d, sello, dir, v: new ethers.Contract(dir, abi, extrano), hay: false, entrado: 0n, pagado: 0n, devuelto: 0n });
    }
    const pos = async (q) => { const [sup, sh, col] = await moolah.position(id, q); return { sup, sh, col }; };
    const deuda = async (sh) => { const m = await moolah.market(id); return (sh * (m[2] + 1n)) / (m[3] + 10n ** 6n); };
    const cuenta = {}, dentro = (n) => { cuenta[n] = (cuenta[n] || 0) + 1; };
    const NUESTROS = ['NoDebt', 'NoFunds', 'NotEnoughToRepay', 'OnlyOwner'].map((n) => iv.getError(n).selector);
    const motivo = (e) => [e.data, e.info?.error?.data, e.error?.data].find((x) => typeof x === 'string' && x.length >= 10)?.slice(0, 10);

    // one rescue, by anybody, through the vault or through the factory
    const defiende = async (b) => {
      const quien = uno(firmantes.slice(0, 8)), tope = uno([MAX, MAX, hasta(E18(200)), 1n]), otro = b.prestatario === ana ? luis : ana;
      const antes = await pos(b.prestatario.address), ajeno = await pos(otro.address), saldo = await usdt.balanceOf(b.dir), fondos = await usdt.balanceOf(quien.address);
      let r;
      try {
        r = await (await (b.hay && azar(2) ? b.v.connect(quien).defend(tope) : fabrica.connect(quien).createAndDefend(id, b.prestatario.address, b.dueno.address, b.sello, tope))).wait();
      } catch (e) {
        // it may refuse only for a reason of its own, and then nothing moves
        expect(NUESTROS.slice(0, 3), `unexpected failure: ${e.message}`).to.include(motivo(e)); dentro('refused');
        expect(await usdt.balanceOf(b.dir)).to.equal(saldo); return;
      }
      b.hay = true; dentro('rescues');
      const despues = await pos(b.prestatario.address), gastado = saldo - (await usdt.balanceOf(b.dir)); b.pagado += gastado;
      const ev = r.logs.filter((l) => l.address === b.dir).map((l) => iv.parseLog(l)).find((x) => x?.name === 'Defended');
      expect(gastado, 'what left the vault is what it repaid').to.equal(ev.args.assets); expect(gastado <= tope).to.equal(true);
      expect(despues.sh, 'only this debt goes down, by what the event says').to.equal(antes.sh - ev.args.shares); expect(ev.args.shares > 0n).to.equal(true);
      expect(despues.col, 'the collateral is not touched').to.equal(antes.col); expect((await pos(otro.address)).sh, 'nor the other loan').to.equal(ajeno.sh);
      if (quien !== b.dueno) expect(await usdt.balanceOf(quien.address), 'whoever calls earns nothing').to.equal(fondos);
      // a debt that was at or over Lista's minimum never ends under it: either gone or at least the minimum
      if (despues.sh && antes.sh && (await deuda(antes.sh)) >= MIN_LOAN) expect((await deuda(despues.sh)) >= MIN_LOAN, 'never under the minimum loan').to.equal(true);
    };
    const retira = async (b) => {
      if (!b.hay) return;
      const quien = uno([b.dueno, ...firmantes.slice(0, 8)]), token = uno([usdt, nvdab]), saldo = await token.balanceOf(b.dir), del = await token.balanceOf(b.dueno.address);
      if (quien !== b.dueno) {
        let e; try { await b.v.connect(quien).withdraw(token.target); } catch (x) { e = x; }
        expect(motivo(e || {}), 'nobody else can take it out').to.equal(NUESTROS[3]); expect(await token.balanceOf(b.dir)).to.equal(saldo); dentro('thieves'); return;
      }
      await (await b.v.connect(quien).withdraw(token.target)).wait(); expect(await token.balanceOf(b.dueno.address)).to.equal(del + saldo); expect(await token.balanceOf(b.dir)).to.equal(0n);
      if (token === usdt) b.devuelto += saldo; dentro('withdrawals');
    };
    const prueba = async (n, f) => { try { await (await f()).wait(); dentro(n); } catch { dentro('Lista said no'); } };
    const PASO = [
      async (b) => { const c = hasta(uno([E18(5), E18(100), E18(900)])) + 1n; await usdt.mint(b.dir, c); b.entrado += c; dentro('payments'); },
      defiende, defiende, defiende, retira,
      async () => { const q = uno([ana, luis]); await prueba('borrows', () => moolah.connect(q).borrow(mercado, hasta(E18(400)) + 1n, 0, q.address, q.address)); },
      async () => { const q = uno([ana, luis]); await prueba('own repayments', () => moolah.connect(q).repay(mercado, hasta(E18(300)) + 1n, 0, q.address, '0x')); },
      async () => { const q = uno([ana, luis]), n = hasta(E18(3)) + 1n; await prueba('collateral', () => azar(2) ? moolah.connect(q).supplyCollateral(mercado, n, q.address, '0x') : moolah.connect(q).withdrawCollateral(mercado, n, q.address, q.address)); },
      async () => { await oraculo.setPrice(nvdab.target, USD8(60 + azar(200))); dentro('prices'); },
      async () => { await oraculo.setClosed(nvdab.target, azar(3) === 0); dentro('market hours'); },
      async () => { await irm.setRate(BigInt(azar(60)) * 317_097_919n); await network.provider.send('evm_increaseTime', [1 + azar(5 * 86400)]); dentro('time and rates'); },
      async () => { const q = uno([ana, luis]), { sh } = await pos(q.address); await prueba('liquidations', () => moolah.connect(liquidador).liquidate(mercado, q.address, 0, hasta(sh) + 1n, '0x')); },
      async () => { const n = hasta(E18(20_000)) + 1n; await prueba('lenders', () => azar(2) ? moolah.connect(prestamista).supply(mercado, n, 0, prestamista.address, '0x') : moolah.connect(prestamista).withdraw(mercado, n, 0, prestamista.address, prestamista.address)); },
      async (b) => { await nvdab.mint(b.dir, hasta(E18(1)) + 1n); dentro('tokens by mistake'); },
    ];
    for (let i = 0; i < PASOS; i++) {
      await uno(PASO)(uno(bovedas));
      for (const b of bovedas) {
        const saldo = await usdt.balanceOf(b.dir), p = await pos(b.dir);
        expect(b.entrado, `step ${i}: every dollar is in the vault, in its loan or back with its owner`).to.equal(saldo + b.pagado + b.devuelto);
        expect(await usdt.allowance(b.dir, moolah.target), `step ${i}: no allowance is left`).to.equal(0n);
        expect(p.sup + p.sh + p.col, `step ${i}: the vault never has a position`).to.equal(0n);
      }
    }
    // and what the chain itself says: money left the vaults only for Lista or for their owner
    const salidas = await ethers.provider.getLogs({ fromBlock: 0, toBlock: 'latest', topics: [ie.getEvent('Transfer').topicHash, bovedas.map((b) => ethers.zeroPadValue(b.dir, 32))] });
    for (const l of salidas) { const { from, to } = ie.parseLog(l).args, b = bovedas.find((x) => x.dir === from); expect([moolah.target, b.dueno.address]).to.include(to); if (to === moolah.target) expect(l.address).to.equal(usdt.target); }
    expect(cuenta.rescues).to.be.greaterThan(PASOS / 50); expect(cuenta.thieves).to.be.greaterThan(0); expect(cuenta.withdrawals).to.be.greaterThan(0);
    console.log(`      seed ${SEMILLA}: ${Object.entries(cuenta).sort((x, y) => y[1] - x[1]).map(([n, c]) => `${c} ${n}`).join(', ')}; ${salidas.length} transfers out of the vaults checked`);
  });
});
