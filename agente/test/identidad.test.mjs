import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Interface, Wallet } from "ethers";
import { anotarEstado } from "../src/estado.mjs";
import { FICHA, Identidad, REGISTRO_ERC8004, URI_FICHA, declaracion, publicarFicha } from "../src/identidad.mjs";
import { ARCHIVO_WEB } from "../src/traslado.mjs";

const iface = new Interface(["event Registered(uint256 indexed agentId, string agentURI, address indexed owner)"]);
const clave = () => {
  const k = generateKeyPairSync("ed25519");
  return { privateJwk: k.privateKey.export({ format: "jwk" }), publicJwk: k.publicKey.export({ format: "jwk" }) };
};

function casa() {
  const datos = mkdtempSync(join(tmpdir(), "shield-id-"));
  const web = join(datos, "web");
  mkdirSync(web);
  const w = Wallet.createRandom();
  const evento = (id, dueno = w.address) => ({ address: REGISTRO_ERC8004, transactionHash: `0x${"a".repeat(64)}`, ...iface.encodeEventLog("Registered", [id, URI_FICHA, dueno]) });
  const llamadas = [];
  const keeper = {
    logs: [], falla: null, existe: () => true, direccion: () => w.address, cartera: () => null,
    proveedor: { getBlockNumber: async () => 100, getLogs: async (f) => { llamadas.push(["getLogs", f.fromBlock]); return keeper.logs; } },
    enviar: async (c, metodo, args) => {
      llamadas.push([metodo, ...args]);
      if (keeper.falla) throw keeper.falla;
      return { hash: `0x${"b".repeat(64)}`, r: { logs: [evento(425651n)] } };
    },
  };
  const id = new Identidad({ datos, web, keeper, decir: () => {} });
  id.registro = { connect: () => null };
  return { datos, web, w, keeper, llamadas, id, evento };
}

test("the agent registers once, and its ID leads to a file its own key signs", async () => {
  const { datos, web, w, llamadas, id } = casa();
  const k = clave();
  writeFileSync(join(datos, "clave-grant.json"), JSON.stringify(k));
  assert.equal(publicarFicha({ datos, web }), false, "no ID, no file");
  const x = await id.registrar();
  assert.deepEqual([x.agentId, x.wallet, x.nueva], ["425651", w.address, true]);
  assert.equal((await id.registrar()).nueva, false);
  assert.deepEqual(llamadas, [["register", "https://shield.h10xindex.xyz/datos/agente.json"]]);
  const f = JSON.parse(readFileSync(join(web, FICHA), "utf8"));
  assert.ok(ARCHIVO_WEB.test(FICHA));
  assert.deepEqual(f.registrations, [{ agentId: 425651, agentRegistry: `eip155:56:${REGISTRO_ERC8004}` }]);
  const firma = (g) => verify(null, Buffer.from(declaracion({ agentId: g.registrations[0].agentId, wallet: g.wallet.split(":")[2] })), createPublicKey({ key: g.proof.jwk, format: "jwk" }), Buffer.from(g.proof.signature, "base64url"));
  assert.ok(firma(f));
  assert.ok(!JSON.stringify(f).includes(k.privateJwk.d));
  // written again only when the agent's key changes
  assert.equal(publicarFicha({ datos, web }), false);
  const otra = clave();
  writeFileSync(join(datos, "clave-grant.json"), JSON.stringify(otra));
  assert.equal(publicarFicha({ datos, web }), true);
  const g = JSON.parse(readFileSync(join(web, FICHA), "utf8"));
  assert.equal(g.proof.jwk.x, otra.publicJwk.x);
  assert.ok(firma(g));
});

test("a registration cut halfway is found on the chain, not made twice", async () => {
  const { datos, keeper, llamadas, id, evento } = casa();
  keeper.falla = new Error("the connection was lost");
  await assert.rejects(id.registrar(), /lost/);
  assert.equal(id.guardada(), null);
  keeper.falla = null;
  keeper.logs = [evento(7n, Wallet.createRandom().address), evento(8n)];
  assert.equal((await id.registrar()).agentId, "8");
  assert.deepEqual(llamadas.map((x) => x[0]), ["register", "getLogs"]);
  assert.equal(llamadas[1][1], 100);
  assert.ok(existsSync(join(datos, "identidad.json")));
});

test("the days count one look a minute, and a stop says when it was an update", () => {
  const web = mkdtempSync(join(tmpdir(), "shield-estado-"));
  let ahora = Date.parse("2026-12-25T23:50:00Z");
  const defensa = (version, atras = 30_000) => writeFileSync(join(web, "defensa.json"), JSON.stringify({ version, generatedAt: new Date(ahora - atras).toISOString() }));
  const pasa = (contesta = true) => { const e = anotarEstado({ web, contesta, ahora }); ahora += 60_000; return e; };
  let e;
  for (let i = 0; i < 5; i++) {
    defensa("0.17.1");
    e = pasa();
  }
  ahora -= 60_000;
  pasa(); // the same minute again does not count
  assert.deepEqual(e.days, [{ day: "2026-12-25", looks: 5, answered: 5, awake: 5 }]);
  assert.equal(e.since, "2026-12-25T23:50Z");
  // one slow answer is not a stop
  pasa(false);
  defensa("0.17.1");
  e = pasa();
  assert.deepEqual([e.stops, e.stopped], [[], null]);
  // four minutes stopped, and back with another version, past midnight
  for (let i = 0; i < 4; i++) e = pasa(false);
  assert.equal(e.stopped.from, "2026-12-25T23:57Z");
  defensa("0.18.0");
  e = pasa();
  assert.deepEqual(e.stops, [{ from: "2026-12-25T23:57Z", to: "2026-12-26T00:01Z", update: "0.18.0" }]);
  assert.deepEqual(e.days.map((d) => [d.day, d.looks, d.answered, d.awake]), [["2026-12-25", 10, 6, 6], ["2026-12-26", 2, 1, 1]]);
  // it answers, but it has not read its loans for a while: that is not being awake
  for (let i = 0; i < 4; i++) {
    defensa("0.18.0", 4 * 60_000);
    e = pasa();
  }
  defensa("0.18.0");
  e = pasa();
  assert.equal(e.stops.at(-1).update, undefined);
  assert.equal(e.days.at(-1).answered - e.days.at(-1).awake, 4);
});

test("the terminal's check needs nothing installed, and says no to a machine that proves nothing", async () => {
  const raiz = mkdtempSync(join(tmpdir(), "shield-check-"));
  for (const d of ["web", "deploy/enclave"]) mkdirSync(join(raiz, d), { recursive: true });
  for (const f of ["web/keccak.js", "web/tee.js", "web/dcap.js", "deploy/enclave/check.mjs"]) cpSync(new URL(`../../${f}`, import.meta.url), join(raiz, f));
  const correr = () => new Promise((ok) => execFile(process.execPath, [join(raiz, "deploy/enclave/check.mjs"), "--once"], (e, sale) => ok({ codigo: e?.code ?? 0, sale })));
  let r = await correr();
  assert.equal(r.codigo, 0);
  assert.match(r.sale, /publishes no enclave yet/);
  const srv = createServer((q, s) => s.end(JSON.stringify(q.url.startsWith("/attestation") ? { v: 2, quote: "04", event_log: "[]", compose: "{}", canal: "x", dueno: "y", collateral: {} } : { version: "0.18.0", mode: "live", generatedAt: new Date().toISOString() })));
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  writeFileSync(join(raiz, "deploy/enclave/tee-app.json"), JSON.stringify({ origen: `http://127.0.0.1:${srv.address().port}`, compose_hash: "ab".repeat(32), medidas: [] }));
  r = await correr();
  assert.equal(r.codigo, 1);
  assert.match(r.sale, /ok {2}Shield 0\.18\.0 in there read its loans 0 seconds ago, and it pays/);
  assert.match(r.sale, /NO {2}.*\n[\s\S]*Do not trust this machine/);
  srv.close();
  await once(srv, "close");
  r = await correr();
  assert.equal(r.codigo, 1);
  assert.match(r.sale, /does not answer/);
});
