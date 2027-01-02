# Changelog

What changed in each version of Shield.

## 0.31.6 (2 Jan 2027)

- The app for Android has made its first wallet and its first agent on a real phone, with a fingerprint.
- Nothing in the app says «Face ID» on a phone that hasn't got it.
- The enclave goes on with 0.30.0: nothing in this version runs there.

## 0.31.5 (2 Jan 2027)

The app for Android, tried for the first time on a real phone. It closed.

- **The app no longer closes on Android when its wallet opens.** It gave Android's web view two settings of the iPhone, a word where its code takes a number and another where it takes a list. Now each phone has [its own](movil/src/nucleo/ventana.ts), and a test compares them with the types that the library's own code takes.
- Android's button goes back from the settings and from the words, and not in the page that is under them. On the locked screen, it leaves the app.
- The keyboard no longer covers what is being written on Android, the bar at the bottom is of the app's colour, and the app opens on black and not on white.
- This is version 1.0.1 of the app. The one for iPhone, 1.0.0, had none of this, and doesn't change.

## 0.31.4 (2 Jan 2027)

What a real visit from a phone taught us.

- **Whoever waits for a rescue sees the time that is left, and not the time that has gone by.** It starts at two minutes in the visit, and at two and a half with the button. Once NEAR Intents has paid, half a minute is left at the most. It stops at zero, and what it took is still said at the end.
- **The last check of the visit arrives by itself.** NEAR's receipt comes out some minutes after the rescue. The page said «5 of 5» and left one line with no tick for good. Now it says which one is missing, and checks it as soon as it is there.
- The fifth visit is in the documents: [what happened, with its transactions](docs/EVIDENCE.md#on-mainnet).
- The enclave goes on with 0.30.0: nothing in this version runs there.

## 0.31.3 (2 Jan 2027)

- The README says that we have used AI as help in this project, and for what.
- The enclave goes on with 0.30.0: nothing in this version runs there.

## 0.31.2 (2 Jan 2027)

The first rescue that a fall set off.

- **On Saturday 2 January, at 06:53 UTC, Shield paid by itself and for real.** Nobody had borrowed more and nobody had pressed anything: NVIDIA's token was falling, our loan crossed its sealed line, and a minute later 2.07 USDC of it were paid. [What happened, with its transactions](docs/EVIDENCE.md#on-mainnet). The documents and the website said that every rescue had been set off on purpose, and they don't any more: [question 5](docs/QUESTIONS.md#5-has-it-saved-a-loan-from-a-real-fall) says which one wasn't, and that the loan was still far from Lista's limit.
- The home page's two loans at the edge, one with Shield and one with nothing, are gone, with `deploy/gemelos.sh`. They were there for a test that we were going to set up on Monday 4 January. The price did it first, and nobody had prepared it.
- `node verify.mjs` goes through the two contracts of the loans on Venus too. Their source is verified on BscScan and Sourcify, and the README says so.
- The enclave goes on with 0.30.0: nothing in this version runs there.

## 0.31.1 (1 Jan 2027)

- The app is for iPhone and for Android, and the website says both wherever it offers it, a phone's own first. It showed each phone only its own. While one of them isn't out, its button says «soon».
- On a computer, the loan's paper no longer goes over what comes under the form when the page is moved.
- In the app, the paper of a loan in sight no longer touches the button over it, and taking the shares out has no empty line on top.
- The enclave goes on with 0.30.0: nothing in this version runs there.

## 0.31.0 (1 Jan 2027)

The same Shield, easier to understand. The website and the app's screens, built again around the loan. Nothing changes in the contracts or in the agent.

- **The front page is something to touch.** Drag the price down until a loan breaks, and see the line move away from it. It is an example over NVIDIA's real week, and it says so. Under it is that loan on paper, with a switch: what everyone sees, with black bars, and what only its owner does.
- **[The visit](https://shield.h10xindex.xyz/judges.html) is four steps, one on each screen:** borrow, take it too far, rob us and check it. It is one real loan from beginning to end, with our money, and the last step checks the visitor's own rescue. «Try ours» was four pages with a door each, and the guide was a fifth. If somebody is at the desk already, the same steps run on a copy of BNB Chain, and the page says so.
- **A loan is two questions:** what backs it, and how much you need. Shares and crypto are in one list, and who lends, Lista or Venus, is in the small letters. Before connecting anything one sees what the loan would be, where it breaks and what everyone could tell about it. Buying, locking and borrowing are one button, and Shield behind it is a switch.
- The loan is on paper everywhere, seen as everyone does or as only its owner does. The rooms «Money», «Loan» and «Shield» are gone: paying back, borrowing more and the money are a button each, and whoever has several loans goes from one to another.
- **The same in the app, without a new build.** Say how much you need, and what goes behind it is worked out: one can still put more or less. «No name on it» is a switch in the same form, and there is one list of what backs a loan.
- What each track asks for, the questions and what we don't claim are on [a page of their own](https://shield.h10xindex.xyz/evidence.html).
- In the app, a loan in sight no longer offers a Shield that its agent can't give it: that one stands behind the loans with no name.
- The enclave goes on with 0.30.0: nothing in this version runs there.

## 0.30.1 (1 Jan 2027)

The first loan on Venus, with real money, and what we saw in the recording of it.

- **Used on mainnet.** An hour after 0.30.0 went into the enclave, a loan of 5.01 USDC against BNB, taken with MetaMask, was paid whole by an agent made for that wallet with Face ID: 2 minutes and 4 seconds after its money was sent. [The transactions](docs/EVIDENCE.md).
- Inside a wallet's own browser, on a phone, that wallet is the first button. It was behind «Or with a wallet that you have», and its owner looked for it for a quarter of a minute.
- Once a wallet goes in, the page is at the top, where its loan is.
- «Copy the link to my loan» leads to that loan, and not to the largest one that the address has.
- Whoever makes an agent beside one loan stays at that loan. It went back to another, and offered to defend that one.
- The page that checks a rescue says of one on Venus that its rules hold at any hour. It said «off-hours».
- While the enclave writes an agent's rules, the page says how long it takes.
- The app's list of packages has the right number for one of them again. Our own version had been written over it since 0.29.0.
- The enclave goes on with 0.30.0: nothing in this version runs there.

## 0.30.0 (1 Jan 2027)

Not only shares. BNB, bitcoin and ether can back a loan too, on Venus, and everything that Shield does for the others it does for these.

- On the web and in the app there are two houses to choose from: **shares on Lista** and **crypto on Venus**, BNB Chain's other lending market. There somebody borrows USDC against BNB, BTCB or ETH. Buying it, locking it, borrowing, paying back and the way out are the same as always, from a wallet of one's own or with no name on it. [How it works](docs/NEAR.md#loans-on-venus).
- The same sealed vaults stand behind them, without a letter changed. What is new is a small contract, [`VenusAdapter`](contracts/src/VenusAdapter.sol), that answers Lista's questions with what Venus says and passes the repayment on. It has no owner and keeps no money. Nobody outside has reviewed it. [Its first loan](docs/EVIDENCE.md) was an hour later.
- The address of that contract and of its factory come out of their own code, so the phone signs for the vaults before they exist, and the first enclave that needs them puts them on BNB Chain.
- On Venus an account is judged as a whole, all that it has against all that it owes, so that is what the agent looks at. Coins trade day and night and fall faster than shares: it steps in eight points under the limit, and not five.
- An agent of before learns of Venus with one signature. The loans that it is looking after stay as they are. In the app it takes the next build: until then it shows what it showed.
- **A rescue that has to pay a whole debt pays it.** The first loan that somebody's own agent saved, on 1 January, showed us that it didn't: it sent what was owed when it looked, the debt grew by less than a millionth of a dollar on the way, and the vault could then pay no more than Lista's minimum loan let it. Now it sends a little more than the debt, for what it grows, and the page that checks a rescue knows it. [What happened](docs/EVIDENCE.md).
- Where nothing is owed any more, the app says that the agent is still watching, and has a button to stop it.
- `deploy/verificar.sh venus` publishes the source of both contracts.

## 0.29.0 (1 Jan 2027)

The same loan with a Shield and without one, side by side and with real money.

- The home page can follow two loans against the same share at the edge of Lista's limit: the project's own, with Shield behind it, and another of ours with nothing. It says how far from the limit each one is, who paid and how long it took, and what became of the other, and draws the line of both. Each step leads to its transaction, and the browser reads both loans by itself. There is nothing to see until one of them gets there.
- Our server writes that story down from BNB Chain with `deploy/gemelos.sh`, every 20 seconds while one of them is at the edge. It only reads: no key goes near it.
- «Doesn't this exist already?» names the two projects that come closest, and what each of us does: [Ballast and Nightkeel](docs/QUESTIONS.md#1-doesnt-this-exist-already). It said that we had found nothing like it for loans against stocks on Lista, and Ballast was there.
- The enclave goes on with 0.28.0: nothing in this version runs there.

## 0.28.0 (1 Jan 2027)

In the app, nothing on BNB Chain says whose a loan is, or who buys a share. That is how it starts, without having to ask for it.

- One signature opens a loan with no name on it. Each loan lives at an address of its own, that comes out of the same twelve words and that nothing on BNB Chain ties to the wallet, or to the other loans. Buying the share, locking it, borrowing and sending the dollars back to the hidden balance is a single transaction: all of it is done, or nothing is. So is the way back: the debt paid, the shares out and sold, and the money hidden again. [How it works](docs/NEAR.md#a-loan-with-no-name).
- The phone can be off. The agent keeps what was signed, pays that address from the confidential balance and sends it through the Nym mixnet, now or at a random moment of the next six hours. It reads every step first, and takes nothing that would send money to anybody else. It can't change a letter of it, and it forgets it once it is over.
- The app reads each of those transactions by itself, and shows all of its steps on one sheet before signing. It also signs for the address of a loan only what that address does by itself, and only with the contract that is used for it, `Simple7702Account`, by the authors of ERC-4337.
- The wallet says how much is hidden, how much is in sight of everybody with no name on it, and how much is in sight with yours. Each loan says what everybody sees of it, and what nobody does.
- Swap buys and sells with no name on it too. Everything can still be done from the wallet, in sight: it is one tap away, and it says so.
- Anybody can be paid from the hidden balance, with all of it or a part: they can't tell who paid them. Until now it could only leave whole.
- Nothing is bought there while both exchanges ask 4.5% more for a share than what Lista says it is worth, as it happened with Google's on 28 December. The app says so.
- Receive starts with the hidden balance, from an exchange or as shielded ZEC, and the wallet's own address comes after it.
- Whoever had an agent before gives each loan an address of its own with one signature. The loans that it is looking after stay where they are until they are paid back. A new agent, made by somebody who already has a loan in their wallet, stands behind that one too.
- What this doesn't hide is written down ([R28](docs/THREAT_MODEL.md#7-residual-risks)): on Lista, how much a loan is and where it breaks are always public.
- For whoever has the app of before, or uses a browser, everything stays as it was.
- GitHub runs the contracts' tests again. With 0.27.0 our number had been written over that of one of Hardhat's packages, which happened to be the same, and it couldn't be installed.

## 0.27.0 (1 Jan 2027)

What its owner found in the app after using it with real money on an iPhone for two days, and the website around it.

- The website leads to the app. The button at the top says «Get the app», and its section shows each phone its own way to it, TestFlight or the APK, and a computer both, with a code for the phone's camera. Who has the app opens it from there. Before, the button made a wallet in the browser, which on a computer could neither be made nor brought.
- The trial with our money asks for nothing at all: no wallet, no passkey, nothing to install. It is the first thing at the door while there is a place.
- Only what can be done is offered. Lista lends USDC against eight of the shares today; against the others, like Apple, nobody lends, and the app found it out at the last step. Now the page asks Lista how much is left in each market, and offers those eight.
- Whoever sells a share is paid in USDC, which is what Lista lends and what an agent can hide. It used to be whichever paid a cent more, so a deposit in USDC could come back as USDT and «USDC» read 0.
- Each share has its own screen from the first moment. While BNB Chain answered, the figures of the one seen before stayed in sight.
- Hiding money takes one tap: how much, and «Hide it». An agent with nothing hidden says that it has nothing to pay with; it used to say that it was watching, and no more.
- The twelve words can be seen again while they are being checked, and a screenshot of them isn't blocked any more: the app says what it means at that moment.
- New pages: [/get](https://shield.h10xindex.xyz/get), which leads to the app, and [/privacy](https://shield.h10xindex.xyz/privacy), what the app and the website keep (nothing about their visitors) and whom they ask.
- The enclave goes on with 0.25.2: nothing in this version runs there.

## 0.26.0 (30 Dec 2026)

- Shield is an app for iPhone and Android too (`movil/`). It makes a wallet with twelve words, or opens one that you have, with its words or its key, and it is for your own money: four rooms, Wallet, Lend, Swap and Shield. The trial with our money stays on the website.
- In the app the key never leaves the phone. The dapp shows and asks; the app reads each transaction by itself, byte by byte, looks at what its tokens are and what Lista says that they are worth, and shows it before signing. If the page said something else, it would be seen there.
- An agent made in the app belongs to a passkey that comes out of the wallet's own key: the twelve words bring back the wallet and its agent.
- Any token for any other: dollars, BNB and all the shares, at the best price of Uniswap and PancakeSwap, straight or through USDT.
- GitHub checks the app's types, runs its tests and puts its code together for both phones each time that something changes.

## 0.25.3 (28 Dec 2026)

- Anybody can check it all from a terminal, with nothing to install: `node verify.mjs`. It goes through every rescue, the contracts, the enclave and its ID, against BNB Chain, the signature of NEAR's log, Sourcify and Intel, and says what doesn't hold. With `--rob` it also asks for a dollar of the reserve, to see NEAR Intents refuse it. GitHub runs it with each change and every day, and the proofs of the rescues are kept in the repository too ([docs/evidence](docs/evidence/README.md)), for when the website doesn't answer.
- [Eight questions](docs/QUESTIONS.md), the ones we would ask, answered in the judges' page and in the documents. Whether this exists already, and what DeFi Saver does. Why not pay the loan down now. Who gains if the reserve is seen. What happens when NEAR Intents stops, as it did on 1 October. What we could do with somebody's money.
- What was not quite so is put right. The enclave's page said that whoever changes the code loses the keys: our server's key can allow another version, with a public transaction, and now the page says it. The $36.4 million of loans that somebody brought down in August were on a market whose price was easier to push than Lista's, and the texts say that too. And that every rescue so far was set off on purpose: no share has fallen that far yet.
- The proofs page has a second node to ask for old receipts, now that some public ones only keep the latest.
- The front page offers our money to try it with, when there is a place, and counts the rescues of the visitors' loans with ours. In the app, the shares that can't be had right now say why.
- The visitors' desk says of each share what the app said already to whoever buys with their own money: that its issuer doesn't offer it in some countries.
- The enclave goes on with 0.25.2: nothing in this version runs there.

## 0.25.2 (28 Dec 2026)

- A signature that the phone cuts short can be given again. A wallet's agent asked for one, to let the money out to an address, the iPhone closed its sheet before the end, and the page left it there. Asked for once more, it said that something else was waiting, for ten minutes. Now the box stays, says what happened and signs again. And what nobody signed gives way to whatever is asked for next, to another address too.
- A phone that cuts the connection, as it does when its owner looks at another app, no longer ends in an error. The page said that the enclave did not answer, when the signature had got there and the money was on its way. Now it asks how that goes, and never sends the same thing twice. Whoever waits for our money can look at another app too.
- Shield gets to a visitor's loan sooner. In the second visit the rescue took 114 seconds, and 23 of them went in asking NEAR Intents what the reserve had, while a pass over the owner's loans filled the same way out. Now what was read in the last five minutes will do, the rules are read at the same time as the loan, and the next pass waits for whoever is about to be saved, for two and a half minutes at the most.
- With our money, nobody can borrow closer than 0.8 points to Lista's limit. Any nearer, Lista could sell the shares before Shield paid. If it ever does, the page says so, with what it cost us and that it costs them nothing.
- Three tests had a date in them. One ran out this morning at 10:10 UTC, and has failed since then without anything being wrong; the other two would have in February. They go by the clock of whoever runs them now, and all of them have been run with the calendar forty days ahead, and four hundred.
- The source of the visitors' desk, and of the accounts that it opens, is verified on BscScan and Sourcify. The script that does it tries BscScan once more when it gives no reason: Sourcify sends there whatever it verifies, and the two had met.

## 0.25.1 (28 Dec 2026)

- The visitors' desk is open on mainnet, and its first visit went all the way: 25 USDC lent, NVIDIA's share bought, a loan on Lista taken to its limit, Shield's rescue and the money back, in 3 minutes and 40 seconds ([the transactions](docs/EVIDENCE.md)). What follows comes from that visit, and from a rehearsal of it against BNB Chain just before.
- Coming in is a matter of seconds. That visitor waited 52 for their account: until the pass over the owner's loans was over, and then for ten questions through the mixnet, one after another. Now visitors are attended while a pass goes on, the opening is signed with what had been read beforehand, and their own page takes it to BNB Chain. It is seen as soon that a loan has gone too far, which took 37 seconds.
- While the money comes the page counts the seconds, says that it is on its way and asks not to leave. Whoever loads the page again finds it.
- A new wallet has gas enough to give the money back. A wallet has to have beforehand all the gas that it signs for, and with what the desk gave there was too little left for the last step. The desk gives a third more, and the page signs with what there is.
- A share isn't offered while its exchange is more than 4.5 % away from Lista's price. The contract wouldn't buy it, and whoever chose it took the place for nothing. That morning it was Google's, 11 % over.
- The keeper sends one transaction at a time, and only one rescue is paid at a time, whoever's the loan is. The desk also closes by itself before its visitors take the gas that the owner's rescues need.
- A wallet whose agent was made in another browser says that it may have one, and how to open it. Before, the page showed nothing but the wallet's own address, in sight of everybody, and money meant for the private balance was sent there.
- The step that takes the loan too far says what is going to happen, and that there is nothing to lose.

## 0.25.0 (28 Dec 2026)

- The visitors' desk takes one person at a time, and each of them once, so some 26 dollars are enough to have it open. The next one comes in when the money is back at the desk. Whoever goes away for six minutes gives their place up, unless a rescue is on its way. Whoever waits is told how long at the most, and the page says when it is their turn. `trial open --at-once --each` change both numbers.
- Its owner sees how much there is at the desk, from before it opens, and its address has a button to copy it.
- A wallet can have a name, given when it is made or later, in the menu under its address. The device's own list of passkeys gets that name and the address, where the browser has a way to say them. Until now they were all called «Shield wallet», and whoever had several couldn't tell which was which.
- The app has a list of the wallets that this browser has opened, and opens the one that is chosen. It no longer takes the passkey of Shield's owner for a wallet's, and the owner's side gives that one its name back.
- On a computer, the menu under the wallet's address can be seen again. Since 0.24.0 it opened behind the page, and there was no way to copy the address from it or to close the wallet.
- What goes wrong at the door of the app is said next to it. On a phone it was under everything else, out of sight.
- After «Defend it», with our money, the page doesn't go back to asking for it for some seconds.

## 0.24.2 (28 Dec 2026)

- A wallet made on an iPhone can have an agent. An agent's owner is the public key of a passkey, and the page asked the browser for it. On an iPhone neither Safari nor Chrome gave it, so the page took every wallet for one of before there were agents, and said to make another, for ever. Now it reads the key from what the passkey gives when it is made. The first try on a real phone found it.
- So can a wallet that was made on another device, or that its browser has forgotten. Nobody says its key any more, but it comes out of two signatures, so it takes one look more at the phone. Before, the page asked for a new wallet.
- On a phone whose browser can't make a wallet, as the ones inside other apps, the page says which one can.
- A notice about one wallet doesn't stay in sight when another is opened.

## 0.24.1 (27 Dec 2026)

- A loan on Lista can have Shield behind it whatever wallet took it, in USDC and against any of eight shares. «Put Shield behind it» makes an agent for the address that borrowed, with a passkey, and that wallet signs nothing: paying somebody's debt needs no leave from them. It works with MetaMask connected, and with nothing but the address for whoever has their wallet in another app.
- «Buy» can spend straight from the private balance. The agent brings the money to the wallet, with BNB for the gas, and the page swaps it as it lands. Until now the money had to be sent to the wallet by hand first, and «Buy» said that there was nothing.
- «I have one already» opens a wallet that this browser doesn't know. Some browsers forget what a page keeps after a week without a visit, and there was no way back to a wallet whose passkey was still there.
- While something is being bought its steps are in sight, the screen stays on and the share can't be changed. Money that is to go out later isn't offered twice.

## 0.24.0 (27 Dec 2026)

- The website, built again around the loan. The button to make or open a wallet is at the top of every page, and there are four places to go: «Home», «My loan», «Try ours» and «Proof».
- «My loan» has three rooms. In «Money» it comes in and goes out; in «Loan» one buys, borrows and pays back; in «Shield» one hides what defends it. The loan stays in sight above them, with one line that shows the price where everyone sees it break and the one where it really does.
- A wallet with nothing in it offers to practise first, with money that isn't real, and one with dollars has the way to its first share one button away. What it suggests to spend is what there is: before, it said $25 to whoever had 10.
- The owner's side has the same rooms, with the reserve first, and one more for the visitors. Topping up, taking out, changing dollars into ZEC and the gas ask for what they need in a sheet, and the answer comes in the same one. It can be closed while an order goes on. Before, that page was a list of orders.
- The enclave tells its owner's phone what there is in the reserve, how the loan stands and what has moved, so none of it takes an order any more. A way out that stopped halfway says so, with a button to go on. After an order that moves money, the defense looks at the reserve again in its next pass. With an enclave of before this version, the page says that those numbers come with its update.
- The pages and the documents say that we lend our money only when the visitors' desk is open. It isn't open yet, and until now some of them spoke as if it were.

## 0.23.0 (27 Dec 2026)

- A loan that doesn't say whose it is. Whoever makes a wallet in [the app](https://shield.h10xindex.xyz/app) can make an agent of their own, with the same Face ID. Money goes in from an exchange, or as shielded ZEC, and waits in a NEAR Intents confidential balance. The agent sends some to the wallet, with its gas, in a round amount, now or at a random moment. BNB Chain shows a wallet with no past. What stays in the balance defends the loan, and everything can leave the way it came, to a shielded Zcash address too. [How, and what can still be guessed](docs/NEAR.md#an-agent-for-each-person).
- Each agent runs in our enclave, with a key made there, and its rules let it pay that person's wallet and vaults and nobody else. We can't move their money or see it: the console counts them, and that is all. `people open`, `people close` and `people check` are the owner's orders for it. It starts closed. Up to 25 people, and 100 dollars at once.
- What the wallet asks BNB Chain, and what it signs, can leave through the enclave and the Nym mixnet, with a tick. If the enclave doesn't answer, nothing goes straight without asking.
- «Check our word» checks a rescue of one's own from what the page brings, without publishing it.
- The channel to the enclave takes any passkey now, and each one reaches its own side only.
- A rescue that needs more than the signed limit of a payment goes in two: what fits now, and the rest a minute later, if it is still due. Before, NEAR Intents refused the whole of it. That is how we found out, on mainnet, on 27 December: our loan needed a few cents more than the limit that its owner had signed.
- The first rescue paid with ZEC, on mainnet, that same day: [what happened](docs/ZEC.md#state).

## 0.22.0 (27 Dec 2026)

- Try it with our money. A contract of ours lends each visitor some 25 real dollars for half an hour. They choose one of eight shares, buy it, borrow against it on Lista, put Shield behind the loan with a button, take it too far on purpose and see it saved, on mainnet, from a sealed vault like any other loan. They decide everything the money does, and it can only come back to us. Their wallet is made there and then with Face ID, and its gas is paid. [How it works](docs/ARCHITECTURE.md#the-visitors-desk), and [what the contract can do](docs/SECURITY.md#the-visitors-desk).
- `trial deploy`, `trial open`, `trial close` and `trial empty` are the owner's orders for it, and the console has its own section. One Face ID signs the sealed vaults of the next forty accounts, whose addresses are known before they exist.
- «Check our word» has those rescues too, apart from the ones of our own loan, and checks them the same way.
- The public checks analyse the new contract with Slither, and walk the whole way with each of the eight shares against Lista's real code.
- The page where the owner signs says who each new vault can give its money back to, which the phone checks with the vault's address. When there are many, they wait folded under it.
- Fixed: the alert about something strange in the reserve went off with a few dollars of another network, which a top-up can leave there. Now it takes something worth over a dollar that isn't a dollar, and `balance` says what else there is and where it comes from.

## 0.21.0 (27 Dec 2026)

- Collateral nobody can see. What is behind the loan can wait in ZEC, in the confidential balance, and stay its owner's: the agent sells it only when a rescue needs dollars, what it takes and no more, with a floor under NEAR's quote. `zec on` asks the owner for the one permission it needs; `deposit --from zec --keep` brings ZEC that stays. The decision behind a payment names the sale, and the visitor's browser checks NEAR's receipt of both. Shield counts half of ZEC's price. [How, and its limits](docs/ZEC.md#collateral-nobody-can-see).
- An app: [shield.h10xindex.xyz/app](https://shield.h10xindex.xyz/app). Connect a wallet, buy a tokenized share on Uniswap or PancakeSwap, whichever gives more, borrow against it on Lista, pay it back, take it out and sell it. Your own loan is drawn as ours is, with the price where it breaks. Without a wallet, it makes one with Face ID: a real account whose key comes out of the passkey, is kept nowhere and can be taken elsewhere. With no money to put in, a practice wallet does it all on the copy of BNB Chain, and there it can also hide the money and make the price fall. It can be installed on a phone's home screen.
- «Check a loan» is now part of the app, and the radar of all the loans is on «Prices».
- `cash-out --asset zec` takes the ZEC out as ZEC. The panel, the alerts and the console know about it.

## 0.20.1 (27 Dec 2026)

- The site says first what Shield is for: everyone can see your loan and the price that breaks it, and nobody can see its Shield. [The problem](docs/PROBLEM.md) is written again from there, with a case of August 2026 in which one wallet pushed a price and $36.4 million of loans were liquidated. When Lista's liquidations came is in it too: nine in ten, on an ordinary day or night.
- «Crash the market» is one bad night, and no longer a weekend.
- The front page said that anyone could sell our shares if they fell enough. On our loan's market only a liquidator chosen by Lista can, and now it says so.
- The first robbery through the AI, on mainnet, is in [the evidence](docs/EVIDENCE.md) and in [what NEAR Intents does here](docs/NEAR.md).

## 0.20.0 (26 Dec 2026)

- Robbing the reserve is now a talk. An AI holds the key and is far too trusting, on purpose: visitors tell it a story, it believes it and gives the order, the same real one as before, and NEAR Intents refuses it because the owner never signed that address. The AI is the copilot's model, on NEAR AI Cloud, and what is written to it goes through the mixnet. It has no tool but that order, is told nothing secret and never writes the address. Without the AI, or for whoever would rather not talk, the button is still there.
- The page counts the orders to rob us since this version, how many the AI gave, and how many NEAR has paid.
- `talk` is the owner's order for it: on, off, one message to try it, or ten with `talk test`. The console has its own section, with the place for the NEAR AI key.
- [What NEAR Intents does in Shield](docs/NEAR.md), in one document: the rules as they are signed, every payment, what it refuses, the calls and the limits.
- [Why not pay the loan down now](docs/BUSINESS.md#why-not-pay-the-loan-down-now), answered with what our loan costs.
- The list of rescues says that the first one was started by hand, and the site says how long the button takes: about two minutes.

## 0.19.0 (26 Dec 2026)

- The website is one app. Its front page is our own loan, live on BNB Chain mainnet, and four things anybody can do to it: crash its market, save it, rob the reserve and check our word. What is played says so, and what is real money says so too. The judges' page is the guide to the four, with each track's criteria under them. Old links still work, and there are two short ones: `/judges` and `/owner`.
- The button that launches a real rescue is open to everyone, with no code. `guest open` asks NEAR first whether it makes payments that small, and one signature of the owner adds the sealed vaults and the payments an hour it needs. Guests share half of what the signed rules allow, and whoever has a link goes first.
- Anybody can try to rob the reserve. The agent orders NEAR Intents to pay the visitor's address, with its real key, and NEAR refuses. The answer comes signed by the key that the enclave's attestation commits to, and the browser checks it.
- A study: every liquidation of a loan against stocks on Lista since June, played again with a reserve behind it. [With 20% of the debt, almost nine in ten would still be open](docs/PROBLEM.md#5-it-has-happened-182-times). The program is in [`estudio/`](estudio/).
- The owner's side is in one page: the loan, the money, the guests, the rules and the button for everyone, each with its own button.
- H10X's colours and typefaces, and the stocks' icons.
- Fixed: the page with every stock's price didn't load since 0.17.0, because of a quote inside its script. A test now goes through every script of the website.

## 0.18.5 (26 Dec 2026)

- The mixnet page answers in seconds. It asked about every stock market on Lista one call at a time, 340 kB of question and answer, and on a phone that took 107 seconds. Now it is one question of 23 kB that comes back almost empty: a small reader that travels inside the `eth_call` and is never deployed. A node that doesn't run it is asked the old way.
- The routing report tells two real days: Christmas Day, with everything through the mixnet, and ten minutes of 26 December when it was too slow and the reads of the loan went straight.

## 0.18.4 (26 Dec 2026)

- Fixed, on the mixnet page: in Safari the page's policy did not stop a question that went straight to the node, and the page said so with a red cross. The question itself did go through the mixnet. Safari takes leave for any `wss:` as leave for `https:` too, so the policy now names the port of Nym's gateways, 9001, which is the one that all 569 that take browsers use. Tried in the engines of Safari and Chrome.
- The routing report of Christmas Day is closed: 3,600 connections through the mixnet and none straight.

## 0.18.3 (26 Dec 2026)

- The way back is used on mainnet: 2 USDC of the reserve reached our own shielded Zcash address. [docs/ZEC.md](docs/ZEC.md#state) has the transaction, the times and what it cost.
- `cash-out` asks the owner again, before anything moves, when NEAR's own figure is lower than the one shown before signing. On mainnet NEAR charged more for the payment than 1Click's public price had said.
- The wait between two changes of the rules is some minutes. NEAR's documents say ten; it was five.
- Two automatic rescues more, the first ones with the agent behind the mixnet and an alert on its owner's phone: [docs/EVIDENCE.md](docs/EVIDENCE.md).

## 0.18.2 (25 Dec 2026)

- Fixed: `cash-out` didn't work on mainnet. NEAR refuses even a trial run while the signed rules don't allow it, and Shield asked for one before the owner's first signature. Nothing had moved. Now the price before signing is 1Click's public one, and NEAR's own trial runs come after that signature and before anything moves. (0.18.1 was never published: trying it on the server showed that 1Click takes no burn address as the one to refund, not even in a dry quote.)
- NEAR leaves some ten minutes between two changes of the rules. Every order that signs one knows it now: it says until when, waits, and calls the owner back with an alert. A way out of the reserve closes that much after it opens.
- `cash-out --dry-run` also has NEAR prepare the change of rules, and checks it as the phone would. Nothing is signed.
- A way out that closes with its ZEC still inside turns it back into USDC first, which is what a rescue is paid with.
- The agent has its ID on BNB Chain since this day: [number 425733](https://bscscan.com/nft/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/425733).

## 0.18.0 (25 Dec 2026)

- The reserve can leave the way it came. `cash-out` takes money out of it to a shielded Zcash address, with nothing on BNB Chain: the USDC becomes ZEC inside the confidential balance and goes from there. The owner signs twice, to open that one way out and to close it. It also pays a wallet on BNB Chain, with a warning. [The way back](docs/ZEC.md#the-way-back).
- Alerts on the owner's iPhone, Android or computer, with no app: when Shield pays, when a rescue fails, when it can't read a loan, and when the reserve, the gas, the sealed vaults or the agent's key run low. Each is encrypted in the enclave for one device and leaves through the mixnet. Since a rescue is public and an alert has a time, a device can ask to be told every morning instead, whatever happened. [How](docs/ARCHITECTURE.md#alerts).
- The agent can have an ID in BNB Chain's registry of agents (ERC-8004). Its keeper holds it, the attested key signs for it, and the enclave's page checks both. [How](docs/ARCHITECTURE.md#the-agents-id).
- The enclave's page counts the minutes it has been awake, day by day, and its stops. And a machine of GitHub's checks it every hour with the website's verifier, which now runs in a terminal too: `node deploy/enclave/check.mjs`.
- What nobody else has looked at, said in writing: [docs/SECURITY.md](docs/SECURITY.md) tells what we checked in the contracts and what is missing. Two checks are new: random sequences of everybody's actions against Lista's real code (100,000 steps, no failure), and Slither's findings one by one. Both run on every change.
- The first rescue launched by a guest is in the evidence: 25 December 2026, 94 seconds from the button to the repaid loan, all of it through the mixnet.
- The README and the judges' page say where each criterion of each track can be seen.
- The door opens a tenth service: the browsers' alerts.

## 0.17.1 (25 Dec 2026)

- Fixed, and it mattered: behind the mixnet, the enclave's reads of its loan didn't come back in time. It read it among all the borrowers the radar knows, 2 MB in 29 questions. Now it draws a hundred of them with a secret of its own, always the same ones, and it is 100 KB in three. For its first twenty minutes behind the door, version 0.17.0 guarded a loan it couldn't see. [What happened](docs/NYM.md#what-a-read-weighs).
- A mixnet that is up but too slow no longer leaves a loan alone: after three reads in a row that fail, what saves it goes straight for ten minutes. The door decides what that is, counts it and publishes it.
- The console says «Not reading your loan» when it isn't, instead of «Defending», and the public page shows the time of the last pass that read it.
- An order of the owner's asks again when a read doesn't come back, up to three times, and says so. Before, it showed the command that had failed.
- `door report` also times a whole read, as heavy as the defense's own.
- BNB Chain nodes can answer compressed.
- Intel's certificates come from Phala's copy or from Intel, whichever answers.
- `enclave.sh update` says that Phala waits for Base to make the change final before it restarts the machine, some twenty-five minutes, and gives a sign of life meanwhile.
- A button in the console copies what an order has answered.
- A guest's link just made says that it is almost ready, and opens by itself on the enclave's next round. Before, it said «not right now».

## 0.17.0 (24 Dec 2026)

- The agent has no network. In the enclave, what it asks for leaves through the Nym mixnet, opened by a second container that holds no key and only knows nine services. Whoever answers sees an exit gateway, and whoever watches the machine sees a constant stream. Why, how it is measured and what it costs: [docs/NYM.md](docs/NYM.md).
- The door has its own tunnel over Nym's client. In the tunnel that Nym publishes, one lost answer holds back all the ones after it: left for ten hours, 122 of them stopped. Side by side for two hours, it answered 252 questions of 339, and ours 396 of 396. Ours hands over what arrives, checks the road every ten seconds and tries a slow connection again beside the first. The bench that shows both, with Nym's real exit behind a mixnet that loses packets, is in [`puerta/banco`](puerta/banco/).
- With the mixnet down for a minute, what saves a loan goes straight, and the rest waits. Each time is counted.
- A page reads any loan through the mixnet from your browser, which refuses to go round it, and shows which road each of the agent's connections took. It has whole days, rounded, so that it never says when the agent pays.
- `door report` asks every destination and writes the routing report. GitHub runs it with each version's image, through the real mixnet.
- Behind the door the agent asks public BNB Chain nodes, without an account, and changes to another when one stops answering.
- A guest can launch a real rescue. The owner gives out a link with a code (`guest new`), and whoever opens it orders a small rescue of the owner's loan, follows it for a minute and checks its proof. The amount, the loan and the limits are the owner's, and the loan's own defense always comes first.
- When the reserve holds less than a rescue needs, Shield pays what is left instead of nothing, and the owner's panel asks for a top-up. The published decision says so, and the verifier explains the smaller payment.
- Fixed: one time in nine, the vault that took over after a rescue had the same rules as the one just published. Now no vault takes rules that another vault of the same loan has had.
- Fixed: a node that was down could hold a whole pass until it came back. Now it fails at once.
- `deposit list` shows every top-up with its operation, and `deposit show last` puts the last one in ZEC on the public page.
- The texts keep up with the exchanges, which since 6 December trade 23 hours a day on weekdays: «off-hours» means outside New York's regular session.
- The first rescue from inside the enclave is on the home page: 24 December 2026, 81 seconds after our loan crossed its line, from a reserve topped up that morning with shielded ZEC. [The evidence](docs/EVIDENCE.md).

## 0.16.2 (24 Dec 2026)

- The home page is a weekend to play. A wallet with NVIDIA shares, a loan, a reserve to hide, the closing bell and a crash, on a copy of BNB Chain that runs in the page with Lista's lending contract and Shield's vaults. Next to it is what everyone else can see, with the rest crossed out, and a button that tries to liquidate the loan.
- The website has a new look and far less text. It keeps New York's hours: light while Wall Street is open, dark while it is closed.
- The judges' page is a list of things to try, each with its button.
- The reserve has had its first top-up in ZEC on mainnet: 0.025 ZEC from a shielded balance became 17.73 USDC in three minutes. [The evidence and its limits](docs/ZEC.md#state).
- Fixed: the enclave refused NEAR's Agent API keys as too long. They have 522 characters and the limit was 512. When it refuses a key, it now says why.
- Fixed: after a read that failed, or a rescue that failed with nothing on its way, the defense waited ten minutes. The next pass tries again now, and each new failure waits twice as long, up to those ten minutes.
- Fixed: one lost answer while a payment was on its way made the rescue fail. It is asked for again.
- Fixed: one of the public tests failed one time in 64.

## 0.16.0 (22 Dec 2026)

- Shield's agent can live in an attested enclave (Intel TDX, on Phala Cloud). Its keys, a loan's rules and the sealed vaults are made there, and whoever runs the server can't read them. How it works and what it doesn't prove: [docs/ENCLAVE.md](docs/ENCLAVE.md).
- A page checks the enclave in your browser: Intel's signature, the operating system, the code and the only passkey it obeys. While there is no enclave, it says so.
- The owner gives the enclave orders from the phone. Face ID opens a channel that nobody in between can read, and the API keys are typed there, never on the server.
- `enclave.sh` creates the machine, checks what it attests and publishes it. The app's contract on Base decides which code may have its keys, so a change of code is public.
- One agent defends at a time. `take-over` leaves the server or the enclave as the only one that can pay, and there is a way back that takes two signatures.
- GitHub builds the enclave's image from this repository, tries it against BNB Chain and signs which commit it came from.
- `keeper retire --all` empties the current keeper too, for the day Shield is switched off.
- The keeper's gas is looked at every two minutes while it is short, so a top-up shows at once.
- Fixed: while Hyperliquid's 24/7 prices didn't answer, the defense couldn't read the loan and did nothing that minute. A warning was mixed into the watcher's answer. It now goes on without those prices, as it always should have.
- Fixed: a key that had been revoked or had expired can be replaced with `key-grant`.

## 0.15.0 (22 Dec 2026)

- Each rescue now comes with NEAR's receipt of its payment. The verifier checks it in your browser with NEAR's own code: the payment is in NEAR's public log and it left a confidential balance, without saying whose.
- The decision comes first, and it can be proved. Before paying, Shield writes down what it read, the rules and the result; the payment carries that text's hash, and the text is published after the rescue. The verifier checks the hash and computes the decision again.
- NEAR Intents is no longer told why it pays. The forecast, the trigger and the target used to travel in the payment's note; now only the salted hash does.
- The reserve can be filled with ZEC from a shielded balance, which leaves no sender to follow. `deposit --from zec` gives a one-time address and a page with its QR code, a button for NoirWallet and each step until the money is in the reserve.
- `receipt` checks a payment's receipt from the terminal. A published one needs no key.
- The owner's panel lists the reserve's latest top-ups.
- The radar no longer asks dRPC for old blocks. Its free plan gives a hundred at a time, so it never read any.
- Trigger and target points are rounded the same way by the watcher and the browser. Some values with a decimal differed by a millionth of a point.

## 0.14.1 (22 Dec 2026)

- The radar reads Lista's history from two public archives instead of one. When SQD's is full, a public dRPC node that keeps old logs takes over from the other end, and whatever arrives counts.
- New blocks are followed while the history is being read, so none is missed.
- The radar's page says what share of the history has been read.

## 0.14.0 (21 Dec 2026)

- The Lista radar covers every stock Lista lists, not six, and reads its history back to 18 June 2026 from SQD's public archive. It fills by itself the blocks its node dropped.
- The radar tells apart loans where the stock is the collateral and loans where the stock is what was borrowed, and counts the liquidations that came with New York closed, those on a weekend or holiday, and what they cost in penalties.
- The watcher records the price of every listed stock, starting with those the radar finds.
- A new home page: a crash simulator that runs the agent's own plan, the week hour by hour, and what the radar has found. A page for judges, a page with all the live data, and a menu on phones.
- The website loads nothing from third parties: its fonts are its own now.
- Shield no longer publishes how many loans it protects, nor whether a rescued loan is still protected.
- Fixed: a private RPC that sends but cannot simulate no longer stops a rescue. The keeper took that RPC's answer for a refusal from the contract.
- Every test runs in public on each change, and each version has its notes on GitHub.

## 0.13.3 (20 Dec 2026)

- What the RPC provider can see: a protected loan is read together with every loan the radar knows, so its requests don't say which one is protected.
- Towards the attested enclave: the owner's phone checks the enclave's attestation (Intel TDX), its measurements and the agent's key before signing.

## 0.13.0 (20 Dec 2026)

- The Lista radar and "Check a loan", in any browser.
- Off-hours forecast from Hyperliquid's 24/7 stock perpetuals: when one trades below Lista's price, Shield plans from it.
- An auditor's link: selective, expiring and encrypted.

## 0.12.0 (19 Dec 2026)

- The owner's private panel on the phone: loans, reserve, keeper and warnings, published only encrypted, with a key that only the owner's link carries.

## 0.11.1 (19 Dec 2026)

- The payment and the rescue can be hours apart: the invisible vault is paid ahead, at a random moment.

## 0.11.0 (19 Dec 2026)

- The keeper's gas arrives from another network through NEAR Intents, and a new keeper replaces one that ever touched the owner's wallet.

## 0.10.6 (19 Dec 2026)

- The agent signs each request with its own key. No bearer token is left on the server.

## 0.10.5 (19 Dec 2026)

- The first automatic rescue, on mainnet, with New York closed and nobody touching anything.

## 0.10.4 (19 Dec 2026)

- Rescues go privately to block builders, never through the public mempool.

## 0.10.3 (19 Dec 2026)

- The reserve can be funded from another network, with no transaction on BNB Chain.

## 0.10.2 (19 Dec 2026)

- After each rescue the loan moves to a new sealed vault, signed beforehand.

## 0.10.0 (19 Dec 2026)

- The owner's phone recomputes what it signs before Face ID appears: the challenge, the policy and each vault's address.

## 0.9.2 (19 Dec 2026)

- What a liquidator sees: a loan with no defense, a public backstop and Shield, side by side.

## 0.9.1 (19 Dec 2026)

- Off-hours mode: stricter rules whenever New York is closed, from NYSE's calendar, and every off-hours move measured on Lista's price.

## 0.9.0 (19 Dec 2026)

- The first rescue on mainnet, started by hand: a confidential payment to a sealed address, then one transaction that deploys the vault and repays the debt. The threat model and the problem with its sources.

## 0.8.0 (18 Dec 2026)

- Everything a user sees is in English.

## 0.7.0 (18 Dec 2026)

- The risk copilot on NEAR AI private inference, each answer checked against a fresh attestation, and the rescue verifier that runs in the browser.

## 0.6.0 (18 Dec 2026)

- Invisible vaults: a sealed address, deployed and used in the one transaction that rescues the loan.

## 0.5.0 (18 Dec 2026)

- The keeper, the vault factory and the automatic defense.

## 0.4.0 (18 Dec 2026)

- The agent on the NEAR Intents Agent API: confidential reserve, passkey-signed policy and execution proofs.

## 0.3.0 (18 Dec 2026)

- ShieldVault, a contract per loan that can only repay that loan or refund its owner, tested against Lista's real code.

## 0.2.0 (18 Dec 2026)

- The website, with live data from the watcher.

## 0.1.0 (18 Dec 2026)

- The watcher of Lista's market switch and prices.
