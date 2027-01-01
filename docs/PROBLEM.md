# The problem: everyone can see your loan, and the price that breaks it

## 1. A loan on a public chain shows where it breaks

On [Lista Lending](https://lista.org), as on every lending market of a public chain, each loan is there for anyone to read: who borrowed, how much they owe, what they left behind it, and the limit of its market. That is enough to work out **the exact price at which it can be liquidated**:

> price = debt / (shares × limit)

[Our website does it](https://shield.h10xindex.xyz/app.html) for any address on Lista, in the visitor's own browser, and so can any bot. When the price gets there, a liquidator repays the debt and takes shares worth more than what they paid: 8.11 % more in the NVDAB/USDC market, where our own loan is.

## 2. And a price can be pushed

- **25 August 2026, on Morpho.** One wallet bought enough of a token to push the price of another down about 3 %. The loans against it had less than 3 % of room, and **$36.4 million of them were liquidated** [1]. The wallet had put in some $320,000 [2], and made at least $360,000 [2][3]. Lista's lending contract is based on [Morpho's](https://github.com/lista-dao/moolah/blob/master/src/moolah/Moolah.sol).
- **12 June 2024, Curve's founder.** An analytics firm pointed out in public that a fall of some 10 % would start to liquidate his loans. They were liquidated the next day [4].
- **1 June 2025, Changpeng Zhao.** Binance's co-founder asked for exchanges where nobody sees your orders: if others can see the price at which you are liquidated, they can push the market to it [5].

Not everyone agrees. Hyperliquid's founder answers that a trader is safer when everybody knows that price than when only the exchange does [6]. We would add a third way: let everyone know the price, and make it useless.

What we don't claim: that anyone has done this on Lista. We looked for it and found no proof. The loans are small, and that may be one reason. Another is where its prices come from. In August the price was an average of the last 15 minutes [3]. Lista takes NVIDIA's from two feeds, one of them Chainlink's, and refuses them if they are more than 2 % apart ([read from its contracts](QUESTIONS.md#4-can-somebody-really-push-nvidias-price) on 28 December 2026). So pushing it takes much more than one wallet, and most of what happens there is simpler: [the price falls at night](#4-with-stocks-at-any-hour).

## 3. A visible defense helps the attacker

The obvious fix is a backstop: money set aside to repay the loan before it reaches its limit. On a public chain that money is one more thing to look at:

- **It shows who is defended.** A liquidator scanning loans near their limit skips the defended ones and spends its capital on the others.
- **It shows how much ammunition there is.** With the reserve's size public, anyone can work out how far the price has to move to overwhelm it.
- **It shows when the defense fires.** Public rules let an attacker time a push to land just beyond them.

Shield hides all three until the moment it acts:

- the **reserve** sits in a NEAR Intents confidential balance;
- the **vault** that receives the money is invisible until the rescue;
- the **rules** are sealed inside its address.

**So the price everyone sees isn't where the loan breaks.** If it gets close, Shield pays, the debt goes down and the price that breaks the loan moves away, by surprise and before anyone gets there. Whoever pushed it has spent the money, and can't tell how many times it will happen again. After each rescue everything about it becomes provable. [THREAT_MODEL.md](THREAT_MODEL.md) says exactly what stays private, from whom, and what does not.

Why not hide the loan itself? We looked for a market that hides what a borrower owes and lends real money, and in December 2026 we found none: the ones that encrypt the debt are on test networks, and confidential tokens are due on BNB Chain's mainnet in 2027 [7]. Shield protects the loan where the money already is.

## 4. With stocks, at any hour

Our loan is against NVIDIA shares, and a stock's token never stops trading:

- Binance's bStocks are tokenized US shares on BNB Chain, backed one to one. **62 % of their activity in July 2026 took place while US markets were closed** [8], and in the seven days to 28 July, **92 % of their on-chain volume** did [9]. Since 24 October 2026 Binance reprices them as collateral day and night too [10].
- Lista Lending added them as collateral on 18 June 2026. Borrowing utilization grew from **5.5 % to 46.2 % in under three months**, on a base of **$9.64 million** [11]. Its oracle has a switch per stock that stops liquidations when it is off. Shield's watcher reads it every minute, and [the data page](https://shield.h10xindex.xyz/data.html#switch) lists every time it has moved.
- Since 6 December 2026, Nasdaq and NYSE Arca trade overnight, **23 hours a day from Sunday 9 p.m. to Friday 8 p.m. New York time** [12][13]. A thin market at night, and none at the weekend.
- Prices move meanwhile. Tokenized Nvidia markets still had price gaps at weekends in November 2026, and some lending price feeds lagged [14]. The textbook case: Nvidia closed at **$142.62** on Friday, 24 January 2025, and on Monday it **fell about 17 %**, with DeepSeek's news [15].

What a fall does to a loan in the NVDAB/USDC market (read on-chain with `shield position`: limit 75 %, liquidation incentive 8.11 %):

| Loan before the move | After a 13.3 % drop | After a 17 % drop |
| --- | --- | --- |
| LTV 65 %, 10 points of margin | LTV 75 %: liquidatable | LTV 78.3 %: liquidated, and the borrower pays an 8.11 % incentive on the liquidated amount |

It isn't a problem of weekends, but it is one of nights. **Six in ten of Lista's liquidations came outside New York's regular hours.** By its calendar, as [the radar](https://shield.h10xindex.xyz/data.html#radar) counts them:

| When | Liquidations |
| --- | --- |
| During the regular session | 90 (40 %) |
| On an ordinary night, between one session and the next | 116 (52 %) |
| Over a weekend or a holiday, from the last close to the next open | 18 (8 %) |

That is why Shield watches every minute of the week, and plans for a further fall outside the regular session, by NYSE's own calendar.

## 5. It has happened 182 times

Lista opened its markets against stocks on 18 June 2026. By 10 December, liquidators had been there 224 times: **182 loans of 60 borrowers, against 67 stocks and funds**, $176,962 of debt repaid by others and $16,471 of penalties on top. That is what Shield's radar has read from the contract's events.

Would a reserve have helped? [`estudio/liquidaciones.mjs`](../estudio/liquidaciones.mjs) plays each of those loans again. It takes the price of its first liquidation, and what the same stock did during the following week on Hyperliquid, where it trades day and night. At the limit, a further fall of 10% is survived by paying back 10% of the debt, so the reserve a loan needed is the deepest fall of its week. There are round-the-clock prices for 139 of the 182:

| Reserve behind the loan | Still open a week later |
| --- | --- |
| 5% of the debt | 52 of 139 (37%) |
| 10% | 81 (58%) |
| 15% | 106 (76%) |
| **20%** | **124 (89%)** |
| 25% | 132 (95%) |
| 40% | 139 (100%) |

Half of them needed 7.9% or less. A borrower who owes $6,500, as in the [example](BUSINESS.md#the-value-in-numbers), would have needed $1,300 put aside.

And would Shield have been in time? Its line is 15 points of LTV under Lista's limit on our own loan. The price history shows when 87 of these loans crossed that line: **the fastest took 17 hours to get from there to the limit**, and half took more than twelve days. Shield takes about two minutes. The deepest fall of any of those stocks within two hours was 27.9%, on 5 November 2026: SOXLB, a fund that multiplies the semiconductor index by three. To get past Shield, a price has to fall some 20% in two minutes.

What the study leaves out: what each borrower did in between, a week of interest, and the 43 loans without round-the-clock prices. It takes each loan as if it had just reached the limit when it was first liquidated, which is when a liquidator gets there.

## 6. Who has this problem

- **Anyone who borrows on a public chain** and would rather keep what they left behind the loan. Today Shield reads Lista's markets against stocks.
- **Long-term holders who borrow against their stock** instead of selling it. Lista itself promotes supplying NVDAB and borrowing a stablecoin against it [14].
- **Funds and treasuries holding tokenized equities.** They need to borrow without broadcasting their defense capacity.
- **Lending protocols and curators.** Protected borrowers mean fewer forced liquidations and less bad-debt risk.

## Sources

1. CoinDesk, "A 3% token move just triggered $36 million in Ethereum DeFi liquidations", 25 August 2026: https://www.coindesk.com/tech/2026/08/25/a-3-token-move-just-triggered-usd36-million-in-ethereum-defi-liquidations
2. "Leverage and Liquidation Risk in Looped Lending: Lessons from PT-reUSD Incident", August 2026: https://gogol.substack.com/p/leverage-and-liquidation-risk-in
3. The Crypto Times, "Morpho's 15-Minute TWAP Oracle Exploited in $36.39M Liquidation Attack", 25 August 2026: https://www.cryptotimes.io/2026/08/25/morphos-15-minute-twap-oracle-exploited-in-36-4m-liquidation-attack/
4. The Block, on the loans of Curve's founder, June 2024: https://www.theblock.co/post/299864/curve-founder-loan-positions-liquidation-risk
5. DL News, "CZ says the time has come to hide some trades in dark pools", June 2025: https://www.dlnews.com/articles/defi/cz-says-the-time-has-come-to-hide-some-trades-in-dark-pools
6. AMBCrypto, on Jeff Yan's answer, June 2025: https://ambcrypto.com/hyperliquid-founder-fires-back-at-czs-dark-pools-proposal-details/
7. The Block, "Zama expands beyond Ethereum with confidential tokens on BNB Chain, targets 2027 mainnet launch", 15 December 2026: https://www.theblock.co/news/ecosystems/2026-12-15-zama-expands-beyond-ethereum-with-confidential-tokens-bnb-chain-targets-2027-mainnet-launch-455300
8. Finance Magnates, "The Weekend Is the Biggest Unpriced Gap in Traditional Markets" (citing Binance's figures): https://financemagnates.com/thought-leadership/the-weekend-is-the-biggest-unpriced-gap-in-traditional-markets
9. Finance Magnates, "The Convergence Trade Nobody Planned: On-Chain Fridays to NYSE Mondays": https://www.financemagnates.com/thought-leadership/the-convergence-trade-nobody-planned-on-chain-fridays-to-nyse-mondays/
10. CryptoSlate, "Binance will reprice stock-token collateral even when Wall Street is closed": https://cryptoslate.com/binance-will-reprice-stock-token-collateral-even-when-wall-street-is-closed/
11. Crypto Briefing, "Lista sees growth in borrowing against tokenized equities as market stalls": https://cryptobriefing.com/lista-borrowing-tokenized-equities-bstocks-growth/
12. NYSE, "Holidays & Trading Hours" (core session 9:30 a.m. to 4 p.m. ET; NYSE Arca overnight session 9 p.m. to 4 a.m., Sunday night through Thursday night): https://www.nyse.com/trade/hours-calendars
13. Fast Company, "Nasdaq, NYSE Arca will start trading stocks 23 hours a day this Sunday", 5 December 2026: https://www.fastcompany.com/91653336/
14. CoinMarketCap AI, "Latest NVIDIA Tokenized bStocks (NVDAB) News Update", 19 November 2026: https://coinmarketcap.com/cmc-ai/nvidia-tokenized-bstocks/latest-updates/
15. TechFlow, "US Stock Markets Are Closed, On-Chain Lending Never Stops: How to Hedge Against the Weekend Liquidation Risk of Stock Tokens?", 2 December 2026: https://www.techflowpost.com/en-US/article/35881/good-tailpricer (Friday close). Nvidia's 17 % drop on Monday 27 January 2025 was widely reported.

Shield's own observations come from its watcher on BNB Smart Chain mainnet: the live data is at https://shield.h10xindex.xyz, and `shield report` prints the recorded history.
