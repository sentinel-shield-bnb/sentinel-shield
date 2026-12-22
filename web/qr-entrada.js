// Entry for web/qr.js: the encoder of the `qr` package (Paul Miller, MIT or Apache-2.0), bundled for
// the browser. Rebuild it with deploy/construir_web.sh (pinned versions).
import encodeQR from 'qr';
/** A text's QR code as rows of true (dark) and false, with a two-module margin. */
globalThis.shieldQr = (texto) => encodeQR(texto, 'raw', { ecc: 'medium', border: 2 });
