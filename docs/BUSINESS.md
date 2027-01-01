# Users, business model and roadmap

## Target users

| User | Pain today | What Shield gives them |
| --- | --- | --- |
| **bStocks borrowers on Lista**: holders who borrow stablecoins against NVDAB, TSLAB, MUB… instead of selling | Everyone can see their loan and the price that breaks it, at any hour, and [a price can be pushed](PROBLEM.md#2-and-a-price-can-be-pushed). A liquidation costs them the incentive (8.11 % in Lista's NVDAB/USDC market) on top of a forced sale | Automatic, private repayment before the limit, from a reserve nobody can size |
| **Funds and treasuries** holding tokenized equities | A visible backstop broadcasts their defense capacity to anyone who wants to push the price | The same protection, with the reserve, the rules and the protected positions hidden until used |
| **Lending protocols and curators** listing bStocks (Lista, its curators, later other lenders) | Loans that break at prices everyone knows mean cascades of liquidations and bad-debt risk | An opt-in protection layer that keeps borrowers healthy, which they can offer in their own interface |

Lista's bStocks market is young and growing. Borrowing utilization went from 5.5 % to 46.2 % in under three months, on a collateral base of $9.64 million, with new bStocks being added (see [PROBLEM.md](PROBLEM.md)). And it gets liquidated: 182 loans between June and December 2026. [Played again](PROBLEM.md#5-it-has-happened-182-times) with 20% of the debt in reserve, almost nine in ten would have stayed open.

## The value, in numbers

An example, worked out with the agent's own plan: $10,000 of NVDAB, $6,500 borrowed (65 % LTV) in a market with a 75 % LLTV and an 8.11 % liquidation incentive, and a 17 % fall, the size of Nvidia's on Monday 27 January 2025.

| | Without Shield | With Shield |
| --- | --- | --- |
| LTV after the fall | 78.3 %: liquidated | 60.7 % |
| Cost to the borrower | Up to **$527** of incentive if the whole debt is liquidated, plus the forced sale at the low | **$1,463** of their own money moved from the reserve into their own debt, in three rescues, which is not a cost. Plus Shield's fee |

## What there is already

[DeFi Saver](https://defisaver.com/features/automation) has repaid loans by itself for years, on Ethereum and five more networks, and people use it: 382 repayments in two weeks of early 2026, behind $446 million of collateral, by its own figures. It isn't on BNB Chain, it sells part of what is behind the loan, and the trigger of each loan is on the chain for anybody to read. Shield pays with money from outside, and shows nothing until it does. [Side by side, with sources](QUESTIONS.md#1-doesnt-this-exist-already).

## Why not pay the loan down now?

Whoever has the reserve could. A smaller loan is safer from the first day, and with the same money. This is what they would give up:

- **They would have to sell today.** What is behind the loan can be ZEC, and [stays ZEC](ZEC.md#collateral-nobody-can-see) until a rescue needs dollars. Someone who borrows against shares does it so as not to sell them. Paying early with something else they wanted to keep would only move the problem.
- **It costs next to nothing to wait.** On 26 December 2026 our loan cost 0.41 % a year: its debt went from [29.419958](https://bscscan.com/tx/0xeff9520de9a09cfb57782d15cf7fd4ff3c2a5f6e1750ab07eb054a5bee71903d) to [29.420010 USDC](https://bscscan.com/tx/0xe4944bf333e9e14826b8177d890b0a795504ca77f07f85cf85bf245da6c50882) in 3 hours and 47 minutes, between two rescues. Paying a fifth of it early would have saved less than 0.1 % of it a year.
- **The money is still theirs.** It leaves only if the price falls, and only what is needed. Any other day the owner can take it out, [to a shielded address too](ZEC.md#the-way-back).
- **One reserve stands behind several loans.** They seldom all fall at once, and each one paid down early takes its own share for good.

Interest changes with the market. Where a loan is expensive, paying it down early is worth more, and Shield is worth less.

## Business model

No token. Three simple sources of revenue, all cheaper for the user than the liquidation they prevent:

1. **Success fee on rescues.** A small percentage of each amount repaid, for example 1 %, which is about $15 in the example above. It is charged only when Shield actually defends.
2. **Subscription** for funds and treasuries protecting many positions, with their own policy limits and reporting.
3. **Integration fee or revenue share** with lenders and curators who offer "protect this loan" in their own interface.

**Shield never takes custody.** The reserve sits in the owner's own NEAR Intents agent, under a policy the owner signs. It can only pay the owner's sealed vaults, which can only repay the owner's loans or return the money to the owner. A hosted Shield therefore scales without becoming a custodian: even Shield's own servers cannot redirect the money.

## Adoption plan

1. **Open source and self-hosted (now).** One command installs it on a Linux server, isolated and hardened (`deploy/instalar.sh`). Running on mainnet, with the first rescue done on 19 December 2026.
2. **Hosted service for Lista borrowers (begun).** In [the app](https://shield.h10xindex.xyz/app) anyone buys a share, borrows against it on Lista, pays it back and leaves, from their own wallet. Since v0.23 each of them can put Shield behind that loan too, with an agent of their own that a passkey makes on the same page: 25 people at most and 100 dollars at once, until the contracts have had an outside review. Shield runs the watcher and the keeper; the owner keeps sole control of the rules.
3. **Partnerships.** Lista and its curators, to add a "protect this loan" button. Binance's bStocks ecosystem and BNB Chain's builder programs, for distribution.
4. **Other agents as customers.** A program that borrows could ask Shield to examine a loan, or to guard it, and pay for each request. x402 is the standard for that, and since 16 December 2026 it has [a NEAR Intents scheme](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_nearintents.md): pay from any network, to a one-time address. Shield's agent already has such addresses, whose deposits land in its confidential balance: its ZEC top-ups use them. Not built.
5. **More markets.** More stablecoins as NEAR Intents carries them (Lista's bStocks markets also lend USD1 and U). Other lenders as they open borrowing against bStocks. Other tokenized-stock families on BNB Chain.

## Roadmap

What is done, version by version, is in the [changelog](../CHANGELOG.md): the watcher, the confidential reserve, invisible vaults, rescues on mainnet (automatic, and launched by whoever presses the website's button), the owner's phone checks, private submission, funding from another network, the owner's panel, the auditor's link, the Lista radar, NEAR's receipts in the public verifier and top-ups from shielded ZEC, all in December 2026.

| Milestone | Date | Content | Status |
| --- | --- | --- | --- |
| Agent in an attested TEE | Dec 2026 – Jan 2027 | The agent's keys and the rules live only inside an enclave that the owner's phone, and anyone's browser, can check | [Live](https://shield.h10xindex.xyz/enclave.html) since 24 December 2026 |
| The agent behind the Nym mixnet, and rescues a guest can launch | Dec 2026 | Whoever answers the agent can't tell where it runs; anyone with a link sees a real rescue happen | [Live](https://shield.h10xindex.xyz/nym.html) with v0.17 |
| Alerts, the way back to shielded ZEC and an ID on BNB Chain | Dec 2026 | The owner's own devices are told when Shield pays or needs them; the reserve can leave without touching BNB Chain; anyone finds the agent in the public registry and checks its machine | In use since 25 and 26 Dec 2026, v0.18 |
| One app: a real loan that anybody can save, rob or check | Dec 2026 | The website's button is open to everyone, anybody can ask NEAR for the reserve and be refused, and every liquidation on Lista has been played again | [v0.19](https://shield.h10xindex.xyz) |
| An AI that anybody can fool, with a key that can't pay a thief | Dec 2026 | Visitors talk it into robbing the reserve. It gives the order, and NEAR Intents refuses it | [v0.20](https://shield.h10xindex.xyz/near.html) |
| Anybody borrows with our money and sees their own loan saved | Dec 2026, one visitor at a time | Eight shares to choose from, some 25 real dollars for half an hour, and a wallet made with Face ID | [v0.22](https://shield.h10xindex.xyz/app) |
| Collateral nobody can see, in ZEC, and an app for anyone's own loan | Dec 2026 | What is behind the loan stays in ZEC until a rescue sells it. Anybody buys, borrows and pays back from the website, with their wallet or a practice one | [v0.21](https://shield.h10xindex.xyz/app) |
| Shield behind other people's loans, a few at first | Dec 2026 | Each with [an agent of their own](NEAR.md#an-agent-for-each-person): their passkey, their money and their sealed vaults, in our enclave. Behind a loan taken with any wallet too, since v0.24.1. Up to 25 people and 100 dollars at once, while the contracts have no outside review | The first one was made on 28 Dec 2026, on a real iPhone. The first loan of theirs that it saves on mainnet is still to come |
| An app for iPhone and Android, and loans with no name on them | Jan 2027 | A wallet where everything starts hidden. One signature opens a loan that nobody can tie to anybody, and another brings all of it back | [In TestFlight](https://testflight.apple.com/join/9Abgx3ck) since 1 Jan 2027 |
| Loans against BNB, bitcoin and ether, on Venus | Jan 2027 | The same vaults and the same agent behind BNB Chain's other large lending market, where some 19.6 million USDC are borrowed | [Live](EVIDENCE.md) since 1 Jan 2027, v0.30 |
| v1.0: hackathon submission | Jan 2027 | Demo and pitch videos, final evidence | The videos are made |
| Owner dashboard and hosted mode | Q1 2027 | Loan health, forecasts and proofs per owner; multi-owner service; second keeper on a separate host; external contract review | Planned |
| Lending-partner pilot | Q2 2027 | "Protect this loan" inside a lender's interface | Planned |
| More markets and chains | Q3 2027 | Other bStocks lenders and tokenized-stock families; other chains through NEAR Intents | Planned |
