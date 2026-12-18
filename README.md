# Shield

Shield defends tokenized-stock loans on [Lista Lending](https://lista.org) (BNB Smart Chain) before they get liquidated. It pays from a reserve held in a NEAR Intents confidential balance, so nobody watching the chain can see how much ammunition protects a position.

Built for the BNB Chain Privacy Hackathon, NEAR Intents track (confidential agents).

## Status

**v0.4.2: watcher, live page, the ShieldVault contract and the NEAR Intents agent.** The agent can pay a defense from its confidential balance, but only inside a policy its owner signs with a passkey. Live at https://shield.h10xindex.xyz.

Lista prices its bStocks markets through `StockOracle`, which has a market-hours switch per stock. While a stock is closed, borrowing, withdrawing collateral and liquidating revert, but repaying still works. That window is where Shield acts: it forecasts the reopening price and repays just enough before anyone can liquidate.

This version measures that window:

| Command | What it does |
| --- | --- |
| `shield estado` | Verifies Lista's contracts on-chain and shows the switch and prices now |
| `shield interruptor --dias 7` | Replays the switch events and reports the real schedule, in New York time |
| `shield vigilar` | Stores a snapshot of the switch and prices every minute (SQLite) |
| `shield informe` | Switch changes and reopening gaps measured so far |
| `shield posicion --mercado <id> --prestatario <addr> [--caida 15] [--json]` | Loan health and the repayment that brings it back to target, at today's price or at a forecast reopening price; `--json` is what the agent reads |
| `shield web` | Writes the public JSON for the page from what the watcher recorded |

The repayment that brings LTV back to target T, with debt D and collateral value V, is R = D − T × V. No collateral is sold and no liquidation incentive is paid.

## Build

```bash
cargo build --release --locked
cargo test --release --locked
```

Needs `BSC_RPC_URL` (an archive-free BSC endpoint is enough) in the file passed with `--env`.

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

The policy the owner signs allows one action (`withdraw`), one asset (USDT on BNB Chain), a daily USD budget, a per-payment maximum, and only the loan's ShieldVault as destination, from the confidential balance. A withdrawal anywhere else is refused by the API with `policy_destination_denied`, even if the server is compromised.

Before showing the owner anything to sign, the agent checks with the SDK that the passkey challenge commits to exactly the policy and grant on screen (`verifyAgentCreateIntent`, `verifyPasskeyChallenge`). The owner signs on [`web/dueno.html`](web/dueno.html), a static page with no network calls: the request travels in the URL fragment and the signature comes back by copy and paste.

| Command (`shield-agente`) | What it does |
| --- | --- |
| `red` | Agent API status, USDT on BNB Chain, API key check |
| `dueno` | Creates the owner's passkey |
| `crear --destino <vault> --presupuesto 50 --maximo 100` | Creates the agent; the owner signs the policy with Face ID |
| `deposito [--origen usdc]`, `saldo` | Deposit address for the confidential balance (USDC is converted to USDT on arrival), and the balance |
| `defender --destino <vault> (--cantidad N \| --mercado <id> --prestatario <addr> --caida 15) [--simular]` | Pays the defense: exact amount to the vault, idempotent, with the reason in the execution's note |
| `probar-destino --destino <addr>` | Tries to pay outside the policy; must be refused |
| `cambiar --destino <vault> --presupuesto 50 --maximo 100` | New rules, e.g. once the vault is deployed; the owner signs the whole policy again |
| `politica`, `estado <op>`, `prueba <op>` | Signed policy and budget used, an operation's status, and its verified proof |
| `congelar`, `descongelar` | The owner stops or resumes the agent |

```bash
cd agente && npm ci && npm test   # Node 24: 17 tests against an in-memory Agent API, passkey signatures checked with @simplewebauthn/server
```

## Contracts

[`contracts/`](contracts/README.md) holds `ShieldVault` and its factory, with tests that run against Lista's real Moolah code.

## Website

`web/` is the public page. `shield web` writes `datos/shield.json` from the watcher's database: public on-chain data only (prices, switch state, block numbers), never RPC URLs or keys. A separate `shield-web` service runs it every minute with no network access, and Caddy serves the static files with a strict Content-Security-Policy and no inline code. `deploy/instalar_web.sh` installs it and adds the site to Caddy, validating the config first and rolling back if the reload fails.

## Roadmap

1. Watcher of Lista's market switch and prices, and the live page. Done.
2. `ShieldVault`: minimal per-loan contract on BSC that can only repay that loan or refund the owner. Built and tested against Lista's Moolah code ([contracts/](contracts/README.md)).
3. Agent on the NEAR Intents Agent API: confidential reserve, passkey-signed policy whose only destination is the vault, verifiable proof per execution. Built (this version); next, a mainnet run with a few dollars.
4. Vault on mainnet and the end-to-end defense: the watcher triggers the agent, a keeper calls `defend`.
5. Risk copilot that tunes trigger levels inside owner-set bounds; it never holds keys.
6. Dashboard with loan health, reopening forecast and execution proofs.

## License

MIT. The contract tests fetch Lista's Moolah, also MIT, at a pinned commit; it is not copied into this repository.
