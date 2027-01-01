// A rescue's checks, with no network and no libraries (used by verificar.js; tested in Node).
(function (global) {
  'use strict';
  const { keccak256 } = global.shieldKeccak;

  function hexABytes(h) {
    const s = String(h).replace(/^0x/i, '');
    if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error('invalid hex');
    const b = new Uint8Array(s.length / 2);
    for (let i = 0; i < b.length; i++) b[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
    return b;
  }
  const bytesAHex = (b) => '0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  function concat(...partes) {
    const out = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of partes) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
  // one abi.encode word: an address or bytes32, padded to 32 bytes
  const palabra = (hex) => hexABytes(String(hex).replace(/^0x/i, '').toLowerCase().padStart(64, '0'));
  const utf8 = (t) => new TextEncoder().encode(t);
  const k = keccak256;

  /** seal = keccak256(abi.encode(nonce, keccak256(rules))) */
  const sello = (nonce, reglas) => bytesAHex(k(concat(palabra(nonce), k(utf8(reglas)))));

  /** Who stands for Lista in the vaults of that factory: Lista, or Venus's adapter. `contrato`: web/shieldvault.json. */
  const casaDe = (contrato, fabrica) => (contrato.venus && String(fabrica).toLowerCase() === contrato.venus.fabrica.toLowerCase() ? contrato.venus.moolah : contrato.moolah);
  /** The vault's CREATE2 address: the same math as ShieldVaultFactory.vaultAddress. */
  function direccionVault({ fabrica, moolah, mercado, prestatario, dueno, sello: s, bytecode }) {
    const sal = k(concat(palabra(mercado), palabra(prestatario), palabra(dueno), palabra(s)));
    const init = concat(hexABytes(bytecode), palabra(moolah), palabra(mercado), palabra(prestatario), palabra(dueno));
    return bytesAHex(k(concat(Uint8Array.of(0xff), hexABytes(fabrica), sal, k(init))).slice(12));
  }

  const TOPICO_CREADA = bytesAHex(k(utf8('VaultCreated(bytes32,address,address,address,bytes32)')));
  const TOPICO_DEFENDIDA = bytesAHex(k(utf8('Defended(address,uint256,uint256,uint256,uint256)')));
  const dir = (palabraHex) => '0x' + palabraHex.replace(/^0x/i, '').slice(-40).toLowerCase();

  /** From a transaction receipt: whether it succeeded, the vault created (with its seal) and the defense done. */
  function leerRecibo(r, { fabrica, vault }) {
    let creada = null;
    let defendida = null;
    for (const l of (r && r.logs) || []) {
      const t = (l.topics || []).map((x) => x.toLowerCase());
      const d = String(l.data || '0x').replace(/^0x/i, '');
      if (l.address.toLowerCase() === fabrica.toLowerCase() && t[0] === TOPICO_CREADA) {
        creada = { mercado: t[1], prestatario: dir(t[2]), dueno: dir(t[3]), vault: dir(d.slice(0, 64)), sello: '0x' + d.slice(64, 128) };
      }
      if (l.address.toLowerCase() === vault.toLowerCase() && t[0] === TOPICO_DEFENDIDA) {
        const w = (i) => BigInt('0x' + d.slice(64 * i, 64 * (i + 1)));
        defendida = { llamador: dir(t[1]), repagado: w(0), participaciones: w(1), deudaAntes: w(2), deudaDespues: w(3) };
      }
    }
    return { ok: Boolean(r) && (r.status === '0x1' || r.status === 1), bloque: r ? parseInt(r.blockNumber, 16) : null, creada, defendida };
  }

  /** Units with 18 decimals -> text, without losing precision. */
  function unidades(v, decimales = 18) {
    const base = 10n ** BigInt(decimales);
    const frac = (v % base).toString().padStart(decimales, '0').replace(/0+$/, '');
    return (v / base).toString() + (frac ? '.' + frac : '');
  }

  /** Decimal text cut (not rounded) to a few decimals, for display: "19.000163…" -> "19.0001". */
  function resumida(texto, cifras = 4) {
    const [entero, frac = ''] = String(texto).split('.');
    const f = frac.slice(0, cifras).replace(/0+$/, '');
    return entero + (f ? '.' + f : '');
  }

  // the loan tokens Shield pays: their contract on BNB Chain and their name on NEAR Intents
  const MONEDAS = {
    USDT: { token: '0x55d398326f99059ff775485246999027b3197955', asset: 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near' },
    USDC: { token: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', asset: 'nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near' },
  };
  const TOPICO_TRANSFER = bytesAHex(k(utf8('Transfer(address,address,uint256)')));

  /** How much of a token a transaction sent to an address, from its receipt. */
  function recibido(r, { token, destino }) {
    let total = 0n;
    for (const l of (r && r.logs) || []) {
      const t = l.topics || [];
      if (l.address.toLowerCase() !== token || t.length !== 3 || t[0].toLowerCase() !== TOPICO_TRANSFER || dir(t[2]) !== destino.toLowerCase()) continue;
      total += BigInt(l.data);
    }
    return total;
  }

  /**
   * Computes a published decision again from its own readings, with the loan's sealed rules. Returns
   * the plan and what does not hold (nothing, if the decision is right).
   */
  function rehacerDecision(d, reglas, plan) {
    const fallos = [];
    const { read: l, rules: r, plan: p } = d;
    if (r.dropPct !== reglas.caida || r.triggerPoints !== reglas.disparo || r.targetPoints !== reglas.objetivo) fallos.push('its rules are not the sealed ones');
    // the drop is assumed only while the stock is off on Lista or New York is closed. On Venus nothing closes
    const caida = d.loan.venue === 'Venus' || l.newYorkClosed || l.stockOnLista === 'off' ? r.dropPct : 0;
    if (p.assumedDropPct !== caida) fallos.push(`it assumes a ${p.assumedDropPct}% drop where the rules say ${caida}%`);
    const hecho = plan({
      colateral: BigInt(l.collateral), deuda: BigInt(l.debt), precio: BigInt(l.price), lltv: BigInt(l.lltv), minimo: BigInt(l.minimumLoan || 0),
      caidaPct: caida, disparoPuntos: r.triggerPoints, objetivoPuntos: r.targetPoints, factor: l.lower24hPrice ? l.lower24hPrice.factor : null,
    });
    // on Venus an account may owe something else too, and only this is paid
    if (l.debtInAsset != null && hecho.repago >= BigInt(l.debtInAsset)) Object.assign(hecho, { repago: BigInt(l.debtInAsset), total: true });
    if (hecho.decision !== 'defender') fallos.push('those readings call for no rescue');
    else if (hecho.repago !== BigInt(p.repay)) fallos.push(`those readings call for repaying ${resumida(unidades(hecho.repago))}, not ${resumida(unidades(BigInt(p.repay)))}`);
    // what the vault already held (money set aside) counts; a payment smaller than the rest is a reserve that fell short
    const habia = BigInt(d.vaultHeld || 0), falto = BigInt(p.repay) - habia - BigInt(d.pay);
    // to pay all of a debt it takes a little more than what was read: it grows on the way
    const deMas = hecho.total ? BigInt(p.repay) / 50_000n + 10n ** 12n : 0n;
    if (falto < -deMas) fallos.push('it pays more than it repays');
    return { fallos, plan: hecho, habia, falto: d.vaultHeld == null || falto < 0n ? 0n : falto };
  }

  /**
   * What NEAR's receipt says about a rescue's payment, one check at a time: { ok, titulo, detalle },
   * with ok null for what is said but not checked. `v` comes from near.js: the receipt is already
   * known to be in NEAR's log. `referenciaDe` hashes a decision and `plan` is the watcher's math.
   */
  function revisarPago(L, pago, v, decision, { referenciaDe, plan, dia, aPct }) {
    const t = v.terminos;
    const simbolo = (L.lastRescue && L.lastRescue.asset) || 'USDC';
    const m = MONEDAS[simbolo];
    const cuanto = `${resumida(unidades(BigInt(t.amount_out || t.amount || 0)))} ${simbolo}`;
    const mismo = t.type === 'withdraw' && t.chain === 'bsc' && Boolean(m) && t.asset === m.asset && t.recipient.toLowerCase() === L.vault.toLowerCase() && v.id === pago.nearOperation && (!pago.paymentTx || !t.destination_tx_hash || t.destination_tx_hash.toLowerCase() === pago.paymentTx.toLowerCase());
    const pasos = [{
      ok: mismo,
      titulo: "NEAR's log holds the payment",
      detalle: mismo
        ? `${cuanto} to this vault, settled on ${dia(v.liquidado)}. It is leaf ${v.hoja.toLocaleString('en-US')} of NEAR's public log, under a head signed by the log's witness. NEAR's own code checks the receipt here, without asking anyone.`
        : 'The receipt is genuine, but it is of another payment.',
    }, {
      ok: t.confidential === true,
      titulo: 'It came from a confidential balance',
      detalle: t.confidential === true ? 'The receipt says so, and it names no account: nobody learns whose balance it was, or how much is left in it.' : 'The receipt says it was paid from a public balance.',
    }];
    if (!decision) {
      pasos.push({ ok: null, titulo: 'No decision hash in this payment', detalle: 'It was made before Shield v0.15, which began to commit each decision to its payment.' });
      return pasos;
    }
    const comprometida = referenciaDe(decision) === t.reference;
    pasos.push({
      ok: comprometida,
      titulo: 'The decision came before the payment',
      detalle: comprometida
        ? `The payment carried ${corta(t.reference.slice(7))}, the hash of the decision published now. NEAR logged it with the payment, so the decision was not written, or changed, afterwards.`
        : 'The published decision is not the one whose hash the payment carried.',
    });
    const d = JSON.parse(decision);
    if (d.vault.toLowerCase() !== L.vault.toLowerCase() || d.loan.market !== L.market || d.loan.borrower.toLowerCase() !== L.borrower.toLowerCase() || d.pay !== String(t.amount_out || t.amount)) {
      pasos.push({ ok: false, titulo: 'The decision is about this payment', detalle: 'It names another loan, vault or amount.' });
      return pasos;
    }
    if (d.what === 'prefund') {
      pasos.push({ ok: null, titulo: 'Decided as money set aside', detalle: `At a random moment and with a random extra, so its time and size say nothing about the rescue. Block ${d.read.block.toLocaleString('en-US')}.` });
      return pasos;
    }
    if (d.what === 'manual') {
      pasos.push({ ok: null, titulo: 'Asked for by the owner', detalle: `The owner gave the amount in the server's terminal; the rules did not call for it. Loan-to-value then: ${d.plan.ltvPct}%.` });
      return pasos;
    }
    if (d.what === 'guest') {
      pasos.push({ ok: null, titulo: 'Ordered by a guest', detalle: `Somebody with a link from the owner pressed the button. The owner had fixed the loan and the amount, and the rules did not call for it. Loan-to-value then: ${d.plan.ltvPct}%.` });
      return pasos;
    }
    const { fallos, plan: hecho, habia, falto } = rehacerDecision(d, JSON.parse(L.strategy), plan);
    const deuda = resumida(unidades(BigInt(d.read.debt)), 2);
    pasos.push({
      ok: !fallos.length,
      titulo: 'The decision follows the sealed rules',
      detalle: fallos.length
        ? `Computed again here, it does not hold: ${fallos.join('; ')}.`
        : `At block ${d.read.block.toLocaleString('en-US')} the loan owed ${deuda} ${simbolo}, ${aPct(hecho.ltv).toFixed(1)}% of its collateral.${d.read.lower24hPrice ? ` The 24/7 market ${d.read.lower24hPrice.market} already traded lower.` : ''}${d.plan.assumedDropPct ? ` With the ${d.plan.assumedDropPct}% drop the rules assume, that is ${aPct(hecho.ltvPrevisto).toFixed(1)}%` : ' That is'}, over the ${aPct(hecho.disparo).toFixed(1)}% trigger. Computed again here, the repayment is the same: ${resumida(unidades(hecho.repago))} ${simbolo}.${habia > 0n ? ` The vault already held ${resumida(unidades(habia))}.` : ''}${falto > 0n ? ` This payment covered ${resumida(unidades(BigInt(d.pay)))} of it: the reserve held no more, or its owner's signed rules let no more out at once.` : ''}`,
    });
    return pasos;
  }
  const ZEC = 'nep141:zec.omft.near';
  /**
   * What NEAR's receipt says about the ZEC that was sold for a rescue (its invisible collateral): `u` is the rescue,
   * `v` the sale's receipt and `pago` the payment's, both already known to be in NEAR's log. The payment carried the
   * hash of a decision that names the sale, and the sale is an earlier leaf of the log.
   */
  function revisarVenta(u, v, pago, decision) {
    const t = v.terminos, c = u.collateral, m = MONEDAS[u.asset];
    const d = decision ? JSON.parse(decision).sold : null;
    const vendido = resumida(unidades(BigInt(t.amount || 0), 8), 8), comprado = resumida(unidades(BigInt(t.amount_out || t.min_amount_out || 0)), 4);
    const esta = t.type === 'swap' && t.origin_asset === ZEC && Boolean(m) && t.destination_asset === m.asset && v.id === c.nearOperation && t.confidential === true;
    const nombrada = Boolean(d) && d.nearOperation === v.id && d.amount === t.amount && (!t.amount_out || d.got === t.amount_out);
    const antes = BigInt(v.hoja) < BigInt(pago.hoja);
    const n = (x) => Number(x).toLocaleString('en-US');
    return [{
      ok: esta,
      titulo: 'ZEC nobody had seen was sold for it',
      detalle: esta
        ? `${vendido} ZEC became ${comprado} ${u.asset} inside a confidential balance. It is leaf ${n(v.hoja)} of NEAR's public log, and it names no account. Until this rescue, nothing said that this loan had ZEC behind it.`
        : 'The receipt is genuine, but it is not of a sale of ZEC in a confidential balance.',
    }, {
      ok: nombrada && antes,
      titulo: 'This sale, and for this rescue',
      detalle: !nombrada ? 'The decision that the payment vouches for names another sale, or none.'
        : !antes ? 'NEAR logged the sale after the payment.'
          : `The decision whose hash the payment carried names this very sale, and NEAR logged it before the payment (leaf ${n(pago.hoja)}).`,
    }];
  }
  const corta = (h) => `${h.slice(0, 6)}…${h.slice(-4)}`;

  global.shieldComprobar = { sello, casaDe, direccionVault, leerRecibo, recibido, rehacerDecision, revisarPago, revisarVenta, unidades, resumida, MONEDAS, TOPICO_CREADA, TOPICO_DEFENDIDA, TOPICO_TRANSFER };
})(typeof window !== 'undefined' ? window : globalThis);
