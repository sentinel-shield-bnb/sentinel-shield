// Entry for web/dcap.js: Phala's pure-JS dcap-qvl, bundled for the browser, plus the one helper the
// owner's page needs. Rebuild: deploy/construir_dcap.sh (pinned versions).
const { verify, Quote } = require('@phala/dcap-qvl');
const hexABytes = (h) => Uint8Array.from(String(h).replace(/^0x/, '').match(/../g).map((x) => parseInt(x, 16)));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
/** Verifies an Intel TDX quote with Intel-signed collateral: {status, advisory_ids, reportData, rtMr3, mrTd}. */
function verificarCita(quoteHex, collateral, ahora = Math.floor(Date.now() / 1000)) {
  const r = verify(hexABytes(quoteHex), collateral, ahora);
  const td = (r.report.asTd10 && r.report.asTd10()) || (r.report.asTd15 && r.report.asTd15() && r.report.asTd15().base) || null;
  if (!td) throw new Error('not an Intel TDX quote');
  return { status: r.status, advisory_ids: r.advisory_ids || [], reportData: hex(td.reportData), rtMr3: hex(td.rtMr3), mrTd: hex(td.mrTd) };
}
globalThis.shieldDcap = { verificarCita, Quote };
