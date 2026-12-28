// The public key of a passkey, which an agent has as its owner (web/webauthn.js), and the wallet that keeps it for whoever
// wants one (web/cartera.js). An iPhone doesn't say it when the page asks, and nobody does once the passkey is made.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { aB64u, respuestaDeRegistro, spkiDeFirmas, spkiDeRegistro } from "../../web/webauthn.js";

const sha = (b) => createHash("sha256").update(b).digest();
const ab = (b) => new Uint8Array(b).buffer;
const hex = (b) => Buffer.from(b).toString("hex");
const DICE = { bien: (k) => k, nada: () => null, vacio: () => new ArrayBuffer(0), lanza: () => { throw new TypeError("Illegal invocation"); } };

/** A passkey and what `navigator.credentials` gives of it. `dice`: how the browser answers when it is asked for the public key. */
class Llave {
  constructor({ tipo = "ec", curva = "P-256", dice = "nada" } = {}) {
    const { privateKey, publicKey } = generateKeyPairSync(tipo, tipo === "ec" ? { namedCurve: curva } : { modulusLength: 2048 });
    const jwk = publicKey.export({ format: "jwk" });
    Object.assign(this, { tipo, dice, privada: privateKey, spki: publicKey.export({ format: "der", type: "spki" }), id: randomBytes(20), secreto: randomBytes(32), miradas: 0 });
    // its COSE key: EC2, ES256, P-256, x and y; or RSA, RS256
    this.cose = tipo === "ec" ? Buffer.concat([Buffer.from("a5010203262001215820", "hex"), Buffer.from(jwk.x, "base64url").subarray(0, 32), Buffer.from("225820", "hex"), Buffer.from(jwk.y, "base64url").subarray(0, 32)])
      : Buffer.concat([Buffer.from("a401030339010020590100", "hex"), Buffer.from(jwk.n, "base64url"), Buffer.from("2143010001", "hex")]);
  }

  /** `extension`: something after the key, as the answer of an extension leaves it. */
  nueva({ extension = true } = {}) {
    const cola = extension ? Buffer.concat([Buffer.from("a16b", "hex"), Buffer.from("hmac-secret"), Buffer.from("f5", "hex")]) : Buffer.alloc(0);
    const auth = Buffer.concat([sha("shield.h10xindex.xyz"), Buffer.from([extension ? 0xc5 : 0x45]), Buffer.alloc(20), Buffer.from([0, this.id.length]), this.id, this.cose, cola]);
    const de = (t) => Buffer.concat([Buffer.from([0x60 + t.length]), Buffer.from(t)]);
    const attestationObject = ab(Buffer.concat([Buffer.from([0xa3]), de("fmt"), de("none"), de("attStmt"), Buffer.from([0xa0]), de("authData"), Buffer.from([0x59, auth.length >> 8, auth.length & 255]), auth]));
    const response = { attestationObject, getPublicKeyAlgorithm: () => (this.tipo === "ec" ? -7 : -257) };
    if (this.dice !== "falta") response.getPublicKey = () => DICE[this.dice](ab(this.spki));
    return { rawId: ab(this.id), response, getClientExtensionResults: () => ({ prf: { enabled: true, results: { first: ab(this.secreto) } } }) };
  }

  firma(reto = randomBytes(32)) {
    this.miradas++;
    const auth = Buffer.concat([sha("shield.h10xindex.xyz"), Buffer.from([0x1d]), Buffer.alloc(4)]);
    const cliente = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: Buffer.from(reto).toString("base64url"), origin: "https://shield.h10xindex.xyz" }));
    return {
      rawId: ab(this.id), getClientExtensionResults: () => ({ prf: { results: { first: ab(this.secreto) } } }),
      response: { authenticatorData: ab(auth), clientDataJSON: ab(cliente), signature: ab(sign("sha256", Buffer.concat([auth, sha(cliente)]), this.privada)), userHandle: this.user ? ab(this.user.id) : null },
    };
  }
}

test("the public key of a new passkey, whatever its browser answers when it is asked for it", () => {
  for (const dice of [...Object.keys(DICE), "falta"]) for (const extension of [true, false]) {
    const k = new Llave({ dice }), c = k.nueva({ extension });
    assert.equal(hex(spkiDeRegistro(c.response)), hex(k.spki), `${dice}, ${extension}`);
    assert.equal(respuestaDeRegistro(c, "a", "b").public_key, aB64u(k.spki));
  }
  for (const dice of ["bien", "nada"]) assert.throws(() => spkiDeRegistro(new Llave({ tipo: "rsa", dice }).nueva().response), /not ES256/);
  assert.throws(() => spkiDeRegistro(new Llave({ curva: "P-384", dice: "bien" }).nueva().response), /not ES256/);
});

test("the public key of a passkey made somewhere else comes out of two of its signatures, and of nothing less", async () => {
  for (let i = 0; i < 12; i++) {
    const k = new Llave(), a = k.firma().response, b = k.firma().response;
    assert.equal(hex(await spkiDeFirmas(a, b)), hex(k.spki));
    // somebody else's, one that was touched on the way, and another kind of passkey
    assert.equal(await spkiDeFirmas(a, new Llave().firma().response), null);
    assert.equal(await spkiDeFirmas(a, { ...b, authenticatorData: ab(randomBytes(37)) }), null);
    if (!i) assert.equal(await spkiDeFirmas(...[0, 1].map(() => new Llave({ tipo: "rsa" }).firma().response)), null);
  }
});

/** The page's wallet, in a browser with that passkey and with what it kept from before. `dichos`: what the device is told
 * of the passkey's name, in a browser that has a way to say it. */
function navegador(llave, guardado = new Map(), dichos = null) {
  const f = fileURLToPath(new URL("../../web/cartera.js", import.meta.url));
  const c = vm.createContext({
    TextEncoder, crypto: globalThis.crypto, atob, btoa, location: { hostname: "shield.h10xindex.xyz" },
    localStorage: { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v) },
    navigator: { credentials: { create: async (o) => { llave.user = o.publicKey.user; return llave.nueva(); }, get: async (o) => llave.firma(o.publicKey.challenge) } },
    ...(dichos ? { PublicKeyCredential: { signalCurrentUserDetails: (x) => { dichos.push({ ...x }); return new Promise(() => {}); } } } : {}),
  });
  vm.runInContext(readFileSync(f, "utf8"), c, { filename: f, importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
  return c.shieldCartera;
}

test("a wallet made on an iPhone can have an agent, and so can one that its browser knows nothing of", async () => {
  const llave = new Llave(), direccionDe = (clave) => `0x${clave.slice(-40)}`, publica = aB64u(llave.spki), guardado = new Map();
  const nueva = await navegador(llave, guardado).crear(direccionDe);
  assert.equal(JSON.parse(guardado.get("shield.pasaporte")).publica, publica);
  assert.equal(llave.miradas, 0, "the new passkey isn't asked for anything else");
  // made here a moment ago, it has no agent; opened where nobody has seen it, it may have one that was made somewhere else
  const suAgente = (m) => JSON.parse(m.get("shield.pasaporte")).agente, otro = new Map(), alli = navegador(llave, otro);
  assert.equal(suAgente(guardado), false);
  await alli.abrir(direccionDe, { cualquiera: true });
  assert.equal(suAgente(otro), undefined);
  for (const si of [true, false]) { alli.anotarAgente(si); await alli.abrir(direccionDe); assert.equal(suAgente(otro), si); }
  llave.miradas = 0;
  // as version 0.24.1 left them on an iPhone: the wallet, without its key
  const { publica: _, ...sin } = JSON.parse(guardado.get("shield.pasaporte"));
  guardado.set("shield.pasaporte", JSON.stringify({ ...sin, agente: true }));
  let w = navegador(llave, guardado);
  assert.equal((await w.abrir(direccionDe)).direccion, nueva.direccion);
  assert.equal(w.guardada().publica, undefined);
  assert.deepEqual({ ...await w.averiguar() }, { ...sin, agente: true, publica });
  assert.equal(llave.miradas, 2, "one look to open it, and one more");
  // and once it is known, it stays known
  await navegador(llave, guardado).abrir(direccionDe);
  assert.equal(JSON.parse(guardado.get("shield.pasaporte")).publica, publica);
  // another device, or a browser that forgot everything
  w = navegador(llave);
  assert.equal((await w.abrir(direccionDe, { cualquiera: true })).direccion, nueva.direccion);
  assert.equal((await w.averiguar()).publica, publica);
});

test("a passkey that NEAR Intents doesn't take opens its wallet, and says at once that it can't have an agent", async () => {
  const llave = new Llave({ tipo: "rsa" }), w = navegador(llave);
  assert.match((await w.crear((clave) => `0x${clave.slice(-40)}`)).direccion, /^0x[0-9a-f]{40}$/);
  await assert.rejects(w.averiguar(), /a kind that NEAR Intents doesn't take/);
  assert.equal(llave.miradas, 0);
});

test("each wallet has its name, and the device's list of passkeys says which is which", async () => {
  const direccionDe = (clave) => `0x${clave.slice(-40)}`, corta = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const llave = new Llave(), guardado = new Map(), dichos = [];
  let w = navegador(llave, guardado, dichos);
  const { direccion } = await w.crear(direccionDe, "  My  first\n one ");
  assert.equal(llave.user.name, "My first one");
  const usuario = aB64u(llave.user.id), nombre = `My first one · ${corta(direccion)}`;
  assert.deepEqual(dichos, [{ rpId: "shield.h10xindex.xyz", userId: usuario, name: nombre, displayName: nombre }]);
  // it is said once, and again when it changes
  await w.abrir(direccionDe);
  assert.equal(dichos.length, 1);
  w.nombrar("Savings");
  assert.deepEqual([w.guardada().nombre, dichos[1].name], ["Savings", `Savings · ${corta(direccion)}`]);
  w.nombrar("x".repeat(80));
  assert.equal(w.guardada().nombre.length, 32);
  // the ones from before had no name, nor did the page keep whose they were: opening them is enough
  w = navegador(llave, new Map(), dichos);
  await w.abrir(direccionDe, { cualquiera: true });
  assert.deepEqual([dichos.at(-1).userId, dichos.at(-1).name], [usuario, `Shield wallet · ${corta(direccion)}`]);
  // in a browser with no way to say it, the day and the hour tell one from another
  const otra = new Llave();
  await navegador(otra).crear(direccionDe);
  assert.match(otra.user.name, /^Shield wallet, \d{1,2} [A-Z][a-z]+, \d\d:\d\d$/);
  await navegador(otra).crear(direccionDe, "Mine");
  assert.equal(otra.user.name, "Mine");
});

test("a browser with several wallets has a list of them, and the owner's passkey is never one", async () => {
  const direccionDe = (clave) => `0x${clave.slice(-40)}`, guardado = new Map(), dichos = [], w = (llave) => navegador(llave, guardado, dichos);
  const [a, b, dueno, agente] = Array.from({ length: 4 }, () => new Llave()), id = (l) => aB64u(l.id);
  for (const [l, nombre] of [[a, "Savings"], [b, ""]]) await w(l).crear(direccionDe, nombre);
  const hay = (l) => w(l).todas().map((x) => x.id);
  assert.deepEqual([...hay(a)], [id(b), id(a)], "the last one first");
  // the one that is chosen comes first, with all that was known of it
  w(a).elegir(id(a));
  w(a).anotarAgente(true);
  await w(b).abrir(direccionDe, { cualquiera: true });
  await w(a).abrir(direccionDe, { cualquiera: true });
  assert.deepEqual([w(a).guardada().nombre, w(a).guardada().agente, w(a).guardada().publica, hay(a).length], ["Savings", true, aB64u(a.spki), 2]);
  // versions up to 0.24 kept only the last one: it is the first of the list
  guardado.delete("shield.pasaportes");
  assert.deepEqual([...hay(a)], [id(a)]);
  await w(b).abrir(direccionDe, { cualquiera: true });
  assert.deepEqual([...hay(a)], [id(b), id(a)]);
  w(a).olvidar(id(b));
  assert.deepEqual([...hay(a)], [id(a)]);
  // on the owner's device, while it isn't known which passkey is theirs, none changes its name
  guardado.set("shield.dueno", "si");
  dichos.length = 0;
  dueno.user = { id: randomBytes(16) };
  await w(dueno).abrir(direccionDe, { cualquiera: true });
  assert.deepEqual([dichos.length, hay(a).length], [0, 2]);
  // and once it is known, it is no wallet's
  guardado.set("shield.dueno", id(dueno));
  assert.deepEqual([...hay(a)], [id(a)]);
  await assert.rejects(w(dueno).abrir(direccionDe, { cualquiera: true }), /passkey of Shield's owner/);
  // nor is the one that owns the agent of a wallet from elsewhere (privado.js)
  guardado.set("shield.agentes", JSON.stringify({ [`0x${"ab".repeat(20)}`]: { id: id(agente) } }));
  await assert.rejects(w(agente).abrir(direccionDe, { cualquiera: true }), /the agent behind 0xabab…abab/);
  assert.equal(dichos.length, 0);
});
