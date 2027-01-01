// The city at night: the week a share has had, one building per stretch, whose roof is the price and whose
// windows are lit if New York was trading then. Over it, the line below which a loan can be liquidated. On the
// front page it is one to play with (inicio.js); in the visit and in the app, the visitor's (visita.js, usar.js).
(function () {
  'use strict';
  const SEMANA = 7 * 86_400_000;
  const dos = (x) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const suerte = (i, j) => { const x = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return x - Math.floor(x); };

  /**
   * `raya`: the label of the line, and `dice` what it says. `quieta`: the drawing keeps its scale while the line moves.
   * `aire`: how much sky there is over the highest roof. */
  window.shieldCiudad = ({ lienzo, raya, quieta = false, aire = 1.05, dice = (l) => `Liquidated below $${dos(l)}` }) => {
    const g = lienzo.getContext('2d');
    const d = { precios: [], ahora: null, limite: null, tras: null };
    let serie = []; // one per building: [price, whether New York was trading]
    let ancho = 0, alto = 0;

    /** Before the watcher's first look, the first price stands in. */
    function levantar() {
      const n = ancho && ancho < 520 ? 28 : 56, tramo = SEMANA / n;
      if (!d.precios.length) { serie = []; return; }
      const fin = d.precios[d.precios.length - 1][0];
      let va = d.precios[0][1];
      serie = Array.from({ length: n }, (_, i) => {
        const hasta = fin - (n - 1 - i) * tramo;
        const p = d.precios.filter((q) => q[0] <= hasta && q[0] > hasta - tramo).pop();
        if (p) va = p[1];
        const trabaja = [0, 1, 2, 3, 4, 5].filter((k) => window.shieldCielo.abierta(hasta - ((k + 0.5) * tramo) / 6)).length;
        return [va, trabaja >= 2];
      });
    }

    function pintar() {
      if (!ancho) return;
      const noche = document.documentElement.dataset.hora === 'noche';
      const cielo = g.createLinearGradient(0, 0, 0, alto);
      cielo.addColorStop(0, '#060807');
      cielo.addColorStop(1, noche ? '#12241b' : '#1f4632');
      g.fillStyle = cielo; g.fillRect(0, 0, ancho, alto);
      raya.hidden = !d.limite || !serie.length;
      if (!serie.length) return;
      const p = serie.map((x) => x[0]);
      if (d.tras) p.push(...d.tras); // what a practice fall adds to the week
      else if (d.ahora) p[p.length - 1] = d.ahora;
      const tope = Math.max(...p) * aire, suelo = (quieta ? Math.min(...p.slice(0, serie.length)) * 0.5 : Math.min(d.limite || Infinity, Math.min(...p) * 0.8)) * 0.93;
      const y = (v) => ((tope - v) / (tope - suelo)) * alto;
      const b = ancho / p.length, hueco = b > 9 ? 1.5 : 1;
      p.forEach((v, i) => {
        const abierta = i < serie.length && serie[i][1], techo = y(v), x = i * b;
        const muro = g.createLinearGradient(0, techo, 0, alto);
        muro.addColorStop(0, abierta ? '#264635' : '#192a21');
        muro.addColorStop(1, abierta ? '#101c16' : '#0b130f');
        g.fillStyle = muro;
        g.fillRect(x, techo, b - hueco, alto - techo);
        if (suerte(i, 5) > 0.55) { const h = y(v * (1 + 0.004 + 0.012 * suerte(i, 6))); g.fillRect(x + (b - hueco) / 2 - 0.5, h, b > 9 ? 1.5 : 1, techo - h); }
        // the roofs, one after another, are the week's chart
        g.fillStyle = abierta ? '#66df9c' : '#3e9e70';
        g.fillRect(x, techo, b - hueco, 2);
        const cols = b > 9 ? 2 : 1, lado = b > 9 ? 2.6 : 2, paso = b > 9 ? 9 : 8;
        for (let k = 0; k < cols; k++) for (let j = 0; techo + 9 + j * paso < alto - 3; j++) {
          const s = suerte(i + 1, j * 3 + k);
          if (s < 0.35) continue;
          g.fillStyle = abierta && s < 0.86 ? `rgba(169,220,192,${0.55 + 0.45 * suerte(j, i + k)})` : 'rgba(2,3,3,0.45)';
          g.fillRect(x + (b - hueco) * ((k + 1) / (cols + 1)) - lado / 2, techo + 9 + j * paso, lado, lado + 1);
        }
      });
      if (!d.limite) return;
      const h = Math.max(20, Math.min(alto - 3, y(d.limite)));
      const trazo = (color, grosor, guion) => { g.beginPath(); g.moveTo(0, h); g.lineTo(ancho, h); g.setLineDash(guion); g.lineWidth = grosor; g.strokeStyle = color; g.stroke(); g.setLineDash([]); };
      trazo('rgba(6,8,7,0.85)', 6, []);
      trazo('#f2937f', 2.5, [7, 5]);
      raya.textContent = dice(d.limite);
      raya.style.top = `${h - 16}px`;
    }

    function medir() {
      const r = lienzo.parentElement.getBoundingClientRect(), k = Math.min(3, devicePixelRatio || 1);
      ancho = r.width; alto = r.height;
      lienzo.width = Math.round(ancho * k); lienzo.height = Math.round(alto * k);
      g.setTransform(k, 0, 0, k, 0, 0);
      levantar();
      pintar();
    }
    new ResizeObserver(medir).observe(lienzo.parentElement);
    new MutationObserver(pintar).observe(document.documentElement, { attributes: true, attributeFilter: ['data-hora'] });
    /** Changes what is drawn: `precios` ([time, price], look by look), `ahora`, `limite`, `tras`. */
    return (cambio) => { Object.assign(d, cambio); if (cambio.precios) levantar(); pintar(); };
  };
})();
