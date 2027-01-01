// The front page: a loan to break. Whoever pulls the price down finds that the line where everybody sees it break goes away
// from it, because something that nobody can see pays. The week is NVIDIA's real one, and the amounts are made up; under it,
// what Shield has paid for real.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id), quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dos = (x) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), usd = (x) => `$${dos(x)}`;

  // ----- the example: it pays when the debt is 71 % of what the shares are worth, down to 62 %, and Lista's limit is 75 %
  const DEBE = 600, GUARDA = 300, LIMITE = 0.75, DISPARO = 0.71, OBJETIVO = 0.62, AHORA = 0.659;
  const E = { precio: 140, caida: 0, peor: 0, dueno: false }, acciones = () => DEBE / (AHORA * E.precio);
  /** What is owed after the worst price so far, and how many times it has been paid. */
  function cuentas() {
    const peor = E.precio * (1 - E.peor / 100), n = acciones();
    let debe = DEBE, veces = 0;
    while (peor <= debe / (n * DISPARO)) { debe *= OBJETIVO / DISPARO; veces++; }
    return { debe, veces, rompe: debe / (n * LIMITE), paga: debe / (n * DISPARO), pagado: DEBE - debe };
  }
  const ciudad = window.shieldCiudad({ lienzo: $('ciudad'), raya: $('r-limite'), quieta: true, aire: 1.21, dice: (l) => `It breaks at ${usd(l)}` });
  let linea = 0, viaje = 0;
  /** The line goes to its new place in sight of everybody. */
  function mover(a, cambio) {
    cancelAnimationFrame(viaje);
    const de = linea || a, t0 = performance.now();
    if (quieto || Math.abs(de - a) < 0.01) { linea = a; return ciudad({ ...cambio, limite: a }); }
    const paso = (t) => {
      const x = Math.min(1, Math.max(0, (t - t0) / 650)), y = 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2; // it goes a little too far, and comes back
      linea = de + (a - de) * y;
      ciudad({ ...cambio, limite: linea });
      if (x < 1) viaje = requestAnimationFrame(paso);
    };
    paso(t0);
  }
  function pintar() {
    const c = cuentas(), p = E.precio * (1 - E.caida / 100), pct = Math.round(E.caida), n = 9;
    const tras = Array.from({ length: n }, (_, i) => { const k = (i + 1) / n; return E.precio * (1 - (E.caida / 100) * k) * (1 + 0.007 * Math.sin(i * 2.1) * (1 - k)); });
    mover(c.rompe, { tras });
    $('v-precio').textContent = usd(p);
    $('baja').textContent = E.caida ? `The price falls ${pct}%` : 'Slide it';
    $('caida').style.setProperty('--va', `${(E.caida / 40) * 100}%`);
    $('v-debe').textContent = `$${Math.round(c.debe)}`;
    $('v-rompe').textContent = usd(c.rompe);
    $('v-queda').textContent = `$${Math.round(GUARDA - c.pagado)}, hidden`;
    $('v-paga').textContent = `${usd(c.paga)}, before that`;
    const t = !E.caida && !c.veces ? `Pull the price down to ${usd(c.rompe)}, where everyone can see that it breaks.`
      : !c.veces ? 'Closer. Everyone can see how near it is.'
        : E.caida >= 39.5 ? `${pct}% down, and it is still open. How much is left? Nobody can tell you.`
          : c.veces === 1 ? `It moved. $${Math.round(c.pagado)} of it was just paid, from nowhere.`
            : c.veces === 2 ? "And again. You can't see where it will stop." : `Paid ${c.veces} times now. Keep going.`;
    if ($('dice').textContent !== t) $('dice').textContent = t;
    $('dice').classList.toggle('pagado', c.veces > 0);
  }
  $('caida').addEventListener('input', (e) => { E.caida = Number(e.target.value); E.peor = E.caida ? Math.max(E.peor, E.caida) : 0; pintar(); });
  function mirar(dueno) {
    E.dueno = dueno;
    $('papel').classList.toggle('abierto', dueno);
    $('ve-todos').setAttribute('aria-pressed', !dueno);
    $('ve-dueno').setAttribute('aria-pressed', dueno);
    // what is under a bar isn't told to who can't see the bar
    for (const b of document.querySelectorAll('#papel .barra')) { if (dueno) b.removeAttribute('aria-label'); else b.setAttribute('aria-label', 'Hidden'); b.setAttribute('role', dueno ? 'text' : 'img'); }
  }
  $('ve-todos').addEventListener('click', () => mirar(false));
  $('ve-dueno').addEventListener('click', () => mirar(true));
  mirar(false);
  // whoever comes back to the page finds it as it was at first, and not with the browser's own memory of the slider
  $('caida').value = 0;
  pintar();
  const json = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  json('datos/shield.json').then((d) => {
    const s = (((d && d.stocks) || []).find((x) => x.symbol === 'NVDAB') || {}).series, l = (s || []).filter((x) => x[1] != null);
    if (l.length < 2) return ciudad({ precios: Array.from({ length: 60 }, (_, i) => [Date.now() - (60 - i) * 1e7, 140 + 4 * Math.sin(i * 0.5) + 2 * Math.sin(i * 1.7)]) });
    E.precio = l.at(-1)[1];
    linea = 0;
    ciudad({ precios: l });
    pintar();
  });

  // ----- what there has been
  $('casos').append(...Array.from({ length: 139 }, (_, i) => { const e = document.createElement('i'); if (i < 124) e.className = 'si'; return e; }));
  const dia = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(new Date(iso));
  // the page brings two written in it. Any of our loan's that is newer goes with them, the last one first
  json('datos/defensa.json').then((d) => {
    const ul = $('pagados'), ya = ul.innerHTML.toLowerCase(), l = ((d && d.loans) || []).filter((x) => x.lastRescue && Date.parse(x.lastRescue.at) > Date.parse('2026-12-28') && !ya.includes(x.vault.toLowerCase())).slice(-2).reverse();
    for (const x of l.reverse()) {
      const r = x.lastRescue, li = document.createElement('li'), a = document.createElement('a'), b = document.createElement('b'), i = document.createElement('i'), s = document.createElement('span');
      a.href = `verificar.html#vault=${x.vault}`;
      b.textContent = `${dos(Number(r.repaid))} ${r.asset} of a loan against ${/^WBNB/.test(x.pair) ? 'BNB' : /^NVDA/.test(x.pair) ? 'NVIDIA' : x.pair.split('/')[0]}`;
      i.textContent = 'Check it';
      s.textContent = dia(r.at);
      a.append(b, i, s); li.append(a); ul.prepend(li);
    }
    while (ul.children.length > 3) ul.lastElementChild.remove();
  });
})();
