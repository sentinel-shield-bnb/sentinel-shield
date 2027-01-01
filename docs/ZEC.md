# ZEC behind a loan

Shield defends a loan on BNB Chain with money that nobody can see. This page is about ZEC in that role: how it gets there from a shielded balance, how it can [stay in ZEC until the loan needs it](#collateral-nobody-can-see), and how it [goes back](#the-way-back) to a shielded address. The page a user sees is https://shield.h10xindex.xyz/zec.html.

## Why ZEC

A private reserve is only as private as the deposit that filled it. A deposit from BNB Chain, or from Base, comes from an address, and that address has a history: whoever looks can walk back from the reserve to its owner. Our own first deposit did exactly that (it came from the borrower's wallet, see [THREAT_MODEL.md, R1](THREAT_MODEL.md#7-residual-risks)).

A shielded Zcash balance has no address to walk back to. So ZEC gives a borrower on BNB Chain something BNB Chain can't: money with no sender, that only shows up when it repays the loan.

And whoever holds ZEC wants to go on holding it. A reserve in dollars asks them to sell first, for a rescue that may never come. Here they don't.

## The flow

```mermaid
flowchart LR
  Z["Shielded ZEC<br/>(Zodl, NoirWallet)"] -- "zcash: QR code,<br/>address or button" --> D["One-time address<br/>on Zcash"]
  D --> N["NEAR Intents<br/>ZEC becomes USDC"]
  N --> R["Confidential balance<br/>the reserve"]
  R -- "when liquidation gets close" --> V["Invisible vault<br/>on BNB Chain"]
  V -- "repays the debt" --> L["The loan on<br/>Lista Lending"]
```

1. `shield-agente deposit --from zec` asks NEAR Intents' Agent API for a deposit address: ZEC in, BNB Chain USDC out, credited to the agent's confidential balance. It prints the address, the minimum, the deadline and a link to the top-up's page.
2. The page shows the address as a QR code ([ZIP 321](https://zips.z.cash/zip-0321): `zcash:t1…?amount=0.025`), with buttons to copy the address and the amount. With NoirWallet in the browser, a button pays straight from the shielded balance.
3. The page follows the money: the ZEC arrives, NEAR Intents turns it into USDC, the reserve has it.
4. From there it is Shield's usual defense: when the loan needs it, the agent pays the loan's invisible vault, and one transaction deploys it and repays the debt on Lista. See [ARCHITECTURE.md](ARCHITECTURE.md).

NEAR keeps a receipt of the top-up in its public log. The owner can show one on the public page with `deposit show <op>`, and any visitor's browser checks it with NEAR's own code.

| Step | Anyone can see | What stays private |
| --- | --- | --- |
| ZEC to the one-time address | How much that address receives on Zcash, and when | Who sent it: it leaves a shielded balance |
| NEAR Intents turns it into USDC | That the address was a NEAR Intents deposit, and the number of the account it credits | Whose account that is, and what the money is for |
| It waits in the confidential balance | Nothing | How much there is, and which loan it defends |
| Shield repays the loan | USDC reaches an address with no history on BNB Chain, and one transaction repays the debt | That it was ever ZEC, and how much is left |

## Collateral nobody can see

On Lista, what backs a loan is there for everyone: how many shares, and the price at which somebody can take them. Since v0.21 there can be a second collateral behind the same loan, and nobody can tell that it exists. It is ZEC, in a NEAR Intents confidential balance. It stays ZEC, and its owner's, until the loan needs dollars.

```bash
shield-agente zec on                      # one Face ID: the rules let the agent change ZEC and dollars into each other
shield-agente deposit --from zec --keep   # the ZEC arrives, and stays
```

**One rule.** If the dollars at hand reach, the rescue is paid with them and leaves at once; then, in no hurry, the agent sells the ZEC that the next one would take. If they don't reach, it sells ZEC on the spot for that whole rescue. Not for the part that was missing: the sale is published with the rescue, and the missing part would tell how many dollars there were.

**What it sells, and at what price.** What a rescue takes and no more, as an exact amount of ZEC with a floor: under NEAR's own quote the swap doesn't happen. Every sale is compared first with NEAR's price for ZEC. In a rescue it can go up to 15 % under it, because losing the shares costs more; any other sale waits for a better moment at 4 %.

**What it is worth to Shield: half.** ZEC can fall when the shares do. Between 5 October and 15 December 2026 NVIDIA lost 51 % and ZEC 54 %, and in ZEC's worst month since July it lost 48 % (Kraken's daily prices). So the panel, the alerts and the plan count each ZEC at half its price.

**Proof.** The decision behind a payment names the sale that paid for it, and the payment carries that decision's hash. So the visitor's browser goes from one to the other: NEAR's receipt of the payment, the decision, and NEAR's receipt of the sale, with the ZEC that left and the dollars that came in.

| | Anyone can see | What stays private |
| --- | --- | --- |
| Before a rescue | Nothing | That there is any ZEC, and how much |
| In a rescue paid with dollars | What any rescue shows | That ZEC was sold afterwards for the next one |
| In a rescue paid with ZEC | That it was, how much was sold and what it gave | How much is left |

**Why not gold, or the shares themselves?** We looked. NEAR Intents lists tokenized gold and stocks too, but no sale of 2 or 20 dollars of stocks had a price on a Sunday (27 December 2026), and shares fall with the loan they would defend. Of what can be sold at any hour in small amounts, only ZEC arrives without a sender.

## The way back

A reserve that can only leave towards BNB Chain would end in an address with a history, which is what the way in avoided. So the owner can take it out as ZEC, to a shielded address:

```bash
shield-agente cash-out --to u1… --amount 5        # or --amount all; --dry-run moves nothing
```

1. **What would arrive is said first,** at 1Click's public price. The address and the amount are refused there and then if NEAR Intents wouldn't pay them.
2. **One signature opens the way out.** The agent's rules only let it pay sealed vaults, so by itself it can't send the owner's money anywhere else. The owner's passkey adds one address and just enough budget, and the phone refuses to sign for an address that wasn't typed on it.
3. **The change happens inside.** NEAR Intents turns the USDC into ZEC in the confidential balance, where nobody sees it. Before that, NEAR's own trial runs of the change and of the payment have to agree. If less would arrive than the owner was shown, the order asks again before anything moves.
4. **The ZEC leaves for the shielded address.** Nothing happens on BNB Chain.
5. **Another signature closes it,** and the rules are again what they were. It comes some minutes after the first one, because NEAR leaves a wait between two changes of rules: ten by its documents, five when we did it. The order waits, and an alert calls the owner back.

Each step is written down before the next one. An order that was cut goes on where it stopped and pays nothing twice, and `cash-out --close` closes a way out that stayed open. If its ZEC is still inside, it turns it back into USDC first. A transparent address (`t1…`) works too, with a warning: everyone sees what it holds. So does a wallet on BNB Chain (`0x…`), which ties the reserve to that wallet.

The agent reads the address itself before anyone signs: its checksum, its network and whether it has a shielded part ([`zcash.mjs`](../agente/src/zcash.mjs), held to Zcash's own test vectors).

| Step | Anyone can see | What stays private |
| --- | --- | --- |
| USDC becomes ZEC inside the confidential balance | Nothing | How much, and that it was a loan's reserve |
| The ZEC arrives | NEAR Intents' bridge publishes the address it pays, how much and when | Whose address it is, if it had never been used, and where the money goes from there |

Use a new address for it, and not the day after a rescue.

## A loan that doesn't say whose it is

Since v0.23 the same road is open to others. Whoever makes a wallet in [the app](https://shield.h10xindex.xyz/app) can make [an agent of their own](NEAR.md#an-agent-for-each-person), and fill it from a shielded balance: «ZEC» gives a one-time address and its QR code. The ZEC lands as USDC in a confidential balance, part of it goes on to the wallet that borrows, at another moment and in a round amount, and the rest stays behind the loan. On the way out, the address can be a shielded one again. In the app for phones each loan has [an address of its own](NEAR.md#a-loan-with-no-name), and the dollars that it lends go back to the confidential balance: from there they can leave as shielded ZEC.

So shielded ZEC goes in at one end, a loan against Tesla stands on BNB Chain in the middle, and shielded ZEC comes out at the other. Zcash hides who sent it, NEAR Intents hides where it went, and BNB Chain shows a loan of nobody's.

## Try it

**Without setting anything up.** Open https://shield.h10xindex.xyz/zec.html.

**With your own agent.** You need a Linux server, an [Agent API key](https://docs.near-intents.org/integration/agent-api/overview) and a phone or computer with a passkey.

```bash
bash deploy/instalar.sh                                                # watcher, agent and defense service
sudo -u shield /srv/shield/bin/shield-agente owner                     # your passkey (Face ID), on the signing page
sudo -u shield /srv/shield/bin/shield-agente create --destination <your BNB Chain address> --budget 50 --max 100
sudo -u shield /srv/shield/bin/shield-agente deposit --from zec        # the address, and the link to its page
sudo -u shield /srv/shield/bin/shield-agente balance                   # once it says the reserve has it
sudo -u shield /srv/shield/bin/shield-agente receipt <op_…>            # NEAR's receipt, checked against its log
```

The page needs the site too (`deploy/instalar_web.sh`). Without it the command still prints the address, and `status <op_…>` follows it.

**Only the code.** `cd agente && npm ci && npm test` (Node 24) runs the whole way against a stand-in for the Agent API and a small copy of NEAR's log: [`depositos.test.mjs`](../agente/test/depositos.test.mjs).

## Where the code is

| Piece | Code |
| --- | --- |
| Asking for the address and following the money | [`agente/src/agente.mjs`](../agente/src/agente.mjs): `deposito`; [`agente/src/depositos.mjs`](../agente/src/depositos.mjs); [`agente/src/defensa.mjs`](../agente/src/defensa.mjs): `revisarDepositos` |
| The page: QR code, amount, NoirWallet, each step | [`web/zec.html`](../web/zec.html), [`web/zec.js`](../web/zec.js) |
| NEAR's receipt, checked in the browser | [`agente/src/recibo.mjs`](../agente/src/recibo.mjs), bundled with NEAR's SDK into `web/near.js` |
| The way back: the change, the payment, the two signatures | [`agente/src/retirada.mjs`](../agente/src/retirada.mjs), [`agente/src/zcash.mjs`](../agente/src/zcash.mjs); [`retirada.test.mjs`](../agente/test/retirada.test.mjs) |
| The collateral in ZEC: when to sell, how much, at what price, and a sale whose answer got lost | [`agente/src/garantia.mjs`](../agente/src/garantia.mjs); [`garantia.test.mjs`](../agente/test/garantia.test.mjs) |
| From the reserve to the loan | [`agente/src/defensa.mjs`](../agente/src/defensa.mjs): `rescate`; [`contracts/src/ShieldVault.sol`](../contracts/src/ShieldVault.sol) |

**NoirWallet.** The page talks to the extension directly (`window.noirwallet.zcash`), with the two requests its own [wallet adapter](https://github.com/NoirWallet/zcash-wallet-adapter) makes: `zcash_requestAccounts`, then `zcash_sendTransaction` with `fundingSource: "shielded"`. We don't bundle the adapter because it has no licence yet; the day it has one, it can take the place of those thirty lines.

**A link nobody can forge.** A payment link that carries its own address is a gift to a phisher: same site, another address. Shield's link carries only a random number. The page reads the address from a file that the server writes under that number, after getting it from NEAR Intents, so a made-up link opens nothing. The number travels after the `#`, which a browser never sends to any server.

## State

- **The first rescue paid with ZEC, on mainnet on 27 December 2026.** That Sunday our demo loan needed 9.07 USDC and the dollars in the reserve didn't reach. The agent sold 0.0121102 ZEC inside the confidential balance, for 9.77 USDC, and paid the loan's sealed vault: [the rescue](https://bscscan.com/tx/0xd35ed51fd4518cc62cfd1af804e181749a6ecf16f89663a1123a94dba1e08fd7), 118 seconds after the pass that saw it. The debt went from 39.17 to 30.10 USDC, and no share was sold. ZEC from Zodl's shielded balance had topped it up an hour and a half before. [Your browser checks](https://shield.h10xindex.xyz/verificar.html#vault=0x04fD3D69eec28F03949daaafC1aa0d9B248a330C) the payment, the decision behind it and the sale.
- **What went wrong first.** The rescue had begun by needing a few cents more than the owner's signed limit for one payment, and NEAR Intents refused it three times. The owner paid back one dollar and the next try went through. Since v0.23 a rescue like that goes in two payments. [When, and the transactions](EVIDENCE.md).
- **Used on mainnet on 23 December 2026.** 0.025 ZEC, paid from Zodl's shielded balance, became 17.73 USDC in our demo loan's reserve three minutes later. The [Zcash transaction](https://mainnet.zcashexplorer.app/transactions/d33b9b93dec0a3f5ef8a2a85e2922547533bf4ecf3c0ebd767da05341922de32) shows an amount reaching a one-time address, and no sender. NEAR's receipt is on the [ZEC page](https://shield.h10xindex.xyz/zec.html), where your browser checks it.
- **Again on 24 December 2026, with NoirWallet, and all the way to a rescue.** 0.0015 ZEC left its shielded balance at 08:55:32 UTC and was 1.0885 USDC in the reserve 2 minutes 50 seconds later. The [Zcash transaction](https://mainnet.zcashexplorer.app/transactions/452eb1977083ad1d60703f654bf4d4268b0bd09b049e2a40dc658cdc5cdbc875) has no transparent input: 0.001536 ZEC leaves the shielded pool, 0.0015 of it for the one-time address and the rest for the fee. Three hours later that reserve paid [a rescue of our loan](https://bscscan.com/tx/0xb7949de7e60b0eac6eb872c4e12a706e9589684aa49a8471881aa7754b6e7634) on BNB Chain, on its own and from inside the enclave.
- That payment was sent from NoirWallet's own *Shielded Send*, to the address our page had given. The page's button had connected with the extension and asked it for the payment, with the right address, amount and shielded source, but the extension stopped at a *Retry* with no message while its node caught up with the network. The page now says what to do then.
- Built and tested in v0.15.0: the command, the page, the receipts.
- **The way back, on mainnet on 26 December 2026.** 2 USDC of the reserve became 0.00251196 ZEC inside the confidential balance, and 0.00194196 ZEC reached our own shielded address in Zodl at 05:11 UTC: [the transaction](https://mainnet.zcashexplorer.app/transactions/f81731356841c87e52e778b315a3ecffd070ef3c27d9429ffa9803ac10ef9b23). The owner signed at 05:09 to open the way out and at 05:16 to close it, and an alert on the locked phone said when. The payment cost 0.00057 ZEC, some 45 cents of a dollar. That is a lot for 2 USDC and about the same for 200, so it pays to take out more at once.
- The first try had failed the day before. We asked NEAR for a trial run before the owner's signature, and NEAR only gives one once the rules allow it; nothing moved. v0.18.2 does it in the order NEAR takes. That day 1Click's public price had said 0.00218 ZEC would arrive, and since v0.18.3 the order stops and asks when NEAR's own figure is that much lower.

## Limits

- ZEC and the shares can fall together, and this autumn they did. That is why half of its price is what counts, and why it is worth keeping some dollars too: they pay at once.
- A sale takes its time and has a cost. On 27 December 2026 1Click estimated 12 seconds, and the price was some 1.5 % under the market's, the same for 2 dollars as for 200. A rescue waits for its sale. After five minutes without an end, it pays with the dollars there are.
- The rules that NEAR enforces limit what the agent spends, not what it buys or at what price. So a thief with the agent's key could change the money badly, up to the day's budget. They still couldn't take any of it out: [R23](THREAT_MODEL.md#7-residual-risks).
- The ZEC leaves the shielded pool to reach the one-time address, so its amount and time are public on Zcash. NEAR Intents gives transparent addresses for ZEC.
- ZEC sent from a transparent address brings that address's history with it. Shield it first, and let it rest: ZEC that enters the shielded pool and leaves it minutes later, in a similar amount, can be paired by the clock. Ours, made to be recorded, waited minutes or hours. A real one should wait days.
- A top-up and a rescue close in time and size can be matched. Fill the reserve early, with more than one rescue takes. `prefund` moves the payment to the vault away from the rescue, too.
- NEAR Intents' operators can read the deposit and the reserve: Confidential Intents controls access, it isn't cryptography.
- Between the ZEC and the USDC there is a swap, with its fee and the price of that moment.
