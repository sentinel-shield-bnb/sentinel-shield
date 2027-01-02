# Eight questions you may have

They are the ones we would ask if somebody showed us Shield. Where the answer doesn't flatter us, it is here all the same.

1. [Doesn't this exist already?](#1-doesnt-this-exist-already)
2. [Why not pay the loan down now, with that money?](#2-why-not-pay-the-loan-down-now-with-that-money)
3. [Who gains if the reserve is seen?](#3-who-gains-if-the-reserve-is-seen)
4. [Can somebody really push NVIDIA's price?](#4-can-somebody-really-push-nvidias-price)
5. [Has it saved a loan from a real fall?](#5-has-it-saved-a-loan-from-a-real-fall)
6. [What if NEAR Intents stops?](#6-what-if-near-intents-stops)
7. [What could you do with my money?](#7-what-could-you-do-with-my-money)
8. [Can anyone buy these shares?](#8-can-anyone-buy-these-shares)

## 1. Doesn't this exist already?

In part, and it works. [DeFi Saver](https://defisaver.com/features/automation) repays loans by itself. Between 25 January and 9 February 2026 it made 382 repayments, behind $446 million of collateral, and none of the loans that it was minding got liquidated [1]. Those are its own figures, in a report that it paid for. What they show is that people who borrow do want somebody to pay in time.

| | DeFi Saver's automation | Shield |
| --- | --- | --- |
| Where | Ethereum and five more networks [2]. Not BNB Chain | Lista Lending, on BNB Chain, against tokenized stocks |
| What it pays with | A part of what is behind the loan, which it sells [1] | Money that waits outside. No share is sold |
| What the others can read before it pays | Each loan's trigger: its contract announces it on the chain when it is set up [3] | Nothing. Not the line, nor the money, nor that there is a Shield |
| Afterwards | The transaction | The transaction, and the proof that the rule was there before it |

Two projects on BNB Chain come closer:

- **[Ballast](https://github.com/RaYYeR220/ballast)**, of October 2026, also looks after loans against tokenized stocks on Lista and on Venus. It pays them down before New York closes, and borrows again after it opens. Its cushion is in the open: anyone can read how much there is.
- **[Nightkeel](https://github.com/KamyarTaher/nightkeel)**, another entry of this hackathon, pays a loan on Venus from a confidential balance on NEAR Intents too. It did it for the first time on 31 December 2026, with a loan of its author's. Its payments go to one address, always the same one for each loan, and whoever wants it runs it on a machine of their own.

Shield [paid a loan from a confidential balance](EVIDENCE.md#on-mainnet) for the first time on 19 December 2026. What it adds is [an address that is used once](NEAR.md#collateral-nobody-can-see) for each payment, so that nobody can tell beforehand that a loan is defended; [an agent for each person](NEAR.md#an-agent-for-each-person), in an enclave that proves what it runs; and an app to do all of it from a phone.

## 2. Why not pay the loan down now, with that money?

You could, and a smaller loan is safer. This is what it would cost you:

- **You would spend it today,** for a fall that may never come. If it is ZEC, or anything else that you would rather keep, you would have to sell it.
- **Waiting costs next to nothing.** On 26 December 2026 our loan cost 0.41 % a year.
- **It is still yours.** You can take it out on any day, and it only leaves if the loan needs it.
- **One reserve stands behind several loans.** They seldom fall all at once.

Where a loan is expensive, paying early is worth more, and Shield is worth less. [The numbers](BUSINESS.md#why-not-pay-the-loan-down-now).

## 3. Who gains if the reserve is seen?

Whoever wants your shares at a discount. The loan is public, so a reserve in the open says all the rest: how much you have, how far you can hold and when it runs out. The loans without one are the ones to wait for, and for the others there is a price to reach.

It also tells everybody else how much money you keep, for ever, next to the address that borrowed. In the app nobody can tell [whose the loan is](NEAR.md#a-loan-with-no-name) either, or which others are yours. How much it is and where it breaks can't be hidden: on Lista that is public.

And hidden, it does something for those who have none: any loan on Lista might have one.

## 4. Can somebody really push NVIDIA's price?

Not with one wallet, on Lista. It takes that price from two feeds, one of them Chainlink's, and they can't be more than 2 % apart. We read it from its contracts on 28 December 2026 [4]. The $36.4 million of loans that somebody [brought down in August](PROBLEM.md#2-and-a-price-can-be-pushed) were on another market, whose price was an average of the last 15 minutes.

What happens on Lista is simpler. The price falls while you are asleep: of its 224 liquidations against stocks between June and December, [six in ten came outside New York's regular hours](PROBLEM.md#4-with-stocks-at-any-hour).

## 5. Has it saved a loan from a real fall?

Once, on Saturday 2 January 2027. Nobody had borrowed more, and nobody pressed anything. NVIDIA's token had lost 2.8 % since noon of the day before, our loan crossed its line, and a minute later Shield had paid back 2.07 USDC and told its owner's phone. [The transactions](EVIDENCE.md#on-mainnet), and [the proof](https://shield.h10xindex.xyz/verificar.html#vault=0x0C688632129A7a1640F4A358446F111DCf5dF7DF).

It wasn't about to be liquidated: it owed 53 % of what its shares are worth, and Lista lets them be taken at 75 %. Shield doesn't wait for that. Outside New York's regular hours it counts on a further fall, and pays before it comes.

All the others were set off on purpose: we borrowed more, somebody pressed the button, or a visitor took a loan of our money too far. In every one of them the payments, the vaults and the debts are real.

What it would have done in the falls that there have been is [the study](PROBLEM.md#5-it-has-happened-182-times): with a fifth of the debt put aside, 124 of 139 loans would still have been open a week later.

## 6. What if NEAR Intents stops?

It has. On 1 October 2026, after a theft of $3.8 million, it closed for a while, and its team said that eleven networks, BNB Chain among them, would have no deposits and no withdrawals for some twelve hours more [5]. All of the money was given back [6].

While that lasts nothing leaves the reserve, and Shield tries again every minute. Two things help:

- **There is time.** Of the falls on Lista that we could time, the fastest took [17 hours](PROBLEM.md#5-it-has-happened-182-times) from our loan's line to the limit.
- **The money can be there beforehand.** [`prefund`](ARCHITECTURE.md#invisible-vaults) leaves some in the sealed vault, hours or days before. A rescue with it needs no payment, and so no NEAR Intents.

## 7. What could you do with my money?

- **Switch the machine off.** Your loan would have no guard until it was on again. Your money would stay where it is.
- **Not take it.** Your agent may pay your own wallet, your loans' addresses and their vaults, and nobody else. What you sign for later it can send or not: it can't change it. Your passkey signed that, and it is NEAR Intents that holds the agent to it, not us. [Try to break it](https://shield.h10xindex.xyz/near.html).
- **Look, if we changed the code.** Our server's key can allow another version of [the enclave](ENCLAVE.md#what-it-doesnt-prove), with a transaction that everyone can see. It couldn't pay anybody else either, but it could read what you have. Your browser checks which code is running each time it opens your agent.

NEAR Intents' own operators can read a reserve. Confidential Intents decides who gets access, and it isn't cryptography.

## 8. Can anyone buy these shares?

No. Their issuer doesn't offer them in some countries, among them the United States, the European Union, the United Kingdom, Australia and Japan, and it can freeze them. [Its terms](https://www.binance.com/en/learn/bstocks) say so, and the app does too before you buy with your own money.

With ours, our contract buys them and keeps them, for half an hour at the most. The visitor decides what it does, and never holds one.

## Sources

1. The Block Research, "The Liquidation Buffer: How DeFi Saver Helps Users Avoid Liquidation", 1 October 2026, commissioned by DeFi Saver: https://www.theblock.co/research/defi-protocols/the-liquidation-buffer-how-defi-saver-helps-users-avoid-liquidation-416903
2. DeFi Saver, "Lending and Borrowing" (its networks) and "Compatibility" (which automation there is for each protocol): https://defisaver.com/features/lending-and-borrowing and https://help.defisaver.com/automations/compatibility
3. DeFi Saver's contracts, `SubStorage.sol`: the event `Subscribe` carries the whole subscription, trigger included: https://github.com/defisaver/defisaver-v3-contracts/blob/25b9372/contracts/core/strategy/SubStorage.sol
4. On BNB Chain: `getTokenConfig` of Lista's price oracle [`0xf3af…c750`](https://bscscan.com/address/0xf3afD82A4071f272F403dC176916141f44E6c750) for [NVDAB](https://bscscan.com/address/0x02Fca66C1D1aFB4E2A7884261eB00F63598a7436), and `validateConfigs` of its validator [`0x9ddd…5ff2`](https://bscscan.com/address/0x9ddd9bc74d1abab667097581fae6ee8dd3be5ff2): from 0.98 to 1.02
5. The Block, "NEAR Intents halts services after $3.8 million exploit, promises full compensation", 1 October 2026: https://www.theblock.co/news/ecosystems/2026-10-01-near-intents-halts-services-after-3-8-million-exploit-417404
6. Cointelegraph, "NEAR Intents recovers entire stolen $3.8M after ultimatum to exploiter", 3 October 2026: https://cointelegraph.com/news/near-intents-recovers-entire-stolen-38m-after-ultimatum-to-exploiter
