// A stock's mark: its icon if there is one in acciones/, and if not, its letters. The names and logos
// belong to each company and are here only to tell one stock from another.
(function () {
  'use strict';
  const HAY = 'AAPL AMZN GLD GOOGL META MSFT NVDA QQQ SPCX SPY TSLA'.split(' ');
  /** `simbolo`: the token's, that ends in B on BNB Chain (NVDAB is NVIDIA's share). */
  window.shieldAccion = (simbolo) => {
    const s = String(simbolo).replace(/B$/, '');
    const e = document.createElement(HAY.includes(s) ? 'img' : 'span');
    e.className = 'accion';
    if (e.tagName === 'IMG') { e.src = `acciones/${s}.png`; e.alt = ''; e.width = e.height = 32; } else { e.textContent = s.slice(0, 2); e.setAttribute('aria-hidden', 'true'); }
    return e;
  };
})();
