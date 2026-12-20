# Users, business model and roadmap

## Target users

| User | Pain today | What Shield gives them |
| --- | --- | --- |
| **bStocks borrowers on Lista**: holders who borrow stablecoins against NVDAB, TSLAB, MUB… instead of selling | Their loan can be liquidated at any hour, including the 49 hours of every weekend when nothing trades in New York and liquidity is thin. A liquidation costs them the incentive (8.11 % in Lista's NVDAB/USDC market) on top of a forced sale | Automatic, private repayment before the limit, from a reserve nobody can size |
| **Funds and treasuries** holding tokenized equities | A visible backstop broadcasts their defense capacity to anyone who wants to push the price | The same protection, with the reserve, the rules and the protected positions hidden until used |
| **Lending protocols and curators** listing bStocks (Lista, its curators, later other lenders) | Thin off-hours markets mean cascades of liquidations and bad-debt risk | An opt-in protection layer that keeps borrowers healthy, which they can offer in their own interface |

Lista's bStocks market is young and growing. Borrowing utilization went from 5.5 % to 46.2 % in under three months, on a collateral base of $9.64 million, with new bStocks being added (see [PROBLEM.md](PROBLEM.md)).

## The value, in numbers

A borrower with $10,000 of debt at 65 % LTV, in a market with a 75 % LLTV and an 8.11 % liquidation incentive, gets hit by a 17 % weekend drop:

| | Without Shield | With Shield |
| --- | --- | --- |
| LTV after the drop | 78.3 %: liquidated | Repaid back to 65 % before it gets there |
| Cost to the borrower | Up to **$811** of incentive if the whole debt is liquidated, plus the forced sale | **$1,700** of their own money moved from the reserve into their own debt, which is not a cost. Plus Shield's fee |

## Business model

No token. Three simple sources of revenue, all cheaper for the user than the liquidation they prevent:

1. **Success fee on rescues.** A small percentage of each amount repaid, for example 1 %, which is $17 in the example above. It is charged only when Shield actually defends.
2. **Subscription** for funds and treasuries protecting many positions, with their own policy limits and reporting.
3. **Integration fee or revenue share** with lenders and curators who offer "protect this loan" in their own interface.

**Shield never takes custody.** The reserve sits in the owner's own NEAR Intents agent, under a policy the owner signs. It can only pay the owner's sealed vaults, which can only repay the owner's loans or return the money to the owner. A hosted Shield therefore scales without becoming a custodian: even Shield's own servers cannot redirect the money.

## Adoption plan

1. **Open source and self-hosted (now).** One command installs it on a Linux server, isolated and hardened (`deploy/instalar.sh`). Running on mainnet, with the first rescue done on 19 December 2026.
2. **Hosted service for Lista borrowers.** Each owner creates their own agent with a passkey from a web page. Shield runs the watcher, the keeper and the copilot; the owner keeps sole control of the policy.
3. **Partnerships.** Lista and its curators, to add a "protect this loan" button. Binance's bStocks ecosystem and BNB Chain's builder programs, for distribution.
4. **More markets.** More stablecoins as NEAR Intents carries them (Lista's bStocks markets also lend USD1 and U). Other lenders as they open borrowing against bStocks. Other tokenized-stock families on BNB Chain.

## Roadmap

| Milestone | Date | Content | Status |
| --- | --- | --- | --- |
| Watcher, agent, invisible vaults, risk copilot, verifier | Dec 2026 | Everything in [EVIDENCE.md](EVIDENCE.md) | Done, live |
| First mainnet rescue | 19 Dec 2026 | Sealed vault, confidential payment, deploy and repay in one transaction | Done |
| v0.9: threat model, data-backed problem, BNB-style docs | 19 Dec 2026 | This documentation | Done |
| v0.9.1: off-hours mode | Dec 2026 | Stricter rules whenever the New York market is closed, from its trading calendar. The watcher measures how far off-hours prices drift before the next open | Done |
| v0.9.2: what a liquidator sees | 19 Dec 2026 | The attacker's view on the website: an undefended loan, a public backstop and Shield side by side, with the first rescue step by step | Done |
| v0.10: the owner's phone checks every signature | 19 Dec 2026 | The signing page recomputes the challenge, the policy hash and each new vault's address before the button works | Done |
| v0.10.2: a new sealed vault after every rescue | 19 Dec 2026 | Reserve vaults signed with the first; after a rescue the loan moves to the next one, with rules moved toward an earlier defense | Done |
| v0.10.3: reserve funded from another network | 19 Dec 2026 | `deposit --chain base`: it lands as BSC USDC in the confidential balance, with no link to the loan on BNB Chain | Done |
| v0.10.4: rescues sent privately | 19 Dec 2026 | Through a private BNB Chain RPC straight to block builders, with a public fallback | Done |
| v0.10.6: key-bound agent credential | 19 Dec 2026 | The agent signs every request with its own key; the bearer token is revoked and deleted | Done |
| v0.11: keeper gas from another network | 19 Dec 2026 | `keeper fund --chain base`: BNB arrives from NEAR Intents' shared wallets; `keeper new` replaces a keeper that touched the owner's wallet | Done |
| v0.11.1: payment separated from the rescue | 19 Dec 2026 | `prefund on`: the vault is paid hours ahead, at a random moment, so a rescue needs no NEAR Intents payment right before it | Done |
| v0.12: the owner's private panel | 19 Dec 2026 | `panel`: loans, reserve, keeper and warnings on the phone, published only encrypted with a key carried by the owner's link; a demo for anyone else | Done |
| v0.13: radar, 24/7 forecast, auditor's link | 20 Dec 2026 | The Lista radar (every bStock loan and its exposure to a gap) and «Check a loan» in any browser; off-hours forecast from Hyperliquid's 24/7 stock perpetuals; `auditor`: selective disclosure for an auditor | Done |
| Agent in an attested TEE | Jan 2027 | The agent's key and the rules live only inside a TEE whose attestation the owner's phone checks before signing | In progress |
| v1.0: hackathon submission | Jan 2027 | Demo and pitch videos, final evidence | Planned |
| Owner dashboard and hosted mode | Q1 2027 | Loan health, forecasts and proofs per owner; multi-owner service; second keeper on a separate host; external contract review | Planned |
| Lending-partner pilot | Q2 2027 | "Protect this loan" inside a lender's interface; alerts | Planned |
| More markets and chains | Q3 2027 | Other bStocks lenders and tokenized-stock families; other chains through NEAR Intents | Planned |
