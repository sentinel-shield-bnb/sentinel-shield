# The problem: stock loans that never sleep, on a market that does

## 1. The regular US session is a fifth of the week, and bStocks never stop

Binance's bStocks are tokenized US shares on BNB Chain, backed one to one. They trade and get repriced around the clock. The stock exchange they track does not:

- Regular US trading hours add up to about **32.5 hours a week, 19.3 % of it**. By Binance's count, those hours carry about 87 % of US equity volume [1].
- Since Sunday 6 December 2026, Nasdaq and NYSE Arca also trade overnight, **23 hours a day from Sunday 9 p.m. to Friday 8 p.m. New York time** [7][8]. Weeknights now have a thin market instead of none; **weekends still have nothing: 49 hours from Friday's 8 p.m. to Sunday's 9 p.m.**, and 73 over a Friday holiday such as New Year's Day 2027.
- bStocks activity happens mostly outside the regular session. **62 % of bStocks activity in July 2026 took place while US markets were closed** [1], and in the seven days to 28 July, **92 % of on-chain bStocks volume** did [2].
- **Collateral is repriced off-hours too.** Since 24 October 2026, Binance prices bStocks collateral 24/7, passing off-hours prices through EWMA smoothing and a movement cap [3].

## 2. Lista lends against them 24/7

Lista Lending added bStocks as collateral on 18 June 2026, pitching borrowing "around the clock". Borrowing utilization grew from **5.5 % to 46.2 % in under three months**, and the bStocks collateral base reached **$9.64 million**, with five more bStocks added by 10 November [4].

Lista's oracle has a market switch per stock. When a stock is switched off, borrowing, withdrawing collateral and liquidating revert, and repaying still works. **In practice Lista keeps bStocks open all the time.** Shield's watcher has recorded the switch every minute since 18 December 2026 (01:06 New York time), and it had not closed once by Saturday 19 December, not even after Friday's close. The oracle kept repricing:
- Lista priced NVDAB at **140.19** at Friday's 16:00 close (18 December, New York time);
- with Wall Street shut, it had moved as much as **1.39 %** above that by 03:02 on Saturday, and CRCLB **3.33 %**. `shield report` lists every stock and every off-hours stretch.

So **a bStocks loan on Lista can be liquidated at any minute of the week**, including the weekend's 49 hours when nothing trades in New York, the nights when only thin extended sessions do, and whenever the borrower is asleep.

That is why Shield's off-hours mode follows NYSE's own calendar rather than Lista's switch: the stricter rules apply outside the regular session, on nights (now thinly traded), weekends and holidays, and the watcher records each off-hours window, how far the price fell below the close and where it stood at the next open (`shield report`, and the [live data](https://shield.h10xindex.xyz/data.html#offhours) page).

## 3. Off-hours prices gap

- A study published on 18 November 2026 found that NVDAB tracked Nvidia closely, but **tokenized Nvidia markets still had weekend price gaps, and some lending price feeds lagged** [5].
- The textbook case: Nvidia closed at **$142.62** on Friday, 24 January 2025. DeepSeek's R1 model took over the weekend's news, and on Monday Nvidia **fell about 17 %** [6].

What that does to a loan, with the parameters of the NVDAB/USDC market Shield uses (read on-chain with `shield position`: LLTV 75 %, liquidation incentive 8.11 %):

| Loan before the move | After a 13.3 % drop | After a 17 % drop |
| --- | --- | --- |
| LTV 65 %, 10 points of margin | LTV 75 %: liquidatable | LTV 78.3 %: liquidated, and the borrower pays an 8.11 % incentive on the liquidated amount |

Lista has named the same problem. Its proposal LIP 024 makes holding LISTA a way to qualify for "delayed liquidation", so borrowers have more time to react [9]. Time helps someone who is awake.

## 4. Why the defense has to be private

The obvious fix is a backstop: money set aside to repay the loan before it crosses its limit. **A visible backstop helps the attacker:**

- **It shows who is defended.** A liquidator scanning loans near their limit skips the defended ones and spends its capital on the others.
- **It shows how much ammunition there is.** With the reserve's size public, anyone can work out how far the price has to move to overwhelm it. Off-hours markets are thin, so moving them is cheaper.
- **It shows when the defense fires.** Public rules let an attacker time a push to land just beyond them.

That is why Shield hides all three until the moment it acts:
- the **reserve** sits in a NEAR Intents confidential balance;
- the **vault** that receives the money is invisible until the rescue;
- the **rules** are sealed inside its address.

After the rescue, everything becomes provable. See [THREAT_MODEL.md](THREAT_MODEL.md) for exactly what stays private, from whom, and what does not.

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

- **Long-term holders who borrow against their stock** instead of selling it. Lista itself promotes supplying NVDAB and borrowing a stablecoin against it [5].
- **Funds and treasuries holding tokenized equities.** They need to borrow without broadcasting their defense capacity.
- **Lending protocols and curators listing bStocks.** Protected borrowers mean fewer forced liquidations on thin off-hours markets and less bad-debt risk.

## Sources

1. Finance Magnates, "The Weekend Is the Biggest Unpriced Gap in Traditional Markets" (citing Binance's figures): https://financemagnates.com/thought-leadership/the-weekend-is-the-biggest-unpriced-gap-in-traditional-markets
2. Finance Magnates, "The Convergence Trade Nobody Planned: On-Chain Fridays to NYSE Mondays": https://www.financemagnates.com/thought-leadership/the-convergence-trade-nobody-planned-on-chain-fridays-to-nyse-mondays/
3. CryptoSlate, "Binance will reprice stock-token collateral even when Wall Street is closed": https://cryptoslate.com/binance-will-reprice-stock-token-collateral-even-when-wall-street-is-closed/
4. Crypto Briefing, "Lista sees growth in borrowing against tokenized equities as market stalls": https://cryptobriefing.com/lista-borrowing-tokenized-equities-bstocks-growth/
5. CoinMarketCap AI, "Latest NVIDIA Tokenized bStocks (NVDAB) News Update", 19 November 2026: https://coinmarketcap.com/cmc-ai/nvidia-tokenized-bstocks/latest-updates/
6. TechFlow, "US Stock Markets Are Closed, On-Chain Lending Never Stops: How to Hedge Against the Weekend Liquidation Risk of Stock Tokens?", 2 December 2026: https://www.techflowpost.com/en-US/article/35881/good-tailpricer (Friday close). Nvidia's 17 % drop on Monday 27 January 2025 was widely reported.
7. NYSE, "Holidays & Trading Hours" (core session 9:30 a.m. to 4 p.m. ET; NYSE Arca overnight session 9 p.m. to 4 a.m., Sunday night through Thursday night): https://www.nyse.com/trade/hours-calendars
8. Fast Company, "Nasdaq, NYSE Arca will start trading stocks 23 hours a day this Sunday", 5 December 2026: https://www.fastcompany.com/91653336/

9. Lista DAO, "LIP 024 - Proposal for LISTA Tokenomics 2.0": https://gl.app/dao/listavote.eth/proposals/0x1a15347f6b452049212bdf51ff1a46c0a7edf7ca8efe1004b32c15c2965f0f3b

Shield's own observations come from its watcher on BNB Smart Chain mainnet: the live data is at https://shield.h10xindex.xyz, and `shield report` prints the recorded history.
