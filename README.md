# Shield

[![Tests](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/ci.yml/badge.svg)](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/ci.yml) [![Enclave watch](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/enclave-watch.yml/badge.svg)](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/enclave-watch.yml)

**Wall Street sleeps. Your loan doesn't.** Shield pays a stock-backed loan down before it gets liquidated, from a reserve the market can't see.

[![A weekend on Shield's home page: NVIDIA has fallen 14%, the loan without Shield is liquidated, and the one with it is safe down to $97.](web/previa.png)](https://shield.h10xindex.xyz)

People borrow against tokenized stocks on [Lista Lending](https://lista.org), on BNB Chain. New York's exchanges close every weekend and holiday, and at night hardly anyone is there; Lista can liquidate a loan at any hour. Shield watches the loan every minute and, when liquidation gets close, repays just enough. The money waits in a **NEAR Intents confidential balance** and reaches the loan through an **invisible vault**, which appears on BNB Chain only in the transaction that rescues the loan. Until then nobody can tell that the loan is defended, with how much, or when. Afterwards anyone can verify it in their browser.

Live at **https://shield.h10xindex.xyz**. Built for the BNB Chain Privacy Hackathon: NEAR Intents track, Confidential DeFi. Also for the [ZEC](docs/ZEC.md) and [Nym](docs/NYM.md) tracks: the reserve can be filled from a shielded Zcash balance, and the agent asks for everything through the Nym mixnet.

## Do this, see that

No wallet and no sign-up. The first checks, with buttons, are at [shield.h10xindex.xyz/judges.html](https://shield.h10xindex.xyz/judges.html).

| Do this | You'll see |
| --- | --- |
| Play [a weekend](https://shield.h10xindex.xyz) | A wallet with NVIDIA shares, on a copy of BNB Chain that runs in the page with Lista's lending contract and our vaults. Borrow, hide a reserve, ring the closing bell and crash the price: the same loan without Shield is liquidated. Then try to liquidate yours, and the contract refuses |
| Open [the verifier](https://shield.h10xindex.xyz/verificar.html#vault=0xCE71baAa73DAB0a5Bb49775cF340372Bd29c17f9) | Nine checks turn green. Your browser recomputes the vault's address from the published seal and rules, checks NEAR's receipt of the payment with NEAR's own code, computes the decision again and reads the rescue from a public BNB Chain node |
| Open [the payment](https://bscscan.com/tx/0x647e95ff9400a64a42ad1aa185fecf880d912fabdb2f3c3479e966cac36a17ac), then [the rescue](https://bscscan.com/tx/0xb7949de7e60b0eac6eb872c4e12a706e9589684aa49a8471881aa7754b6e7634) | 2.12 USDC reaches an address with no code. Five seconds later one transaction deploys a contract there and repays 2.12 USDC of a loan on Lista |
| Open the link in our submission and [launch a rescue](https://shield.h10xindex.xyz/live.html) | 1 USDC of ours leaves the confidential balance, reaches a sealed address and pays back our loan, all in about a minute and a half and on BNB Chain. Then you check its proof. [This one](https://shield.h10xindex.xyz/verificar.html#vault=0xaE4F0a4917e573904d211F22cf8a4D0CC2Bc95BC) was launched on Christmas Day |
| Check [our demo loan](https://shield.h10xindex.xyz/radar.html#a=0xFcC4343f766Af57a157BCe775631eaC1736a3b38) and press "Seal an invisible vault" | The fall that would liquidate it, what Shield would do, and a vault address that shows nothing on BscScan |
| Open [the panel's demo](https://shield.h10xindex.xyz/panel.html) | What the owner sees on the phone, with sample data, and what an alert looks like. The server only publishes the real one encrypted |
| Open [the ZEC page](https://shield.h10xindex.xyz/zec.html) | How the reserve fills up from a shielded Zcash balance, and who can see what at each step |
| Press the button on [the mixnet page](https://shield.h10xindex.xyz/nym.html) | Your browser opens a tunnel through Nym, tries to go round it and is stopped, and reads our demo loan from a node that sees somebody else's address. Below, which road each of the agent's connections took |
| Open [the Lista radar](https://shield.h10xindex.xyz/radar.html#radar) | How much is borrowed against stocks on Lista now, and how many loans a 10% fall would put within a liquidator's reach |
| Open [the enclave's page](https://shield.h10xindex.xyz/enclave.html) | The machine the agent runs in, right now. Your browser checks Intel's signature, the system, the code and the only passkey it obeys. Below, how long it has been awake, day by day |
| Run `cd agente && npm ci && npm test` (Node 24) | 178 tests: the agent, the keeper, the owner's signature checks, the enclave and the website |

## For the judges, criterion by criterion

| Track | Criterion | Where to see it |
| --- | --- | --- |
| **NEAR Intents**, Confidential DeFi | Originality | The payment goes to an address that has no code and no history until the second it saves a loan, and is proved afterwards: [verify one](https://shield.h10xindex.xyz/verificar.html#vault=0xCE71baAa73DAB0a5Bb49775cF340372Bd29c17f9) |
| | Real-world applicability | For whoever borrows against tokenized stocks on Lista: [how many loans there are now, and how many a 10% fall would reach](https://shield.h10xindex.xyz/radar.html#radar). [Users, numbers and business](docs/BUSINESS.md) |
| | Production readiness | In use today with our own loan: [six rescues on mainnet](docs/EVIDENCE.md), [an enclave anyone can check and its days awake](https://shield.h10xindex.xyz/enclave.html), alerts for the owner, [what we analysed and what is missing](docs/SECURITY.md) |
| **ZEC** | Functionality | [Two top-ups on mainnet](docs/ZEC.md#state) from shielded balances, one of them NoirWallet's, which hours later paid a rescue. And [the way back](docs/ZEC.md#the-way-back), used on mainnet too |
| | ZEC adoption | A job only shielded ZEC can do here: money with no sender, that shows up when it repays a loan. [Why](docs/ZEC.md#why-zec) |
| | BNB Chain value | It ends as a repaid loan on Lista, not as a swap. The collateral and the borrower stay on BNB Chain |
| | User experience | One order from the phone, a QR code and [a page that follows the money](https://shield.h10xindex.xyz/zec.html) to the end |
| | Adoption potential | Every borrower on Lista is a candidate, and [the whole flow runs with your own agent](docs/ZEC.md#try-it), under the MIT license |
| **Nym** | Network-flow coverage | [Every request the agent makes](docs/NYM.md#1-outbound-flows), to ten services. It has no other road: its container has no network |
| | Routing report | [Its four parts](docs/NYM.md#routing-report), written by the agent itself with one order, and by GitHub with each version |
| | End-to-end functionality on BNB Chain | [A rescue of Christmas Day](https://shield.h10xindex.xyz/verificar.html#vault=0xaE4F0a4917e573904d211F22cf8a4D0CC2Bc95BC), from the first read to the repayment, without one connection going round the mixnet. [Ask through it yourself](https://shield.h10xindex.xyz/nym.html) |
| | Use of the BNB stack | Lista Lending and its stock oracle, BNB Chain's tokenized stocks and stablecoins, its public nodes, a private relay to block builders, [verified contracts](#repository) and an [ERC-8004 ID](docs/ARCHITECTURE.md#the-agents-id) for the agent |

## Each claim, and the code behind it

| Claim | Code | Test |
| --- | --- | --- |
| A vault can only repay its loan or refund its owner. No admin, no upgrade | [`ShieldVault.sol`](contracts/src/ShieldVault.sol): `defend`, `withdraw` | [`ShieldVault.test.cjs`](contracts/test/ShieldVault.test.cjs), against Lista's real Moolah code, and [`azar.test.cjs`](contracts/test/azar.test.cjs), random sequences against the same code. [What we checked and what is missing](docs/SECURITY.md) |
| The vault is invisible until the rescue: a secret seal goes into its CREATE2 address, and one transaction deploys it and repays | [`ShieldVaultFactory.sol`](contracts/src/ShieldVaultFactory.sol): `vaultAddress`, `createAndDefend`; [`sello.mjs`](agente/src/sello.mjs): `nuevoSello` | Same file, "invisible vault"; [`integracion-keeper.mjs`](contracts/scripts/integracion-keeper.mjs) runs a whole rescue on a local chain |
| The reserve sits in a NEAR Intents confidential balance, and the owner's passkey signs what the agent may do | [`politica.mjs`](agente/src/politica.mjs): `construirPolitica`; [`agente.mjs`](agente/src/agente.mjs) | [`agente.test.mjs`](agente/test/agente.test.mjs) |
| The owner's phone recomputes what it signs: the challenge, the policy and every vault's address | [`reto.js`](web/reto.js) | [`dueno-web.test.mjs`](agente/test/dueno-web.test.mjs), against NEAR's own SDK |
| The defense runs on its own every minute | [`defensa.mjs`](agente/src/defensa.mjs): `ciclo`, `rescate` | [`agente.test.mjs`](agente/test/agente.test.mjs): four rescues through a reserve of three vaults |
| It repays just enough: R = D − T × V | [`plan.rs`](bin/shield/src/plan.rs): `calcular`; [`defensa.rs`](crates/lista/src/defensa.rs): `repago` | `cargo test`; [`radar-web.test.mjs`](agente/test/radar-web.test.mjs) holds the browser's copy to the same numbers |
| Each payment carries the hash of the decision behind it, written before. NEAR's receipt proves both, and the browser computes the decision again | [`decision.mjs`](agente/src/decision.mjs): `escribirDecision`; [`recibo.mjs`](agente/src/recibo.mjs): `comprobarPrueba`; [`comprobar.js`](web/comprobar.js): `revisarPago` | [`recibo.test.mjs`](agente/test/recibo.test.mjs), from the payment to the website; [`decision.test.mjs`](agente/test/decision.test.mjs) and `cargo test`, on the same 240 plans |
| The reserve can be filled from a shielded Zcash balance, which leaves no sender to follow | [`depositos.mjs`](agente/src/depositos.mjs); [`zec.js`](web/zec.js) | [`depositos.test.mjs`](agente/test/depositos.test.mjs) |
| The reserve can leave as shielded ZEC, with two signatures of the owner and nothing on BNB Chain | [`retirada.mjs`](agente/src/retirada.mjs); [`zcash.mjs`](agente/src/zcash.mjs) | [`retirada.test.mjs`](agente/test/retirada.test.mjs) |
| The owner's own devices get alerts that whoever carries them can't read | [`alertas.mjs`](agente/src/alertas.mjs); [`avisos.js`](web/avisos.js) | [`alertas.test.mjs`](agente/test/alertas.test.mjs), with the standard's own example |
| Rescues skip the public mempool | [`keeper.mjs`](agente/src/keeper.mjs): `enviar` | [`keeper-privado.test.mjs`](agente/test/keeper-privado.test.mjs) |
| Off-hours follow NYSE's calendar, holidays included | [`horario.rs`](crates/lista/src/horario.rs): `sesion_nueva_york` | `cargo test` |
| The agent runs in an attested enclave, and the phone and any browser check which code it runs before trusting it | [`tee.js`](web/tee.js): `comprobarAtestacion`; [`tee.mjs`](agente/src/tee.mjs) | [`tee.test.mjs`](agente/test/tee.test.mjs), with every part of the attestation forged |
| Only the owner's passkey gives that enclave orders, over a channel nobody in between can read. Its keys and vaults are made there, and the server is left with none that work | [`canal.mjs`](agente/src/canal.mjs); [`traslado.mjs`](agente/src/traslado.mjs) | [`enclave.test.mjs`](agente/test/enclave.test.mjs): the whole move, and the way back |
| The agent has no network. What it asks for goes through the Nym mixnet to a public list of hosts, and with the mixnet down or too slow only what saves a loan goes straight | [`puerta/`](puerta/) (Rust): `proxy.rs`, `gestor.rs`; [`docker-compose.plantilla.yml`](deploy/enclave/docker-compose.plantilla.yml) | [`pruebas.rs`](puerta/src/pruebas.rs); [`puerta.test.mjs`](agente/test/puerta.test.mjs) runs the whole enclave without a network |
| The agent's ID on BNB Chain (ERC-8004) belongs to a key in that enclave | [`identidad.mjs`](agente/src/identidad.mjs); [`enclave.js`](web/enclave.js) | [`identidad.test.mjs`](agente/test/identidad.test.mjs) |
| The copilot's answers come from an attested enclave | [`copiloto.mjs`](agente/src/copiloto.mjs): `verificar` | [`copiloto.test.mjs`](agente/test/copiloto.test.mjs) |
| The public data says nothing about which loans are protected, nor how many | [`defensa.mjs`](agente/src/defensa.mjs): `publicar` | [`agente.test.mjs`](agente/test/agente.test.mjs) |

Code and file names are in Spanish; [docs/GLOSSARY.md](docs/GLOSSARY.md) maps them.

## What is real, and what isn't yet

- **On mainnet:** six rescues of our own demo loan by 26 December 2026. The [first](https://bscscan.com/tx/0x7bfab835b21269242a02968b38f6ebca454fc2f8de01e433cad9500b4fbb66ae) was started by hand. The [second](https://bscscan.com/tx/0x3968b94e4cca0be5adbd4f357aa9f51b61fd7ed3d182a7f244e1d07688b0615b) was automatic, on a Saturday. The [third](https://bscscan.com/tx/0xb7949de7e60b0eac6eb872c4e12a706e9589684aa49a8471881aa7754b6e7634) came from inside the enclave, 81 seconds after the loan crossed its line, with nobody touching it. The [fourth](https://bscscan.com/tx/0xd7e3c0a8f11a2ff7b37064d7ebdc20402a6df47d29c6f7d47f70681034aed00e) was launched by a guest with a link, through the button judges have, and took 94 seconds. The [fifth](https://bscscan.com/tx/0xd3593392d60f17c9323cd8e8e91129338eb8f8f53d9b62e0b5c17c24b67fb23f) was automatic again, with the agent behind the mixnet, and told its owner's iPhone. So was the [sixth](https://bscscan.com/tx/0xeff9520de9a09cfb57782d15cf7fd4ff3c2a5f6e1750ab07eb054a5bee71903d), on a morning when the mixnet was slow or down for a while and 12 connections went straight. Also the confidential payments behind them, two [top-ups of the reserve with shielded ZEC and a withdrawal back to it](docs/ZEC.md#state), the [enclave](docs/ENCLAVE.md), the factory, the watcher, the radar and the verifier. [docs/EVIDENCE.md](docs/EVIDENCE.md) has each claim with its transaction.
- **In your browser:** the weekend on the home page. Lista's contract and our vaults are the real ones, built from their source; the price and NEAR Intents' payment are played.
- **Sample data:** the demo of the owner's panel.
- **Live since 24 December 2026:** the agent's requests through the Nym mixnet. [The mixnet's page](https://shield.h10xindex.xyz/nym.html) shows which road each connection took.
- **New in v0.18:** taking the reserve out as shielded ZEC, alerts on the owner's devices and the agent's ID on BNB Chain. The ID is [number 425733](https://bscscan.com/nft/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/425733) and the alerts are in use, and on 26 December 2026 [2 USDC of the reserve](docs/ZEC.md#state) reached our own shielded address.
- **Not done yet:** an external review of the contracts, loans that aren't ours.

## How it works

```mermaid
flowchart LR
  Owner["Owner<br/>passkey (Face ID)"] -- "signs the policy" --> API["NEAR Intents Agent API"]
  API --> Conf["Confidential balance"]
  subgraph TEE["The enclave (Intel TDX)"]
    Watcher["Watcher (Rust)<br/>Lista every minute"]
    Agent["Agent and keeper (Node)<br/>no network"]
    Door["The door (Rust)<br/>no keys"]
  end
  Watcher -- "plan" --> Agent
  Agent --> Door
  Door -- "Nym mixnet: withdraw,<br/>within the policy" --> API
  Conf -- "pays the sealed address" --> Vault["ShieldVault<br/>(invisible until the rescue)"]
  Door -- "Nym mixnet: createAndDefend,<br/>sent privately" --> Factory["ShieldVaultFactory"]
  Factory -- "CREATE2" --> Vault
  Vault -- "repays only" --> Lista["Lista Moolah (BNB Chain)"]
  Door -- "Nym mixnet: reads" --> Lista
  Web["shield.h10xindex.xyz<br/>live data, signing, verifier"] -. "public data" .- Agent
```

1. **Fund a private reserve.** USDT or USDC in the agent's NEAR Intents confidential balance, sent from BNB Chain, from another network or, with no sender to follow, from [shielded ZEC](docs/ZEC.md).
2. **Sign the rules.** The owner's passkey allows one action (withdraw), a daily budget, and only the sealed addresses of the loan's own vaults. The agent can act inside that policy, never change it.
3. **Seal the vaults.** Each loan gets an invisible vault and reserves for later: the rules are sealed with a random number into each address. Nothing is written to BNB Chain.
4. **Rescue.** When a defense is due, the agent pays the sealed address, and one transaction deploys the vault and repays the debt. No collateral is sold and there is no liquidation penalty.
5. **Prove and move on.** Shield publishes the seal, the rules, the decision and NEAR's receipt of the payment. Anyone can check them, and the loan moves to its next sealed vault.

Outside New York's regular hours Shield plans as if the price were already 10% lower, and starts from Hyperliquid's 24/7 stock perpetual when that trades below Lista's price. That way it pays before a gap, not after it. The details, diagrams and every command: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## What stays private, and from whom

| | Anyone reading BNB Chain | After a rescue | NEAR Intents' operators |
| --- | --- | --- | --- |
| Which loans are protected | **Hidden** | That it was. Whether it still is: **hidden** | Visible: the policy's destinations |
| The reserve's size | **Hidden** | **Hidden** | Visible |
| The rules | **Hidden** | The used vault's are public; the next one's differ | Not stored there: only a salted hash of each decision |

What we don't hide from you: Confidential Intents is access control, not cryptography, so NEAR Intents' operators can read the reserve. A deposit and a payment close in time and size can be matched. The agent runs in [an enclave](docs/ENCLAVE.md), so not even we can read the rules, but we or Phala could switch it off. And if a price jumps past the limit in a single update, nobody can act in time. All of it, with what each attacker gains: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Run it

```bash
# each line from the repository's root
cargo test --locked                                                                      # the watcher, the radar and the plan (Rust)
(cd puerta && cargo test --locked --no-default-features --features standin)              # the agent's way out, with a stand-in for the mixnet (Rust)
(cd agente && npm ci && npm test)                                                        # the agent and the website (Node 24)
(cd contracts && npm ci && npm run moolah && npm test && npm run integracion)            # the contracts against Lista's real code, and a whole rescue on a local chain
```

The [public checks](https://github.com/sentinel-shield-bnb/sentinel-shield/actions) run all of these on every change.

On a Linux server with systemd, each installer builds, tests and installs with its own user and a strict sandbox:

```bash
bash deploy/instalar.sh          # watcher, agent and defense service
bash deploy/instalar_web.sh      # the website, behind Caddy
bash deploy/enclave/enclave.sh   # optional: the agent in an attested enclave on Phala Cloud (docs/ENCLAVE.md)
```

Configuration lives outside the code, in `/srv/shield/config/`, and secrets are typed at hidden prompts: [`shield.env`](deploy/config-examples/shield.env.example) (BNB Chain RPC), [`agente.env`](deploy/config-examples/agente.env.example) (Agent API key) and [`copiloto.env`](deploy/config-examples/copiloto.env.example) (optional). The first commands an owner uses:

| Command | What it does |
| --- | --- |
| `shield-agente deposit --from usdc --chain base --amount 5` | Funds the reserve from another network, with no link to the loan on BNB Chain |
| `shield-agente deposit --from zec` | Funds it from a shielded Zcash balance, with a page that has the QR code and follows the money |
| `shield-agente protect --market <id> --borrower <addr>` | Seals the loan's vaults; one Face ID signs them |
| `shield-agente mode live` | Lets the defense pay. In simulation, the default, it only computes and logs |
| `shield-agente cash-out --to <u1…> --amount 5` | Takes money out of the reserve, to a shielded Zcash address or a wallet on BNB Chain. Two Face IDs: to open that way out, and some minutes later to close it |
| `shield-agente panel`, `auditor` | The owner's private panel, and an expiring link for an auditor that shows no rules and no exact balance |
| `shield-agente identity register` | Gives the agent its ID in BNB Chain's registry (ERC-8004) |
| `shield-agente guest new --name "Judges"` | In the enclave: a link that lets whoever has it launch small, real rescues of your loan |
| `shield position --market <id> --borrower <addr>` | The loan's health and what Shield would repay |

## Repository

```
contracts/         ShieldVault and its factory (Solidity), tests against Lista's Moolah, verification input
agente/            NEAR Intents agent, keeper, invisible vaults, defense loop, copilot (Node)
bin/shield/        the watcher's commands and services (Rust)
crates/lista/      Lista's contracts, NYSE's calendar, defense maths, the radar and its history (Rust)
puerta/            the agent's only way out, through the Nym mixnet (Rust)
web/               the website: plain HTML, CSS and JavaScript, nothing from third parties
deploy/            installers, systemd units, Caddy site, verification and publishing scripts, the enclave's image
docs/              problem, threat model, security, architecture, enclave, mixnet, evidence, ZEC top-ups, business and roadmap, glossary
```

| Contract | On BNB Smart Chain |
| --- | --- |
| `ShieldVaultFactory` | [`0x93C4565eBB6996BC030525E4a87787A46AdDefED`](https://bscscan.com/address/0x93c4565ebb6996bc030525e4a87787a46addefed#code), verified on BscScan and [Sourcify](https://repo.sourcify.dev/56/0x93c4565ebb6996bc030525e4a87787a46addefed). `npm test` recompiles it and fails unless the bytecode is the same, byte for byte |
| Vaults used so far | [`0x3A2B…1a70`](https://bscscan.com/address/0x3A2BdDFDdc03D4340D93D636412B90d53B611a70), [`0x5b78…Fb5D`](https://bscscan.com/address/0x5b78817F3D0569F95261c38F0cAfC5EC9EaFFb5D), [`0xCE71…17f9`](https://bscscan.com/address/0xCE71baAa73DAB0a5Bb49775cF340372Bd29c17f9), [`0xaE4F…95BC`](https://bscscan.com/address/0xaE4F0a4917e573904d211F22cf8a4D0CC2Bc95BC) |

Main dependencies: [`alloy`](https://github.com/alloy-rs/alloy) and SQLite in Rust; NEAR's official [Agent API SDK](https://www.npmjs.com/package/@near-intents-agent-api/sdk) 0.9.8, `ethers` 6.17 and Phala's `dcap-qvl` in Node; Nym's [`nym-sdk`](https://crates.io/crates/nym-sdk) 4.0.0 in the door, and its [`mix-tunnel`](https://www.npmjs.com/package/@nymproject/mix-tunnel) 0.3.7 in the browser; [`ethereumjs`](https://github.com/ethereumjs/ethereumjs-monorepo) 10.2 for the home page's copy of the chain; solc 0.8.34 and Hardhat for the contracts. Outside services: a BNB Chain RPC, the Agent API, SQD's public archive (the radar's history), Hyperliquid's public prices for the optional copilot, NEAR AI Cloud and NVIDIA's attestation service, and for the enclave, Phala Cloud, a contract on Base and the Nym mixnet.

## More

[The problem, with sources](docs/PROBLEM.md) · [Top-ups in ZEC](docs/ZEC.md) · [The enclave](docs/ENCLAVE.md) · [The mixnet](docs/NYM.md) · [Security](docs/SECURITY.md) · [Business model and roadmap](docs/BUSINESS.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
