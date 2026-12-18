# Shield

Shield defends tokenized-stock loans on [Lista Lending](https://lista.org) (BNB Smart Chain) before they get liquidated. It pays from a reserve held in a NEAR Intents confidential balance, so nobody watching the chain can see how much ammunition protects a position.

Built for the BNB Chain Privacy Hackathon, NEAR Intents track (confidential agents).

## Status

**v0.8.1: invisible vaults, a verifiable private risk copilot, and a rescue verifier that runs in the browser. Everything a user sees is now in English: the agent, the watcher, the installers and the scripts.** A protected loan leaves no trace on BNB Chain: its vault's address is sealed with a secret, the owner signs it into the agent's policy with a passkey, and the vault appears on-chain only in the transaction that rescues the loan, which deploys it and repays the debt at once. Every minute the watcher plans each protected loan; when it would cross its trigger at a forecast reopening price, the agent pays the sealed address from its NEAR Intents confidential balance and a keeper calls `createAndDefend`. After a rescue Shield publishes the seal, nonce and rules, so anyone can recompute the address: private before, provable after. A risk copilot on NEAR AI private inference explains each loan's risk and proposes rules; every answer is checked against a fresh TEE attestation (Intel TDX and NVIDIA GPU) before the owner can apply it. It starts in simulation mode. Live at https://shield.h10xindex.xyz.

Lista prices its bStocks markets through `StockOracle`, which has a market-hours switch per stock. While a stock is closed, borrowing, withdrawing collateral and liquidating revert, but repaying still works. That window is where Shield acts: it forecasts the reopening price and repays just enough before anyone can liquidate.

This version measures that window:

| Command | What it does |
| --- | --- |
| `shield status` | Verifies Lista's contracts on-chain and shows the switch and prices now |
| `shield switch --days 7` | Replays the switch events and reports the real schedule, in New York time |
| `shield watch` | Stores a snapshot of the switch and prices every minute (SQLite) |
| `shield report [--json]` | Switch changes and reopening gaps measured so far |
| `shield markets [--json]` | Finds Moolah's markets with a bStock as collateral on-chain, with no third-party API: tries every plausible loan token, oracle, IRM and enabled LLTV, and reports broker and liquidation whitelist |
| `shield position --market <id> --borrower <addr> [--drop 15] [--json]` | Loan health and the repayment that brings it back to target, at today's price or at a forecast reopening price; `--json` is what the agent reads |
| `shield web` | Writes the public JSON for the page from what the watcher recorded |

The repayment that brings LTV back to target T, with debt D and collateral value V, is R = D − T × V. No collateral is sold and no liquidation incentive is paid.

## Build

```bash
cargo build --release --locked
cargo test --release --locked
```

Needs `BSC_RPC_URL` (an archive-free BSC endpoint is enough) in the file passed with `--env`. The Spanish command names of earlier versions (`estado`, `vigilar`, `posicion`...) still work.

## Deploy

`deploy/instalar.sh` installs Shield on a Linux server with systemd, isolated from anything else on the host:

- Dedicated system user `shield` with no password, no login shell and no extra groups.
- Everything under `/srv/shield` (root:shield 750). The binary and config belong to root; the service can only write `data/`.
- The service sees an empty `/srv` except its own folders, no `/home` or `/root`, no other users' processes, no local network services and no private or metadata networks.

## Agent

[`agente/`](agente/) is Shield's agent on the [NEAR Intents Agent API](https://docs.near-intents.org/integration/agent-api/overview), built on the official TypeScript SDK.

| Who | Holds | Can |
| --- | --- | --- |
| Owner | A passkey on their phone | Create the agent, sign its policy, freeze and unfreeze it |
| Shield server | The partner API key and one grant token | Read, ask for deposit addresses, and withdraw inside the policy |
| Anyone | | Verify an execution's proof against the API's transparency log |

The policy the owner signs allows one action (`withdraw`), two assets (USDT and USDC on BNB Chain, the loan tokens NEAR Intents carries; Lista's bStock markets with liquidity lend USD1, U and USDC), a daily USD budget, a per-payment maximum, and only the sealed addresses of the loans' vaults as destinations, from the confidential balance. A withdrawal anywhere else is refused by the API with `policy_destination_denied`, even if the server is compromised.

Before showing the owner anything to sign, the agent checks with the SDK that the passkey challenge commits to exactly the policy and grant on screen (`verifyAgentCreateIntent`, `verifyPasskeyChallenge`). The owner signs on [`web/dueno.html`](web/dueno.html), a static page with no network calls: the request travels in the URL fragment and the signature comes back by copy and paste.

| Command (`shield-agente`) | What it does |
| --- | --- |
| `network` | Agent API status, USDT on BNB Chain, API key check |
| `owner` | Creates the owner's passkey |
| `create --destination <vault> --budget 50 --max 100` | Creates the agent; the owner signs the policy with Face ID |
| `deposit [--from usdc]`, `balance` | Deposit address for the confidential balance in USDT or USDC, and the balances |
| `pay --destination <vault> (--amount N \| --market <id> --borrower <addr> --drop 15) [--dry-run]` | Pays the defense: exact amount to the vault, idempotent, with the reason in the execution's note |
| `test-destination --destination <addr>` | Tries to pay outside the policy; must be refused |
| `change --destination <vault> --budget 50 --max 100` | New rules; the owner signs the whole policy again |
| `policy`, `status <op>`, `proof <op>` | Signed policy and budget used, an operation's status, and its verified proof |
| `freeze`, `unfreeze` | The owner stops or resumes the agent |

The original Spanish command and option names still work (see the [glossary](#glossary)).

```bash
cd agente && npm ci && npm test   # Node 24: 36 tests against an in-memory Agent API, passkey signatures checked with @simplewebauthn/server
```

## Invisible vaults

A visible backstop tells everyone which loans are defended and when the money arrives. Shield's vaults stay invisible until they are used:

1. **Seal.** `protect` draws a random 32-byte nonce and seals the loan's rules with it: `seal = keccak256(abi.encode(nonce, keccak256(rules)))`. The factory puts the seal in the CREATE2 salt, so the vault's address depends on market, borrower, owner and seal. Without the seal nobody can derive it from the loan.
2. **Sign.** The owner signs the agent's policy with that address as a destination, with Face ID. Nothing exists on BNB Chain yet; the address lives only in the confidential policy and on the server.
3. **Rescue.** When a defense is due, the agent pays the sealed address from its confidential balance and the keeper calls `createAndDefend`, which deploys the vault and repays the loan in one transaction. With no money there, the whole transaction reverts and leaves nothing behind.
4. **Prove.** That transaction emits the seal. Shield then publishes the nonce and the rules, so anyone can recompute the seal and the address and check that the vault and its rules were fixed before the owner signed.

The public page shows only how many loans are protected until a rescue reveals one. Then [`verificar.html`](web/verificar.html) checks the rescue in the visitor's browser, with no library and no help from Shield's server: it recomputes the seal from the nonce and the rules ([`web/keccak.js`](web/keccak.js) is a plain Keccak-256), recomputes the vault's CREATE2 address from the factory and the vault bytecode, and reads the rescue transaction from a public BNB Chain RPC to confirm that it emitted `VaultCreated` with that seal and `Defended` with the repayment. `npm test` in `agente/` runs the same browser code against ethers and the agent's own seal. The server keeps each seal before asking the owner to sign, and `seal` prints it as a recovery code: with it, anyone can deploy the vault, whose money can still only repay that loan or go back to its owner.

The keeper is a BNB Chain wallet on the server that only pays gas. Stolen, it can take nothing: `defend` only repays the borrower's debt and `withdraw` only pays the vault's owner.

| Command (`shield-agente`) | What it does |
| --- | --- |
| `keeper [create]` | Keeper address and BNB balance; `create` makes it the first time |
| `factory` | Deploys `ShieldVaultFactory` with the bytecode in [`agente/contratos/`](agente/contratos/), checked against a fresh compile by `npm test` in `contracts/`; replaces an older factory |
| `protect --market <id> --borrower <addr> [--owner <addr>] [--drop 10] [--trigger 5] [--target 10]` | Seals a vault address for the loan and has the owner sign it into the policy (adding USDC or USDT if the loan needs it) |
| `rescue --market <id> --borrower <addr> [--amount N]` | Rescue now: pays the sealed address and runs `createAndDefend`; checks Lista's minimum loan first |
| `seal --market <id> --borrower <addr>` | The loan's recovery code (seal, nonce, rules) |
| `vault --market <id> --borrower <addr>` | Deploys a protected loan's vault now, revealing its seal, e.g. so the owner can withdraw |
| `defend --vault <addr>` | Calls `defend` on a vault that already exists |
| `unprotect --market <id> --borrower <addr>`, `loans` | Stops defending a loan (its seal is kept), and lists the protected loans |
| `mode live \| simulation` | Simulation (the default) computes and logs; live pays |

The `shield-defensa` service runs the loop every minute. It applies the forecast drop only while the stock is closed, waits 10 minutes after each rescue or failure, and publishes `datos/defensa.json` for the page: the number of sealed loans, and for each rescued loan its seal, nonce, rules and transactions. Never the reserve's size.

Gas on a local chain with Lista's Moolah: factory 1,414,345; rescue that deploys the vault 1,057,894; later rescues 145,546.

```bash
cd contracts && npm run integracion   # local Hardhat chain with Lista's Moolah: factory, sealed address, rescue in one transaction, CLI and verification
```

## Risk copilot

`shield-agente copilot --market <id> --borrower <addr> [--question "..."] [--lang es]` asks a model on [NEAR AI Cloud](https://near.ai) how risky a loan is and which rules to use. The model (`z-ai/glm-5.3-flash`, from NEAR AI's own TEE fleet) runs inside an Intel TDX confidential VM with NVIDIA confidential GPUs, so the loan, the rules and the confidential reserve's size stay private.

- **Facts from code.** Shield computes the loan at today's price and at drops of 5 to 30 %, the reserve, and the reopening gaps the watcher measured, and sends only numbers: no addresses, market id or vault. The model explains, rates the risk and proposes rules in strict JSON; Shield recomputes the proposal with its own engine.
- **Every answer verified,** as in NEAR AI's own verifier: the ECDSA signature must cover the SHA-256 of the exact request and response; the signing key must then be attested with a fresh nonce: an Intel-signed TDX quote (checked with Phala's `dcap-qvl` against Intel's collateral) whose `report_data` holds that key and the nonce, and NVIDIA NRAS accepting the GPU evidence with the same nonce. The evidence is kept on the server.
- **Owner in charge.** `--apply` only works on a verified answer with a proposal inside Shield's limits; it seals a new invisible vault with those rules and the owner signs it with a passkey. The copilot never holds keys or moves money.

It answers in English by default; `--lang es` asks for Spanish text, with the same facts, schema and checks.

`shield-agente copilot-tee` checks the model's TEE without asking anything. The key goes in `/srv/shield/config/copiloto.env`, typed at a hidden prompt by the installer and hidden from both services.

## Contracts

[`contracts/`](contracts/README.md) holds `ShieldVault` and its factory, with tests that run against Lista's real Moolah code.

| Contract | BNB Smart Chain |
| --- | --- |
| `ShieldVaultFactory` v2 (invisible vaults) | [`0x93C4565eBB6996BC030525E4a87787A46AdDefED`](https://bscscan.com/address/0x93c4565ebb6996bc030525e4a87787a46addefed#code), source verified on BscScan and [Sourcify](https://repo.sourcify.dev/56/0x93c4565ebb6996bc030525e4a87787a46addefed) |
| `ShieldVaultFactory` v1 (superseded) | [`0x17920D91FebF729B55Dce74F8fFf92F2e1f0e9c3`](https://repo.sourcify.dev/56/0x17920d91febf729b55dce74f8fff92f2e1f0e9c3), source verified on Sourcify |

### Verifying the source

[`contracts/verificacion/entrada-estandar.json`](contracts/verificacion/) is the solc standard JSON input for both contracts: only the ten source files they use, with the same settings as the build (solc 0.8.34, via-IR, 20 optimizer runs, Cancun). `npm test` recompiles it on its own and fails unless the bytecode is identical, byte for byte, to the one the agent deploys.

`deploy/verificar.sh` publishes it on [Sourcify](https://sourcify.dev), with no key, and on BscScan with a free Etherscan API key typed at a hidden prompt and never stored. Before sending anything it checks on-chain that the factory's deployment transaction carries exactly this bytecode; for a vault, it rebuilds the constructor arguments from the vault's own immutables.

```bash
bash deploy/verificar.sh              # the factory the agent deployed
bash deploy/verificar.sh 0xVAULT      # a vault
cd contracts && npm run integracion   # also runs it against fake Sourcify and Etherscan servers that recompile the input
```

## Website

`web/` is the public page. `shield web` writes `datos/shield.json` from the watcher's database: public on-chain data only (prices, switch state, block numbers), never RPC URLs or keys. A separate `shield-web` service runs it every minute with no network access, and Caddy serves the static files with a strict Content-Security-Policy and no inline code. `deploy/instalar_web.sh` installs it and adds the site to Caddy, validating the config first and rolling back if the reload fails.

## Roadmap

1. Watcher of Lista's market switch and prices, and the live page. Done.
2. `ShieldVault`: minimal per-loan contract on BSC that can only repay that loan or refund the owner. Built and tested against Lista's Moolah code ([contracts/](contracts/README.md)).
3. Agent on the NEAR Intents Agent API: confidential reserve, passkey-signed policy whose only destination is the vault, verifiable proof per execution. Done, and run on mainnet: agent created with Face ID, a payment outside the policy refused, a deposit and a 0.5 USDT payment to BNB Chain with its proof verified.
4. Keeper, vault factory and automatic defense. Built; factory deployed on mainnet with its source verified.
5. Invisible vaults: sealed addresses, deployed and used in the single transaction that rescues a loan. Built; factory deployed on mainnet with its source verified on BscScan and Sourcify. Rescue verifier in the browser built. Next, a demo loan on mainnet.
6. Risk copilot on NEAR AI private inference that proposes rules for the owner to sign; every answer verified against a fresh TEE attestation. Built, and run on mainnet.
7. English everywhere: the agent, the watcher, the installers and the scripts, with the old Spanish command names kept as aliases. Done (this version).
8. Dashboard with loan health, reopening forecast and execution proofs.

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
| `caida`, `disparo`, `objetivo` | drop, trigger, target | A loan's rules: assumed price drop while closed, and points below the LLTV |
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

MIT. The contract tests fetch Lista's Moolah, also MIT, at a pinned commit; it is not copied into this repository.
