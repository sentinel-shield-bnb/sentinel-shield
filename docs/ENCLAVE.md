# The agent inside an attested enclave

Shield's agent knows a loan's rules, holds the keys that defend it and decides when to pay. On a server, whoever runs that server can read all of it. In an enclave they can't: the agent lives in a machine whose memory and disk are encrypted (Intel TDX, on Phala Cloud) and whose processor signs what it runs. The owner's phone checks that signature before it trusts the machine with anything, and so can anyone else.

**Status.** Live since 24 December 2026. That day, from inside it, the agent [rescued our demo loan](https://bscscan.com/tx/0xb7949de7e60b0eac6eb872c4e12a706e9589684aa49a8471881aa7754b6e7634) on its own. The next day a guest with a link [launched another](https://bscscan.com/tx/0xd7e3c0a8f11a2ff7b37064d7ebdc20402a6df47d29c6f7d47f70681034aed00e), all of it through the mixnet. The app's contract on Base is [`0x82A6…Ef07`](https://basescan.org/address/0x82A6C860DC2d8657A2A276750d545C9DED6dEf07). What it is running right now is on its page, which asks the enclave and not us: https://shield.h10xindex.xyz/enclave.html

## Check it yourself

| Do this | You'll see |
| --- | --- |
| Open [enclave.html](https://shield.h10xindex.xyz/enclave.html) | Your browser sends the enclave a random number and checks what comes back: Intel's signature, the operating system, the code and the only passkey it obeys. If anything differs, it says what, in red |
| `gh attestation verify oci://<image> -R sentinel-shield-bnb/sentinel-shield`, with the image that page shows | GitHub's signed statement of the commit and the workflow that built it |
| Compare [`deploy/enclave/app-compose.json`](../deploy/enclave/) with the page's compose hash (`sha256sum`) | The same number: this is everything the machine was told to run |
| `node deploy/enclave/check.mjs`, from a clone of this repository (Node 22 or later, nothing to install) | The same checks in your terminal, against the files published here |
| Open [the watch's runs](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/enclave-watch.yml) | That same command, run every hour by a machine of GitHub's, with its time and its result |
| Look at the days on [the same page](https://shield.h10xindex.xyz/enclave.html#awake) | How long it has been awake, a look a minute from our server, and each stop with its reason if it was an update |
| Open the contract that page links on Basescan | Which compose hashes may have the enclave's keys (`allowedComposeHashes`), and who can add another (`owner`) |

The enclave's files are in [`deploy/enclave/`](../deploy/enclave/): `tee-app.json` (what the website pins), `app-compose.json` (what the machine runs, byte for byte) and `docker-compose.yml`.

## What moves in, and what stays out

| In the enclave | On our server | On the owner's phone |
| --- | --- | --- |
| The agent's key for NEAR Intents, made there | The website and its public data | The passkey, which signs every change of the rules |
| The loan's rules and sealed vaults, made there | The Lista radar | The panel's key |
| The keeper's key, made there | A copy, every minute, of the files the enclave publishes: public, or encrypted for the owner | |
| The Agent API key, typed on the phone | | |

Nothing secret is copied from the server, because the server has read it. The move takes only what is public or names a loan: the agent's number, the factory, the published rescues and which loans to protect. The enclave then makes a new key, a new keeper, new rules' seals and new vaults, and its first signed policy drops every destination it didn't make.

## Why you can believe it

Each link is checked by the browser, with no help from our server beyond serving the page:

1. **The processor.** Intel signs a quote for the machine. It must not be a debug machine, and its security level must be the pinned one (`UpToDate`). Phala's `dcap-qvl`, run in the page, checks the signature up to Intel's root.
2. **Now, and this one.** The quote carries the hash of the page's random number, the agent's public key, the key of the owner's channel and the owner's passkey. An old quote, or another machine's, doesn't match.
3. **The operating system.** Its firmware, kernel, command line and disk (`MRTD`, `RTMR0` to `RTMR2`) must measure what dstack's published image measures. [`medidas.json`](../deploy/enclave/medidas.json) has those values and the command that computes them from the image: they weren't copied from the machine.
4. **The code.** The boot log must replay to `RTMR3`, and it names the hash of the compose. The compose the enclave shows must have that hash and run a single image, named by its digest, in two containers: the agent, without a network, and its door ([NYM.md](NYM.md)).
5. **Where the code came from.** GitHub builds that image from this repository for each version ([`image.yml`](../.github/workflows/image.yml)), with every base and dependency pinned, and signs which commit it was.
6. **Who can change it.** The keys of the machine's disk come from Phala's key service, which gives them only to the compose hashes allowed by the app's own contract on Base. The page reads that contract. Changing the code takes a transaction from its owner, in public, and gives the page a different hash.

The code is in [`web/tee.js`](../web/tee.js) (the browser), [`agente/src/tee.mjs`](../agente/src/tee.mjs) (the enclave and the terminal) and [`agente/test/tee.test.mjs`](../agente/test/tee.test.mjs), where another nonce, key, owner, image, measurement, app, key service or a forged boot log turns it red.

## How the owner gives it orders

An enclave has no terminal. The owner opens their side of the website ([`console.html`](../web/console.html)), the console, on the phone:

1. The phone checks the attestation, as above. If anything fails, the unlock button stays off.
2. Face ID signs a challenge made of the attestation's number, the enclave's channel key and one made on the phone. The enclave recovers the public key from the signature and compares its hash with the one written in its own compose: **one passkey opens it, and changing which one means changing the compose**.
3. From there everything travels encrypted with a key only the phone and the enclave share (P-256, HKDF, AES-256-GCM, numbered messages). Phala's gateway carries it and can't read it. A session ends after 15 minutes without use, or two hours.

It has the same rooms as anybody's loan, and one more for the visitors. The orders behind its buttons are those of the server's terminal, and any of them can be written by hand too. The API keys are typed there, so they never touch our server. Code: [`web/canal.js`](../web/canal.js), [`agente/src/canal.mjs`](../agente/src/canal.mjs), [`agente/src/enclave.mjs`](../agente/src/enclave.mjs).

## The move, and the way back

[`enclave.sh`](../deploy/enclave/enclave.sh) creates the machine, waits for it, checks its attestation and pins it on the website. The owner sets it up from the console. The server goes on defending until `activate`; then its defense stops, and «The only key» in the console revokes its key at NEAR Intents.

One agent defends at a time, wherever it is. If the enclave fails, `enclave.sh fallback` gives the defense back to the server: the owner signs a key for it and its own vaults, and the enclave's key is revoked in the same step (`take-over`). Two defenses never pay for the same loan.

## What it doesn't prove

- **That the code has no mistakes.** It proves which code runs. The code is public, and so are its tests.
- **That the machine stays on.** Phala or we can switch it off, and the loan loses its guard until the server takes over. The money doesn't move: it is in the owner's confidential balance or in vaults that only repay the loan.
- **That NEAR Intents' operators can't read the reserve.** They can: Confidential Intents controls who gets access, it isn't cryptography.
- **That nobody can open the hardware.** Researchers with physical access to a server have taken secrets out of this kind of processor. Phala's data centre is part of what has to be trusted, and `UpToDate` doesn't speak about that.
- **What its requests look like.** Since v0.17 the agent has no network and asks through the Nym mixnet: whoever watches the machine sees a constant stream to a gateway, and whoever answers doesn't see the machine. The BNB Chain node still sees that somebody reads a list of loans every minute ([R14](THREAT_MODEL.md#7-residual-risks), [NYM.md](NYM.md)).
- **That our server's key can't allow another version.** Until the contract is handed to the owner (`enclave.sh owner`) or to nobody (`enclave.sh freeze`), it can. It takes a public transaction, and this page and the owner's phone stop trusting the enclave until the website pins the new version, which the repository shows too.

## How it was tested

- `cd agente && npm test`: the attestation and its forgeries, the owner's channel (another passkey, a used number, an altered message, an expired session), the whole move driven from a phone with real processes, and going back to the server.
- A rehearsal on a test server, 22 Dec 2026: the published scripts, the image itself, a browser with a virtual passkey, Phala's real command line and its real contracts on a local chain, and Lista's real Moolah code on another. The enclave made its keys, sealed the loan's vaults, paid and rescued on its own when the price fell, was updated to another version, and gave the defense back to the server. What couldn't be real there: Intel's signature, NEAR's API and Phala's data centre.
- The same rehearsal for v0.17, the same day, with a stand-in for the mixnet: the running enclave moved from one container to two without losing its keys, and rescued the loan three times, through the mixnet, straight with the mixnet down, and with its first BNB Chain node down. The real mixnet is tried by GitHub with every image, and by the agent every time the owner asks for its report.
- The rehearsals' cover list had a handful of borrowers, and Lista's has 1,944. On 24 December 2026 the live enclave moved to v0.17 and for twenty minutes it couldn't read its loan through the real mixnet: [what happened and what changed](NYM.md#what-a-read-weighs).
- The first rehearsal found two bugs the tests had missed: the image had no root certificates, so the watcher couldn't read BNB Chain; and a warning in the watcher's output stopped the defense while Hyperliquid didn't answer. Both are fixed, and GitHub now tries each image against BNB Chain before publishing it.

## What it costs

An update takes about half an hour. The new version is allowed by a transaction on Base, and Phala waits until Base has made it final (twenty to thirty minutes) before it restarts the machine. Until then the enclave goes on with the version it has.

A `tdx.small` machine (1 vCPU, 2 GB) with 20 GB of disk costs about 1.50 USD a day on Phala Cloud. Its contract on Base takes a few cents of gas.
