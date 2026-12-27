# Security

**Nobody outside the project has audited this code yet.** This page says what we have checked, with which tools and what they found, so you can judge it or run it again. What Shield protects, and from whom, is in the [threat model](THREAT_MODEL.md).

## What the contracts can do

A vault holds money only for the seconds between the agent's payment and the rescue. Two functions can move it:

| Function | Who can call it | Where the money can go |
| --- | --- | --- |
| `defend(maxAssets)` | Anyone | The debt of the vault's own loan, on Lista |
| `withdraw(token)` | The owner | The owner |

Everything else is fixed when the vault is created: the loan, the market and the owner. It has no admin, no upgrade and no pause, and it never takes an address from whoever calls it. It holds no permission over the loan, so it can't borrow or touch the collateral.

## What we have run

| Check | What it covers | Run it |
| --- | --- | --- |
| Tests against Lista's real code | The vault and its factory work with Lista's own Moolah contract, not with a copy of its behaviour: partial and full repayments, 200 random amounts, a closed market, a paused contract, a market with a broker | `cd contracts && npm test` |
| Random sequences | Borrowers, lenders, liquidators, strangers and owners act in any order while prices, rates, time and market hours change. **100,000 steps with ten seeds on 25 December 2026, with no failure:** 5,569 rescues, and 5,438 attempts by others to take the money out. And 1,500 steps on every change | `AZAR_SEMILLA=7 AZAR_PASOS=10000 npx hardhat test --no-compile test/azar.test.cjs` |
| Static analysis | [Slither](https://github.com/crytic/slither) 0.11.6, with the compiler and the settings of the deployed contracts. A finding that is not in the table below fails the public checks | `cd contracts && bash scripts/analisis.sh` |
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

Nothing of high severity. These are its 19 findings, and why each one stays:

| Finding | Times | Severity | Why it stays |
| --- | --- | --- | --- |
| `unused-return` | 6 | Medium | Lista's `position` and `market` return several values. The vault takes the ones it needs and leaves the others out on purpose |
| `incorrect-equality` | 2 | Medium | `available == 0` and `amount == 0` stop a rescue that has nothing to pay with. A stranger can only change that by sending money to the vault, and then it repays the loan |
| `naming-convention` | 10 | Informational | The vault's fixed values are written in capitals |
| `too-many-digits` | 1 | Informational | The factory includes the vault's creation code |

The deployed bytecode ends with a hash of its source, so a comment added there to silence a tool would stop it from matching. The findings are listed in [`slither-conocidos.json`](../contracts/scripts/slither-conocidos.json) instead.

## What is missing

- **An outside review of the contracts.** It comes before anyone else's money.
- **Formal proofs.** Tests and random sequences look for failures; they don't prove there are none.
- **The app** ([`usar.js`](../web/usar.js)) moves its visitors' own money between their wallet, an exchange and Lista. Our contracts take no part in it. Its transactions are compared with ethers', and the whole way, from buying to selling, has been walked against Lista's real contract on a local chain and simulated on mainnet. Nobody outside has reviewed it either.
- **The agent and the watcher** have their own tests ([what each one holds](THREAT_MODEL.md#8-what-is-verified-and-how)), but no outside review either.
- **A reward for finding bugs.** There is none yet.

## Telling us about a problem

Write to info@h10xindex.xyz, and leave it out of public issues if it could move money.
