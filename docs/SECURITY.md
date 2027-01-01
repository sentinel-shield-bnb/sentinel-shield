# Security

**Nobody outside the project has audited this code yet.** This page says what we have checked, with which tools and what they found, so you can judge it or run it again. What Shield protects, and from whom, is in the [threat model](THREAT_MODEL.md).

## What the contracts can do

A vault holds money only for the seconds between the agent's payment and the rescue. Two functions can move it:

| Function | Who can call it | Where the money can go |
| --- | --- | --- |
| `defend(maxAssets)` | Anyone | The debt of the vault's own loan, on Lista |
| `withdraw(token)` | The owner | The owner |

For a loan on Venus it is the same vault, and it pays through [`VenusAdapter`](../contracts/src/VenusAdapter.sol), which has no owner, keeps nothing and can only repay the debt of whoever it is told, with the money of whoever calls it.

Everything else is fixed when the vault is created: the loan, the market and the owner. It has no admin, no upgrade and no pause, and it never takes an address from whoever calls it. It holds no permission over the loan, so it can't borrow or touch the collateral.

## The visitors' desk

[`ShieldTrial.sol`](../contracts/src/ShieldTrial.sol) lends the owner's money to whoever wants to try Shield. It holds nobody else's.

| Function | Who can call it | Where the money can go |
| --- | --- | --- |
| `open(visitor, share)`, on the desk | Shield's keeper | A new account, whose code is fixed. And up to 0.0006 BNB of the keeper's, to the visitor |
| `buy`, `borrow`, `payBack`, `takeOut`, `sell`, on an account | Its visitor, for half an hour | Lista or the exchange, and back into that same account |
| `finish()`, on an account | Its visitor, the keeper or the owner. When the half hour is over, anyone | The desk |
| `empty(token)`, on the desk | The keeper or the owner | The owner |
| `setHost`, on the desk | The keeper or the owner | Nowhere: it says which keeper opens the accounts |
| `add`, `setRoute`, on the desk | The owner | Nowhere: they change which shares there are and where they are bought |

What a dishonest visitor could try is to trade against the account, moving the exchange's price before it buys or sells. Each swap must give at least 95 % of what Lista's oracle says, and an account makes five at most. So what there is to take is 5 % of some 25 dollars each time, and moving one of those pools that much costs more in its own fees. On 27 December 2026 the thinnest of the eight, Google's, took some 2,000 dollars to move 5 %: 2 dollars in fees, in and out, to get 1.25.

## Other people's money

Since v0.23 up to 25 people can have [an agent of their own](NEAR.md#an-agent-for-each-person) in our enclave. No new contract holds anything: their money is in their wallet, at the address of one of their loans, in a NEAR Intents balance whose rules they signed, or in a vault like ours for the seconds of a rescue. Since v0.28 the address of a loan acts as `Simple7702Account`, by the authors of ERC-4337, to do several steps at once. It takes orders from its own key and from nobody else.

| Who | What they could do with it |
| --- | --- |
| Whoever runs Shield (us) | Turn the enclave off, and then their balance waits until it is on again. Not move the money: their agent pays their wallet, the addresses of their loans and their vaults, and nobody else |
| Whoever took the agent's key out of the enclave | The same payments, at a bad moment, and swaps at a bad price, up to 300 dollars a day. None of it to themselves |
| Whoever has their phone, unlocked, and Face ID | Everything, as with any wallet |

What comes in is theirs to take out at any time, to any address, with one signature. How much there should be is on the page: no more than 100 dollars, while nobody outside has reviewed this.

## What we have run

| Check | What it covers | Run it |
| --- | --- | --- |
| Tests against Lista's real code | The vault and its factory work with Lista's own Moolah contract, not with a copy of its behaviour: partial and full repayments, 200 random amounts, a closed market, a paused contract, a market with a broker | `cd contracts && npm test` |
| Random sequences | Borrowers, lenders, liquidators, strangers and owners act in any order while prices, rates, time and market hours change. **100,000 steps with ten seeds on 25 December 2026, with no failure:** 5,569 rescues, and 5,438 attempts by others to take the money out. And 1,500 steps on every change | `AZAR_SEMILLA=7 AZAR_PASOS=10000 npx hardhat test --no-compile test/azar.test.cjs` |
| Static analysis | [Slither](https://github.com/crytic/slither) 0.11.6, with the compiler and the settings of the deployed contracts. A finding that is not in the table below fails the public checks | `cd contracts && bash scripts/analisis.sh` |
| Venus's adapter | Eight tests with the vaults over it: a part, all of the debt, more than the debt, a debt that grows in between, a refusal of Venus's, a market that isn't one of its own, and that it never keeps a cent. They run on stand-ins for Venus's contracts, not on its code. The real ones were asked on mainnet, without sending anything | `cd contracts && npm test` |
| The visitors' desk | Ten tests against Lista's real code, one of them with visitors who do anything in any order while prices move: after each step, no token has reached them or anybody else, and at the end every account is empty. And the whole way, from the signature to the money back, with each of the eight shares | `cd contracts && npm test && npm run integracion` |
| The deployed code | What runs on BNB Chain is this source: verified on BscScan and Sourcify, and compiled again and compared byte by byte on every change | `cd contracts && npm test` |

After every random step, these must hold:

- Every dollar that ever entered a vault is still in it, was repaid to its own loan, or went back to its owner.
- No vault is left with an allowance, or has a position of its own on Lista.

And in every rescue among them:

- The debt goes down by exactly what left the vault. The collateral and the other loan stay as they were, and whoever called it earns nothing.
- A debt over Lista's minimum loan never ends under it: it is either gone or still at the minimum or more.
- If the vault refuses, it does so for one of its own reasons, and nothing moves.

At the end, the chain's own record of transfers is read again: money left the vaults only for Lista or for their owner.

## What Slither found

Nothing of high severity. These are its 19 findings in the vault and its factory, and why each one stays:

| Finding | Times | Severity | Why it stays |
| --- | --- | --- | --- |
| `unused-return` | 6 | Medium | Lista's `position` and `market` return several values. The vault takes the ones it needs and leaves the others out on purpose |
| `incorrect-equality` | 2 | Medium | `available == 0` and `amount == 0` stop a rescue that has nothing to pay with. A stranger can only change that by sending money to the vault, and then it repays the loan |
| `naming-convention` | 10 | Informational | The vault's fixed values are written in capitals |
| `too-many-digits` | 1 | Informational | The factory includes the vault's creation code |

The 9 in Venus's adapter, leaving out the informational ones:

| Finding | Times | Severity | Why it stays |
| --- | --- | --- | --- |
| `unused-return` | 1 | Medium | Venus's `markets` returns four values, and two are wanted |
| `calls-loop` | 8 | Low | Twice in the constructor, over the markets that it is made with. The others look at what an account has, market by market: Venus lets an account enter a limited number of them, and a vault of the app never asks for that, since its market is a single collateral |

And the 15 in the visitors' desk, leaving out the informational ones:

| Finding | Times | Severity | Why it stays |
| --- | --- | --- | --- |
| `unused-return` | 8 | Medium | The same as above, and what Lista's `borrow` and `repay` say they did: the account reads its own debt instead |
| `incorrect-equality` | 1 | Medium | Selling nothing is refused |
| `calls-loop` | 1 | Low | The desk asks Lista about each of its shares once, when it is made |
| `reentrancy-events` | 1 | Low | The call before the event is to an account that the desk has just made, with code of its own |
| `return-bomb` | 1 | Low | What it warns about is limited by the 20,000 of gas that the visitor's address gets |
| `events-access`, `missing-zero-check` | 2 | Low | `start` is called by the desk only, which checks the visitor's address and says it in `Opened` |
| `timestamp` | 1 | Low | Half an hour doesn't mind the seconds that a block's builder could move |

The deployed bytecode ends with a hash of its source, so a comment added there to silence a tool would stop it from matching. The findings are listed in [`slither-conocidos.json`](../contracts/scripts/slither-conocidos.json) instead.

## What is missing

- **An outside review of the contracts.** It comes before anyone else's money, beyond the small amounts of a few people.
- **Formal proofs.** Tests and random sequences look for failures; they don't prove there are none.
- **The app** ([`usar.js`](../web/usar.js)) moves its visitors' own money between their wallet, an exchange and Lista. Our contracts take no part in it. Its transactions are compared with ethers', and the whole way, from buying to selling, has been walked against Lista's real contract on a local chain and simulated on mainnet. Nobody outside has reviewed it either.
- **The agent and the watcher** have their own tests ([what each one holds](THREAT_MODEL.md#8-what-is-verified-and-how)), but no outside review either.
- **A reward for finding bugs.** There is none yet.

## Telling us about a problem

Write to info@h10xindex.xyz, and leave it out of public issues if it could move money.
