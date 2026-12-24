# Shield

[![Tests](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/ci.yml/badge.svg)](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/ci.yml)

**Wall Street sleeps. Your loan doesn't.** Shield pays a stock-backed loan down before it gets liquidated, from a reserve the market can't see.

[![A weekend on Shield's home page: NVIDIA has fallen 14%, the loan without Shield is liquidated, and the one with it is safe down to $97.](web/previa.png)](https://shield.h10xindex.xyz)

People borrow against tokenized stocks on [Lista Lending](https://lista.org), on BNB Chain. New York trades 32.5 hours a week; Lista can liquidate them in any of the 168. Shield watches the loan every minute and, when liquidation gets close, repays just enough. The money waits in a **NEAR Intents confidential balance** and reaches the loan through an **invisible vault**, which appears on BNB Chain only in the transaction that rescues the loan. Until then nobody can tell that the loan is defended, with how much, or when. Afterwards anyone can verify it in their browser.

Live at **https://shield.h10xindex.xyz**. Built for the BNB Chain Privacy Hackathon: NEAR Intents track, Confidential DeFi.

## Do this, see that

No wallet and no sign-up. The first checks, with buttons, are at [shield.h10xindex.xyz/judges.html](https://shield.h10xindex.xyz/judges.html).

| Do this | You'll see |
| --- | --- |
| Play [a weekend](https://shield.h10xindex.xyz) | A wallet with NVIDIA shares, on a copy of BNB Chain that runs in the page with Lista's lending contract and our vaults. Borrow, hide a reserve, ring the closing bell and crash the price: the same loan without Shield is liquidated. Then try to liquidate yours, and the contract refuses |
| Open [the verifier](https://shield.h10xindex.xyz/verificar.html#vault=0x5b78817F3D0569F95261c38F0cAfC5EC9EaFFb5D) | The checks turn green. Your browser recomputes the vault's address from the published seal and rules, checks NEAR's receipt of the payment with NEAR's own code, and reads the rescue from a public BNB Chain node |
| Open [the payment](https://bscscan.com/tx/0x050d25691100229698c95fda381a77b3d4949a83b2e0b10d9ce40bd8685d1a98), then [the rescue](https://bscscan.com/tx/0x3968b94e4cca0be5adbd4f357aa9f51b61fd7ed3d182a7f244e1d07688b0615b) | 1.61 USDC reaches an address with no code. Then one transaction deploys a contract there and repays 1.61 USDC of a loan on Lista |
| Check [our demo loan](https://shield.h10xindex.xyz/radar.html#a=0xFcC4343f766Af57a157BCe775631eaC1736a3b38) and press "Seal an invisible vault" | The fall that would liquidate it, what Shield would do, and a vault address that shows nothing on BscScan |
| Open [the panel's demo](https://shield.h10xindex.xyz/panel.html) | What the owner sees on the phone, with sample data. The server only publishes the real one encrypted |
| Open [the ZEC page](https://shield.h10xindex.xyz/zec.html) | How the reserve fills up from a shielded Zcash balance, and who can see what at each step |
| Open [the Lista radar](https://shield.h10xindex.xyz/radar.html#radar) | How much is borrowed against stocks on Lista now, and how many loans a 10% fall would put within a liquidator's reach |
| Open [the enclave's page](https://shield.h10xindex.xyz/enclave.html) | Whether the agent runs in its enclave right now. If it does, your browser checks Intel's signature, the system, the code and the only passkey it obeys |
| Run `cd agente && npm ci && npm test` (Node 24) | 125 tests: the agent, the keeper, the owner's signature checks, the enclave and the website |

## Each claim, and the code behind it

| Claim | Code | Test |
| --- | --- | --- |
| A vault can only repay its loan or refund its owner. No admin, no upgrade | [`ShieldVault.sol`](contracts/src/ShieldVault.sol): `defend`, `withdraw` | [`ShieldVault.test.cjs`](contracts/test/ShieldVault.test.cjs), against Lista's real Moolah code |
| The vault is invisible until the rescue: a secret seal goes into its CREATE2 address, and one transaction deploys it and repays | [`ShieldVaultFactory.sol`](contracts/src/ShieldVaultFactory.sol): `vaultAddress`, `createAndDefend`; [`sello.mjs`](agente/src/sello.mjs): `nuevoSello` | Same file, "invisible vault"; [`integracion-keeper.mjs`](contracts/scripts/integracion-keeper.mjs) runs a whole rescue on a local chain |
| The reserve sits in a NEAR Intents confidential balance, and the owner's passkey signs what the agent may do | [`politica.mjs`](agente/src/politica.mjs): `construirPolitica`; [`agente.mjs`](agente/src/agente.mjs) | [`agente.test.mjs`](agente/test/agente.test.mjs) |
| The owner's phone recomputes what it signs: the challenge, the policy and every vault's address | [`reto.js`](web/reto.js) | [`dueno-web.test.mjs`](agente/test/dueno-web.test.mjs), against NEAR's own SDK |
| The defense runs on its own every minute | [`defensa.mjs`](agente/src/defensa.mjs): `ciclo`, `rescate` | [`agente.test.mjs`](agente/test/agente.test.mjs): four rescues through a reserve of three vaults |
| It repays just enough: R = D − T × V | [`plan.rs`](bin/shield/src/plan.rs): `calcular`; [`defensa.rs`](crates/lista/src/defensa.rs): `repago` | `cargo test`; [`radar-web.test.mjs`](agente/test/radar-web.test.mjs) holds the browser's copy to the same numbers |
| Each payment carries the hash of the decision behind it, written before. NEAR's receipt proves both, and the browser computes the decision again | [`decision.mjs`](agente/src/decision.mjs): `escribirDecision`; [`recibo.mjs`](agente/src/recibo.mjs): `comprobarPrueba`; [`comprobar.js`](web/comprobar.js): `revisarPago` | [`recibo.test.mjs`](agente/test/recibo.test.mjs), from the payment to the website; [`decision.test.mjs`](agente/test/decision.test.mjs) and `cargo test`, on the same 240 plans |
| The reserve can be filled from a shielded Zcash balance, which leaves no sender to follow | [`depositos.mjs`](agente/src/depositos.mjs); [`zec.js`](web/zec.js) | [`depositos.test.mjs`](agente/test/depositos.test.mjs) |
| Rescues skip the public mempool | [`keeper.mjs`](agente/src/keeper.mjs): `enviar` | [`keeper-privado.test.mjs`](agente/test/keeper-privado.test.mjs) |
| Off-hours follow NYSE's calendar, holidays included | [`horario.rs`](crates/lista/src/horario.rs): `sesion_nueva_york` | `cargo test` |
| The agent can run in an attested enclave, and the phone and any browser check which code it runs before trusting it | [`tee.js`](web/tee.js): `comprobarAtestacion`; [`tee.mjs`](agente/src/tee.mjs) | [`tee.test.mjs`](agente/test/tee.test.mjs), with every part of the attestation forged |
| Only the owner's passkey gives that enclave orders, over a channel nobody in between can read. Its keys and vaults are made there, and the server is left with none that work | [`canal.mjs`](agente/src/canal.mjs); [`traslado.mjs`](agente/src/traslado.mjs) | [`enclave.test.mjs`](agente/test/enclave.test.mjs): the whole move, and the way back |
| The copilot's answers come from an attested enclave | [`copiloto.mjs`](agente/src/copiloto.mjs): `verificar` | [`copiloto.test.mjs`](agente/test/copiloto.test.mjs) |
| The public data says nothing about which loans are protected, nor how many | [`defensa.mjs`](agente/src/defensa.mjs): `publicar` | [`agente.test.mjs`](agente/test/agente.test.mjs) |

Code and file names are in Spanish; [docs/GLOSSARY.md](docs/GLOSSARY.md) maps them.

## What is real, and what isn't yet

- **On mainnet:** two rescues of our own demo loan (the [first](https://bscscan.com/tx/0x7bfab835b21269242a02968b38f6ebca454fc2f8de01e433cad9500b4fbb66ae) started by hand, the [second](https://bscscan.com/tx/0x3968b94e4cca0be5adbd4f357aa9f51b61fd7ed3d182a7f244e1d07688b0615b) automatic, with New York closed and nobody touching it), the confidential payments behind them, a [top-up of the reserve with shielded ZEC](docs/ZEC.md#state), the factory, the watcher, the radar and the verifier. [docs/EVIDENCE.md](docs/EVIDENCE.md) has each claim with its transaction.
- **In your browser:** the weekend on the home page. Lista's contract and our vaults are the real ones, built from their source; the price and NEAR Intents' payment are played.
- **Sample data:** the demo of the owner's panel.
- **Built, not yet used on mainnet:** a rescue whose payment carries its decision's hash, and the agent inside an attested enclave, rehearsed from end to end on a test server. [Its page](https://shield.h10xindex.xyz/enclave.html) says whether it is live.
- **Not done yet:** an external review of the contracts, loans that aren't ours.

## How it works

```mermaid
flowchart LR
  Owner["Owner<br/>passkey (Face ID)"] -- "signs the policy" --> API["NEAR Intents Agent API"]
  API --> Conf["Confidential balance"]
  subgraph Server["Shield's server (hardened, isolated)"]
    Watcher["Watcher (Rust)<br/>Lista every minute"]
    Agent["Agent and keeper (Node)"]
  end
  Watcher -- "plan" --> Agent
  Agent -- "withdraw, within the policy" --> API
  Conf -- "pays the sealed address" --> Vault["ShieldVault<br/>(invisible until the rescue)"]
  Agent -- "createAndDefend, sent privately" --> Factory["ShieldVaultFactory"]
  Factory -- "CREATE2" --> Vault
  Vault -- "repays only" --> Lista["Lista Moolah (BNB Chain)"]
  Watcher -- "reads" --> Lista
  Web["shield.h10xindex.xyz<br/>live data, signing, verifier"] -. "public data" .- Watcher
```

1. **Fund a private reserve.** USDT or USDC in the agent's NEAR Intents confidential balance, sent from BNB Chain, from another network or, with no sender to follow, from [shielded ZEC](docs/ZEC.md).
2. **Sign the rules.** The owner's passkey allows one action (withdraw), a daily budget, and only the sealed addresses of the loan's own vaults. The server can act inside that policy, never change it.
3. **Seal the vaults.** Each loan gets an invisible vault and reserves for later: the rules are sealed with a random number into each address. Nothing is written to BNB Chain.
4. **Rescue.** When a defense is due, the agent pays the sealed address, and one transaction deploys the vault and repays the debt. No collateral is sold and there is no liquidation penalty.
5. **Prove and move on.** Shield publishes the seal, the rules, the decision and NEAR's receipt of the payment. Anyone can check them, and the loan moves to its next sealed vault.

While New York is closed Shield plans as if the price were already 10% lower, and starts from Hyperliquid's 24/7 stock perpetual when that trades below Lista's price. That way it pays before a gap, not after it. The details, diagrams and every command: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## What stays private, and from whom

| | Anyone reading BNB Chain | After a rescue | NEAR Intents' operators |
| --- | --- | --- | --- |
| Which loans are protected | **Hidden** | That it was. Whether it still is: **hidden** | Visible: the policy's destinations |
| The reserve's size | **Hidden** | **Hidden** | Visible |
| The rules | **Hidden** | The used vault's are public; the next one's differ | Not stored there: only a salted hash of each decision |

What we don't hide from you: Confidential Intents is access control, not cryptography, so NEAR Intents' operators can read the reserve. A deposit and a payment close in time and size can be matched. Until [the enclave](docs/ENCLAVE.md) is live, whoever runs the server can read the rules, though they can't redirect the money. And if a price jumps past the limit in a single update, nobody can act in time. All of it, with what each attacker gains: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Run it

```bash
# each line from the repository's root
cargo test --locked                                                                      # the watcher, the radar and the plan (Rust)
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
| `shield-agente panel`, `auditor` | The owner's private panel, and an expiring link for an auditor that shows no rules and no exact balance |
| `shield position --market <id> --borrower <addr>` | The loan's health and what Shield would repay |

## Repository

```
contracts/         ShieldVault and its factory (Solidity), tests against Lista's Moolah, verification input
agente/            NEAR Intents agent, keeper, invisible vaults, defense loop, copilot (Node)
bin/shield/        the watcher's commands and services (Rust)
crates/lista/      Lista's contracts, NYSE's calendar, defense maths, the radar and its history (Rust)
web/               the website: plain HTML, CSS and JavaScript, nothing from third parties
deploy/            installers, systemd units, Caddy site, verification and publishing scripts, the enclave's image
docs/              problem, threat model, architecture, enclave, evidence, ZEC top-ups, business and roadmap, glossary
```

| Contract | On BNB Smart Chain |
| --- | --- |
| `ShieldVaultFactory` | [`0x93C4565eBB6996BC030525E4a87787A46AdDefED`](https://bscscan.com/address/0x93c4565ebb6996bc030525e4a87787a46addefed#code), verified on BscScan and [Sourcify](https://repo.sourcify.dev/56/0x93c4565ebb6996bc030525e4a87787a46addefed). `npm test` recompiles it and fails unless the bytecode is the same, byte for byte |
| Vaults used so far | [`0x3A2B…1a70`](https://bscscan.com/address/0x3A2BdDFDdc03D4340D93D636412B90d53B611a70), [`0x5b78…Fb5D`](https://bscscan.com/address/0x5b78817F3D0569F95261c38F0cAfC5EC9EaFFb5D) |

Main dependencies: [`alloy`](https://github.com/alloy-rs/alloy) and SQLite in Rust; NEAR's official [Agent API SDK](https://www.npmjs.com/package/@near-intents-agent-api/sdk) 0.9.8, `ethers` 6.17 and Phala's `dcap-qvl` in Node; [`ethereumjs`](https://github.com/ethereumjs/ethereumjs-monorepo) 10.2 for the home page's copy of the chain; solc 0.8.34 and Hardhat for the contracts. Outside services: a BNB Chain RPC, the Agent API, SQD's public archive (the radar's history), Hyperliquid's public prices for the optional copilot, NEAR AI Cloud and NVIDIA's attestation service, and for the optional enclave, Phala Cloud and a contract on Base.

## More

[The problem, with sources](docs/PROBLEM.md) · [Top-ups in ZEC](docs/ZEC.md) · [The enclave](docs/ENCLAVE.md) · [Business model and roadmap](docs/BUSINESS.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
