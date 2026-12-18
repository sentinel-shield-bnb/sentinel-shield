# Shield

Shield defends tokenized-stock loans on [Lista Lending](https://lista.org) (BNB Smart Chain) before they get liquidated. It pays from a reserve held in a NEAR Intents confidential balance, so nobody watching the chain can see how much ammunition protects a position.

Built for the BNB Chain Privacy Hackathon, NEAR Intents track (confidential agents).

## Status

**v0.3.0: read-only watcher, live page and the ShieldVault contract.** Nothing on the server signs or sends transactions. Live at https://shield.h10xindex.xyz.

Lista prices its bStocks markets through `StockOracle`, which has a market-hours switch per stock. While a stock is closed, borrowing, withdrawing collateral and liquidating revert, but repaying still works. That window is where Shield acts: it forecasts the reopening price and repays just enough before anyone can liquidate.

This version measures that window:

| Command | What it does |
| --- | --- |
| `shield estado` | Verifies Lista's contracts on-chain and shows the switch and prices now |
| `shield interruptor --dias 7` | Replays the switch events and reports the real schedule, in New York time |
| `shield vigilar` | Stores a snapshot of the switch and prices every minute (SQLite) |
| `shield informe` | Switch changes and reopening gaps measured so far |
| `shield posicion --mercado <id> --prestatario <addr>` | Loan health and the repayment that brings it back to target |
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

## Contracts

[`contracts/`](contracts/README.md) holds `ShieldVault` and its factory, with tests that run against Lista's real Moolah code.

## Website

`web/` is the public page. `shield web` writes `datos/shield.json` from the watcher's database: public on-chain data only (prices, switch state, block numbers), never RPC URLs or keys. A separate `shield-web` service runs it every minute with no network access, and Caddy serves the static files with a strict Content-Security-Policy and no inline code. `deploy/instalar_web.sh` installs it and adds the site to Caddy, validating the config first and rolling back if the reload fails.

## Roadmap

1. Watcher of Lista's market switch and prices, and the live page (this version).
2. `ShieldVault`: minimal per-loan contract on BSC that can only repay that loan or refund the owner. Built and tested against Lista's Moolah code ([contracts/](contracts/README.md)); mainnet deployment comes with the agent.
3. Agent on the NEAR Intents Agent API: confidential reserve, owner-signed policy whose only destination is the vault, verifiable proof per execution.
4. Risk copilot that tunes trigger levels inside owner-set bounds; it never holds keys.
5. Dashboard with loan health, reopening forecast and execution proofs.

## License

MIT. The contract tests fetch Lista's Moolah, also MIT, at a pinned commit; it is not copied into this repository.
