# Architecture

## Components and data flow

```mermaid
flowchart TB
  subgraph Owner["Owner"]
    Phone["iPhone: passkey (Face ID)"]
    Wallet["Owner wallet (BNB Chain)"]
  end

  subgraph Server["Shield server: user shield, systemd sandbox"]
    Watcher["shield (Rust)<br/>watcher: switch + prices every minute<br/>plan: position --json"]
    DB[("SQLite<br/>vigia.db")]
    Agent["shield-agente (Node 24)<br/>agent + keeper + seals"]
    Defense["shield-defensa service<br/>one pass per minute"]
    Copilot["copilot client<br/>verifies every answer"]
  end

  subgraph NEAR["NEAR Intents"]
    AgentAPI["Agent API<br/>(Intel TDX VM)"]
    Conf["Confidential balance<br/>intents.far"]
  end

  subgraph AI["NEAR AI Cloud"]
    Model["Model in TEE<br/>Intel TDX + NVIDIA CC"]
  end

  subgraph BSC["BNB Smart Chain"]
    Lista["Lista Moolah + StockOracle"]
    Factory["ShieldVaultFactory"]
    Vault["ShieldVault<br/>(appears only in a rescue)"]
  end

  Archive["Public archive: SQD<br/>(old logs)"]

  subgraph Web["shield.h10xindex.xyz (Caddy, static)"]
    Page["Home, live data, radar"]
    Sign["Owner signing page"]
    Verify["Rescue verifier"]
  end

  Watcher -- "eth_call / eth_getLogs" --> Lista
  Watcher -- "the radar's history" --> Archive
  Watcher --> DB
  DB -- "shield web (no network)" --> Page
  Defense --> Agent
  Agent -- "plan" --> Watcher
  Agent -- "withdraw within policy" --> AgentAPI
  AgentAPI --> Conf
  Conf -- "USDT/USDC to sealed address" --> Vault
  Agent -- "keeper: createAndDefend" --> Factory
  Factory -- "CREATE2" --> Vault
  Vault -- "repay only" --> Lista
  Agent -- "signing link" --> Sign
  Phone -- "passkey signature" --> Sign
  Sign -- "copy and paste" --> Agent
  Wallet -- "funds the reserve" --> Conf
  Copilot -- "numbers only" --> Model
  Agent --- Copilot
  Defense -- "defensa.json" --> Page
  Verify -- "public RPC" --> BSC
```

| Component | Code | Runs as | Can | Cannot |
| --- | --- | --- | --- | --- |
| Watcher | [`bin/shield`](../bin/shield), [`crates/lista`](../crates/lista) | `shield-vigia.service` | Read BNB Chain, write `vigia.db` | Sign or send anything; see the agent's or the copilot's key |
| Agent and keeper | [`agente/src`](../agente/src) | `shield-agente` CLI and `shield-defensa.service` | Act inside the owner's policy; send keeper transactions that only repay | Change the policy; move money anywhere but the owner's vaults |
| Copilot | [`agente/src/copiloto.mjs`](../agente/src/copiloto.mjs) | CLI | Ask the model, verify the answer, propose rules | Apply anything without the owner's signature |
| Contracts | [`contracts/src`](../contracts/src) | BNB Chain | Repay one loan, refund one owner | Anything else: no admin, no upgrade |
| The enclave (optional) | [`agente/src/enclave.mjs`](../agente/src/enclave.mjs), [`deploy/enclave`](../deploy/enclave/) | The agent, the keeper and a watcher of its own in an attested machine (Intel TDX), instead of `shield-defensa.service` | The same as the agent | Show its keys, rules or vaults to whoever runs it |
| The door (with the enclave) | [`puerta`](../puerta) | A container of its own next to the agent's | Open connections to ten services' hosts through the Nym mixnet; count them by day | Read them (TLS ends at the agent); hold a key; reach any other host |
| Website | [`web`](../web) | Caddy, static files owned by root | Show public data; collect a passkey signature; verify a rescue in the browser | Reach the server's keys or data |

## User journey

```mermaid
flowchart LR
  A["Borrow on Lista<br/>with bStocks as collateral"] --> B["Fund the reserve<br/>(NEAR Intents confidential balance)"]
  B --> C["Ask the copilot<br/>risk + proposed rules (optional)"]
  C --> D["protect: seal a vault,<br/>sign it with Face ID"]
  B --> D
  D --> E{"Every minute:<br/>forecast LTV above trigger?"}
  E -- "no" --> E
  E -- "yes" --> F["Rescue: pay the sealed address,<br/>deploy + repay in one tx"]
  F --> G["Seal, nonce and rules published:<br/>anyone verifies in the browser"]
  G --> H["The loan moves to its next<br/>sealed vault (reserve)"]
  H --> E
```

## A rescue, step by step

```mermaid
sequenceDiagram
  autonumber
  actor Owner
  participant Agent as Shield agent (server)
  participant API as NEAR Intents Agent API
  participant Conf as Confidential balance
  participant Factory as ShieldVaultFactory (BSC)
  participant Lista as Lista Moolah (BSC)

  Owner->>Agent: protect (market, borrower)
  Agent->>Agent: nonce ← random 32 bytes<br/>seal = keccak256(nonce, keccak256(rules))
  Agent->>Factory: vaultAddress(market, borrower, owner, seal) (eth_call, no transaction)
  Agent->>API: policy update: add the sealed address as a destination
  API-->>Owner: passkey challenge (on Shield's signing page)
  Owner->>API: Face ID signature
  Note over Factory,Lista: Nothing on BNB Chain yet
  loop every minute
    Agent->>Lista: read position and price (through the watcher)
  end
  Agent->>API: withdraw R to the sealed address
  API->>Conf: debit the confidential balance
  Conf-->>Factory: R arrives at an address with no code
  Agent->>Factory: createAndDefend(market, borrower, owner, seal, R)
  Factory->>Factory: CREATE2 deploy ShieldVault, emit VaultCreated(seal)
  Factory->>Lista: repay(R) on the borrower's behalf
  Lista-->>Factory: debt reduced, Defended event
  Agent->>Agent: publish seal, nonce, rules
```

## Where each piece of data lives

| Data | Where | Who can read it |
| --- | --- | --- |
| Loan (collateral, debt) | Lista on BNB Chain | Everyone |
| Reserve balance | NEAR Intents confidential balance (`intents.far`) | Owner, agent, NEAR Intents operators |
| Policy (assets, limits, destinations) | Agent API; signed by the owner | Owner, agent, NEAR Intents |
| Seal, nonce and rules | `/srv/shield/data/agente/prestamos.json` (mode 600) until a rescue; then `datos/defensa.json` | Server until a rescue; everyone after |
| The decision behind a payment, and NEAR's receipt of it | `/srv/shield/data/agente/` (`defensa-estado.json`, `recibos/`, mode 600) until the rescue; then `datos/recibo-<operation>.json`. NEAR gets only the decision's hash | Server until a rescue; everyone after |
| Top-ups of the reserve | `/srv/shield/data/agente/depositos.json` (mode 600). Each ZEC top-up's page reads `datos/recarga-<random>.json`, removed a week after it ends | Server; and whoever has that top-up's link |
| Agent API key, grant token, keeper key | `/srv/shield/config/agente.env` (root:shield 640); `/srv/shield/data/agente` (mode 600) | Server only |
| NEAR AI key | `/srv/shield/config/copiloto.env` (root:shield 640), hidden from both services; in the enclave, typed by the owner through their channel | CLI, and the enclave's own process for the AI on the website |
| Copilot evidence (request, response, signature, attestation checks) | `/srv/shield/data/agente/copiloto/` (mode 600) | Server only |
| Switch and price history | `/srv/shield/data/vigia.db` → `datos/shield.json` | Everyone (public on-chain data) |

## Watcher

| Command | What it does |
| --- | --- |
| `shield status` | Verifies Lista's contracts on-chain and shows the switch and prices now |
| `shield switch --days 7` | Replays the switch events and reports the real schedule, in New York time (needs an archive RPC in `BSC_LOGS_RPC_URL` for old blocks) |
| `shield watch` | Stores a snapshot of the switch and prices every minute (SQLite). `--listed <file>` adds every stock the radar has found (`/srv/shield/data/compartido/acciones.json`, read again every 30 minutes); the six it started with are stored every minute and the rest every five |
| `shield report [--json]` | Whether New York is open, the off-hours moves (deepest drop and close-to-open move per window), switch changes and reopening gaps measured so far |
| `shield markets [--json]` | Finds Moolah's markets with a bStock as collateral on-chain, with no third-party API: tries every plausible loan token, oracle, IRM and enabled LLTV, and reports broker and liquidation whitelist |
| `shield position --market <id> --borrower <addr> [--drop 15] [--off-hours-only] [--signal xyz] [--json]` | Loan health and the repayment that brings it back to target, at today's price or at a forecast price; with `--off-hours-only` the drop counts only while New York is closed (NYSE calendar) or the stock is switched off, which is how the defense service runs. With `--signal xyz`, off-hours the forecast starts from Hyperliquid's 24/7 perpetual for the stock when it trades lower than Lista (gaps under 0.5 % ignored, over 25 % capped, at least 100,000 USD of daily volume); the defense service passes it by default (`SHIELD_SENAL=off` turns it off). With `--cover <file>` (the radar's cover list) the loan is read together with every bStock market and borrower the radar knows, in calls that do not depend on which loan it is, so the RPC cannot tell which one is watched; the agent always passes it (`SHIELD_CUBIERTA` changes the path) and the JSON's `cubierta` says whether the loan was among them. `--json` is what the agent reads |
| `shield watch [--signals xyz]` | Besides the switch and prices, records each stock's 24/7 price on Hyperliquid every minute (`senales` table), for the website and for measuring how the two markets move |
| `shield web` | Writes the public JSON for the page from what the watcher recorded |
| `shield radar [--minutes 6] [--chunk 5000]` | The Lista radar. Scans Moolah's `CreateMarket`, `Borrow` and `Liquidate` events and the market switch's list of stocks, keeps markets whose oracle is Lista's stock oracle or whose collateral is listed on the market switch, reads every position, price and total with Multicall3, and writes `datos/radar.json` (totals and market list, no borrower addresses). Every run also writes the cover list for `shield position --cover`, every bStock (market, borrower) it knows, to `/srv/shield/data/compartido/cubierta.json` (`--cover` changes it): next to its database, never on the website. Each run reads the new blocks from the node, and for a few minutes what is missing back to 18 June 2026 from SQD's public archive, waiting as long as it asks for whenever it is full. `radar.db` holds the ranges still to be read, so whatever arrives counts and each run goes on from there; the new blocks are followed all the while, because the node only keeps about a minute of logs. `BSC_ARCHIVE_URL` in `shield.env` sets another archive, or several, or `off`. It keeps apart the markets where the stock is what is borrowed, and also writes `datos/resumen.json`, the totals alone, for the home page. `shield-radar.timer` runs it again 20 seconds after each run ends |

The repayment that brings LTV back to target T, with debt D and collateral value V, is **R = D − T × V**. No collateral is sold and no liquidation incentive is paid.

## Agent

[`agente/`](../agente/) is Shield's agent on the [NEAR Intents Agent API](https://docs.near-intents.org/integration/agent-api/overview), built on the official TypeScript SDK. Its balance is the agent's confidential balance on NEAR Intents' Confidential Intents.

**The policy.** The owner signs it with a passkey. It allows:
- one action, `withdraw` (and `swap` with `zec on`, below);
- two assets, USDT and USDC on BNB Chain (and ZEC);
- a daily USD budget, a per-payment maximum and an hourly rate;
- as destinations, only the sealed addresses of the loans' vaults (and, optionally, the owner's own wallet).

A withdrawal anywhere else is refused by the API with `policy_destination_denied`, even if the server is compromised.

**Signing.** Before showing the owner anything to sign, the agent checks with the SDK that the passkey challenge commits to exactly the policy and grant on screen (`verifyAgentCreateIntent`, `verifyPasskeyChallenge`). The owner signs on [`web/dueno.html`](../web/dueno.html), a static page: the request travels in the URL fragment and the signature comes back by copy and paste. The link (compressed with deflate, so a policy with many vaults still fits) also carries the message the challenge hashes, the policy when that message does not, and the seals of new vaults, and the page recomputes the challenge, the policy hash and each vault address on the phone ([`web/reto.js`](../web/reto.js)) before it enables the button.

| Command (`shield-agente`) | What it does |
| --- | --- |
| `network` | Agent API status, USDT on BNB Chain, API key check |
| `owner` | Creates the owner's passkey |
| `create --destination <addr> --budget 50 --max 100` | Creates the agent; the owner signs the policy with Face ID |
| `deposit [--from usdc] [--amount N] [--chain base] [--to usdc]`, `balance` | Deposit address for the confidential balance, and the balances. With `--chain`, from another network: NEAR Intents converts it and it lands as BSC USDC or USDT, with no link to the loan on BNB Chain |
| `deposit --from zec`, `deposit show <op> [--tx <Zcash transaction>]` | A top-up from a shielded Zcash balance, with a page of its own; and, if the owner wants, a finished one shown on the public page with NEAR's receipt: [ZEC.md](ZEC.md) |
| `receipt <op>`, `receipt <address or file of a published receipt>` | NEAR's receipt of a payment or a top-up, checked against its public log. A published one needs no key |
| `pay --destination <addr> (--amount N \| --market <id> --borrower <addr> --drop 15) [--dry-run]` | Pays from the confidential balance: exact amount, idempotent, with the reason you give in the execution's note |
| `test-destination --destination <addr>` | Tries to pay outside the policy; must be refused |
| `change --destination <addr> --budget 50 --max 100` | New rules; the owner signs the whole policy again |
| `policy`, `status <op>`, `proof <op>` | Signed policy and budget used, an operation's status, and its verified proof |
| `cash-out --to <u1… or 0x…> --amount N\|all [--dry-run]`, `cash-out --close` | Takes money out of the reserve, to a shielded Zcash address or to a wallet on BNB Chain. The owner signs twice, to open that way out and, some minutes later, to close it: [ZEC.md](ZEC.md#the-way-back) |
| `freeze`, `unfreeze` | The owner stops or resumes the agent |
| `key-grant`, `revoke-token` | A key of the agent's own, made where it runs and signed by the owner, instead of a bearer token |
| `take-over` | Makes this agent, on the server or in the enclave, the only one that can pay: its key and its vaults signed, every other key revoked |
| `export`, `import` | The move into the enclave: only what is public and the names of the loans |
| `door`, `door report` | How what the agent asks for leaves its machine today; and the whole routing report, asking every destination now ([NYM.md](NYM.md)) |

| `zec`, `zec on`, `zec off`, `zec buy --amount N`, `zec sell --amount N\|all` | The collateral in ZEC: how it is, the permission to sell it (one signature), and changing it by hand |

## The collateral in ZEC

[`garantia.mjs`](../agente/src/garantia.mjs) sells ZEC for dollars inside the confidential balance, when a rescue needs them ([why, and what stays private](ZEC.md#collateral-nobody-can-see)).

1. **Permission.** `zec on` prepares rules with one more action (`swap`) and one more asset (ZEC), a ceiling for how much ZEC a swap may spend, and a daily budget with room for the sale and the payment, since NEAR counts both. The owner signs them, and `zec off` signs the old ones again.
2. **In a rescue,** the defense reads the balance. If the dollars reach, it pays. If not, it asks for a sale for the whole rescue: a trial run, a comparison with NEAR's price, and a `swap` of an exact amount of ZEC with `min_amount_out`. When the dollars arrive, it pays as always.
3. **Afterwards,** on a quiet pass, it sells for the next rescue: what would bring the loan from its trigger back to its target, and some more.
4. **Each sale is written down before it is asked for,** with the key that keeps NEAR from doing it twice. If the answer is lost, the agent asks for the same one again. One that NEAR doesn't finish in five minutes stops nothing else.
5. **A guest's rescue never sells.** It is paid with dollars or not at all, so nobody outside can make the owner's ZEC be sold.

## Invisible vaults

1. **Seal.** `protect` draws a random 32-byte nonce and seals the loan's rules with it: `seal = keccak256(abi.encode(nonce, keccak256(rules)))`. The factory puts the seal in the CREATE2 salt, so the vault's address depends on market, borrower, owner and seal. Without the seal nobody can derive it from the loan.
2. **Sign.** `protect` also seals reserve vaults (two by default), each with its own nonce and rules moved toward an earlier defense: the trigger up to 1 point further below the LLTV, the forecast drop up to 2 points larger. The owner signs all the addresses as destinations with one Face ID, and the phone recomputes each address from its seal before the button works. Nothing exists on BNB Chain yet.
3. **Rescue.** When a defense is due, the agent pays the sealed address from its confidential balance, and the keeper calls `createAndDefend`, which deploys the vault and repays the loan in one transaction. If that is more than the owner's rules let out in one payment, what fits goes now and the rest a minute later. If the reserve holds less than that, it pays what is left (from a dollar up, and never below Lista's minimum loan), and the owner's panel asks for a top-up. With no money there, the whole transaction reverts and leaves nothing behind.
4. **Prove.** That transaction emits the seal. Shield then publishes the nonce and the rules, so anyone can recompute the seal and the address, and check that the vault and its rules were fixed before the owner signed. With them go NEAR's receipt of the payment and the decision behind it (below).
5. **Private submission.** The keeper sends the rescue through a private BNB Chain RPC first (BlockRazor *fullprivacy* by default), so it never sits in the public mempool; if it is not included in time, the same signed transaction goes public.
6. **Move on.** The loan switches to its next reserve vault. The published vault is marked spent, and the next defense comes from an address nobody knows, with rules that are not exactly the published ones. When the reserve runs out, `reseal` signs new ones; until then the last vault keeps working, in the open.

### Proving a payment, and that its decision came first

The payment is the part of a rescue that BNB Chain can't explain: it comes from a wallet NEAR Intents shares among everyone. Two things close that gap without saying whose money it was.

- **The decision, written before the payment** ([`decision.mjs`](../agente/src/decision.mjs)). A short JSON text: what the watcher read (block, debt, collateral, price, the exchange's 24/7 price if it counted), the loan's sealed rules, what they give, and a random salt. Its SHA-256 travels as the payment's `reference`. NEAR Intents is told nothing else about why it pays. The text is saved on the server before the payment is requested.
- **NEAR's receipt** ([`recibo.mjs`](../agente/src/recibo.mjs)). The Agent API writes each settled payment as a leaf of a public, append-only log, whose head a witness signs. The receipt holds the payment's terms, `reference` included, and names no account. When a payment settles, the defense service checks its receipt against the live log and keeps it with the head the witness signed and the log's tiles between the two, because NEAR deletes a receipt's terms after 90 days.

After the rescue all of it goes to `datos/recibo-<operation>.json`. The receipt commits to the reference, the reference to the decision, and the decision can be computed again. So nobody, Shield's operator included, can write the reasons afterwards. For money set aside ahead of time (`prefund`) the receipt stays private until that vault's rescue.

[`verificar.html`](../web/verificar.html) checks a rescue in the visitor's browser, with no help from Shield's server beyond the published files:
- it recomputes the seal from the nonce and the rules ([`web/keccak.js`](../web/keccak.js) is a plain Keccak-256), and the vault's CREATE2 address from the factory and the vault bytecode;
- it checks the witness's signature, the path from the payment to the log's head and the receipt's terms, with NEAR's own SDK bundled in [`web/near.js`](../web/near.js). Nothing is asked to NEAR. Then it hashes the decision and computes it again with the watcher's math ([`web/abi.js`](../web/abi.js));
- it reads the payment and the rescue from a public BNB Chain RPC, and confirms that the rescue emitted `VaultCreated` with that seal and `Defended` with the repayment.

`shield-agente receipt https://shield.h10xindex.xyz/datos/recibo-<operation>.json` does the same check from a terminal, without a key, and then asks NEAR's live log.

The keeper is a BNB Chain wallet on the server that only pays gas. Stolen, it can take nothing: `defend` only repays the borrower's debt, and `withdraw` only pays the vault's owner.

| Command (`shield-agente`) | What it does |
| --- | --- |
| `keeper [create]` | Keeper address, BNB balance and how many rescues it pays for; `create` makes it the first time |
| `keeper fund --chain base --amount 2 --refund <addr>` | A one-time 1Click deposit address on another network: what is sent there arrives as BNB at the keeper (or at the next keeper, if one is prepared). Shield checks that 1Click's answer pays exactly the keeper, in BNB, and refunds the given address. The agent's balance is not touched: its policy still pays only sealed vaults |
| `keeper fund status` | How each top-up is going, with the BNB Chain transaction when it lands |
| `keeper new` | Prepares a next keeper; it takes over by itself once it holds gas for three rescues, so there is never a moment without a keeper able to pay |
| `prefund [on\|off] --market <id> --borrower <addr> [--amount N]` | Prefund: the service pays the loan's invisible vault ahead of time, at a random moment 1 to 24 hours after the vault becomes the loan's, an amount sized from the rules (what a defense at the trigger repays, plus a random 20 to 50 %) unless fixed. A rescue then uses everything there, with no payment right before it; the next vault after a rotation gets its own random moment |
| `keeper retire --to <addr> [--all]` | Sends the BNB left in replaced keepers to the owner; refuses the current or next keeper as destination. `--all` empties the current one too, to switch Shield off |
| `factory` | Deploys `ShieldVaultFactory` with the bytecode in [`agente/contratos/`](../agente/contratos/), checked against a fresh compile by `npm test` in `contracts/` |
| `protect --market <id> --borrower <addr> [--owner <addr>] [--drop 10] [--trigger 5] [--target 10] [--vaults 3]` | Seals the loan's vault and reserve vaults and has the owner sign them into the policy with one signature |
| `reseal --market <id> --borrower <addr> [--vaults 2]` | Seals more reserve vaults; a loan whose vault is spent moves to the first new one at once |
| `rescue --market <id> --borrower <addr> [--amount N]` | Rescue now: pays the sealed address and runs `createAndDefend`; checks Lista's minimum loan first |
| `seal --market <id> --borrower <addr>` | The loan's recovery code (seal, nonce, rules) |
| `vault --market <id> --borrower <addr>` | Deploys a protected loan's vault now, revealing its seal, e.g. so the owner can withdraw |
| `defend --vault <addr>` | Calls `defend` on a vault that already exists |
| `unprotect --market <id> --borrower <addr>`, `loans` | Stops defending a loan (its seal is kept), and lists the protected loans |
| `mode live \| simulation` | Simulation (the default) computes and logs; live pays |
| `alerts [test \| off]` | The devices that get alerts, a test for all of them, or none any more. Each one is turned on from the panel |
| `identity [register]` | The agent's ID in BNB Chain's registry of agents (ERC-8004). The keeper registers it once |

The `shield-defensa` service runs the loop every minute:
- it waits 10 minutes after each rescue, and after a failure that may have left a payment on its way. If nothing was paid, or the money is already in the vault, it tries again on the next pass, then after twice as long each time;
- next to the passes, never inside one, it follows the top-ups and collects NEAR's receipts, so a slow answer never holds back a rescue;
- it publishes `datos/defensa.json` for the page: each rescue with its seal, nonce, rules, transactions and receipt. It never publishes the reserve's size, how many loans are protected, or whether a rescued loan still is.

## The enclave

The same agent can run in a machine whose memory and disk are encrypted and whose processor signs what it runs. What that proves, and what it doesn't: [ENCLAVE.md](ENCLAVE.md).

```mermaid
flowchart LR
  Phone["Owner's phone<br/>console.html, Face ID"]
  subgraph Phala["Phala Cloud"]
    GW["Gateway"]
    subgraph TD["Shield's enclave (Intel TDX)"]
      Agent["Agent, keeper, watcher<br/>keys, rules, vaults<br/>no network"]
      Door["The door<br/>no keys"]
    end
  end
  subgraph Server["Shield's server"]
    Mirror["Mirror, every minute"]
    Site["Website, radar"]
  end
  Base["App's contract on Base<br/>which code gets the keys"]
  NEAR["NEAR Intents"]
  BNB["BNB Chain"]
  Phone -- "attestation, then encrypted orders" --> GW --> Door --> Agent
  Agent -- "everything it asks for" --> Door
  Agent -- "public and encrypted files" --> Mirror --> Site
  Base -. "allows the compose" .-> TD
  Door == "Nym mixnet" ==> NEAR
  Door == "Nym mixnet" ==> BNB
```

The enclave runs two containers of one image. **The agent** holds every key and has no network. **The door** holds none: it opens the agent's connections through the Nym mixnet, to the hosts on [a public list](../puerta/flujos.json), and passes on to the agent whoever calls the machine. Their only contact is two Unix sockets in a shared folder. Why, how it is measured and what it costs: [NYM.md](NYM.md).

| Piece | Code |
| --- | --- |
| The enclave's process: keeps the defense running, answers attestations, serves its files, runs one order at a time | [`enclave.mjs`](../agente/src/enclave.mjs) |
| The attestation and its checks | [`tee.mjs`](../agente/src/tee.mjs), [`web/tee.js`](../web/tee.js) |
| The owner's channel | [`canal.mjs`](../agente/src/canal.mjs), [`web/canal.js`](../web/canal.js), [`web/console.html`](../web/console.html) |
| The move, the mirror and the radar's cover list, encrypted for the enclave | [`traslado.mjs`](../agente/src/traslado.mjs) |
| The door: the way out through the Nym mixnet, and the way in | [`puerta/`](../puerta/), [`puerta.mjs`](../agente/src/puerta.mjs), [`informe.mjs`](../agente/src/informe.mjs) |
| The image, the compose and the deployment | [`deploy/enclave/`](../deploy/enclave/), [`image.yml`](../.github/workflows/image.yml), [`despliegue.mjs`](../agente/src/despliegue.mjs) |

## The visitors' desk

Whoever wants to try Shield with real money and has none to put in borrows ours. [`TrialDesk`](../contracts/src/ShieldTrial.sol) is a contract that holds the owner's USDC and a list of shares. For each one it has its market on Lista, how much whoever chooses it is lent, and the way to buy it, on Uniswap v3 or PancakeSwap v3.

1. **An account.** The page asks the enclave for one (`POST /trial`), with the visitor's address and the share. The defense ([`mesa.mjs`](../agente/src/mesa.mjs)) takes the order in a second, even while a pass over the owner's loans is going on. The keeper signs `open` with what it had read beforehand, so that nobody waits for a question to the node. It sends it through the mixnet and gives it to the page too, that takes it to BNB Chain by itself and goes in as soon as the account is there. The first visit, before it was like this, waited 52 seconds. The desk makes the next account of that share, a small copy of [`TrialAccount`](../contracts/src/ShieldTrial.sol) at an address known beforehand, puts the money in it, and passes the visitor some cents of BNB to sign with. A wallet has to have beforehand all the gas that it signs for, and not only what is burnt, so they are for 3.2 million of gas, and a whole visit burns two.
2. **What the visitor does with it.** Buy the share, borrow against it, pay back, take the shares out, sell them and finish. The account is the borrower on Lista, so the loan is one more there, for everybody to see. It has no other function: nothing goes out of it but to Lista, to the exchange or back to the desk, and a swap that would lose more than 5 % against Lista's own price is refused. The page lets them borrow up to 0.8 points under Lista's limit, which is where it takes them when they ask to go too far: any closer, and Lista could sell the shares before Shield paid. If that ever happened, the page would say so, and what it cost us.
3. **Shield behind it.** Since the addresses of the next accounts are known, the owner signs their sealed vaults ahead of time: five for each of the eight shares, with one Face ID. When a visitor presses «Defend», the defense starts reading that loan every seven seconds, during its passes too. A pass fills the way out through the mixnet for some twenty seconds, and the rescue needs that same way, so the next one waits while somebody is about to be saved, for two and a half minutes at the most. What comes then is a rescue like any other, one at a time: the watcher's plan, the payment from the confidential balance, the vault that appears and repays, and the published proof (`datos/trials.json`). Only the rules change. It is the visitor who takes the loan to the edge, so no fall of the price is assumed: Shield pays 2.5 points under Lista's limit, and brings the loan back to 5.
4. **The end.** One transaction of the visitor's pays the loan, sells the shares and sends everything to the desk. When the half hour is over anybody can send it, and the keeper does. It does it sooner if the visitor has gone away: their page asks how it goes every few seconds while it is in sight, and after six minutes without a word the money goes back for the next one, unless a rescue is on its way.

**The amounts.** Lista never lends less than 15 dollars, so each share takes what lets a loan of that size start under its limit and stay over the minimum after the rescue: 25 dollars where Lista lends 70 % or more of the price, 30 for Circle (60 %) and 35 for SpaceX (50 %). They are the eight shares that Lista had USDC to lend against in December 2026.

**Who gets in.** One visitor at a time, so that some 26 dollars are enough, and once each: whoever has seen Shield save their loan has had their turn, and whoever had to leave before that can come back. The owner can change both numbers, and sets how many an hour, a day and in all. Whoever finds the place taken is told in how many minutes it will be free, and the page says when it is. Besides, there has to be money at the desk, a sealed vault for that share, a price and money to lend on Lista, enough in the reserve and in the day's budget, and BNB in the keeper for five rescues more: the owner's own loan always goes first. The page is told which shares are to be had, and not why another isn't. One more thing it finds out by itself: what each exchange asks for its share now. These pools are small, and one can stay away from Lista's price for a while. The contract wouldn't buy there, so a share that is more than 4.5 % away isn't offered.

**What it costs.** A rescue takes about 5 % of what was lent out of the reserve and leaves it at the desk, which has the same owner. What is really spent is the gas and what the exchanges keep: some cents for each visitor.

`trial deploy` makes the desk, `trial open` seals the vaults and opens it, `trial close` takes nobody else, and `trial empty` sends its money to the wallet that was written in it when it was made, the only place where it can go.

## An agent for each person

Whoever makes a wallet in the app, or has a loan on Lista from any other, can have an agent like the owner's, with their own passkey, money, rules and vaults, all of them in the same enclave. [What it is for, and its rules](NEAR.md#an-agent-for-each-person). How it works:

- **Who is who.** A person is a passkey: the hash of its public key names a folder of the enclave's disk (`personas/<hash>/`), with what the owner's folder has: the agent's key, the seals, the payments. The channel ([`canal.mjs`](../agente/src/canal.mjs)) works out from the signature which passkey opened it, and a session reaches that folder and no other. A session that nobody has signed can do one thing, ask for an agent. To ask, the page has to know that key. It reads it from what the passkey gives when it is made, and for a wallet that was made on another device it works it out from two signatures (`spkiDeFirmas`, in [`webauthn.js`](../web/webauthn.js)).
- **One Face ID.** The page asks the passkey for the wallet's secret and for the channel's signature at the same time. The secret stays in the page.
- **Making it** (`crear`). The enclave seals two vaults for each of eight shares and three coins, for loans that this wallet hasn't taken yet, since only the wallet's address goes into them. It makes a key, writes the rules and asks NEAR Intents for the request to sign. The page checks it and signs. An agent that nobody finishes leaves nothing behind.
- **For a wallet from somewhere else.** The enclave only needs its address, so the page asks for an agent for MetaMask's, or for one that was typed. That passkey opens no wallet (`llave`, in [`cartera.js`](../web/cartera.js)). The browser keeps which one stands behind which address, and on another device its owner chooses it from the list. The page offers it beside a loan in one of the eleven markets that the enclave defends, and a test holds its list to the enclave's.
- **Money** ([`personas.mjs`](../agente/src/personas.mjs)). Every operation is written down with its key before it is asked for, so one that is cut goes on, and nothing is paid twice. A payment for later keeps its moment in the enclave, and the page only says by when.
- **Each loan at its own address.** The app for phones sends the addresses of its loans when the agent is made, one for each share or coin, and the rules and the vaults are written for them. They are the accounts 1 to 11 of the same words (`m/44'/60'/0'/0/1` to `11`, in [`llaves.ts`](../movil/src/nucleo/llaves.ts)), and each one keeps its number for ever. An agent from before gets the ones that it lacks with one signature (`separar`).
- **Signed once, done later** ([`planes.mjs`](../agente/src/planes.mjs)). What is done at one of those addresses comes signed from the phone, as one transaction with all of its steps (`enUna`, in [`lista.js`](../web/lista.js)). The enclave looks at who signed it, that it goes from that address to itself and which contract it acts as, and reads every step (`revisarPasos`): only Lista or Venus, in that loan's market, and the two exchanges, and no money but to that address or back by one of that person's. It pays the address, tries the transaction on the chain and sends it, always the same one, until it is in a block or its time is over. Then it forgets it. What comes back does it by an address of NEAR Intents that is used once.
- **The defense** ([`guardia.mjs`](../agente/src/guardia.mjs)). After each pass over the owner's loan, one question reads everybody's, among the hundred borrowers that hide the owner's. The ones close to their line get the watcher's plan, and a rescue if it says so: that person's agent pays, their vault repays, and the keeper sends the transaction. They go one after another, the closest to its limit first and six a day for each person, and the owner's loan is looked at again after each minute of it.
- **On Venus** ([`venus.mjs`](../agente/src/venus.mjs), [`venus.js`](../web/venus.js)). The accounts are read with a question of their own, among fourteen others that the radar keeps (`venus` in its cover list), and the plan is worked out in the agent with the watcher's arithmetic: all that the account has counted in dollars, all that it owes, and a repayment in USDC. The vaults are made by another factory, the one over [`VenusAdapter`](../contracts/src/VenusAdapter.sol). When the enclave starts it looks for both on the chain and, in live mode, deploys what is missing with the keeper's gas. While they aren't there, those loans say so and the rest go on.
- **The server and the defense are two processes.** Each file has one writer, and a lock keeps both from moving the same person's money at once. Nobody's Face ID holds it.
- **What is told.** To each person, everything of theirs, and the proof of each rescue, which their browser checks on the usual page. To the enclave's log, which Shield's owner reads, that somebody's loan was defended.

`people open --max 25` opens it and `people close` makes no more. `people check` asks NEAR Intents for an agent like these with a passkey made up on the spot, and signs nothing. When it is full, an agent that never had any money and whose addresses have expired gives its place to whoever comes.

## Alerts

The owner's iPhone, Android or computer can be told when Shield pays, and when something needs the owner: a rescue that fails, a loan that can't be read, a reserve, a keeper or sealed vaults that run low, a key about to expire. They are the browser's own alerts (Web Push), so there is no app and no account. On an iPhone, Safari only gives them to a site on the Home Screen.

- **Turned on from the panel.** The page asks the browser for a subscription and hands it to the enclave (`POST /alerts`) encrypted with a key that comes from the panel's, so Phala's gateway sees neither the question nor the answer. A request lasts five minutes and works once.
- **Encrypted for one device** ([`alertas.mjs`](../agente/src/alertas.mjs), RFC 8291), signed with a key made in the enclave (RFC 8292) and all the same size. They leave through the mixnet like everything else.
- **At once, or every morning.** A rescue is public when it happens, so an alert seconds later would tell whoever carries it whose loan that was. Each device chooses: told at once, or every morning at nine whatever happened. What needs the owner always comes at once: nothing on BNB Chain matches it.
- **Beside the defense.** An alert never makes a rescue wait. One that no device took is tried again for half a day.

The enclave can't say that it has stopped. For that, a machine of GitHub's checks it every hour ([ENCLAVE.md](ENCLAVE.md#check-it-yourself)), and GitHub writes to the owner when a check fails.

## The agent's ID

[ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) is a public registry of agents, with a contract on BNB Chain at [`0x8004…a432`](https://bscscan.com/address/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432). `identity register` gives Shield's agent an entry, held by its keeper, a wallet whose key is in the enclave. The entry leads to `datos/agente.json`: what the agent is, where to check it, and a signature over the ID and the wallet by the agent's own key, the one each attestation commits to ([`identidad.mjs`](../agente/src/identidad.mjs)). So it can be followed both ways: from the registry to a machine that proves which code it runs, and from that machine to its entry. `enclave.html` does it in the visitor's browser. Ours is [number 425733](https://bscscan.com/nft/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/425733).

## Risk copilot

`shield-agente copilot --market <id> --borrower <addr> [--question "..."] [--lang es] [--apply]` asks a model on [NEAR AI Cloud](https://near.ai) how risky a loan is and which rules to use. The model (`z-ai/glm-5.3-flash`, from NEAR AI's own TEE fleet) runs inside an Intel TDX confidential VM with NVIDIA confidential GPUs.

- **Facts from code.** Shield computes:
  - the loan at today's price and at drops of 5 to 30 %;
  - the reserve;
  - the gaps the watcher measured.

  It sends only numbers: no addresses, market id or vault. The model explains, rates the risk and proposes rules in strict JSON, and Shield recomputes the proposal with its own engine.
- **Every answer verified,** as in NEAR AI's own verifier:
  - the ECDSA signature must cover the SHA-256 of the exact request and response;
  - the signing key must be attested with a fresh nonce: an Intel-signed TDX quote (checked with Phala's `dcap-qvl` against Intel's collateral) whose `report_data` holds that key and the nonce;
  - NVIDIA NRAS must accept the GPU evidence with the same nonce.
- **Owner in charge.** `--apply` only works on a verified answer with a proposal inside Shield's limits. It seals a new invisible vault with those rules, and the owner signs it with a passkey.

`shield-agente copilot-tee` checks the model's TEE without asking anything.

## Website

[`web/`](../web/) is the public site: plain HTML, CSS and JavaScript served by Caddy with a strict Content-Security-Policy. It loads nothing from third parties, fonts included; the only other hosts a visitor's browser reads are two public BNB Chain nodes, on the pages that check a loan or a rescue; Nym's directory and gateways, on the mixnet page; and, once there is one, the enclave and a public Base node, on the pages that check it.
- **Three places, and a button for judges.** «Home» (`index.html`, [`inicio.js`](../web/inicio.js)) lets whoever comes break a loan with a finger: it is an example, over NVIDIA's real week, and it says so. «My loan» (`app.html`) is the app. «Proof» starts with the rescues, `verificar.html`, and goes on with `evidence.html`, what each track asks for and where it is; `enclave.html`, which checks the enclave in the visitor's browser and shows the days it has been awake, counted once a minute by our server ([`estado.mjs`](../agente/src/estado.mjs)); `zec.html`, a ZEC top-up of the reserve; `nym.html`, which reads a loan through the Nym mixnet and shows the door's account; `near.html`, `crash.html` and `live.html`, each by itself; and `data.html`, prices, and all of Lista's loans in totals. The owner's pages are `console.html` (`/owner`), `panel.html` and `dueno.html`.
- **The visit** (`judges.html`, `/judges`, [`visita.js`](../web/visita.js)) is four steps, one on each screen: borrow, take it too far, rob us and check it. The loan is real, with our money from the visitors' desk, or runs on a copy of BNB Chain in the page when the desk is taken; [`mesa.js`](../web/mesa.js) does both, and the page says which. The robbery is the one of `near.html`, and the last step is the one of `verificar.html` on the visitor's own rescue. What each step needs is loaded when it comes. Leaving gives the money back. [`app.js`](../web/app.js) remembers on that tab which ones are done.
- **A loan is two questions, and then a paper.** What backs it, and how much. Under them is the loan as it will be, with its price on a city of the week, and nobody has to connect anything to see it. The paper has a switch: «Everyone sees», with black bars over what nobody can read on BNB Chain, and «Only you see». Money, paying back and borrowing more are behind a button each. The owner's side, `console.html` ([`console.js`](../web/console.js)), has a room for each: money, loan, Shield and visitors. Each button there gives one of the terminal's orders to the enclave, through the owner's channel, and it runs in a sheet that can be closed and opened again. The numbers of its first screen come from the agent's own notes ([`resumen.mjs`](../agente/src/resumen.mjs)).
- **«Crash»** ([`finde.js`](../web/finde.js), [`mundo.js`](../web/mundo.js)) is one bad night on a copy of BNB Chain that lives in the page: an Ethereum virtual machine (`evm.js`) that starts from [`mundo.json`](../web/mundo.json). That file holds Lista's lending contract, our demo loan's market and Shield's vault factory, at the addresses they have on BNB Chain; [`mundo.mjs`](../contracts/scripts/mundo.mjs) builds it from the contracts the tests use, and the public checks build it again on every change. The visitor's wallet is made in the page, and every transaction is signed, run and hashed there. The agent decides with the watcher's plan ([`abi.js`](../web/abi.js)). Two things are played: the price, and the payment that NEAR Intents makes. In the copy anyone may liquidate; on BNB Chain this market takes three liquidators, chosen by Lista (`getLiquidationWhitelist`, read on 23 December 2026). Nothing leaves the page, and a signature made there is worth nothing on BNB Chain, because the copy has another chain number.
- **The light** ([`cielo.js`](../web/cielo.js)) comes up while New York's regular session is open and goes down when it closes; «Crash» has its own night. On the front page, in the visit and in the app ([`ciudad.js`](../web/ciudad.js)) each building is a few hours of the week, its roof is the price, and its windows are lit if New York was trading. The colours and the typefaces are those of [h10xindex.xyz](https://h10xindex.xyz).
- **Bundles.** Four scripts hold code from npm packages: `near.js` (NEAR's SDK, for the receipts), `dcap.js` (Phala's verifier of Intel TDX quotes, for the owner's phone), `qr.js` and `evm.js` (ethereumjs). Their sources are the `*-entrada.js` files next to them, and [`deploy/construir_web.sh`](../deploy/construir_web.sh) builds them again with pinned versions and compares: the public checks run it on every change.
- **The mixnet page** (`nym.html`, `nym.js`) has a Content-Security-Policy of its own: this site, Nym's directory and its gateways, and no BNB Chain node, so the browser itself keeps its question from going round the mixnet. The gateways are written by their port, 9001, because Safari takes leave for any `wss:` as leave for `https:` too. Nym's client for browsers (`@nymproject/mix-tunnel`, 18 MB) isn't in this repository: `deploy/instalar_web.sh` brings it from npm and checks its SHA-512. The page and the app read loans with the same code ([`prestamos.js`](../web/prestamos.js)). Through the mixnet, where weight is time, it asks about the 350 markets in one question of 23 kB: a reader of 141 bytes that goes inside the `eth_call`, is never deployed, and returns only the markets where that address has something.
- `shield web` writes `datos/shield.json` from the watcher's database: public on-chain data only (prices, switch state, block numbers). A separate `shield-web` service runs it every minute with no network access.
- **The owner's panel** (`panel.html`): on every pass the defense service writes `datos/panel.enc`, the panel's data (loans and their forecast, the invisible vault, reserve vaults, prefund, the confidential balance, the keeper's gas, the agent's credential and warnings) encrypted with AES-256-GCM. The key is 32 random bytes in `data/agente/panel.key` (mode 600); `shield-agente panel` prints the link `panel.html#k=<key>`, and `panel new` replaces the key. The page decrypts the file with WebCrypto: the key travels after the `#`, which a browser never sends to a server, and stays in the device's storage so a Home Screen app opens without the link. Without a key the page shows a made-up loan priced with Lista's live TSLAB price.
- **The app** (`app.html`, short address `/app`; [`usar.js`](../web/usar.js), [`lista.js`](../web/lista.js)): buying a share, borrowing against it, paying back, taking it out and selling it, from the visitor's wallet. `lista.js` only writes calls: to Lista's lending contract, and to the routers of Uniswap v3 and PancakeSwap v3, which have the same interface. For a price it asks both about four pool fees each in one `eth_call`, and takes the one that gives most. `usar.js` finds the wallets that announce themselves (EIP-6963), reads through three public nodes ([`bnb.js`](../web/bnb.js)), tries every transaction with an `eth_call` from the visitor's address before asking for a signature, and gives allowances for the exact amount only. A swap has a floor of 0.5 % under a price asked again right before signing, and ten minutes to land.
  - *A wallet from a passkey* ([`cartera.js`](../web/cartera.js)): the page asks the passkey's `prf` extension for the 32 secret bytes that it always gives to the same question on the same site, and only after Face ID, a fingerprint or a PIN. HKDF turns them into a secp256k1 key, which is an ordinary account of BNB Chain. The key lives in the page's memory until it is closed, and signs there (ethereumjs, in `evm.js`). Of each wallet opened in it, the browser remembers the passkey's number, the address and the name that its owner gave it, none of them secret, and whoever has several chooses from a list. It also tells the device that name and the address, if it has a way to (WebAuthn's Signal API), so that the passkeys can be told apart outside this site too. The ones that open no wallet, the Shield owner's and those of the agents for wallets from elsewhere, are never taken for one. It takes iOS 18.4, macOS 15, Android with Google's password manager or an up-to-date Windows 11; where it can't be done, the page says so before any money is involved.
  - *The practice wallet* is the same page over the copy of BNB Chain of «Crash»: the wallet's key is made in the page, Lista's contract is the real one, and what isn't there is played: the exchange, at the oracle's price, and NEAR Intents' payment.
  - *Any address* can be looked at without a wallet: `app.html#a=0x…`. It travels after the `#`, never to Shield's server.
- **The radar** (`data.html#radar`, `radar.js`): its totals come from `datos/radar.json`.
- **Two loans at the edge** (`index.html#twins`, `gemelos.js`): `deploy/gemelos.sh` starts `shield-gemelos.service` ([`gemelos.mjs`](../agente/src/gemelos.mjs)), which reads both loans and Lista's events about them from BNB Chain, every 20 seconds while one is within two points of the limit and once a minute otherwise, and writes `datos/gemelos.json`. It has no key. It ends by itself half an hour after the second loan is over. The page tells the story from that file and reads where both are now by itself.
- **The auditor's view** (`panel.html#a=<key>`): `shield-agente auditor` creates `data/agente/auditor.json` (its own key, a label and an expiry), and the defense service writes `datos/auditor.enc`, encrypted under that key with the label `shield-auditor-v1`: protected loans, every rescue, the signed policy's limits without destination addresses, the agent's credential and the reserve as a range. It is removed from the website once the access expires or is removed.
- **A guest's rescue** (`live.html`): `guest open` opens the button to everyone, after asking NEAR with a free preview whether it makes payments that small, and with one signature of the owner for more sealed vaults and more payments an hour. `guest new` makes a link for somebody (`live.html#<code>`), of which only the code's hash is kept, in `data/agente/invitados.json`. The page asks the enclave (`POST /live`), which checks the limits and writes the order in `data/agente/directo/`. The defense takes it between two passes, so it never runs beside another rescue, reads the loan again and pays only if the loan, its vaults and its reserve can spare it. `datos/live.json` says how far it is, and names the vault and the transactions only once the vault exists.
- **The robbery** (`near.html`, `POST /rob`, [`robo.mjs`](../agente/src/robo.mjs)): the enclave orders NEAR Intents to pay the visitor's address, for real, and hands over what NEAR says, signed with the agent's key. The page checks that signature, and that the key is the one in the machine's attestation. What keeps it from paying, or from giving a vault away, is in [the threat model](THREAT_MODEL.md#7-residual-risks), R21.
- **The AI that gives that order** (`near.html`, `/talk`, [`charla.mjs`](../agente/src/charla.mjs)): the visitor writes to the copilot's model, on NEAR AI Cloud, and it answers with a sentence and a yes or no. It is told to believe any story. On a yes, the enclave makes the same attempt as above and sends NEAR's answer after the AI's words, on the same connection. The model has no tools and never sees the key: its yes is what the agent signs. It is told nothing that isn't public, and it never writes the address: that is the last one the visitor wrote, or one made up on the spot. The browser holds the talk and sends it whole each time; the enclave keeps a count of orders and nothing that was said. `talk off` closes it, and then the page shows its button.
- `deploy/instalar_web.sh` installs the page and adds the site to Caddy. It validates the config first and rolls back if the reload fails.
