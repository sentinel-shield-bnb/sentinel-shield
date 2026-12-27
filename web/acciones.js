// A stock's mark: its icon if there is one in acciones/, and if not, its letters. The names and logos
// belong to each company and are here only to tell one stock from another.
(function () {
  'use strict';
  const HAY = 'AAPL AMZN GLD GOOGL META MSFT NVDA QQQ SPCX SPY TSLA'.split(' ');
  const NOMBRES = {
    AAPL: 'Apple', AMD: 'AMD', AMZN: 'Amazon', ARM: 'Arm', AVGO: 'Broadcom', BABA: 'Alibaba', COIN: 'Coinbase', CRCL: 'Circle', GLD: 'Gold fund', GME: 'GameStop', GOOGL: 'Google', HOOD: 'Robinhood', IBM: 'IBM', INTC: 'Intel', JPM: 'JPMorgan',
    LLY: 'Eli Lilly', META: 'Meta', MSFT: 'Microsoft', MSTR: 'Strategy', MU: 'Micron', NFLX: 'Netflix', NVDA: 'NVIDIA', ORCL: 'Oracle', PLTR: 'Palantir', QQQ: 'Nasdaq 100', SPCX: 'SpaceX', SPY: 'S&P 500', TSLA: 'Tesla', TSM: 'TSMC',
  };
  /** What people call it: NVIDIA, for NVDAB. */
  window.shieldNombre = (simbolo) => { const s = String(simbolo).replace(/B$/, ''); return NOMBRES[s] || s; };
  /** `simbolo`: the token's, that ends in B on BNB Chain (NVDAB is NVIDIA's share). */
  window.shieldAccion = (simbolo) => {
    const s = String(simbolo).replace(/B$/, '');
    const e = document.createElement(HAY.includes(s) ? 'img' : 'span');
    e.className = 'accion';
    if (e.tagName === 'IMG') { e.src = `acciones/${s}.png`; e.alt = ''; e.width = e.height = 32; } else { e.textContent = s.slice(0, 2); e.setAttribute('aria-hidden', 'true'); }
    return e;
  };
})();
