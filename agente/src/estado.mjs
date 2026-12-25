// How awake the enclave is, counted from outside: every minute the website's server asks it for its public
// files (mirror), and here it writes down whether it answered and whether it was still reading its loans.
// The page shows the days and the stops (enclave.html). It counts from the day it was installed: what
// nobody counted is not there.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const ESTADO = "estado.json";
const MIN = 60_000;
/** The defense dates its public file with the last pass that could read its loans. */
const AL_DIA_MS = 3 * MIN;
/** A stop shorter than this is a slow answer, and stays only in the day's count. */
const PARADA_MS = 3 * MIN;
const DIAS = 60;
const PARADAS = 40;

const leer = (r) => {
  try {
    return existsSync(r) ? JSON.parse(readFileSync(r, "utf8")) : null;
  } catch {
    return null;
  }
};
const corto = (ms) => new Date(ms).toISOString().slice(0, 16) + "Z";

/** Adds one look to the count, at most one a minute. `contesta`: whether the enclave answered now. */
export function anotarEstado({ web, contesta, ahora = Date.now() }) {
  const ruta = join(web, ESTADO);
  const e = leer(ruta) ?? { v: 1, since: corto(ahora), last: null, stopped: null, days: [], stops: [] };
  if (e.last && Math.floor(Date.parse(e.last.at) / MIN) >= Math.floor(ahora / MIN)) return e;
  const d = contesta ? leer(join(web, "defensa.json")) : null;
  const vigila = Boolean(d) && ahora - Date.parse(d.generatedAt) < AL_DIA_MS;
  const version = d?.version ?? e.last?.version ?? null;
  const dia = new Date(ahora).toISOString().slice(0, 10);
  let x = e.days.find((y) => y.day === dia);
  if (!x) {
    x = { day: dia, looks: 0, answered: 0, awake: 0 };
    e.days = [...e.days, x].slice(-DIAS);
  }
  x.looks += 1;
  if (contesta) x.answered += 1;
  if (vigila) x.awake += 1;
  if (!vigila) e.stopped ??= { from: corto(ahora), version: e.last?.version ?? null };
  else if (e.stopped) {
    const desde = Date.parse(e.stopped.from);
    // the version it came back with says why it stopped
    if (ahora - desde >= PARADA_MS) e.stops = [...e.stops, { from: e.stopped.from, to: corto(ahora), ...(e.stopped.version && version !== e.stopped.version ? { update: version } : {}) }].slice(-PARADAS);
    e.stopped = null;
  }
  e.last = { at: new Date(ahora).toISOString(), answers: contesta, awake: vigila, version };
  writeFileSync(`${ruta}.tmp`, `${JSON.stringify(e)}\n`, { mode: 0o640 });
  renameSync(`${ruta}.tmp`, ruta);
  return e;
}
