// What is open right now for a visitor: real money of ours to borrow (prestado.js), and an agent of their own
// (privado.js). The pages that lead to either say that it is there; if the enclave says otherwise, or doesn't answer,
// they show what is written for that instead.
(function () {
  'use strict';
  const poner = (que, hay) => { for (const e of document.querySelectorAll(`[data-${que}]`)) e.hidden = (e.dataset[que] === 'si') !== hay; };
  (async () => {
    let origen;
    try { origen = String((await (await fetch('tee-app.json', { cache: 'no-store' })).json()).origen).replace(/\/+$/, ''); } catch (e) { poner('mesa', false); poner('gente', false); return; }
    const pedir = async (ruta, init) => { try { const r = await fetch(origen + ruta, { cache: 'no-store', ...init }); return r.ok ? await r.json() : {}; } catch (e) { return {}; } };
    pedir('/trial', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then((s) => poner('mesa', s.open === true && s.reason !== 'closed'));
    pedir('/people').then((s) => poner('gente', s.open === true));
  })();
})();
