# ShieldVault

`ShieldVault` holds the money that defends one loan on Lista Lending (Moolah, BNB Chain) and can spend it on exactly two things: repaying that borrower's debt in that market, or sending it back to its owner. `ShieldVaultFactory` deploys one vault per (market, borrower, owner, seal) at an address known in advance and invisible until it is used.

## Why it is safe to point an AI agent at it

Shield's agent withdraws from its NEAR Intents confidential balance to the vault address, the only destination its owner-signed policy allows. Even if the agent's model is fooled or the server is compromised, the money can only reduce that borrower's debt.

- **One purpose.** `defend(maxAssets)` repays the borrower's debt; anyone can call it, and the caller gets nothing. `withdraw(token)` sends a token balance back to the owner, and only the owner can call it.
- **No power over the position.** The vault holds no Moolah authorization, so it can never borrow or withdraw collateral. Repaying on Moolah needs no authorization from the borrower.
- **No admin.** Every parameter is immutable. There is no upgrade, pause or owner change.
- **Works while the stock is closed.** Lista's market switch freezes borrowing, withdrawing collateral and liquidating, but not repaying. That window is when Shield acts.
- **Never leaves dust or an invalid loan.** When the funds cover the debt, it repays it all by shares. When they do not, it repays a part, never so much that the remaining debt falls below Moolah's minimum loan (with a 2-unit margin for share rounding).
- **Invisible until used.** `vaultAddress(marketId, borrower, owner, seal)` gives the address before deployment, so the owner can sign the agent's policy first. The secret `seal` goes into the CREATE2 salt, so nothing links the address to the loan until `createAndDefend` deploys the vault and repays in the same transaction, emitting the seal in `VaultCreated`. With no funds there, that transaction reverts and deploys nothing. A third party with the seal can only deploy the same vault.
- **Refuses markets it cannot serve:** unknown markets and markets with a broker, where only the broker may repay.

## Loans on Venus

[`VenusAdapter`](src/VenusAdapter.sol) lets the same vaults stand behind a loan on Venus. It answers the questions that a vault asks Lista (`idToMarketParams`, `position`, `market`, `minLoan`) with what Venus's Core Pool says, and `repay` takes the money from whoever calls and repays with `repayBorrowBehalf`. It has no owner and no storage that changes, it is left with no balance and no allowance, and what Venus doesn't take goes back to the caller in the same call. Its market is USDC or USDT against BNB, BTCB or ETH, or against the whole account.

A second `ShieldVaultFactory`, made with the adapter where the first has Lista, deploys those vaults. Both are deployed through [the deterministic deployer](https://github.com/Arachnid/deterministic-deployment-proxy), so their addresses are known beforehand: `0x1a312C86a6B325FB0951934B3fEcD3a20221CC7a` and `0x9Ef929eb6e644D0771271987884d89c3a7e0553D`.

## Tests

The tests deploy **Lista's real Moolah code** (MIT, pinned at commit `a43f8e6`) behind its ERC1967 proxy, with mocks only for the tokens, the interest rate model and the stock oracle (which, like Lista's, reverts `peek` for a closed stock).

```bash
npm ci
npm run moolah   # fetches Moolah at the pinned commit into vendor/
npm test         # compiles with solc 0.8.34 (via-IR, 20 runs, as Lista) and runs the tests
```

14 tests, including the invisible vault (address recomputed off-chain with CREATE2, nothing deployed by a rescue without funds, deploy and repay in one transaction), 200 random repayment amounts against a loan with accrued interest (the remaining debt never falls below the minimum loan), a defense while the stock is closed and liquidations are frozen, and the counterfactual: without Shield, the reopened position is liquidated and the borrower pays a 12.68% incentive.

A fifteenth test, [`azar.test.cjs`](test/azar.test.cjs), lets borrowers, lenders, liquidators, strangers and owners act in any order, 1,500 steps each time, and checks after each one that the vaults keep their promises. What it checks, what Slither finds and what is still missing: [docs/SECURITY.md](../docs/SECURITY.md).

| Case | Gas |
| --- | --- |
| `defend`, partial repayment | 131,265 |
| `defend`, whole debt | 116,864 |

Compiled with these settings, Moolah is 24,700 bytes, 124 over the EIP-170 limit; Lista deploys its own build. The test network allows it; ShieldVault (4,214 bytes) and the factory (6,322) are well under.
