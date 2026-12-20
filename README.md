# Shield

**A private, verifiable autopilot that keeps tokenized-stock loans on BNB Chain alive while Wall Street sleeps.**

Shield watches loans backed by bStocks (Binance's tokenized US shares) on [Lista Lending](https://lista.org). When a loan heads towards liquidation, an agent repays just enough. The money comes from a reserve in a **NEAR Intents confidential balance** and goes through an **invisible vault**, which appears on-chain only in the transaction that rescues the loan. Until then, nobody can tell which loans are defended, with how much, or by which rules. After the rescue, anyone can verify it in their browser. *Private before, provable after.*

Built for the BNB Chain Privacy Hackathon, NEAR Intents track (Confidential Intents).

| | |
| --- | --- |
| Live app | https://shield.h10xindex.xyz |
| First mainnet rescue (19 Dec 2026) | [Rescue transaction](https://bscscan.com/tx/0x7bfab835b21269242a02968b38f6ebca454fc2f8de01e433cad9500b4fbb66ae) · [verify it in your browser](https://shield.h10xindex.xyz/verificar.html#vault=0x3A2BdDFDdc03D4340D93D636412B90d53B611a70) |
| Contract (verified) | [`ShieldVaultFactory` on BscScan](https://bscscan.com/address/0x93c4565ebb6996bc030525e4a87787a46addefed#code) · [Sourcify](https://repo.sourcify.dev/56/0x93c4565ebb6996bc030525e4a87787a46addefed) |
| Read next | [Problem and data](docs/PROBLEM.md) · [Threat model](docs/THREAT_MODEL.md) · [Architecture](docs/ARCHITECTURE.md) · [Evidence](docs/EVIDENCE.md) · [Business and roadmap](docs/BUSINESS.md) |

## The problem

- **The regular US session is 32.5 hours a week; bStocks never stop.** Even with the 23-hour weekday trading that Nasdaq and NYSE Arca started on 6 December 2026, US stocks stop for 49 hours every weekend (73 over New Year's), while bStocks keep trading, get repriced and back loans on Lista. Most of their activity happens outside the regular session.
- **Lista lends against them 24/7.** Its oracle has a market switch per stock, but Shield's watcher has never seen it closed, not even after Friday's close. A loan can be liquidated at any hour, on a thin off-hours market, while its owner sleeps.
- **Off-hours prices gap.** Nvidia fell about 17 % on the Monday after the DeepSeek weekend of January 2025. A loan 10 points under a 75 % LLTV is liquidatable after a 13.3 % drop, and the borrower pays an 8.11 % incentive in Lista's NVDAB/USDC market.
- **A visible defense is a target.** A public backstop tells a liquidator who is defended, with how much, and when it fires.

Data and sources: [docs/PROBLEM.md](docs/PROBLEM.md).

## What Shield does

1. **Hidden reserve.** The owner funds the agent's NEAR Intents confidential balance (Confidential Intents) with USDT or USDC.
2. **Owner-signed agent.** The owner signs the agent's policy with a passkey (Face ID). It allows withdrawing USDT or USDC only, within a daily budget and a per-payment maximum, and only to the sealed addresses of the owner's vaults. The server can act inside those rules, never change them.
3. **Invisible vaults.** `protect` seals the loan's rules with a random nonce and derives the vault's CREATE2 address from that seal. It does the same for reserve vaults, one for after each rescue, with rules moved toward an earlier defense. The owner signs them all as destinations with one Face ID, and nothing is written to BNB Chain.
4. **Rescue.** Every minute the watcher plans the loan. When a defense is due, the agent pays the sealed address from the confidential balance. A keeper then calls `createAndDefend`, which deploys the vault and repays the debt in one transaction: R = D − T × V, no collateral sold, no liquidation incentive.
5. **Prove, then move on.** The rescue emits the seal. Shield publishes the nonce and rules, and [`verificar.html`](web/verificar.html) recomputes everything in the visitor's browser from a public RPC. The loan then moves to its next sealed vault, so the published vault and rules are spent: nobody can tell whether the loan is still defended, from where, or exactly when.
6. **Risk copilot.** A model on NEAR AI private inference rates the loan's risk and proposes rules. Every answer is checked against a fresh TEE attestation (Intel TDX and NVIDIA GPU) before the owner can apply it.
7. **A 24/7 forecast.** While Wall Street is closed, Hyperliquid's stock perpetuals (trade[XYZ]'s `xyz` dex) keep trading on a deep order book. Off-hours, if one trades below Lista's oracle, Shield's forecast starts from that price, so it defends before the move reaches Lista. A higher price changes nothing: a bad print can only make Shield repay the owner's own debt early, never hold a defense back.
8. **Lista radar and «Check a loan».** [`radar.html`](https://shield.h10xindex.xyz/radar.html) shows every bStock loan on Lista, read on-chain, and how many a Monday gap would make liquidatable (totals only, no addresses). Anyone can paste a borrower address: their browser reads its loans from a public node, shows what Shield would do, and seals an invisible vault for it on the spot. Shield's server never sees the address.
9. **An auditor's link.** Selective disclosure: the owner can give an auditor, a fund's risk team or a judge a separate, expiring link that shows which loans are protected, every rescue and the signed limits, with the reserve only as a range. It never shows the rules, the forecast, the exact reserve or unspent vaults.

## What stays private, and from whom

| Information | Chain observer, liquidator | After a rescue | NEAR Intents operators |
| --- | --- | --- | --- |
| Which loans are protected | **Hidden** | That it was defended: public. Whether it still is: **hidden** (it moved to a new sealed vault) | Visible (policy destinations) |
| Reserve size | **Hidden** | **Still hidden** | Visible |
| Rules (drop, trigger, target) | **Hidden** | The spent vault's rules: public; the next vault's differ | Not stored there |
| Copilot inputs | **Hidden** | **Hidden** | Not sent there; NEAR AI's host sees only ciphertext |

The owner's passkey signs only a 32-byte challenge, so Shield's signing page does not trust the server's summary: on the phone, before the button works, it recomputes the challenge, the policy hash and every new vault's address, and words the policy itself ([`web/reto.js`](web/reto.js)).

Seen from the attacker's side, next to an undefended loan and a public backstop, with our first rescue step by step: **[What a liquidator sees](https://shield.h10xindex.xyz/#liquidator)**.

Shield is honest about its limits:
- Confidential Intents is access control, not cryptography: NEAR Intents' operators can read it.
- Deposits and payouts on public chains can be matched by amount and time.
- A compromised server leaks secrets but cannot redirect money.
- The BSC RPC provider never gets a seal before a rescue, and reads each protected loan only inside every bStock loan the radar knows; until the radar has seen a borrower, that loan's reads still name it (R14).

All of it, with mitigations and residual risks: **[docs/THREAT_MODEL.md](docs/THREAT_MODEL.md)**.

## Architecture

```mermaid
flowchart LR
  Owner["Owner<br/>passkey (Face ID)"] -- "signs policy" --> API["NEAR Intents Agent API"]
  API --> Conf["Confidential balance<br/>(Confidential Intents)"]
  subgraph Server["Shield server (hardened, isolated)"]
    Watcher["Watcher (Rust)<br/>Lista every minute"]
    Agent["Agent + keeper (Node)"]
    Copilot["Copilot client"]
  end
  Watcher -- "plan" --> Agent
  Agent -- "withdraw within policy" --> API
  Conf -- "pay sealed address" --> Vault["ShieldVault<br/>(invisible until rescue)"]
  Agent -- "createAndDefend" --> Factory["ShieldVaultFactory"]
  Factory -- "CREATE2" --> Vault
  Vault -- "repay only" --> Lista["Lista Moolah (BNB Chain)"]
  Watcher -- "read" --> Lista
  Copilot -- "numbers only" --> TEE["NEAR AI model in TEE"]
  Web["shield.h10xindex.xyz<br/>live data · signing · verifier"] -. "public data" .- Watcher
```

Full diagrams (components, a rescue step by step, where each piece of data lives) and every command: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

## User journey

```mermaid
flowchart LR
  A["Borrow on Lista<br/>against bStocks"] --> B["Fund the<br/>confidential reserve"]
  B --> C["Ask the copilot<br/>(optional)"]
  C --> D["protect:<br/>seal a vault, Face ID"]
  D --> E{"Every minute:<br/>defense due?"}
  E -- "no" --> E
  E -- "yes" --> F["Rescue: pay, deploy<br/>and repay in one tx"]
  F --> G["Anyone verifies<br/>in the browser"]
  G --> H["Next sealed vault<br/>takes over"]
  H --> E
```

## What works today

All of this ran on mainnet with real funds. Each claim, with links, is in [docs/EVIDENCE.md](docs/EVIDENCE.md).

| | |
| --- | --- |
| Watcher of Lista on BNB Chain, every minute | Live at https://shield.h10xindex.xyz |
| Agent created by the owner with Face ID; payment outside the policy refused; confidential payment with its proof verified (7 events, tree of 17,056) | Agent `9ae293f5…575e` |
| Invisible-vault factory deployed, source verified | BscScan (Pass), Sourcify (exact match) |
| **First rescue**: sealed vault signed with Face ID; 2 USDC paid from the confidential balance; vault deployed and debt repaid in one transaction (19.00 → 17.00 USDC) | [Payment](https://bscscan.com/tx/0x0786281e0436695c6df2fa4f58abc7c22834ea33619fe283b303063325de1262) · [rescue](https://bscscan.com/tx/0x7bfab835b21269242a02968b38f6ebca454fc2f8de01e433cad9500b4fbb66ae) |
| The owner's phone checks every signature, and loans hold reserve vaults: the first real signature recomputed the challenge, the policy (`target_id`) and two new vault addresses on the phone, and moved the demo loan off its public vault | Policy revision 5, 19 Dec 2026 |
| **An automatic rescue**: with New York closed, the service applied the off-hours rule, paid a sealed vault from the confidential balance, sent the rescue privately to block builders and moved the loan to its reserve vault, with nobody touching anything | [Rescue transaction](https://bscscan.com/tx/0x3968b94e4cca0be5adbd4f357aa9f51b61fd7ed3d182a7f244e1d07688b0615b) · [verify it](https://shield.h10xindex.xyz/verificar.html#vault=0x5b78817F3D0569F95261c38F0cAfC5EC9EaFFb5D) |
| The keeper replaced by one funded from Base through 1Click: BNB from NEAR Intents' shared wallets, so nothing on BNB Chain ties the rescuer to the owner | [Funding transaction](https://bscscan.com/tx/0x94e6c69229d675dba84ef01d67ac8de08b34beab12960be5d236ab9d59c026de) |
| Off-hours mode: NYSE's trading calendar (2026–2028, holidays and early closes) decides when the forecast drop applies; the watcher measures every off-hours window, from the close to the next open | `shield report` and the website's "Off-hours moves" |
| Risk copilot answers verified against a fresh TEE attestation | Intel TDX UpToDate + 8 NVIDIA GH100 via NRAS, with Shield's nonce |
| Lista radar: every bStock market and borrower found from Moolah's own events, positions read on-chain, exposure to a gap published as totals | [radar.html](https://shield.h10xindex.xyz/radar.html) (v0.13.0) |
| «Check a loan» in any browser: loans read from a public BNB Chain node, Shield's plan and a freshly sealed invisible vault computed on the page | [radar.html#check](https://shield.h10xindex.xyz/radar.html#check) · same math as the watcher, tested against it |
| Off-hours forecast from Hyperliquid's 24/7 stock perpetuals, recorded every minute next to Lista's price | `shield position --signal xyz`, the website's stock table |
| Tests | 59 Rust, 87 agent, 14 contract (against Lista's real Moolah code), plus a local-chain integration test |

## Quick start

```bash
# Watcher (Rust 1.83+)
cargo build --release --locked && cargo test --release --locked

# Agent (Node 24)
cd agente && npm ci && npm test

# Contracts (solc 0.8.34 from npm) and the local-chain integration test
cd contracts && npm ci && npm run moolah && npm test && npm run integracion
```

## Deploy

One command installs everything on a Linux server with systemd, isolated from anything else on the host. It creates a dedicated user, builds and tests, installs the watcher and the defense services with a strict sandbox, and checks Lista's contracts on-chain:

```bash
bash deploy/instalar.sh          # watcher, agent, defense service
bash deploy/instalar_web.sh      # the public website behind Caddy
bash deploy/verificar.sh         # publish the contracts' source on Sourcify and BscScan
```

Configuration lives outside the code, in `/srv/shield/config/` (root:shield 640). Secrets are typed at hidden prompts and never stored in the repository. Examples:

| File | Variables | Example |
| --- | --- | --- |
| `shield.env` | `BSC_RPC_URL`, optional `BSC_LOGS_RPC_URL` | [`deploy/config-examples/shield.env.example`](deploy/config-examples/shield.env.example) |
| `agente.env` | `NEAR_INTENTS_AGENT_API_KEY` | [`deploy/config-examples/agente.env.example`](deploy/config-examples/agente.env.example) |
| `copiloto.env` | `NEAR_AI_API_KEY` (optional) | [`deploy/config-examples/copiloto.env.example`](deploy/config-examples/copiloto.env.example) |

## Main commands

| Command | What it does |
| --- | --- |
| `shield status` | Checks Lista's contracts on-chain and shows the switch and prices |
| `shield position --market <id> --borrower <addr> [--drop 15] [--signal xyz]` | Loan health and the repayment back to target; with `--signal`, off-hours the forecast starts from Hyperliquid's 24/7 price when it is lower |
| `shield radar` | The Lista radar: scans Moolah's events for every bStock market and borrower, reads their positions and writes `datos/radar.json` (a timer runs it) |
| `shield-agente protect --market <id> --borrower <addr> [--vaults 3]` | Seals an invisible vault and reserve vaults; the owner signs them with one Face ID |
| `shield-agente reseal --market <id> --borrower <addr> [--vaults 2]` | Seals more reserve vaults for a protected loan |
| `shield-agente key-grant`, `revoke-token` | The agent gets its own key (the owner signs it on the phone); then the old bearer token is revoked and deleted |
| `shield-agente check-signing [grant]` | Asks NEAR for a signing request and shows, field by field, what the passkey would sign; signs nothing |
| `shield-agente deposit --from usdc --chain base --amount 5` | Funds the reserve from another network: it lands as BSC USDC, with no link to the loan on BNB Chain |
| `shield-agente keeper fund --chain base --amount 2 --refund <addr>` | Gas from another network: 1Click turns USDC on Base into BNB at the keeper, paid from NEAR Intents' shared wallets |
| `shield-agente panel` | The link to the owner's private panel on the phone (loans, reserve, keeper, warnings): the server publishes it only encrypted, with a key only that link carries. [Demo](https://shield.h10xindex.xyz/panel.html) |
| `shield-agente auditor [new\|off] [--days 30] [--label "..."]` | A separate, expiring read-only link for an auditor: protected loans, rescues, signed limits, the reserve as a range; never the rules, the exact reserve or unspent vaults |
| `shield-agente prefund on --market <id> --borrower <addr>` | Sets money aside in the invisible vault at a random moment within a day, so a rescue needs no NEAR Intents payment right before it |
| `shield-agente keeper new`, `keeper retire --to <addr>` | A new keeper that has never touched the owner's wallets; it takes over once it has gas, and the old one's BNB goes back to the owner |
| `shield-agente rescue --market <id> --borrower <addr> [--amount N]` | Pays the sealed address and deploys + repays in one transaction |
| `shield-agente copilot --market <id> --borrower <addr> [--apply]` | Verified risk analysis and proposed rules |
| `shield-agente balance`, `policy`, `proof <op>`, `freeze` | Reserve, signed rules, execution proofs, emergency stop |
| `shield-agente enclave-measure --url <enclave> [--out FILE]` | Drafts [`deploy/enclave/tee-app.json`](deploy/enclave/README.md), what the owner's phone pins for the agent's TEE: compose hash, key provider and the OS measurements (MRTD, RTMR0-2), from a checked attestation |

Every command, with its options: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Contracts

[`contracts/`](contracts/README.md) holds `ShieldVault` and its factory, tested against Lista's real Moolah code.
- A vault can only repay its borrower's debt in its market, or send its balance back to its owner.
- It has no admin and cannot be upgraded.

| Contract | BNB Smart Chain |
| --- | --- |
| `ShieldVaultFactory` v2 (invisible vaults) | [`0x93C4565eBB6996BC030525E4a87787A46AdDefED`](https://bscscan.com/address/0x93c4565ebb6996bc030525e4a87787a46addefed#code), verified on BscScan and [Sourcify](https://repo.sourcify.dev/56/0x93c4565ebb6996bc030525e4a87787a46addefed) |
| First vault (rescued 19 Dec 2026) | [`0x3A2BdDFDdc03D4340D93D636412B90d53B611a70`](https://bscscan.com/address/0x3A2BdDFDdc03D4340D93D636412B90d53B611a70) |
| `ShieldVaultFactory` v1 (superseded) | [`0x17920D91FebF729B55Dce74F8fFf92F2e1f0e9c3`](https://repo.sourcify.dev/56/0x17920d91febf729b55dce74f8fff92f2e1f0e9c3), verified on Sourcify |

[`contracts/verificacion/entrada-estandar.json`](contracts/verificacion/) is the solc standard JSON input: solc 0.8.34, via-IR, 20 runs, Cancun. `npm test` recompiles it and fails unless the bytecode is identical, byte for byte, to the one the agent deploys.

## Dependencies

| Part | Dependencies |
| --- | --- |
| Watcher (`bin/shield`, `crates/lista`), Rust 1.83+ | `alloy` 1.x (RPC, ABI, multicall), `tokio`, `clap`, `rusqlite` (bundled SQLite), `serde_json`, `anyhow`, `futures`, `tracing` |
| Agent (`agente/`), Node 24 | `@near-intents-agent-api/sdk` 0.9.8 (official SDK), `ethers` 6.17, `@phala/dcap-qvl` 0.7.5 (Intel TDX quote verification); tests: `@simplewebauthn/server` 13.2 |
| Contracts (`contracts/`) | `solc` 0.8.34, `hardhat` 2.30, `@openzeppelin/contracts` 5.2, `ethers` 6.17, `chai`; Lista's Moolah (MIT) fetched at a pinned commit by `npm run moolah` |
| Website (`web/`) | None: plain HTML, CSS and JavaScript (its own Keccak-256), fonts from jsDelivr |
| Server | Linux with systemd, Caddy; the installer adds Rust and Node 24 for the `shield` user only |
| External services | A BNB Chain RPC, the NEAR Intents Agent API, NEAR AI Cloud (copilot), NVIDIA NRAS (GPU attestation), Intel PCS (TDX collateral) |

## Repository layout

```
bin/shield/        watcher CLI and services (Rust)
crates/lista/      Lista Lending reads, schedule, defense maths, SQLite record (Rust)
agente/            NEAR Intents agent, keeper, invisible vaults, defense loop, copilot (Node)
contracts/         ShieldVault, ShieldVaultFactory, tests against Lista's Moolah, verification input
web/               public page, owner signing page, rescue verifier
deploy/            installers, systemd units, Caddy site, verification and publishing scripts, config examples
docs/              problem, threat model, architecture, evidence, business and roadmap
```

## Business model and roadmap

- **No token.** Revenue comes from a small success fee on rescues, subscriptions for funds, and integrations with lenders.
- **Shield never takes custody:** the reserve stays in the owner's own agent, under the owner's signed policy.

Next:
- **The agent inside an attested TEE**, so even the server's operator cannot read the rules or use the agent's key.
- **Hosted mode** for Lista borrowers, and more markets as Lista lists them.
- **An external contract review** before larger amounts.

Details: [docs/BUSINESS.md](docs/BUSINESS.md).

## Glossary

Shield was written in Spanish. Everything a user sees is now in English, but code identifiers, file names, JSON fields and database columns stay in Spanish so that the deployed services and their data keep working. This table maps them.

| Spanish | English | Where |
| --- | --- | --- |
| `agente` | agent | The NEAR Intents agent ([`agente/`](agente/)) |
| `vigia`, `vigilar` | watcher, watch | The Rust service that records the switch and prices |
| `defensa`, `defender` | defense, defend / pay | The loop that rescues loans; `defender` is the old name of `pay` |
| `proteger`, `rescatar`, `desproteger`, `prestamos` | protect, rescue, unprotect, loans | Loan commands |
| `prestamo(s)`, `prestatario`, `mercado` | loan(s), borrower, market | |
| `deuda`, `repago`, `colateral` | debt, repayment, collateral | |
| `caida`, `disparo`, `objetivo` | drop, trigger, target | A loan's rules: assumed price drop off-hours (New York closed or the stock switched off), and points below the LLTV |
| `sello`, `sellado`, `armado`, `pendiente` | seal, sealed, armed, pending | Invisible vaults; a loan is `armado` once the owner has signed |
| `fabrica` | factory | `ShieldVaultFactory` |
| `dueno` | owner | The passkey holder; [`web/dueno.html`](web/dueno.html) is the owner's signing page |
| `politica`, `presupuesto`, `maximo` | policy, budget, max | The rules the owner signs |
| `saldo`, `reserva` | balance, reserve | The confidential balance |
| `deposito`, `destino`, `cantidad` | deposit, destination, amount | |
| `copiloto`, `informe`, `propuesta`, `riesgo` | copilot, report, proposal, risk | |
| `verificar`, `comprobar`, `prueba` | verify, check, proof | |
| `modo real`, `simulacion` | live mode, simulation | |
| `congelar`, `descongelar` | freeze, unfreeze | |
| `estado`, `red`, `ayuda` | status, network, help | |
| `interruptor`, `posicion`, `mercados`, `informe` | switch, position, markets, report | Watcher commands |
| `instalar`, `publicar`, `verificar` | install, publish, verify | The scripts in [`deploy/`](deploy/) |
| `datos` | data | `datos/shield.json`, `datos/defensa.json` on the website |
| `aviso` | warning | `Aviso` is an error shown to the user without a stack trace |

## License

[MIT](LICENSE).
