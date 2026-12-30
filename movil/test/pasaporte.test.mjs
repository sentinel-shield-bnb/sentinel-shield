// The wallet's passkey answers as a browser's does: it is looked at with the site's own code and with Node's.
import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { test } from "node:test";
import { firmarReto, pasaporteDe, retoDeSesion } from "../src/nucleo/pasaporte.ts";
import { aB64u, deB64u, deTexto } from "../src/nucleo/octetos.ts";
import { retoSesion } from "../../web/canal.js";
import { respuestaDeFirma, spkiDeFirmas } from "../../web/webauthn.js";

const CLAVE = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const RP = "shield.h10xindex.xyz", ORIGEN = `https://${RP}`;
const p = pasaporteDe(CLAVE);
const sha = (b) => createHash("sha256").update(b).digest();

test("one passkey for each wallet, and always the same", () => {
  assert.deepEqual(pasaporteDe(CLAVE), p);
  const otra = pasaporteDe("0x" + "11".repeat(32));
  assert.notEqual(otra.publica, p.publica);
  assert.notEqual(otra.id, p.id);
  assert.equal(deB64u(p.id).length, 32);
  // changing how it is made would leave every agent without its owner: these are the ones of that public key
  assert.equal(p.id, "cpEWww3V6HnOmT_taiy27R7wZl4dh3VmulsosOOexnw");
  assert.equal(p.publica, "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAER0jWvnYOyL_p1MIPL4R-I7r0EBrZynTewkD8tBMaIw6TVsrtoBWRtRLfVUpFG5n6m4LyOXYyUL9H_sN_8RUfyg");
});

test("its signature is good for the enclave and for NEAR Intents", () => {
  const llave = createPublicKey({ key: Buffer.from(p.publica, "base64url"), format: "der", type: "spki" });
  assert.equal(llave.asymmetricKeyDetails.namedCurve, "prime256v1");
  for (let i = 0; i < 12; i++) {
    const reto = sha(`reto ${i}`), f = firmarReto({ pasaporte: p, reto, rpId: RP, origen: ORIGEN });
    const cliente = Buffer.from(f.clientDataJSON, "base64url"), datos = Buffer.from(f.authenticatorData, "base64url"), firma = Buffer.from(f.signature, "base64url");
    assert.deepEqual(JSON.parse(cliente), { type: "webauthn.get", challenge: reto.toString("base64url"), origin: ORIGEN, crossOrigin: false });
    assert.ok(datos.length === 37 && datos.subarray(0, 32).equals(sha(RP)) && (datos[32] & 0x05) === 0x05);
    assert.ok(verify("sha256", Buffer.concat([datos, sha(cliente)]), llave, firma));
    assert.equal(f.id, p.id);
  }
});

test("the site takes it for a passkey's, and works its public key out of two signatures", async () => {
  const aBuffer = (t) => Uint8Array.from(deB64u(t)).buffer;
  const respuesta = (reto) => { const f = firmarReto({ pasaporte: p, reto, rpId: RP, origen: ORIGEN }); return { rawId: aBuffer(f.id), type: "public-key", authenticatorAttachment: "platform", response: { clientDataJSON: aBuffer(f.clientDataJSON), authenticatorData: aBuffer(f.authenticatorData), signature: aBuffer(f.signature), userHandle: null }, getClientExtensionResults: () => ({}) }; };
  const una = respuesta(deTexto("uno".repeat(11))), otra = respuesta(deTexto("dos".repeat(11)));
  assert.equal(aB64u(await spkiDeFirmas(una.response, otra.response)), p.publica);
  assert.equal(respuestaDeFirma(una).id, p.id);
});

test("the line with the enclave is told from any other signature", async () => {
  const canal = aB64u(Uint8Array.from({ length: 65 }, (_, i) => i)), epk = aB64u(Uint8Array.from({ length: 65 }, (_, i) => 255 - i)), nonce = "ab".repeat(32);
  assert.deepEqual(retoDeSesion(`shield-sesion-v1|${canal}|${epk}|${nonce}`), await retoSesion({ canal, epk, nonce }));
  for (const x of [null, "", `shield-sesion-v2|${canal}|${epk}|${nonce}`, `shield-sesion-v1|${canal}|${epk}`, `shield-sesion-v1|${canal}|${epk}|${nonce}|más`, ` shield-sesion-v1|${canal}|${epk}|${nonce}`, `shield-sesion-v1|${canal}|${epk}|${nonce}\n`]) assert.equal(retoDeSesion(x), null);
});
