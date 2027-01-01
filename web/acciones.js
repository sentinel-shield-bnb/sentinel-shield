// A stock's mark: its icon if there is one in acciones/, and if not, its letters. The names and logos
// belong to each company and are here only to tell one stock from another.
(function () {
  'use strict';
  const HAY = 'AAPL AMZN GLD GOOGL META MSFT NVDA QQQ SPCX SPY TSLA'.split(' ');
  const NOMBRES = {
    AAPL: 'Apple', AMD: 'AMD', AMZN: 'Amazon', ARM: 'Arm', AVGO: 'Broadcom', BABA: 'Alibaba', COIN: 'Coinbase', CRCL: 'Circle', GLD: 'Gold fund', GME: 'GameStop', GOOGL: 'Google', HOOD: 'Robinhood', IBM: 'IBM', INTC: 'Intel', JPM: 'JPMorgan',
    LLY: 'Eli Lilly', META: 'Meta', MSFT: 'Microsoft', MSTR: 'Strategy', MU: 'Micron', NFLX: 'Netflix', NVDA: 'NVIDIA', ORCL: 'Oracle', PLTR: 'Palantir', QQQ: 'Nasdaq 100', SPCX: 'SpaceX', SPY: 'S&P 500', TSLA: 'Tesla', TSM: 'TSMC',
  };
  /** What isn't a share, and is lent against on Venus: what people call it, its letters, and its mark on a disc of its colour. */
  const MONEDAS = { WBNB: ['BNB', 'BNB', 'B', '#f0b90b', '#0a120e'], BTCB: ['Bitcoin', 'BTC', '₿', '#f7931a', '#fff'], ETH: ['Ether', 'ETH', 'Ξ', '#627eea', '#fff'] };
  /** Its letters, without the B that the shares' tokens end in. */
  window.shieldLetras = (simbolo) => (MONEDAS[simbolo] ? MONEDAS[simbolo][1] : String(simbolo).replace(/B$/, ''));
  /** What people call it: NVIDIA, for NVDAB. */
  window.shieldNombre = (simbolo) => { if (MONEDAS[simbolo]) return MONEDAS[simbolo][0]; const s = String(simbolo).replace(/B$/, ''); return NOMBRES[s] || s; };
  /** `simbolo`: the token's, that ends in B on BNB Chain (NVDAB is NVIDIA's share). */
  window.shieldAccion = (simbolo) => {
    const s = String(simbolo).replace(/B$/, ''), c = MONEDAS[simbolo];
    if (c) { const d = document.createElement('span'); d.className = 'accion moneda'; d.textContent = c[2]; d.style.background = c[3]; d.style.color = c[4]; d.setAttribute('aria-hidden', 'true'); return d; }
    const e = document.createElement(HAY.includes(s) ? 'img' : 'span');
    e.className = 'accion';
    if (e.tagName === 'IMG') { e.src = `acciones/${s}.png`; e.alt = ''; e.width = e.height = 32; } else { e.textContent = s.slice(0, 2); e.setAttribute('aria-hidden', 'true'); }
    return e;
  };
})();
