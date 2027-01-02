// «Save it yourself»: it orders a small and real rescue from the enclave, follows it and leads to its proof.
// The button is open to everyone while the owner keeps it so. Whoever has a code from the owner goes first:
// it travels after the #, so no server sees it in the address, and only the enclave gets it from here.
(function () {
  'use strict';
  const C = window.shieldComprobar;
  const T = window.shieldTee;
  const $ = (id) => document.getElementById(id);
  const RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
  const app = window.shieldApp;
  let codigo = app.codigo();
  let origen = null;
  let maquina = null; // what this browser found out about the enclave: {ok, texto}
  let turno = null;

  function el(tag, attrs, ...hijos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else e.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) e.append(h instanceof Node ? h : String(h));
    return e;
  }
  const titulo = (t, d) => el('p', { class: 'titulo' }, t, d ? ' ' : null, d ? el('span', {}, d) : null);
  const letra = (...x) => el('p', { class: 'letra' }, ...x);
  const enlace = (href, t) => el('a', { href, ...(/^https:/.test(href) ? { target: '_blank', rel: 'noopener' } : {}) }, t);
  const tx = (h, t) => enlace(`https://bscscan.com/tx/${h}`, t);
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const boton = (t, f, clase = 'boton') => {
    const b = el('button', { type: 'button', class: clase }, t);
    b.addEventListener('click', f);
    return b;
  };
  const pintar = (...x) => $('caja').replaceChildren(...x.filter(Boolean));
  const plural = (n, t) => `${n} ${t}${n === 1 ? '' : 's'}`;

  async function pedir(m) {
    const r = await fetch(`${origen}/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...(codigo ? { code: codigo } : {}), ...m }) });
    if (r.status === 429) throw new Error('Too many questions at once. Try again in a minute.');
    if (!r.ok) throw new Error('The enclave did not take it.');
    return r.json();
  }
  const enCurso = async () => {
    const r = await fetch(`${origen}/datos/live.json`, { cache: 'no-store' });
    return r.ok ? (await r.json()).run : null;
  };

  /** The rescue's transaction, read by this browser from a BNB Chain node. */
  async function reciboBnb(hash) {
    for (let i = 0; i < 8; i++) {
      for (const url of RPCS) {
        try {
          const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [hash] }) });
          const x = (await r.json()).result;
          if (x) return x;
        } catch (e) {
          // the other one, or the next round
        }
      }
      await espera(1500);
    }
    return null;
  }

  /** The five steps. `leido`: what this browser read from BNB Chain at the end. */
  function pintarPasos(run, leido) {
    const n = ['asked', 'reading', 'paying', 'paid', 'done'].indexOf(run.state);
    const pasos = [
      ['Your browser checks the machine', maquina ? maquina.texto : 'Reading Intel’s signature…', Boolean(maquina && maquina.ok)],
      ['The enclave takes your order', n > 1 ? 'It read the loan, and the loan’s own defense isn’t due.' : 'It reads the loan first: its own defense goes before you.', n > 1],
      [`NEAR Intents pays ${run.amount} ${run.asset || 'USDC'} from the confidential balance`, n > 2 ? 'Paid, to an address with no history.' : n === 2 ? 'To an address nobody has used. You’ll see which one when its vault exists.' : '', n > 2],
      ['One transaction creates the vault and pays the loan back', n > 3 ? 'The address is public now. It wasn’t before.' : n === 3 ? 'Sent straight to those who build the blocks.' : '', n > 3],
      ['Your browser reads it from BNB Chain', leido || '', Boolean(leido)],
    ];
    const actual = pasos.findIndex(([, , hecho], i) => i > 0 && !hecho);
    $('pasos').replaceChildren(...pasos.map(([t, q, hecho], i) => el('li', { class: hecho ? 'si' : i === actual ? 'ahora' : null }, el('strong', {}, t), q ? el('span', {}, q) : null)));
  }

  /** The website copies the enclave's public files every minute: until it has this rescue's proof, it waits. */
  async function esperarPrueba(vault, b) {
    const inicio = Date.now();
    while (Date.now() - inicio < 5 * 60_000) {
      try {
        const d = await (await fetch('datos/defensa.json', { cache: 'no-store' })).json();
        const x = (d.loans || []).find((y) => y.vault.toLowerCase() === vault.toLowerCase());
        // NEAR's receipt usually comes with it. If it is late, the rest can be checked without it
        if (x && x.lastRescue && (x.lastRescue.proof || Date.now() - inicio > 150_000)) break;
      } catch (e) {
        // next round
      }
      await espera(5000);
    }
    b.replaceWith(el('a', { class: 'boton secundario', href: `verificar.html#vault=${vault}` }, 'See its proof'));
  }

  async function terminado(run, segundos) {
    const usd = run.asset || 'USDC';
    const falta = el('button', { type: 'button', class: 'boton secundario', disabled: true }, 'The proof is on its way…');
    pintar(
      titulo('Done', segundos ? `in ${plural(segundos, 'second')}` : null),
      el('p', { class: 'grande' }, `${C.resumida(run.debtBefore, 2)} → ${C.resumida(run.debtAfter, 2)} ${usd}`),
      letra('That’s the debt of our loan, before and after. Nobody sold a share, and nobody took a penalty.'),
      el('dl', {},
        el('div', {}, el('dt', {}, 'Sealed address'), el('dd', {}, enlace(`https://bscscan.com/address/${run.vault}`, `${run.vault.slice(0, 8)}…${run.vault.slice(-6)}`))),
        run.paymentTx ? el('div', {}, el('dt', {}, 'Payment'), el('dd', {}, tx(run.paymentTx, 'on BscScan'))) : null,
        el('div', {}, el('dt', {}, 'Rescue'), el('dd', {}, tx(run.rescueTx, 'on BscScan')))),
      el('div', { class: 'botones' }, el('a', { class: 'boton', href: 'judges.html', 'data-tras': 'save' }), falta),
      letra('The proof has the sealed rules, NEAR’s receipt and the order you gave. It takes a minute or two to get here.'));
    app.hecho('save');
    pintarPasos(run);
    esperarPrueba(run.vault, falta);
    const r = await reciboBnb(run.rescueTx);
    if (r) pintarPasos(run, r.status === '0x1' ? `In block ${Number(BigInt(r.blockNumber)).toLocaleString('en-US')}, and it went through.` : 'The transaction is there, and it failed.');
  }

  async function seguir(run, ajeno) {
    // the enclave's clock and this one may differ: a running rescue starts counting from where it is
    const llevaba = Date.now() - Date.parse(run.asked);
    const inicio = Date.now() - (llevaba > 0 && llevaba < 600_000 ? llevaba : 0);
    const reloj = el('p', { class: 'reloj', role: 'timer', 'aria-live': 'off' }), quedan = window.shieldCuentaAtras({ tope: 150, pagado: 30 }, inicio);
    const dice = letra(ajeno ? 'One at a time. This page follows it, and then it’s your turn.' : 'It usually takes less. You can leave this page: it goes on without you.');
    pintar(titulo(ajeno ? 'Another one is running' : 'Your rescue is running'), reloj, dice);
    const pone = () => {
      const q = quedan.lee();
      reloj.textContent = `${Math.floor(q / 60)}:${String(q % 60).padStart(2, '0')}`;
      if (!q) dice.textContent = 'Any moment now. It goes on by itself.';
    };
    pone();
    const tic = setInterval(pone, 250);
    let fallos = 0;
    let ultimo = run;
    try {
      for (;;) {
        pintarPasos(ultimo);
        if (ultimo.state === 'done' || ultimo.state === 'failed') break;
        await espera(1500);
        try {
          const x = await enCurso();
          if (x && x.id === run.id) ultimo = x;
          if (ultimo.state === 'paid') quedan.pagado();
          fallos = 0;
        } catch (e) {
          fallos += 1;
          if (fallos > 40) throw new Error('The enclave stopped answering. The rescue goes on without this page: look at the live data in a few minutes.');
        }
      }
    } finally {
      clearInterval(tic);
    }
    try {
      turno = await pedir({});
    } catch (e) {
      // it only decides whether there is a way back to the button
    }
    if (ultimo.state === 'done') {
      const t = ultimo.steps && ultimo.steps.done ? Math.round((Date.parse(ultimo.steps.done) - Date.parse(ultimo.asked)) / 1000) : null;
      return terminado(ultimo, t);
    }
    $('pasos').replaceChildren();
    pintar(titulo('It didn’t go through'),
      el('p', {}, 'The loan is as it was, or its own defense had to come first. If anything was paid, it waits in one of this loan’s vaults and the next rescue uses it.'),
      el('div', { class: 'botones' }, boton('Back to the button', empezar)));
  }

  async function lanzar(b) {
    b.disabled = true;
    b.textContent = 'Sending your order…';
    try {
      turno = await pedir({ launch: true });
      if (turno.run) return await seguir(turno.run);
      return mostrar();
    } catch (e) {
      pintar(titulo('Not sent'), el('p', { class: 'error' }, e.message), el('div', { class: 'botones' }, boton('Try again', empezar)));
    }
  }

  const hace = (iso) => {
    const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
    return m < 2 ? 'a moment ago' : m < 90 ? `${m} minutes ago` : m < 36 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`;
  };
  /** The last one that anybody launched, for whoever has to wait. */
  async function elUltimo(p) {
    const x = await enCurso().catch(() => null);
    if (x && x.state === 'done') p.replaceChildren(`The last one went off ${hace(x.asked)}: ${x.amount} ${x.asset || 'USDC'}. `, enlace(`verificar.html#vault=${x.vault}`, 'See it, with its proof'), '.');
  }

  function mostrar() {
    const t = turno;
    const ultimo = letra('Meanwhile, ', enlace('verificar.html', 'check a rescue that already happened'), '.');
    if (!t.valid) return pintar(titulo('The button is closed now'), el('p', {}, 'Its owner opens it from time to time, because every press spends real money. All the rescues it has launched are in the list, with their proofs.'), ultimo);
    const cuenta = t.open ? null : `${plural(t.left, 'rescue')} left`;
    if (t.reason === 'busy') {
      pintar(titulo('Another one is running', cuenta));
      return enCurso().then((r) => r && seguir(r, true)).catch(() => {});
    }
    const no = {
      used: t.open ? ['That was the last one', 'The owner set aside a number of rescues for this button, and they are all done. The list has every one, with its proof.'] : ['This link is used up', 'Its rescues are done. They are all in the list, with their proofs.'],
      wait: ['A short wait', `Shield only takes some of these an hour, and keeps the rest of its limit for the loan. The next one can start in ${plural(t.wait, 'minute')}.`],
      closed: ['Not right now', 'The loan’s own defense comes first. Try again in a while.'],
      new: ['Almost ready', 'It has just been opened. The enclave gets to it on its next round, in a minute or two.'],
    }[t.reason];
    if (t.reason === 'new') setTimeout(() => { if (turno === t) empezar(); }, 20000);
    if (no) {
      elUltimo(ultimo);
      return pintar(titulo(no[0], t.reason === 'used' ? null : cuenta), el('p', {}, no[1]), el('div', { class: 'botones' }, t.reason === 'used' ? null : boton('Look again', empezar, 'boton secundario')), ultimo);
    }
    const b = boton(`Launch a rescue of ${t.amount} USDC`, () => lanzar(b));
    pintar(titulo(t.open ? 'It’s your turn' : t.name, cuenta), el('p', {}, 'Nothing to sign and nothing to pay. It’s our loan and our money.'), el('div', { class: 'botones' }, b));
  }

  async function empezar() {
    $('pasos').replaceChildren();
    pintar(titulo('Asking the enclave…'));
    try {
      if (!origen) {
        const r = await fetch('tee-app.json', { cache: 'no-store' });
        if (!r.ok) return pintar(titulo('Not open yet'), el('p', {}, 'The button talks to Shield’s enclave, and there is none yet.'));
        const o = String((await r.json()).origen).replace(/\/+$/, '');
        if (!/^https:\/\/[a-z0-9.-]+\.phala\.network$/.test(o)) throw new Error('This website names no enclave that can be trusted.');
        origen = o;
      }
      turno = await pedir({});
      // a code that opens nothing any more: there is still the button for everyone
      if (!turno.valid && codigo) {
        codigo = null;
        turno = await pedir({});
      }
      mostrar();
    } catch (e) {
      pintar(titulo('The enclave doesn’t answer'), el('p', { class: 'error' }, /fetch|load|network/i.test(e.message) ? 'It may be restarting. Try again in a minute.' : e.message), el('div', { class: 'botones' }, boton('Try again', empezar)));
    }
  }

  // the machine is checked once, beside everything else: the same check as the enclave's page
  T.comprobarPublicado().then((x) => {
    if (!x.app) return;
    maquina = x.resultado.ok ? { ok: true, texto: 'It runs the published code: Intel’s signature is right.' } : { ok: false, texto: 'Something doesn’t match. See the enclave’s page.' };
  }).catch(() => { maquina = { ok: false, texto: 'It can’t be checked right now. The enclave’s page says more.' }; });
  empezar();
})();
