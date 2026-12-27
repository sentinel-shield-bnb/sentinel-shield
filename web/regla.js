// The loan on one line: the price now, where everybody sees it break and, if there is something hidden behind it,
// where it breaks for real. The same one for the owner's loan and for anybody's.
(function () {
  'use strict';
  const usd = (x) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nodo = (tag, clase) => { const e = document.createElement(tag); e.className = clase; return e; };
  const partes = new WeakMap();
  function hacer(r) {
    const via = nodo('div', 'via'), p = { aire: nodo('i', 'aire'), escudo: nodo('i', 'escudo'), publica: nodo('i', 'm'), real: nodo('i', 'm v'), hoy: nodo('i', 'm hoy'), arriba: nodo('span', 'arriba pub'), abajo: nodo('span', 'abajo mio') };
    via.append(p.aire, p.escudo);
    r.replaceChildren(p.arriba, via, p.publica, p.real, p.hoy, p.abajo);
    partes.set(r, p);
    return p;
  }
  /**
   * `precio`, now; `limite`, where everybody sees it break; `real`, where it does with what is hidden, 0 if that could
   * pay all of it, or null if there is nothing. With `escala`, the line keeps the ends it had and only the marks move.
   * Returns its ends, or null if there is no loan to draw.
   */
  window.shieldRegla = (r, { precio, limite, real = null, escala = null }) => {
    r.hidden = !(limite > 0 && precio > 0);
    if (r.hidden) return null;
    const p = partes.get(r) || hacer(r), hay = real != null && real < limite - 0.005, bajo = hay ? real : limite, tope = Math.max(precio, limite);
    const { desde, hasta } = escala || { desde: Math.max(0, bajo - (tope - bajo) * 0.45), hasta: tope };
    const x = (v) => Math.max(0, Math.min(100, ((v - desde) / Math.max(0.01, hasta - desde)) * 100));
    p.aire.style.left = p.publica.style.left = `${x(limite)}%`;
    p.aire.style.width = `${Math.max(0, x(precio) - x(limite))}%`;
    p.escudo.style.left = p.real.style.left = `${x(bajo)}%`;
    p.escudo.style.width = `${x(limite) - x(bajo)}%`;
    p.hoy.style.left = `${x(precio)}%`;
    p.escudo.hidden = p.real.hidden = !hay;
    r.classList.toggle('sola', !hay);
    const b = (t) => { const e = document.createElement('b'); e.textContent = t; return e; };
    p.arriba.replaceChildren('Everyone sees it break at ', b(usd(limite)));
    p.abajo.replaceChildren(...(!hay ? [] : real > 0.005 ? ['It really breaks at ', b(usd(real))] : ['What is hidden could pay it all']));
    // each text over its mark, and never out of the card
    for (const [t, en] of [[p.arriba, x(limite)], [p.abajo, x(bajo)]]) t.style.left = `${Math.max(0, Math.min(r.clientWidth - t.offsetWidth, (r.clientWidth * en) / 100 - t.offsetWidth / 2))}px`;
    return { desde, hasta };
  };
  /** What `r` dollars could pay of a debt: Lista keeps no loan under its minimum, so it is all of it or down to that. */
  window.shieldAguanta = (r, { deuda, minimo = 0 }) => (r >= deuda ? deuda : Math.min(r, Math.max(0, deuda - minimo)));
})();
