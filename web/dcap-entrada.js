// Entry for web/dcap.js: Phala's pure-JS dcap-qvl, bundled for the browser, plus the one helper the
// owner's page needs. Rebuild it with deploy/construir_web.sh (pinned versions).
const { verify, Quote } = require('@phala/dcap-qvl');
const hexABytes = (h) => Uint8Array.from(String(h).replace(/^0x/, '').match(/../g).map((x) => parseInt(x, 16)));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
/**
 * Verifies an Intel TDX quote with Intel-signed collateral (dcap-qvl's production policy, which also
 * refuses debug TDs): {status, advisory_ids, reportData, mrTd, rtMr0, rtMr1, rtMr2, rtMr3, tdAttributes}.
 */
function verificarCita(quoteHex, collateral, ahora = Math.floor(Date.now() / 1000)) {
  const r = verify(hexABytes(quoteHex), collateral, ahora);
  const td = (r.report.asTd10 && r.report.asTd10()) || (r.report.asTd15 && r.report.asTd15() && r.report.asTd15().base) || null;
  if (!td) throw new Error('not an Intel TDX quote');
  return {
    status: r.status,
    advisory_ids: r.advisory_ids || [],
    reportData: hex(td.reportData),
    mrTd: hex(td.mrTd),
    rtMr0: hex(td.rtMr0),
    rtMr1: hex(td.rtMr1),
    rtMr2: hex(td.rtMr2),
    rtMr3: hex(td.rtMr3),
    tdAttributes: hex(td.tdAttributes),
  };
}
globalThis.shieldDcap = { verificarCita, Quote };
