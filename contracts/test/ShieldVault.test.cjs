// ShieldVault contra el Moolah real de Lista (vendor/moolah), desplegado detras de su proxy como
// en BSC. Precios con 8 decimales como el oraculo de Lista; USDT y la accion con 18 decimales.
const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('chai');
const { ethers, network } = require('hardhat');

const WAD = 10n ** 18n;
const E18 = (x) => ethers.parseUnits(String(x), 18);
const USD8 = (x) => ethers.parseUnits(String(x), 8);
const MAX = ethers.MaxUint256;
const LLTV = 625n * 10n ** 15n; // 62,5 %
const MIN_LOAN_USD = USD8(15); // prestamo minimo de Moolah en BSC
const SELLO = ethers.id('sello secreto de prueba'); // el agente lo saca al azar

const artefacto = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'artifacts', n + '.json'), 'utf8'));
const coder = ethers.AbiCoder.defaultAbiCoder();

async function desplegar(nombre, args = [], librerias = {}, firmante) {
  const a = artefacto(nombre);
  let codigo = a.bytecode;
  for (const refs of Object.values(a.linkReferences || {})) {
    for (const [lib, sitios] of Object.entries(refs)) {
      const dir = librerias[lib];
      if (!dir) throw new Error(`${nombre} necesita la libreria ${lib}`);
      for (const { start, length } of sitios) {
        codigo = codigo.slice(0, 2 + start * 2) + dir.slice(2).toLowerCase() + codigo.slice(2 + (start + length) * 2);
      }
    }
  }
  const f = new ethers.ContractFactory(a.abi, codigo, firmante);
  const c = await f.deploy(...args);
  await c.waitForDeployment();
  return c;
}

// Fallo esperado: busca el texto en el motivo, en el error con nombre o en Error(string).
const interfaces = [
  ...['ShieldVault', 'ShieldVaultFactory'].map((n) => new ethers.Interface(artefacto(n).abi)),
  new ethers.Interface(['error EnforcedPause()']), // Pausable de OpenZeppelin, en Moolah
];
const cerca = (a, b, tol, que = '') => expect(a > b ? a - b : b - a <= tol, `${que} ${a} y ${b} difieren en mas de ${tol}`).to.equal(true);
async function falla(promesa, esperado) {
  let error;
  try {
    const tx = await promesa;
    if (tx && tx.wait) await tx.wait();
  } catch (e) {
    error = e;
  }
  expect(error, `se esperaba un fallo: ${esperado}`).to.exist;
  const datos = [error.data, error.info?.error?.data, error.error?.data].find((d) => typeof d === 'string' && d.length >= 10);
  let texto = [error.reason, error.shortMessage, error.message].filter(Boolean).join(' | ');
  if (datos) {
    if (datos.startsWith('0x08c379a0')) texto += ' | ' + coder.decode(['string'], '0x' + datos.slice(10))[0];
    for (const i of interfaces) {
      try {
        texto += ' | ' + i.parseError(datos).name;
      } catch {}
    }
  }
  expect(texto).to.include(esperado);
}

const idDe = (p) => ethers.keccak256(coder.encode(['address', 'address', 'address', 'address', 'uint256'], [p.loanToken, p.collateralToken, p.oracle, p.irm, p.lltv]));

async function entorno() {
  const [admin, prestamista, prestatario, dueno, liquidador, cualquiera] = await ethers.getSigners();
  const usdt = await desplegar('MockERC20', ['Tether USD', 'USDT', 18], {}, admin);
  const nvdab = await desplegar('MockERC20', ['NVIDIA bStock', 'NVDAB', 18], {}, admin);
  const oraculo = await desplegar('MockStockOracle', [], {}, admin);
  const irm = await desplegar('MockIrm', [], {}, admin);
  await oraculo.setPrice(usdt.target, USD8(1));
  await oraculo.setPrice(nvdab.target, USD8(145));

  // Moolah real: implementacion + PriceLib enlazada + proxy ERC1967 con initialize
  const priceLib = await desplegar('PriceLib', [], {}, admin);
  const impl = await desplegar('Moolah', [], { PriceLib: priceLib.target }, admin);
  const init = impl.interface.encodeFunctionData('initialize', [admin.address, admin.address, admin.address, MIN_LOAN_USD]);
  const proxy = await desplegar('ERC1967Proxy', [impl.target, init], {}, admin);
  const moolah = new ethers.Contract(proxy.target, artefacto('Moolah').abi, admin);

  await moolah.enableIrm(irm.target);
  await moolah.enableLltv(LLTV);
  const params = { loanToken: usdt.target, collateralToken: nvdab.target, oracle: oraculo.target, irm: irm.target, lltv: LLTV };
  await moolah.createMarket(params);
  const id = idDe(params);

  // liquidez y una posicion como la de la spec: 1.000 NVDAB a 145 $ y 85.000 USDT de deuda (LTV 58,6 %)
  await usdt.mint(prestamista.address, E18(1_000_000));
  await usdt.connect(prestamista).approve(moolah.target, MAX);
  await moolah.connect(prestamista).supply(params, E18(1_000_000), 0, prestamista.address, '0x');
  await nvdab.mint(prestatario.address, E18(1000));
  await nvdab.connect(prestatario).approve(moolah.target, MAX);
  await moolah.connect(prestatario).supplyCollateral(params, E18(1000), prestatario.address, '0x');
  await moolah.connect(prestatario).borrow(params, E18(85_000), 0, prestatario.address, prestatario.address);

  const fabrica = await desplegar('ShieldVaultFactory', [moolah.target], {}, admin);
  const dirVault = await fabrica.vaultAddress(id, prestatario.address, dueno.address, SELLO);
  await fabrica.createVault(id, prestatario.address, dueno.address, SELLO);
  const vault = new ethers.Contract(dirVault, artefacto('ShieldVault').abi, cualquiera);

  // el agente de NEAR Intents retira a la vault: aqui, un USDT acunado para ella
  const fondear = (cantidad) => usdt.mint(dirVault, cantidad);
  const deuda = async () => {
    const [, sh] = await moolah.position(id, prestatario.address);
    const m = await moolah.market(id);
    const d = sh * (m[2] + 1n);
    const q = m[3] + 10n ** 6n;
    return { up: (d + q - 1n) / q, down: d / q, shares: sh };
  };
  return { admin, prestamista, prestatario, dueno, liquidador, cualquiera, usdt, nvdab, oraculo, irm, moolah, params, id, fabrica, vault, fondear, deuda, priceLib };
}

// valor del colateral en USDT a un precio de la accion
const valor = (colateral, precioUsd) => (colateral * precioUsd) / 1n;
// LTV en WAD, como Moolah: deuda redondeada hacia arriba entre valor del colateral
const ltv = (deudaUp, valorColateral) => (deudaUp * WAD + valorColateral - 1n) / valorColateral;
// repago que deja el LTV en el objetivo T: R = D - T x V (lo que calcula el vigia de Shield)
const repago = (deudaUp, valorColateral, objetivo) => deudaUp - (valorColateral * objetivo) / WAD;

describe('ShieldVault con el Moolah real de Lista', function () {
  let foto;
  beforeEach(async () => {
    foto = await network.provider.send('evm_snapshot');
  });
  afterEach(async () => {
    await network.provider.send('evm_revert', [foto]);
  });

  it('su direccion se conoce antes de desplegarla y lo que llega antes se puede usar', async () => {
    const e = await entorno();
    const otroDueno = e.liquidador.address;
    const prevista = await e.fabrica.vaultAddress(e.id, e.prestatario.address, otroDueno, SELLO);
    expect(await ethers.provider.getCode(prevista)).to.equal('0x');
    await e.usdt.mint(prevista, E18(100)); // el agente retira antes de que exista
    await (await e.fabrica.createVault(e.id, e.prestatario.address, otroDueno, SELLO)).wait();
    const v = new ethers.Contract(prevista, artefacto('ShieldVault').abi, e.cualquiera);
    expect(await v.BORROWER()).to.equal(e.prestatario.address);
    expect(await v.OWNER()).to.equal(otroDueno);
    expect(await v.MARKET_ID()).to.equal(e.id);
    const antes = (await e.deuda()).up;
    await (await v.defend(MAX)).wait();
    expect(antes - (await e.deuda()).up).to.equal(E18(100));
    // repetir la creacion devuelve la misma y no cambia nada
    expect(await e.fabrica.createVault.staticCall(e.id, e.prestatario.address, otroDueno, SELLO)).to.equal(prevista);
  });

  it('vault invisible: sin el sello nada la liga al prestamo, y se crea y repaga en una sola transaccion', async () => {
    const e = await entorno();
    const sello = ethers.hexlify(ethers.randomBytes(32));
    const dueno = e.liquidador.address;
    const dir = await e.fabrica.vaultAddress(e.id, e.prestatario.address, dueno, sello);
    // la direccion no es la de otro sello ni la de un sello cero (la que cualquiera podria calcular)
    expect(dir).to.not.equal(await e.fabrica.vaultAddress(e.id, e.prestatario.address, dueno, ethers.ZeroHash));
    expect(dir).to.not.equal(await e.fabrica.vaultAddress(e.id, e.prestatario.address, dueno, ethers.id('otro')));
    // la misma cuenta fuera de la cadena (la que hace el agente y la pagina de verificacion)
    const sal = ethers.keccak256(coder.encode(['bytes32', 'address', 'address', 'bytes32'], [e.id, e.prestatario.address, dueno, sello]));
    const init = ethers.concat([artefacto('ShieldVault').bytecode, coder.encode(['address', 'bytes32', 'address', 'address'], [e.moolah.target, e.id, e.prestatario.address, dueno])]);
    expect(ethers.getCreate2Address(e.fabrica.target, sal, ethers.keccak256(init))).to.equal(dir);
    // sin dinero no se despliega nada: la transaccion entera se revierte
    await falla(e.fabrica.createAndDefend(e.id, e.prestatario.address, dueno, sello, MAX), 'NoFunds');
    expect(await ethers.provider.getCode(dir)).to.equal('0x');
    // el pago llega a una direccion sin codigo; luego, una transaccion despliega y repaga
    await e.usdt.mint(dir, E18(250));
    const antes = (await e.deuda()).up;
    const r = await (await e.fabrica.connect(e.cualquiera).createAndDefend(e.id, e.prestatario.address, dueno, sello, MAX)).wait();
    expect(antes - (await e.deuda()).up).to.equal(E18(250));
    expect(await e.usdt.balanceOf(dir)).to.equal(0n);
    const creada = r.logs.map((l) => { try { return e.fabrica.interface.parseLog(l); } catch { return null; } }).find((x) => x && x.name === 'VaultCreated');
    expect(creada.args.vault).to.equal(dir);
    expect(creada.args.seal).to.equal(sello); // el sello queda a la vista despues del rescate
    const iv = new ethers.Interface(artefacto('ShieldVault').abi);
    const def = r.logs.filter((l) => l.address === dir).map((l) => iv.parseLog(l)).find((x) => x && x.name === 'Defended');
    expect(def.args.caller).to.equal(e.fabrica.target);
    expect(def.args.assets).to.equal(E18(250));
    // con la vault ya creada, createAndDefend solo repaga
    await e.usdt.mint(dir, E18(10));
    const r2 = await (await e.fabrica.createAndDefend(e.id, e.prestatario.address, dueno, sello, MAX)).wait();
    expect(r2.logs.some((l) => { try { return e.fabrica.interface.parseLog(l)?.name === 'VaultCreated'; } catch { return false; } })).to.equal(false);
    expect(antes - (await e.deuda()).up).to.equal(E18(260));
    // y lo que sobre sigue siendo solo del dueno
    await e.usdt.mint(dir, E18(1));
    await falla(new ethers.Contract(dir, iv, e.cualquiera).withdraw(e.usdt.target), 'OnlyOwner');
  });

  it('una defensa parcial deja el LTV en el objetivo: R = D - T x V', async () => {
    const e = await entorno();
    const { up } = await e.deuda();
    const V = valor(E18(1000), 145n);
    const objetivo = 525n * 10n ** 15n; // LLTV - 10 puntos
    const R = repago(up, V, objetivo);
    expect(R).to.equal(E18(8_875)); // el ejemplo de la spec
    await e.fondear(R);
    const recibo = await (await e.vault.defend(MAX)).wait();
    console.log(`      gas de defend (parcial): ${recibo.gasUsed}`);
    const despues = await e.deuda();
    cerca(despues.up, up - R, 2n, 'deuda');
    cerca(ltv(despues.up, V), objetivo, 10n ** 6n, 'LTV');
    expect(await e.usdt.balanceOf(e.vault.target)).to.equal(0n);
  });

  it('si el dinero cubre toda la deuda, la repaga entera por participaciones y el resto queda para el dueno', async () => {
    const e = await entorno();
    const { up } = await e.deuda();
    await e.fondear(up + E18(1234));
    const recibo = await (await e.vault.defend(MAX)).wait();
    console.log(`      gas de defend (total): ${recibo.gasUsed}`);
    expect((await e.deuda()).shares).to.equal(0n);
    expect(await e.usdt.balanceOf(e.vault.target)).to.equal(E18(1234));
    // el colateral sigue siendo del prestatario
    const [, , colateral] = await e.moolah.position(e.id, e.prestatario.address);
    expect(colateral).to.equal(E18(1000));
    await falla(e.vault.defend(MAX), 'NoDebt');
    await (await e.vault.connect(e.dueno).withdraw(e.usdt.target)).wait();
    expect(await e.usdt.balanceOf(e.dueno.address)).to.equal(E18(1234));
  });

  it('con un prestamo pegado al minimo, se niega a repagar solo una parte y lo repaga entero si puede', async () => {
    const e = await entorno();
    const justo = (await ethers.getSigners())[8];
    await e.nvdab.mint(justo.address, E18(1));
    await e.nvdab.connect(justo).approve(e.moolah.target, MAX);
    await e.moolah.connect(justo).supplyCollateral(e.params, E18(1), justo.address, '0x');
    await e.moolah.connect(justo).borrow(e.params, E18(15) + 1n, 0, justo.address, justo.address);
    await e.fabrica.createVault(e.id, justo.address, e.dueno.address, SELLO);
    const v = new ethers.Contract(await e.fabrica.vaultAddress(e.id, justo.address, e.dueno.address, SELLO), artefacto('ShieldVault').abi, e.cualquiera);
    await e.usdt.mint(v.target, E18(1));
    await falla(v.defend(MAX), 'NotEnoughToRepay');
    expect(await e.usdt.balanceOf(v.target)).to.equal(E18(1)); // no se ha movido nada
    await e.usdt.mint(v.target, E18(15));
    await (await v.defend(MAX)).wait();
    const [, sh] = await e.moolah.position(e.id, justo.address);
    expect(sh).to.equal(0n);
  });

  it('respeta maxAssets', async () => {
    const e = await entorno();
    const antes = (await e.deuda()).up;
    await e.fondear(E18(5000));
    await (await e.vault.defend(E18(1000))).wait();
    expect(antes - (await e.deuda()).up).to.equal(E18(1000));
    expect(await e.usdt.balanceOf(e.vault.target)).to.equal(E18(4000));
  });

  it('nunca deja la deuda por debajo del prestamo minimo de Moolah (200 casos al azar)', async () => {
    const e = await entorno();
    // un prestamo pequeno, con intereses para que participaciones y activos no vayan 1 a 1
    await e.irm.setRate(3_170_979_198n * 5n); // ~50 % anual
    const [, , chico] = await ethers.getSigners().then((s) => [s[0], s[1], s[7]]);
    await e.nvdab.mint(chico.address, E18(1));
    await e.nvdab.connect(chico).approve(e.moolah.target, MAX);
    await e.moolah.connect(chico).supplyCollateral(e.params, E18(1), chico.address, '0x');
    await e.moolah.connect(chico).borrow(e.params, E18(80), 0, chico.address, chico.address);
    await network.provider.send('evm_increaseTime', [40 * 86400]);
    await e.moolah.accrueInterest(e.params);
    const minimo = await e.moolah.minLoan(e.params);
    expect(minimo).to.equal(E18(15));
    await e.fabrica.createVault(e.id, chico.address, e.dueno.address, SELLO);
    const v = new ethers.Contract(await e.fabrica.vaultAddress(e.id, chico.address, e.dueno.address, SELLO), artefacto('ShieldVault').abi, e.cualquiera);

    let semilla = 12345n;
    const azar = (n) => {
      semilla = (semilla * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
      return semilla % n;
    };
    let parciales = 0, totales = 0, rechazos = 0;
    for (let i = 0; i < 200; i++) {
      const f = await network.provider.send('evm_snapshot');
      const [, sh] = await e.moolah.position(e.id, chico.address);
      const m = await e.moolah.market(e.id);
      const deudaUp = (sh * (m[2] + 1n) + m[3] + 10n ** 6n - 1n) / (m[3] + 10n ** 6n);
      // cuatro tipos de caso: cubre toda la deuda; en el borde deuda - minimo; al azar por debajo;
      // casi toda la deuda (el contrato tiene que recortar para no bajar del minimo)
      const cantidad = [
        deudaUp + azar(E18(1)),
        deudaUp - minimo - 50n + azar(100n),
        1n + azar(deudaUp - 1n),
        deudaUp - 1n - azar(E18(10)),
      ][i % 4];
      await e.usdt.mint(v.target, cantidad);
      try {
        await (await v.defend(MAX)).wait();
        const [, sh2] = await e.moolah.position(e.id, chico.address);
        const m2 = await e.moolah.market(e.id);
        const resto = (sh2 * (m2[2] + 1n)) / (m2[3] + 10n ** 6n);
        if (sh2 === 0n) totales++;
        else {
          expect(resto >= minimo, `resto ${resto} < minimo ${minimo} con ${cantidad}`).to.equal(true);
          parciales++;
        }
      } catch (err) {
        // solo puede fallar por no poder repagar ni todo ni una parte valida
        await falla(Promise.reject(err), 'NotEnoughToRepay');
        expect(cantidad < deudaUp).to.equal(true);
        rechazos++;
      }
      await network.provider.send('evm_revert', [f]);
    }
    expect(parciales).to.be.greaterThan(50);
    expect(totales).to.be.greaterThan(5);
    console.log(`      200 casos: ${parciales} parciales, ${totales} totales, ${rechazos} sin repago posible`);
  });

  it('defiende con la accion cerrada, cuando liquidar, pedir prestado y retirar colateral estan congelados', async () => {
    const e = await entorno();
    // viernes: cierra el mercado de NVDAB y el oraculo prevé que abrira a 120 $
    await e.oraculo.setClosed(e.nvdab.target, true);
    await e.oraculo.setPrice(e.nvdab.target, USD8(120));
    await falla(e.moolah.connect(e.liquidador).liquidate(e.params, e.prestatario.address, E18(1), 0, '0x'), 'market closed');
    await falla(e.moolah.connect(e.prestatario).borrow(e.params, E18(1), 0, e.prestatario.address, e.prestatario.address), 'market closed');
    await falla(e.moolah.connect(e.prestatario).withdrawCollateral(e.params, E18(1), e.prestatario.address, e.prestatario.address), 'market closed');

    // Shield repaga lo justo para volver al 52,5 % al precio previsto
    const { up } = await e.deuda();
    const V = valor(E18(1000), 120n);
    const objetivo = 525n * 10n ** 15n;
    const R = repago(up, V, objetivo);
    expect(R).to.equal(E18(22_000));
    await e.fondear(R);
    await (await e.vault.defend(MAX)).wait();

    // lunes: reabre a 120 $ y la posicion esta sana
    await e.oraculo.setClosed(e.nvdab.target, false);
    cerca(ltv((await e.deuda()).up, V), objetivo, 10n ** 6n, 'LTV');
    await e.usdt.mint(e.liquidador.address, E18(100_000));
    await e.usdt.connect(e.liquidador).approve(e.moolah.target, MAX);
    await falla(e.moolah.connect(e.liquidador).liquidate(e.params, e.prestatario.address, E18(1), 0, '0x'), 'position is healthy');
  });

  it('sin defensa, al reabrir la posicion se liquida y el prestatario paga el incentivo', async () => {
    const e = await entorno();
    await e.oraculo.setClosed(e.nvdab.target, true);
    await e.oraculo.setPrice(e.nvdab.target, USD8(120));
    await e.oraculo.setClosed(e.nvdab.target, false);
    await e.usdt.mint(e.liquidador.address, E18(100_000));
    await e.usdt.connect(e.liquidador).approve(e.moolah.target, MAX);
    const [, sh] = await e.moolah.position(e.id, e.prestatario.address);
    const usdtAntes = await e.usdt.balanceOf(e.liquidador.address);
    await (await e.moolah.connect(e.liquidador).liquidate(e.params, e.prestatario.address, 0, sh / 2n, '0x')).wait();
    const pagado = usdtAntes - (await e.usdt.balanceOf(e.liquidador.address));
    const embargado = await e.nvdab.balanceOf(e.liquidador.address);
    const valorEmbargado = embargado * 120n;
    // incentivo de Moolah con LLTV 62,5 %: 1 / (1 - 0,3 x 0,375) = 12,68 %
    const incentivo = Number(((valorEmbargado - pagado) * 10000n) / pagado) / 100;
    expect(incentivo).to.be.closeTo(12.68, 0.02);
    console.log(`      liquidar la mitad: ${ethers.formatUnits(pagado, 18)} USDT repagados, ${ethers.formatUnits(valorEmbargado - pagado, 18)} USDT de incentivo para el liquidador`);
  });

  it('cobra los intereses antes de repagar', async () => {
    const e = await entorno();
    await e.irm.setRate(3_170_979_198n); // ~10 % anual
    await network.provider.send('evm_increaseTime', [30 * 86400]);
    await network.provider.send('evm_mine');
    const sinIntereses = (await e.deuda()).up; // la deuda que Moolah guarda, sin los 30 dias
    await e.fondear(E18(90_000));
    await (await e.vault.defend(MAX)).wait();
    expect((await e.deuda()).shares).to.equal(0n);
    const sobrante = await e.usdt.balanceOf(e.vault.target);
    const pagado = E18(90_000) - sobrante;
    expect(pagado > sinIntereses).to.equal(true); // pago los intereses del mes
  });

  it('cualquiera puede lanzar la defensa, pero el dinero solo puede ir a la deuda', async () => {
    const e = await entorno();
    await e.fondear(E18(1000));
    const antes = await e.usdt.balanceOf(e.cualquiera.address);
    const tx = await e.vault.connect(e.cualquiera).defend(MAX);
    const r = await tx.wait();
    expect(await e.usdt.balanceOf(e.cualquiera.address)).to.equal(antes);
    const ev = r.logs.map((l) => { try { return e.vault.interface.parseLog(l); } catch { return null; } }).find((x) => x && x.name === 'Defended');
    expect(ev.args.caller).to.equal(e.cualquiera.address);
    expect(ev.args.assets).to.equal(E18(1000));
    expect(ev.args.debtBefore - ev.args.debtAfter).to.equal(E18(1000));
    // y no queda permiso de gasto para Moolah
    expect(await e.usdt.allowance(e.vault.target, e.moolah.target)).to.equal(0n);
  });

  it('solo el dueno retira, y siempre hacia el dueno', async () => {
    const e = await entorno();
    await e.fondear(E18(500));
    await falla(e.vault.connect(e.cualquiera).withdraw(e.usdt.target), 'OnlyOwner');
    await falla(e.vault.connect(e.prestatario).withdraw(e.usdt.target), 'OnlyOwner');
    await (await e.vault.connect(e.dueno).withdraw(e.usdt.target)).wait();
    expect(await e.usdt.balanceOf(e.dueno.address)).to.equal(E18(500));
    // tambien otros tokens que lleguen por error
    await e.nvdab.mint(e.vault.target, E18(2));
    await (await e.vault.connect(e.dueno).withdraw(e.nvdab.target)).wait();
    expect(await e.nvdab.balanceOf(e.dueno.address)).to.equal(E18(2));
  });

  it('sin fondos no hace nada, y con Moolah en pausa falla sin perder nada', async () => {
    const e = await entorno();
    await falla(e.vault.defend(MAX), 'NoFunds');
    await e.fondear(E18(10));
    await falla(e.vault.defend(0), 'NoFunds');
    await e.moolah.pause();
    await falla(e.vault.defend(MAX), 'EnforcedPause');
    expect(await e.usdt.balanceOf(e.vault.target)).to.equal(E18(10));
  });

  it('rechaza mercados que no existen y mercados con broker', async () => {
    const e = await entorno();
    await falla(e.fabrica.createVault(ethers.id('no existe'), e.prestatario.address, e.dueno.address, SELLO), 'UnknownMarket');
    await falla(e.fabrica.createVault(e.id, ethers.ZeroAddress, e.dueno.address, SELLO), 'ZeroAddress');
    const broker = await desplegar('MockBroker', [e.usdt.target, e.nvdab.target, e.id], {}, e.admin);
    await e.moolah.setMarketBroker(e.id, broker.target, true);
    await falla(e.fabrica.createVault(e.id, e.prestatario.address, e.liquidador.address, SELLO), 'MarketHasBroker');
    // y una vault ya creada no puede repagar en un mercado al que luego le ponen broker
    await e.fondear(E18(10));
    await falla(e.vault.defend(MAX), 'not broker');
  });
});
