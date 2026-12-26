# Users, business model and roadmap

## Target users

| User | Pain today | What Shield gives them |
| --- | --- | --- |
| **bStocks borrowers on Lista**: holders who borrow stablecoins against NVDAB, TSLAB, MUB… instead of selling | Their loan can be liquidated at any hour, including the 49 hours of every weekend when nothing trades in New York and liquidity is thin. A liquidation costs them the incentive (8.11 % in Lista's NVDAB/USDC market) on top of a forced sale | Automatic, private repayment before the limit, from a reserve nobody can size |
| **Funds and treasuries** holding tokenized equities | A visible backstop broadcasts their defense capacity to anyone who wants to push the price | The same protection, with the reserve, the rules and the protected positions hidden until used |
| **Lending protocols and curators** listing bStocks (Lista, its curators, later other lenders) | Thin off-hours markets mean cascades of liquidations and bad-debt risk | An opt-in protection layer that keeps borrowers healthy, which they can offer in their own interface |

Lista's bStocks market is young and growing. Borrowing utilization went from 5.5 % to 46.2 % in under three months, on a collateral base of $9.64 million, with new bStocks being added (see [PROBLEM.md](PROBLEM.md)). And it gets liquidated: 182 loans between June and December 2026. [Played again](PROBLEM.md#5-it-has-happened-182-times) with 20% of the debt in reserve, almost nine in ten would have stayed open.

## The value, in numbers

An example, worked out with the agent's own plan: $10,000 of NVDAB, $6,500 borrowed (65 % LTV) in a market with a 75 % LLTV and an 8.11 % liquidation incentive, and a 17 % fall over a weekend, the size of Nvidia's on Monday 27 January 2025.

| | Without Shield | With Shield |
| --- | --- | --- |
| LTV after the fall | 78.3 %: liquidated | 60.7 % |
| Cost to the borrower | Up to **$527** of incentive if the whole debt is liquidated, plus the forced sale at the low | **$1,463** of their own money moved from the reserve into their own debt, in three rescues, which is not a cost. Plus Shield's fee |

## Business model

No token. Three simple sources of revenue, all cheaper for the user than the liquidation they prevent:

1. **Success fee on rescues.** A small percentage of each amount repaid, for example 1 %, which is about $15 in the example above. It is charged only when Shield actually defends.
2. **Subscription** for funds and treasuries protecting many positions, with their own policy limits and reporting.
3. **Integration fee or revenue share** with lenders and curators who offer "protect this loan" in their own interface.

**Shield never takes custody.** The reserve sits in the owner's own NEAR Intents agent, under a policy the owner signs. It can only pay the owner's sealed vaults, which can only repay the owner's loans or return the money to the owner. A hosted Shield therefore scales without becoming a custodian: even Shield's own servers cannot redirect the money.

## Adoption plan

1. **Open source and self-hosted (now).** One command installs it on a Linux server, isolated and hardened (`deploy/instalar.sh`). Running on mainnet, with the first rescue done on 19 December 2026.
2. **Hosted service for Lista borrowers.** Each owner creates their own agent with a passkey from a web page. Shield runs the watcher, the keeper and the copilot; the owner keeps sole control of the policy.
3. **Partnerships.** Lista and its curators, to add a "protect this loan" button. Binance's bStocks ecosystem and BNB Chain's builder programs, for distribution.
4. **More markets.** More stablecoins as NEAR Intents carries them (Lista's bStocks markets also lend USD1 and U). Other lenders as they open borrowing against bStocks. Other tokenized-stock families on BNB Chain.

## Roadmap

What is done, version by version, is in the [changelog](../CHANGELOG.md): the watcher, the confidential reserve, invisible vaults, rescues on mainnet (automatic, and launched by whoever presses the website's button), the owner's phone checks, private submission, funding from another network, the owner's panel, the auditor's link, the Lista radar, NEAR's receipts in the public verifier and top-ups from shielded ZEC, all in December 2026.

| Milestone | Date | Content | Status |
| --- | --- | --- | --- |
| Agent in an attested TEE | Dec 2026 – Jan 2027 | The agent's keys and the rules live only inside an enclave that the owner's phone, and anyone's browser, can check | [Live](https://shield.h10xindex.xyz/enclave.html) since 24 December 2026 |
| The agent behind the Nym mixnet, and rescues a guest can launch | Dec 2026 | Whoever answers the agent can't tell where it runs; anyone with a link sees a real rescue happen | [Live](https://shield.h10xindex.xyz/nym.html) with v0.17 |
| Alerts, the way back to shielded ZEC and an ID on BNB Chain | Dec 2026 | The owner's own devices are told when Shield pays or needs them; the reserve can leave without touching BNB Chain; anyone finds the agent in the public registry and checks its machine | In use since 25 and 26 Dec 2026, v0.18 |
| One app: a real loan that anybody can save, rob or check | Dec 2026 | The website's button is open to everyone, anybody can ask NEAR for the reserve and be refused, and every liquidation on Lista has been played again | [v0.19](https://shield.h10xindex.xyz) |
| v1.0: hackathon submission | Jan 2027 | Demo and pitch videos, final evidence | Planned |
| Owner dashboard and hosted mode | Q1 2027 | Loan health, forecasts and proofs per owner; multi-owner service; second keeper on a separate host; external contract review | Planned |
| Lending-partner pilot | Q2 2027 | "Protect this loan" inside a lender's interface | Planned |
| More markets and chains | Q3 2027 | Other bStocks lenders and tokenized-stock families; other chains through NEAR Intents | Planned |
