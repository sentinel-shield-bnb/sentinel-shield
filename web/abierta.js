// Whether there is real money to lend to a visitor right now (prestado.js). The pages that lead to it say that there
// is; if the enclave says otherwise, or doesn't answer, they show what is written for that instead.
(function () {
  'use strict';
  const poner = (hay) => { for (const e of document.querySelectorAll('[data-mesa]')) e.hidden = (e.dataset.mesa === 'si') !== hay; };
  (async () => {
    try {
      const origen = String((await (await fetch('tee-app.json', { cache: 'no-store' })).json()).origen).replace(/\/+$/, '');
      const r = await fetch(`${origen}/trial`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const s = r.ok ? await r.json() : {};
      poner(s.open === true && s.reason !== 'closed');
    } catch (e) { poner(false); }
  })();
})();
