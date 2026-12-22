// Entry for web/near.js: the check of a NEAR payment receipt (agente/src/recibo.mjs, on NEAR's own
// SDK), bundled for the browser. Rebuild it with deploy/construir_web.sh (pinned versions).
import { comprobarPrueba, referenciaDe } from "../agente/src/recibo.mjs";
globalThis.shieldNear = { comprobarPrueba, referenciaDe };
