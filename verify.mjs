#!/usr/bin/env node
// Checks what Shield says of itself, from any computer and with nothing to install:
//
//   node verify.mjs                  every rescue, the contracts, the enclave and its ID on BNB Chain
//   node verify.mjs --all            the same, with every check told in full
//   node verify.mjs --vault 0x…      one rescue, in full
//   node verify.mjs --saved          with the proofs kept in this repository instead of the website's
//   node verify.mjs --rob [0x…]      asks for 1 USDC of the reserve too, for real, to see NEAR Intents refuse it
//   node verify.mjs rescues contracts enclave      only some of the parts
//
// Node 20 or later. No key, no wallet, no packages. What we publish of each rescue (the seal once it is open, and
// NEAR's receipts) is only what there is to check: it is held against public nodes of BNB Chain, the signature of
// NEAR's log, Sourcify and Intel. The sums are those of the website, in web/comprobar.js, near.js and tee.js.
//
// It ends with 0 if everything holds, 1 if something doesn't, and 2 if somebody it had to ask didn't answer.
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

const here = (p) => new URL(p, import.meta.url);
const read = (p) => readFileSync(here(p), "utf8");
if (Number(process.versions.node.split(".")[0]) < 20) {
  console.error(`This needs Node 20 or later, and here there is ${process.versions.node}.`);
  process.exit(2);
}
for (const f of ["keccak", "abi", "comprobar", "near", "tee", "dcap"]) vm.runInThisContext(read(`web/${f}.js`), { filename: `web/${f}.js` });
const { shieldComprobar: C, shieldAbi: A, shieldNear: N, shieldTee: T, shieldDcap: D } = globalThis;

const FACTORY = "0x93C4565eBB6996BC030525E4a87787A46AdDefED";
const CONTRACTS = [
  ["ShieldVaultFactory", FACTORY, "src/ShieldVaultFactory.sol"],
  ["VenusAdapter", "0x1a312C86a6B325FB0951934B3fEcD3a20221CC7a", "src/VenusAdapter.sol"],
  ["ShieldVaultFactory, for loans on Venus", "0x9Ef929eb6e644D0771271987884d89c3a7e0553D", "src/ShieldVaultFactory.sol"],
  ["TrialDesk", "0x822256090d049d25142412e931E600D9ddd08507", "src/ShieldTrial.sol"],
  ["TrialAccount", "0xd70483235fb68268bdad20d34144e0f9d244d2dc", "src/ShieldTrial.sol"],
];
const AGENTS = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"; // BNB Chain's registry of agents, ERC-8004
const FIRST = "0x3A2BdDFDdc03D4340D93D636412B90d53B611a70"; // set off by hand, before what we publish said who does it
const SITE = (process.env.SHIELD_SITE ?? "https://shield.h10xindex.xyz").replace(/\/+$/, "");
const NODES = (process.env.SHIELD_NODES ?? "https://bsc-dataseed.bnbchain.org,https://bsc-dataseed1.defibit.io,https://bnb-mainnet.g.alchemy.com/public,https://bsc-rpc.publicnode.com").split(",");
const SOURCIFY = process.env.SHIELD_SOURCIFY_URL ?? "https://sourcify.dev/server";
const SAVED = process.env.SHIELD_SAVED ? new URL(`file://${process.env.SHIELD_SAVED}/`) : here("docs/evidence/");

const args = process.argv.slice(2);
const has = (x) => args.includes(x);
const after = (x) => (has(x) && /^0x[0-9a-fA-F]{40}$/.test(args[args.indexOf(x) + 1] ?? "") ? args[args.indexOf(x) + 1] : null);
const PARTS = ["rescues", "contracts", "enclave"];
const one = after("--vault");
const parts = one ? ["rescues"] : PARTS.filter((p) => args.includes(p) || !args.some((a) => PARTS.includes(a)));
const full = has("--all") || Boolean(one);
const unknown = args.filter((a, i) => !["--all", "--saved", "--rob", "--vault", ...PARTS].includes(a) && !["--vault", "--rob"].includes(args[i - 1]));
if (unknown.length || (has("--vault") && !one)) {
  console.error(has("--vault") && !one ? "--vault takes the address of a vault, 0x and 40 more." : `I don't know ${unknown.join(", ")}. See the first lines of verify.mjs.`);
  process.exit(2);
}

// ----- who is asked
async function get(url, init) {
  let r;
  try {
    r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(30_000), ...init });
  } catch (e) {
    throw new Error(e.name === "TimeoutError" ? "no answer in 30 seconds" : e.cause?.code ?? e.message);
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const post = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
/** Asks BNB Chain through a public node, and the next one if it doesn't know. */
async function chain(method, params) {
  let why;
  for (const node of NODES) {
    try {
      const j = await get(node, post({ jsonrpc: "2.0", id: 1, method, params }));
      if (j.error) throw new Error(j.error.message);
      if (j.result == null) throw new Error("it has no such thing");
      return { value: j.result, node: new URL(node).host };
    } catch (e) {
      why = `${new URL(node).host}: ${e.message}`;
    }
  }
  throw new Error(`no public node of BNB Chain answered (${why})`);
}
const published = async (name, saved) => (saved ? JSON.parse(readFileSync(new URL(name, SAVED), "utf8")) : get(`${SITE}/datos/${name}`));

// ----- what comes out: ok is true or false, null for what is said and not checked, undefined for what could not be checked
const tally = { good: 0, bad: 0, open: 0 };
const mark = (ok) => (ok === true ? "ok" : ok === false ? "NO" : ok === null ? "  " : "??");
const wrap = (text, pad, width = 108) => {
  const lines = [""];
  for (const w of String(text).split(" ")) {
    if (lines.at(-1) && lines.at(-1).length + w.length + 1 > width - pad) lines.push("");
    lines[lines.length - 1] += (lines.at(-1) ? " " : "") + w;
  }
  return lines.map((l) => " ".repeat(pad) + l).join("\n");
};
function count(checks) {
  for (const { ok } of checks) if (ok !== null) tally[ok === true ? "good" : ok === false ? "bad" : "open"]++;
  return checks;
}
const show = (checks) => {
  for (const { ok, title, detail } of checks) console.log(`  ${mark(ok)}  ${title}${detail ? `\n${wrap(detail, 6)}` : ""}`);
};
const heading = (text) => console.log(`\n${text}\n`);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const day = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" }).format(new Date(iso));
const when = (iso) => `${new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso))} UTC`;
const units = (x) => C.resumida(C.unidades(x));

// ----- a rescue
/** NEAR's receipt of a payment, and the same payment on BNB Chain. Returns the receipt, for the sale of ZEC behind it. */
async function payment(L, p, saved, add) {
  const u = L.lastRescue;
  let done = null;
  if (!p.proof) add(null, "Paid from a NEAR Intents confidential balance", `Operation ${p.nearOperation}. Its receipt from NEAR's log is not published.`);
  else {
    try {
      const proof = await published(p.proof, saved);
      const v = await N.comprobarPrueba(proof);
      done = { v, decision: proof.decision };
      for (const x of C.revisarPago(L, p, v, proof.decision, { referenciaDe: N.referenciaDe, plan: A.plan, aPct: A.aPct, dia: when })) add(x.ok, x.titulo, x.detalle);
    } catch (e) {
      add(/^(HTTP|no answer|E[A-Z]+|fetch)/.test(e.message) ? undefined : false, "NEAR's log holds the payment", `The published receipt doesn't prove it: ${e.message}.`);
    }
  }
  if (p.paymentTx) {
    try {
      const { value, node } = await chain("eth_getTransactionReceipt", [p.paymentTx]);
      const token = C.MONEDAS[u.asset]?.token, came = token ? C.recibido(value, { token, destino: L.vault }) : 0n;
      add(came > 0n && (!p.amount || units(came) === C.resumida(p.amount)), "BNB Chain shows the payment", `${units(came)} ${u.asset} reached the vault's address in ${p.paymentTx}. Read from ${node}.`);
    } catch (e) {
      add(undefined, "BNB Chain shows the payment", `${e.message}.`);
    }
  }
  return done;
}

async function rescue(L, vault, saved) {
  const checks = [], add = (ok, title, detail) => checks.push({ ok, title, detail }), u = L.lastRescue ?? {};
  add(same(C.sello(L.nonce, L.strategy), L.seal), "The seal commits to the rules", `keccak256(nonce, keccak256(${L.strategy})) is ${short(L.seal)}.`);
  const made = C.direccionVault({ fabrica: FACTORY, moolah: vault.moolah, mercado: L.market, prestatario: L.borrower, dueno: L.owner, sello: L.seal, bytecode: vault.bytecode });
  add(same(made, L.vault), "The vault's address comes from that seal", `CREATE2 of the factory with the market, the borrower, the owner and the seal gives ${short(made)}.`);
  if (u.prefunded?.nearOperation) await payment(L, u.prefunded, saved, add);
  const paid = u.nearOperation ? await payment(L, { nearOperation: u.nearOperation, paymentTx: u.paymentTx, amount: u.paid, proof: u.proof }, saved, add) : null;
  const c = u.collateral;
  if (c?.proof && paid) {
    try {
      for (const x of C.revisarVenta(u, await N.comprobarPrueba(await published(c.proof, saved)), paid.v, paid.decision)) add(x.ok, x.titulo, x.detalle);
    } catch (e) {
      add(/^(HTTP|no answer|E[A-Z]+|fetch)/.test(e.message) ? undefined : false, "NEAR's log holds the sale of ZEC", `The published receipt doesn't prove it: ${e.message}.`);
    }
  } else if (c) add(null, "ZEC nobody had seen was sold for it", `${C.resumida(c.sold, 8)} ZEC, operation ${c.nearOperation}. Its receipt is not published.`);
  try {
    const { value, node } = await chain("eth_getTransactionReceipt", [L.revealTx ?? u.rescueTx]);
    const x = C.leerRecibo(value, { fabrica: FACTORY, vault: L.vault }), n = x.creada, d = x.defendida;
    add(x.ok && Boolean(n) && same(n.vault, L.vault) && same(n.sello, L.seal) && same(n.mercado, L.market) && same(n.prestatario, L.borrower) && same(n.dueno, L.owner),
      "The vault was created in the transaction of the rescue", `${L.revealTx ?? u.rescueTx}, in block ${x.bloque?.toLocaleString("en-US")}. Its event carries this seal, market, borrower and owner. Read from ${node}.`);
    const told = Boolean(d) && (!u.repaid || units(d.repagado) === C.resumida(u.repaid));
    add(x.ok && told, "The same transaction repaid the loan",
      d ? `${units(d.repagado)} ${u.asset ?? ""}. The debt went from ${units(d.deudaAntes)} to ${units(d.deudaDespues)}.${told ? "" : ` We had said ${C.resumida(u.repaid)}.`}` : "It has no such event.");
  } catch (e) {
    add(undefined, "The rescue on BNB Chain", `${e.message}.`);
  }
  return checks;
}

async function rescues() {
  const vault = JSON.parse(read("web/shieldvault.json"));
  let saved = has("--saved"), ours, theirs;
  const load = async () => {
    ours = (await published("defensa.json", saved)).loans ?? [];
    theirs = (await published("trials.json", saved).catch(() => ({ loans: [] }))).loans ?? [];
  };
  try {
    await load();
  } catch (e) {
    if (saved || !existsSync(new URL("defensa.json", SAVED))) {
      heading("The rescues");
      return show(count([{ ok: undefined, title: saved ? "This copy keeps no proofs" : "The website doesn't answer", detail: `${e.message}.${saved ? "" : ` ${SITE}`}` }]));
    }
    saved = true;
    await load();
  }
  const key = (x) => Date.parse(x.lastRescue?.at ?? x.revealedAt ?? 0);
  const list = [...ours, ...theirs.map((x) => ({ ...x, visitor: true }))].filter((x) => x.lastRescue && (!one || same(x.vault, one))).sort((a, b) => key(a) - key(b));
  heading(`The rescues: ${list.length} on BNB Chain mainnet, from ${saved ? "the proofs kept in this repository" : `${SITE}/datos`}`);
  if (one && !list.length) show(count([{ ok: undefined, title: "There is no such vault in the list", detail: "A vault that has not been used is a secret, so nobody can say anything about it." }]));
  for (const L of list) {
    const checks = count(await rescue(L, vault, saved)), u = L.lastRescue, wrong = checks.filter((c) => c.ok === false || c.ok === undefined);
    const who = L.visitor ? "a visitor's loan" : u.orderedBy === "guest" ? "the button" : u.orderedBy || same(L.vault, FIRST) ? "by hand" : "on its own";
    const state = checks.some((c) => c.ok === false) ? false : wrong.length ? undefined : true;
    console.log(`  ${mark(state)}  ${day(u.at)}  ${Number(u.repaid).toFixed(2).padStart(5)} ${u.asset}  ${`${who}${u.collateral ? ", with ZEC" : ""}`.padEnd(20)} ${short(L.vault)}  ${wrong.length ? `${checks.filter((c) => c.ok === true).length} of ${checks.filter((c) => c.ok !== null).length}` : checks.filter((c) => c.ok === true).length} checks`);
    if (full) show(checks);
    else show(wrong);
  }
}

// ----- the contracts
async function contracts() {
  heading("The contracts: what runs on BNB Chain is what is written here");
  const checks = [], add = (ok, title, detail) => checks.push({ ok, title, detail });
  const standard = JSON.parse(read("contracts/verificacion/entrada-estandar.json")).sources;
  for (const [name, address, file] of CONTRACTS) {
    try {
      const s = await get(`${SOURCIFY}/v2/contract/56/${address}?fields=sources`);
      const files = Object.entries(s.sources ?? {});
      const other = files.filter(([p, x]) => (p.startsWith("src/") ? read(`contracts/${p}`) : standard[p]?.content) !== x.content).map(([p]) => p);
      const good = s.match === "exact_match" && files.some(([p]) => p === file) && !other.length;
      add(good, `${name}, ${address}`, good ? `Sourcify compiled its source again and got the same code, and that source is contracts/${file}, letter by letter, with the ${files.length - 1} files it needs.`
        : other.length ? `Not the same as here: ${other.join(", ")}.` : `Sourcify says «${s.match}».`);
    } catch (e) {
      add(e.message === "HTTP 404" ? false : undefined, `${name}, ${address}`, `Sourcify: ${e.message}.`);
    }
  }
  try {
    const { value, node } = await chain("eth_getCode", [FACTORY, "latest"]);
    const code = JSON.parse(read("web/shieldvault.json")).bytecode.slice(2).toLowerCase();
    add(value.toLowerCase().includes(code), "The factory only makes vaults of this code", `Its own code on the chain carries the ${(code.length / 2).toLocaleString("en-US")} bytes of ShieldVault that are in web/shieldvault.json, and the address of each vault comes from them. Read from ${node}.`);
  } catch (e) {
    add(undefined, "The factory only makes vaults of this code", `${e.message}.`);
  }
  show(full ? count(checks) : count(checks).map((c) => (c.ok === true ? { ...c, detail: null } : c)));
}

// ----- the enclave, and its ID
const b64 = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function signed(x, signature, text) {
  const key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x }, "Ed25519", false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, b64(signature), new TextEncoder().encode(text));
}
async function enclave() {
  heading("The enclave: the machine that holds the agent's key runs the code published here");
  const checks = [], add = (ok, title, detail) => checks.push({ ok, title, detail });
  const kept = existsSync(here("deploy/enclave/tee-app.json")) ? JSON.parse(read("deploy/enclave/tee-app.json")) : null;
  const app = kept ?? (await get(`${SITE}/tee-app.json`).catch(() => null));
  if (!app) return show(count([{ ok: undefined, title: "Which enclave to ask is not written here", detail: "deploy/enclave/tee-app.json is missing, and the website doesn't answer." }]));
  const origin = String(app.origen).replace(/\/+$/, "");
  let key = null;
  try {
    const nonce = T.nonceNuevo(), atestacion = await get(`${origin}/attestation?nonce=${nonce}`);
    const r = await T.comprobarAtestacion({ atestacion, nonce, app, verificarCita: async (q, c) => D.verificarCita(q, c) });
    for (const t of r.hechos) add(true, t);
    for (const t of r.fallos) add(false, t);
    if (!r.fallos.length) key = atestacion.jwk?.x ?? null;
    else if (kept) {
      const now = await get(`${SITE}/tee-app.json`).catch(() => null);
      if (now && now.compose_hash !== kept.compose_hash) add(null, "This copy of the repository is of another version than the enclave", "Bring it up to date with git pull, and try again.");
    }
  } catch (e) {
    add(undefined, "The enclave doesn't answer", `${e.message}. It takes three minutes to restart when it is updated.`);
  }
  if (key) {
    try {
      const f = await get(`${origin}/datos/agente.json`), id = f.registrations?.[0]?.agentId, wallet = String(f.wallet).split(":").pop();
      const text = ["shield-agent-id-v1", f.registrations?.[0]?.agentRegistry, id, wallet].join("|");
      const vouched = f.proof?.jwk?.x === key && f.registrations[0].agentRegistry === `eip155:56:${AGENTS}` && (await signed(key, f.proof.signature, text));
      const { value } = await chain("eth_call", [{ to: AGENTS, data: `0x6352211e${BigInt(id).toString(16).padStart(64, "0")}` }, "latest"]); // ownerOf(uint256)
      add(vouched && same(`0x${value.slice(-40)}`, wallet), `It is agent #${id} in BNB Chain's registry of agents (ERC-8004)`, `The wallet that holds that ID is ${wallet}, and the key of this enclave signs for it.`);
    } catch (e) {
      add(undefined, "Its ID in BNB Chain's registry of agents", `${e.message}.`);
    }
    if (has("--rob")) {
      const to = after("--rob");
      try {
        const r = await get(`${origin}/rob`, post(to ? { to } : {}));
        if (!r.tried) add(undefined, "The robbery", `The enclave takes none right now (${r.reason}). Try again in a minute.`);
        else {
          const text = ["shield-robbery-v1", r.to.toLowerCase(), r.amount, r.asset, r.refused ? "refused" : "paid", r.code || "", r.request || "", r.at].join("|");
          add(r.refused === true && r.proof?.jwk?.x === key && (await signed(key, r.proof.signature, text)), "The agent asked NEAR Intents to pay a stranger, and it was refused",
            `${r.amount} ${r.asset} of the reserve, to ${r.to}. NEAR's answer: ${r.http} ${r.code}, in ${(r.ms / 1000).toFixed(1)} seconds, request ${r.request}. The key of this enclave signs it.`);
        }
      } catch (e) {
        add(undefined, "The robbery", `${e.message}.`);
      }
    }
  }
  show(count(checks));
}

console.log("Shield, checked from this computer. Nothing that we say is taken for granted.");
if (parts.includes("rescues")) await rescues();
if (parts.includes("contracts")) await contracts();
if (parts.includes("enclave")) await enclave();
const { good, bad, open } = tally;
console.log(`\n${bad ? `${bad} of ${good + bad} checks FAILED.` : `${good} checks passed, and none failed.`}${open ? ` ${open} could not be made: somebody didn't answer.` : ""}`);
if (!bad && !one) console.log("What can't be checked from here: that NEAR Intents' operators, who can read the reserve, tell nobody. docs/THREAT_MODEL.md\nsays who could gain what.");
process.exitCode = bad ? 1 : open ? 2 : 0;
