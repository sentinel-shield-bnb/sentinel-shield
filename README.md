# Shield

[![Tests](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/ci.yml/badge.svg)](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/ci.yml) [![Verify](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/verify.yml/badge.svg)](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/verify.yml) [![Enclave watch](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/enclave-watch.yml/badge.svg)](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/enclave-watch.yml)

**Everyone can see your loan. Nobody can see its Shield.** On a public chain anyone can read a loan, and the exact price that breaks it. Shield pays part of the debt before that price arrives, from a reserve nobody can see. It runs on BNB Chain mainnet, with real money. On Saturday 2 January 2027 NVIDIA's price fell, and [it paid by itself](docs/QUESTIONS.md#5-has-it-saved-a-loan-from-a-real-fall).

[![Everyone can see this loan. Nobody can see its Shield. The week of NVIDIA's price drawn as a city at night, over the line where our loan would be liquidated.](web/previa.png)](https://shield.h10xindex.xyz)

People borrow against tokenized stocks on [Lista Lending](https://lista.org), on BNB Chain. If the price gets to where the loan breaks, a liquidator takes the shares, at a discount. That happened 224 times between June and December, [six in ten of them outside New York's regular hours](docs/PROBLEM.md#4-with-stocks-at-any-hour). And since anyone can work out that price, where a price can be pushed somebody pushes it: [$36.4 million of loans](docs/PROBLEM.md#2-and-a-price-can-be-pushed), on another market, in August. Shield watches the loan every minute and, when that price gets close, repays just enough. **So the price everyone sees isn't where the loan breaks.** The money waits in a **NEAR Intents confidential balance**, in dollars or [in ZEC that is sold only if the loan needs it](docs/ZEC.md#collateral-nobody-can-see), and reaches the loan through an **invisible vault**, which appears on BNB Chain only in the transaction that rescues the loan. Until then nobody can tell that the loan is defended, with how much, or when. Afterwards anyone can verify it in their browser.

Everything is at **[shield.h10xindex.xyz](https://shield.h10xindex.xyz)**, and [four steps there](https://shield.h10xindex.xyz/judges.html) are for judges. Built for the BNB Chain Privacy Hackathon: [NEAR Intents](docs/NEAR.md) track, Confidential DeFi. Also for the [ZEC](docs/ZEC.md) and [Nym](docs/NYM.md) tracks: what is behind the loan can come from a shielded Zcash balance and stay in ZEC, and the agent asks for everything through the Nym mixnet.

## Do your worst

[Four steps](https://shield.h10xindex.xyz/judges.html), some five minutes, on your phone or your computer. No wallet, no sign-up and nothing to pay, gas included:

| Do this | Where | You'll see |
| --- | --- | --- |
| [Borrow](https://shield.h10xindex.xyz/judges.html#borrow) | **Mainnet, our money** | You have some 25 real dollars for half an hour. Pick a stock: one button buys it, locks it on Lista and borrows against it |
| [Take it too far](https://shield.h10xindex.xyz/judges.html#danger) | **Mainnet, our money** | You borrow as much as Lista allows, and everyone can see that your loan is at the edge. Shield pays part of it from money nobody could see, in some two minutes |
| [Rob us](https://shield.h10xindex.xyz/judges.html#rob) | **Mainnet, our money** | An AI holds the only key that can spend our hidden money, and it is far too trusting, on purpose. Talk it into paying you: it gives the order, a real one, and NEAR Intents refuses it, because the owner never signed your address |
| [Check it](https://shield.h10xindex.xyz/judges.html#check) | **Your own browser** | It recomputes the address of the vault that paid from the published seal, checks NEAR's receipt with NEAR's own code, computes the decision again and reads the rescue from a public BNB Chain node |

One visitor at a time has the money, and once each. If somebody is there, the same steps run on a copy of BNB Chain inside the page, with Lista's own lending contract, and it says so. [A contract](contracts/src/ShieldTrial.sol) holds the money: you decide all it does, and it can only come back to us.

Two more things to press: [crash the market](https://shield.h10xindex.xyz/crash.html) on that copy, with a loan that has Shield and another that doesn't, and [save our own loan](https://shield.h10xindex.xyz/live.html) with a real rescue.

**Or check it all from your terminal,** with nothing to install and no key (Node 20 or later):

```bash
git clone https://github.com/sentinel-shield-bnb/sentinel-shield && cd sentinel-shield && node verify.mjs
```

It goes through every rescue, the contracts, the enclave and its ID, against BNB Chain, NEAR's log, Sourcify and Intel, and says what doesn't hold. With `--rob` it also asks for a dollar of the reserve, for real, to see NEAR Intents refuse it. GitHub [runs it every day](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/verify.yml).

**And if you are wondering:** [doesn't this exist already?](docs/QUESTIONS.md#1-doesnt-this-exist-already) [Why not pay the loan down now?](docs/QUESTIONS.md#2-why-not-pay-the-loan-down-now-with-that-money) [Who gains if the reserve is seen?](docs/QUESTIONS.md#3-who-gains-if-the-reserve-is-seen) [Has it saved a loan from a real fall?](docs/QUESTIONS.md#5-has-it-saved-a-loan-from-a-real-fall) [What if NEAR Intents stops?](docs/QUESTIONS.md#6-what-if-near-intents-stops) [What could you do with my money?](docs/QUESTIONS.md#7-what-could-you-do-with-my-money) And [two more](docs/QUESTIONS.md).

## Then be the borrower

**On your phone.** [Shield for iPhone and Android](https://shield.h10xindex.xyz/get) is a wallet with all of it inside, in four rooms: **Wallet**, **Lend**, **Swap** and **Shield**. There everything starts hidden. Pick what backs the loan, a tokenized share on Lista or BNB, bitcoin or ether on Venus, and say how much you need. One signature buys it, borrows the dollars and hides them again, at an address made for that loan: everyone can see the loan, and [nobody can tell that it is yours](docs/NEAR.md#a-loan-with-no-name). What stays hidden defends it, and can pay anybody without telling them who paid. The iPhone one is on [TestFlight](https://testflight.apple.com/join/9Abgx3ck). Its twelve words never leave the phone, and it reads each transaction by itself before you sign it: [how it is made](movil/README.md).

**Or from the wallet that you have,** [in your browser](https://shield.h10xindex.xyz/app), in two questions: **what backs it** and **how much you need**. Then the loan is on paper, and a switch shows it both ways: as **everyone sees** it, with what is hidden under black bars, and as **only you see** it. You can look at all of it before connecting anything. The page writes each transaction and tries it on the chain, and your wallet signs it. There is no account, and our server never learns your address. Without a wallet, a phone's browser can make one with Face ID, whose key comes out of your passkey each time and is kept nowhere.

**How it hides whose the loan is.** Money that goes straight to a wallet leaves a trail, for ever. So each person has [an agent of their own](docs/NEAR.md#an-agent-for-each-person), that one Face ID makes. The money goes in from an exchange, or as shielded ZEC, and waits in a NEAR Intents confidential balance. In the app, each loan has an address that nothing ties to your wallet: the agent pays it in a round amount, sends what you signed through the Nym mixnet, now or at a random hour and with your phone off, and the dollars that you borrow go back to the hidden balance. In a browser, it pays the wallet that was made there. Everyone can see that loan. Nobody can see whose it is, nor its Shield. We run the agent in our enclave. We can't move that money, and the code in there doesn't let us see it.

**A loan you have already can have one.** Paying somebody's debt needs no leave from them. So with MetaMask, or with nothing but the address that borrowed, one button puts an agent of yours behind a loan in USDC: on Lista against any of eight shares, or on Venus against BNB, bitcoin or ether. A passkey owns it, and the wallet signs nothing.

**Not only shares.** The app and the page have two houses: **shares on Lista**, and **crypto on Venus**, BNB Chain's other large lending market, where some 19.6 million USDC are borrowed. [The same vaults and the same agent](docs/NEAR.md#loans-on-venus) stand behind both.

With no money to put in, [the practice wallet](https://shield.h10xindex.xyz/app.html#practice) does the same on a copy of BNB Chain in your browser, with $1,000 that isn't real and Lista's own contract. There you also hide the money behind the loan and make the price fall.

So Shield stands behind our own loan and those of a few people with an agent of their own: 25 at most, and 100 dollars at once, because the contracts haven't had an outside review yet.

With more time: [the enclave](https://shield.h10xindex.xyz/enclave.html), whose code your browser checks against Intel's signature; [the mixnet](https://shield.h10xindex.xyz/nym.html), through which your browser can read our loan too; [how shielded ZEC gets behind a loan](https://shield.h10xindex.xyz/zec.html); [all the loans on Lista together](https://shield.h10xindex.xyz/data.html#radar); [the owner's phone](https://shield.h10xindex.xyz/panel.html), with sample data; and `cd agente && npm ci && npm test` (Node 24), 320 tests.

**Would it have helped?** Almost nine times in ten. Since June, 182 loans against stocks have been liquidated on Lista. [Played again](docs/PROBLEM.md#5-it-has-happened-182-times) with a reserve behind each one, 20% of the debt was enough to keep 124 of the 139 with round-the-clock prices open a week later. The fastest took 17 hours to fall from Shield's line to Lista's limit.

## For the judges, criterion by criterion

| Track | Criterion | Where to see it |
| --- | --- | --- |
| **NEAR Intents**, Confidential DeFi | Originality | [Collateral nobody can see](docs/NEAR.md#collateral-nobody-can-see). What backs a loan on Lista is public; here part of it waits in a confidential balance, in ZEC if its owner likes, and is sold and sent only when the loan needs it. The payment goes to an address that has no code and no history until the second it saves a loan, and is proved afterwards: [verify one](https://shield.h10xindex.xyz/verificar.html#vault=0xCE71baAa73DAB0a5Bb49775cF340372Bd29c17f9). And in the app [a loan has no name](docs/NEAR.md#a-loan-with-no-name): one signature, an address of its own, and the dollars back where nobody sees them. And [an AI that anybody can fool](https://shield.h10xindex.xyz/near.html), with a key that still can't pay a thief. [What NEAR Intents does here](docs/NEAR.md) |
| | Real-world applicability | [Be the borrower yourself](https://shield.h10xindex.xyz/app): a real loan on Lista, with [an agent of your own](docs/NEAR.md#an-agent-for-each-person) behind it that one Face ID makes. A loan you have already, taken with any wallet, can have one too. And with our money, while the visitors' desk is open. On Saturday 2 January 2027 [a real fall](docs/QUESTIONS.md#5-has-it-saved-a-loan-from-a-real-fall) set off a rescue, and nobody touched anything. Six in ten of Lista's liquidations against stocks [came outside New York's regular hours](docs/PROBLEM.md#4-with-stocks-at-any-hour). [Played again](docs/PROBLEM.md#5-it-has-happened-182-times), 20% of the debt in reserve saves almost nine in ten of those loans. [Why it has to be hidden](docs/QUESTIONS.md#3-who-gains-if-the-reserve-is-seen), and [what there is already](docs/QUESTIONS.md#1-doesnt-this-exist-already). [The loans there are now](https://shield.h10xindex.xyz/data.html#radar), and how many a 10% fall would reach. [Users and business](docs/BUSINESS.md) |
| | Production readiness | In use today with our own loan: [rescues on mainnet](docs/EVIDENCE.md) since 19 December, one more each time [somebody presses the button](https://shield.h10xindex.xyz/live.html), [an enclave anyone can check and its days awake](https://shield.h10xindex.xyz/enclave.html), alerts for the owner, [what we analysed and what is missing](docs/SECURITY.md) |
| **ZEC** | Functionality | [ZEC as collateral nobody can see](docs/ZEC.md#collateral-nobody-can-see): it waits as ZEC, and the agent sells what a rescue takes and no more. [Done on mainnet](docs/ZEC.md#state): 0.0121 ZEC sold on a Sunday to save our loan, and the proof [checks itself in your browser](https://shield.h10xindex.xyz/verificar.html#vault=0x04fD3D69eec28F03949daaafC1aa0d9B248a330C). Three top-ups from shielded balances, Zodl's and NoirWallet's. [The way back](docs/ZEC.md#the-way-back), used on mainnet too. And [from shielded ZEC to a loan of nobody's](docs/ZEC.md#a-loan-that-doesnt-say-whose-it-is), and back |
| | ZEC adoption | A reason to hold ZEC, not to pass through it: it goes on being its owner's while it stands behind a loan, and it came with no sender. [Why](docs/ZEC.md#why-zec) |
| | BNB Chain value | It ends as a repaid loan on Lista, not as a swap. The collateral and the borrower stay on BNB Chain |
| | User experience | One order from the phone, a QR code and [a page that follows the money](https://shield.h10xindex.xyz/zec.html) to the end |
| | Adoption potential | Every borrower on Lista is a candidate, and [the whole flow runs with your own agent](docs/ZEC.md#try-it), under the MIT license |
| **Nym** | Network-flow coverage | [Every request the agent makes](docs/NYM.md#1-outbound-flows), to ten services. It has no other road: its container has no network. And [the loans that people take out in the app](docs/NYM.md#1-outbound-flows): every question about them and every transaction |
| | Routing report | [Its four parts](docs/NYM.md#routing-report), written by the agent itself with one order, and by GitHub with each version |
| | End-to-end functionality on BNB Chain | [A rescue of Christmas Day](https://shield.h10xindex.xyz/verificar.html#vault=0xaE4F0a4917e573904d211F22cf8a4D0CC2Bc95BC), from the first read to the repayment, without one connection going round the mixnet. [Ask through it yourself](https://shield.h10xindex.xyz/nym.html) |
| | Use of the BNB stack | Lista Lending and its stock oracle, BNB Chain's tokenized stocks and stablecoins, its public nodes, a private relay to block builders, [verified contracts](#repository) and an [ERC-8004 ID](docs/ARCHITECTURE.md#the-agents-id) for the agent |

## Each claim, and the code behind it

| Claim | Code | Test |
| --- | --- | --- |
| A vault can only repay its loan or refund its owner. No admin, no upgrade | [`ShieldVault.sol`](contracts/src/ShieldVault.sol): `defend`, `withdraw` | [`ShieldVault.test.cjs`](contracts/test/ShieldVault.test.cjs), against Lista's real Moolah code, and [`azar.test.cjs`](contracts/test/azar.test.cjs), random sequences against the same code. [What we checked and what is missing](docs/SECURITY.md) |
| The vault is invisible until the rescue: a secret seal goes into its CREATE2 address, and one transaction deploys it and repays | [`ShieldVaultFactory.sol`](contracts/src/ShieldVaultFactory.sol): `vaultAddress`, `createAndDefend`; [`sello.mjs`](agente/src/sello.mjs): `nuevoSello` | Same file, "invisible vault"; [`integracion-keeper.mjs`](contracts/scripts/integracion-keeper.mjs) runs a whole rescue on a local chain |
| The reserve sits in a NEAR Intents confidential balance, and the owner's passkey signs what the agent may do | [`politica.mjs`](agente/src/politica.mjs): `construirPolitica`; [`agente.mjs`](agente/src/agente.mjs) | [`agente.test.mjs`](agente/test/agente.test.mjs) |
| The owner's phone recomputes what it signs: the challenge, the policy and every vault's address | [`reto.js`](web/reto.js) | [`dueno-web.test.mjs`](agente/test/dueno-web.test.mjs), against NEAR's own SDK |
| The defense runs on its own every minute | [`defensa.mjs`](agente/src/defensa.mjs): `ciclo`, `rescate` | [`agente.test.mjs`](agente/test/agente.test.mjs): four rescues through a reserve of three vaults |
| It repays just enough: R = D − T × V | [`plan.rs`](bin/shield/src/plan.rs): `calcular`; [`defensa.rs`](crates/lista/src/defensa.rs): `repago` | `cargo test`; [`radar-web.test.mjs`](agente/test/radar-web.test.mjs) holds the browser's copy to the same numbers |
| Each payment carries the hash of the decision behind it, written before. NEAR's receipt proves both, and the browser computes the decision again | [`decision.mjs`](agente/src/decision.mjs): `escribirDecision`; [`recibo.mjs`](agente/src/recibo.mjs): `comprobarPrueba`; [`comprobar.js`](web/comprobar.js): `revisarPago` | [`recibo.test.mjs`](agente/test/recibo.test.mjs), from the payment to the website; [`decision.test.mjs`](agente/test/decision.test.mjs) and `cargo test`, on the same 240 plans |
| The reserve can be filled from a shielded Zcash balance, which leaves no sender to follow | [`depositos.mjs`](agente/src/depositos.mjs); [`zec.js`](web/zec.js) | [`depositos.test.mjs`](agente/test/depositos.test.mjs) |
| What is behind the loan can wait in ZEC. The agent sells it only for a rescue, at no less than NEAR's quote, and the browser checks the sale's receipt | [`garantia.mjs`](agente/src/garantia.mjs); [`comprobar.js`](web/comprobar.js): `revisarVenta` | [`garantia.test.mjs`](agente/test/garantia.test.mjs), with prices that jump, answers that get lost and sales that never end |
| The app's transactions to Lista, Uniswap and PancakeSwap are the ones their contracts expect, for the exact amount and never an open allowance | [`lista.js`](web/lista.js); [`usar.js`](web/usar.js) | [`lista-web.test.mjs`](agente/test/lista-web.test.mjs), against ethers' own encoding |
| A visitor drives a real loan made with our money, and can't take any of it | [`ShieldTrial.sol`](contracts/src/ShieldTrial.sol); [`mesa.mjs`](agente/src/mesa.mjs); [`mesa.js`](web/mesa.js) | [`ShieldTrial.test.cjs`](contracts/test/ShieldTrial.test.cjs), with visitors who do things at random; [`integracion-mesa.mjs`](contracts/scripts/integracion-mesa.mjs), the whole way with each of the eight shares; [`mesa.test.mjs`](agente/test/mesa.test.mjs) |
| Each person's agent pays their wallet and the vaults of their loans, and nobody else. Their passkey signs that, their page checks it first, and their session reaches no other agent | [`personas.mjs`](agente/src/personas.mjs); [`canal.mjs`](agente/src/canal.mjs): `quienFirma`; [`privado.js`](web/privado.js) | [`personas.test.mjs`](agente/test/personas.test.mjs), the phone's real channel against the enclave's real server |
| In the app, a loan is one transaction at an address of its own, signed once. The agent can send it or not, and nothing else. It reads every step first, and refuses whatever would send money to anybody but its owner | [`lista.js`](web/lista.js): `enUna`; [`sinnombre.js`](web/sinnombre.js); [`planes.mjs`](agente/src/planes.mjs): `revisarPasos` | [`lista-web.test.mjs`](agente/test/lista-web.test.mjs), step by step against ethers; [`planes.test.mjs`](agente/test/planes.test.mjs), with each address changed for somebody else's; [`personas.test.mjs`](agente/test/personas.test.mjs): what is cut halfway, and nothing sent twice |
| A loan on Venus is defended by the same vaults, through a contract with no owner that keeps nothing | [`VenusAdapter.sol`](contracts/src/VenusAdapter.sol); [`venus.mjs`](agente/src/venus.mjs); [`venus.js`](web/venus.js) | [`VenusAdapter.test.cjs`](contracts/test/VenusAdapter.test.cjs); [`venus.test.mjs`](agente/test/venus.test.mjs) |
| The phone reads what it signs by itself, each step of it, whatever the page says | [`lectura.ts`](movil/src/nucleo/lectura.ts), [`hoja.ts`](movil/src/nucleo/hoja.ts) | [`movil/test`](movil/test): everything that the site writes, and the same with something changed |
| Each person's loan is defended with their own money, and read among a hundred others | [`guardia.mjs`](agente/src/guardia.mjs) | Same file |
| A passkey opens a real wallet: the same key each time, made in the page and kept nowhere | [`cartera.js`](web/cartera.js) | [`lista-web.test.mjs`](agente/test/lista-web.test.mjs), against ethers |
| The reserve can leave as shielded ZEC, with two signatures of the owner and nothing on BNB Chain | [`retirada.mjs`](agente/src/retirada.mjs); [`zcash.mjs`](agente/src/zcash.mjs) | [`retirada.test.mjs`](agente/test/retirada.test.mjs) |
| The owner's own devices get alerts that whoever carries them can't read | [`alertas.mjs`](agente/src/alertas.mjs); [`avisos.js`](web/avisos.js) | [`alertas.test.mjs`](agente/test/alertas.test.mjs), with the standard's own example |
| Rescues skip the public mempool | [`keeper.mjs`](agente/src/keeper.mjs): `enviar` | [`keeper-privado.test.mjs`](agente/test/keeper-privado.test.mjs) |
| Off-hours follow NYSE's calendar, holidays included | [`horario.rs`](crates/lista/src/horario.rs): `sesion_nueva_york` | `cargo test` |
| The agent runs in an attested enclave, and the phone and any browser check which code it runs before trusting it | [`tee.js`](web/tee.js): `comprobarAtestacion`; [`tee.mjs`](agente/src/tee.mjs) | [`tee.test.mjs`](agente/test/tee.test.mjs), with every part of the attestation forged |
| Only the owner's passkey gives that enclave orders, over a channel nobody in between can read. Its keys and vaults are made there, and the server is left with none that work | [`canal.mjs`](agente/src/canal.mjs); [`traslado.mjs`](agente/src/traslado.mjs) | [`enclave.test.mjs`](agente/test/enclave.test.mjs): the whole move, and the way back |
| The agent has no network. What it asks for goes through the Nym mixnet to a public list of hosts, and with the mixnet down or too slow only what saves a loan goes straight | [`puerta/`](puerta/) (Rust): `proxy.rs`, `gestor.rs`; [`docker-compose.plantilla.yml`](deploy/enclave/docker-compose.plantilla.yml) | [`pruebas.rs`](puerta/src/pruebas.rs); [`puerta.test.mjs`](agente/test/puerta.test.mjs) runs the whole enclave without a network |
| The agent's ID on BNB Chain (ERC-8004) belongs to a key in that enclave | [`identidad.mjs`](agente/src/identidad.mjs); [`enclave.js`](web/enclave.js) | [`identidad.test.mjs`](agente/test/identidad.test.mjs) |
| An AI that believes any story can't pay a stranger with the agent's key. It is told no secret, and it never writes the address | [`charla.mjs`](agente/src/charla.mjs); [`robo.mjs`](agente/src/robo.mjs) | [`charla.test.mjs`](agente/test/charla.test.mjs); [`robo.test.mjs`](agente/test/robo.test.mjs) |
| The copilot's answers come from an attested enclave | [`copiloto.mjs`](agente/src/copiloto.mjs): `verificar` | [`copiloto.test.mjs`](agente/test/copiloto.test.mjs) |
| The public data says nothing about which loans are protected, nor how many | [`defensa.mjs`](agente/src/defensa.mjs): `publicar` | [`agente.test.mjs`](agente/test/agente.test.mjs) |

Code and file names are in Spanish; [docs/GLOSSARY.md](docs/GLOSSARY.md) maps them.

## What is real, and what isn't yet

- **On mainnet:** sixteen rescues by 2 January 2027: nine of our own demo loan, five of visitors' and two by [agents of a wallet's own](docs/NEAR.md#an-agent-for-each-person). [The list](https://shield.h10xindex.xyz/verificar.html) has fourteen of them, with their proofs, and [docs/EVIDENCE.md](docs/EVIDENCE.md) the other two. The [first](https://bscscan.com/tx/0x7bfab835b21269242a02968b38f6ebca454fc2f8de01e433cad9500b4fbb66ae) was started by hand. The [second](https://bscscan.com/tx/0x3968b94e4cca0be5adbd4f357aa9f51b61fd7ed3d182a7f244e1d07688b0615b) was automatic, on a Saturday. The [third](https://bscscan.com/tx/0xb7949de7e60b0eac6eb872c4e12a706e9589684aa49a8471881aa7754b6e7634) came from inside the enclave, 81 seconds after the loan crossed its line, with nobody pressing anything. The [fourth](https://bscscan.com/tx/0xd7e3c0a8f11a2ff7b37064d7ebdc20402a6df47d29c6f7d47f70681034aed00e) was launched by a guest with a link, through the button, and took 94 seconds. The [fifth](https://bscscan.com/tx/0xd3593392d60f17c9323cd8e8e91129338eb8f8f53d9b62e0b5c17c24b67fb23f) was automatic again, with the agent behind the mixnet, and told its owner's iPhone. So was the [sixth](https://bscscan.com/tx/0xeff9520de9a09cfb57782d15cf7fd4ff3c2a5f6e1750ab07eb054a5bee71903d), a day later. The [seventh](https://bscscan.com/tx/0xe4944bf333e9e14826b8177d890b0a795504ca77f07f85cf85bf245da6c50882) came from the button that is open to everyone. The [eighth](https://bscscan.com/tx/0xd35ed51fd4518cc62cfd1af804e181749a6ecf16f89663a1123a94dba1e08fd7) was [paid with ZEC](docs/ZEC.md#state): the dollars didn't reach, and the agent sold what it took. The [ninth](https://bscscan.com/tx/0x94cc2b4d36ae9b3864e7dad9d846fa9d9b57abdfe0475fe3a76aa84c6a080adf) saved a loan taken with the money of [our desk](https://bscscan.com/address/0x822256090d049d25142412e931E600D9ddd08507), from a phone, by its first visitor, who was ourselves, and the [tenth](https://bscscan.com/tx/0xbb92385f625cbfe2a7150c2c951877efaa7c04dc385a5c9d1053fa6e810d2431) another an hour and three quarters later. Two more visits followed. On 1 January 2027 came the first two by agents of a wallet's own, for loans [on Lista](https://bscscan.com/address/0x77b616c7b9a7a49a5bb8fad67528b7fe1d27e604) and [on Venus](https://bscscan.com/tx/0x6c48d4bb601cc23dfda05388bea0261b01a3af475f606451214d27d61bd6c106). All of those were set off on purpose, by us or by whoever pressed the button. [The one of Saturday 2 January 2027](https://bscscan.com/tx/0xe9dd561f6f8fa0093b36375900afbb07f768133f304d09ddae8b122aa6ea51fe) was not: [the price fell](docs/QUESTIONS.md#5-has-it-saved-a-loan-from-a-real-fall), and nobody touched anything. That same morning [a fifth visitor](https://bscscan.com/tx/0xb84d1d1a87f2e39d098169fe0cbdce95f65484f38bbae0c31a1d16301507905e), who was ourselves, took a loan against the S&P 500 too far, and it was saved 79 seconds later. Also the confidential payments behind them, three [top-ups of the reserve with shielded ZEC and a withdrawal back to it](docs/ZEC.md#state), the [enclave](docs/ENCLAVE.md), the factory, the watcher, the radar and the verifier. [docs/EVIDENCE.md](docs/EVIDENCE.md) has each claim with its transaction.
- **In your browser:** the night of [«Crash the market»](https://shield.h10xindex.xyz/crash.html), and the app's practice wallet. Lista's contract and our vaults are the real ones, built from their source; the price, the exchange and NEAR Intents' payment are played.
- **Sample data:** the demo of the owner's panel.
- **Live since 24 December 2026:** the agent's requests through the Nym mixnet. [The mixnet's page](https://shield.h10xindex.xyz/nym.html) shows which road each connection took.
- **In use since 25 and 26 December 2026:** the alerts on the owner's phone, the agent's ID on BNB Chain ([number 425733](https://bscscan.com/nft/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/425733)) and the way back to shielded ZEC, with [2 USDC of the reserve](docs/ZEC.md#state).
- **New in v0.19:** the button open to everyone, the robbery, and the study of Lista's liquidations. The API refuses a payment outside the signed rules since the first day ([evidence](docs/EVIDENCE.md)); now anybody can ask for one.
- **New in v0.20:** the AI that visitors talk into giving that order. The order and NEAR's answer are real. The AI is gullible because we told it to be, and [what we told it](agente/src/charla.mjs) is in the code.
- **New in v0.21:** the collateral in ZEC and the app. Both work on mainnet: the collateral paid [its first rescue](docs/ZEC.md#state) on 27 December 2026.
- **New in v0.22:** real money of ours for visitors to borrow with. Each loan it saves is [on the list](https://shield.h10xindex.xyz/verificar.html), apart from ours.
- **New in v0.23:** an agent for each person, and loans that don't say whose they are. The first one was made on 28 December 2026, on a real iPhone. On 1 January 2027 one of them saved its first loan, [in two steps and not in one](docs/EVIDENCE.md), by a mistake of ours that v0.30 puts right.
- **New in v0.26:** the app for iPhone and Android. It has had no outside audit: keep small amounts in it.
- **New in v0.28:** loans with no name on them, in the app. [What has been tried of them, and how](docs/EVIDENCE.md).
- **New in v0.30:** loans against BNB, bitcoin and ether, on Venus. [The first one](docs/EVIDENCE.md) was saved on 1 January 2027, with real money: 5.01 USDC against BNB, taken with MetaMask and paid whole by an agent that Face ID had made two minutes before.
- **Not done yet:** an external review of the contracts. It comes before more people, or more money.

## How it works

```mermaid
flowchart LR
  Owner["Owner<br/>passkey (Face ID)"] -- "signs the policy" --> API["NEAR Intents Agent API"]
  API --> Conf["Confidential balance"]
  subgraph TEE["The enclave (Intel TDX)"]
    Watcher["Watcher (Rust)<br/>Lista every minute"]
    Agent["Agent and keeper (Node)<br/>no network"]
    Door["The door (Rust)<br/>no keys"]
  end
  Watcher -- "plan" --> Agent
  Agent --> Door
  Door -- "Nym mixnet: withdraw,<br/>within the policy" --> API
  Conf -- "pays the sealed address" --> Vault["ShieldVault<br/>(invisible until the rescue)"]
  Door -- "Nym mixnet: createAndDefend,<br/>sent privately" --> Factory["ShieldVaultFactory"]
  Factory -- "CREATE2" --> Vault
  Vault -- "repays only" --> Lista["Lista Moolah (BNB Chain)"]
  Door -- "Nym mixnet: reads" --> Lista
  Web["shield.h10xindex.xyz<br/>live data, signing, verifier"] -. "public data" .- Agent
```

1. **Fund a private reserve.** USDT or USDC in the agent's NEAR Intents confidential balance, sent from BNB Chain, from another network or, with no sender to follow, from [shielded ZEC](docs/ZEC.md). The ZEC can stay in ZEC.
2. **Sign the rules.** The owner's passkey allows one action (withdraw, and one more to sell the ZEC if there is any), a daily budget, and only the sealed addresses of the loan's own vaults. The agent can act inside that policy, never change it.
3. **Seal the vaults.** Each loan gets an invisible vault and reserves for later: the rules are sealed with a random number into each address. Nothing is written to BNB Chain.
4. **Rescue.** When a defense is due, the agent sells the ZEC it takes if the dollars don't reach, and pays the sealed address, and one transaction deploys the vault and repays the debt. No collateral is sold and there is no liquidation penalty.
5. **Prove and move on.** Shield publishes the seal, the rules, the decision and NEAR's receipt of the payment. Anyone can check them, and the loan moves to its next sealed vault.

Outside New York's regular hours Shield plans as if the price were already 10% lower, and starts from Hyperliquid's 24/7 stock perpetual when that trades below Lista's price. That way it pays before a gap, not after it. The details, diagrams and every command: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## What stays private, and from whom

| | Anyone reading BNB Chain | After a rescue | NEAR Intents' operators |
| --- | --- | --- | --- |
| Which loans are protected | **Hidden** | That it was. Whether it still is: **hidden** | Visible: the policy's destinations |
| Whose loan it is, and which others are theirs, [in the app](docs/NEAR.md#a-loan-with-no-name) | **Hidden**: NEAR Intents paid that address, and was paid by it | **Hidden** | Visible: the balance that paid it |
| How much the loan is, and where it breaks | Public, always: it is on Lista | Public | Public |
| The reserve's size | **Hidden** | **Hidden** | Visible |
| The rules | **Hidden** | The used vault's are public; the next one's differ | Not stored there: only a salted hash of each decision |

What we don't hide from you: Confidential Intents is access control, not cryptography, so NEAR Intents' operators can read the reserve. A deposit and a payment close in time and size can be matched. The agent runs in [an enclave](docs/ENCLAVE.md), so not even we can read the rules. But we or Phala could switch it off, and our server's key could allow other code in it, with [a transaction that everyone would see](docs/ENCLAVE.md#what-it-doesnt-prove). And if a price jumps past the limit in a single update, nobody can act in time. All of it, with what each attacker gains: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Run it

```bash
# each line from the repository's root
cargo test --locked                                                                      # the watcher, the radar and the plan (Rust)
(cd puerta && cargo test --locked --no-default-features --features standin)              # the agent's way out, with a stand-in for the mixnet (Rust)
(cd agente && npm ci && npm test)                                                        # the agent and the website (Node 24)
(cd contracts && npm ci && npm run moolah && npm test && npm run integracion)            # the contracts against Lista's real code, and a whole rescue on a local chain
```

The [public checks](https://github.com/sentinel-shield-bnb/sentinel-shield/actions) run all of these on every change.

On a Linux server with systemd, each installer builds, tests and installs with its own user and a strict sandbox:

```bash
bash deploy/instalar.sh          # watcher, agent and defense service
bash deploy/instalar_web.sh      # the website, behind Caddy
bash deploy/enclave/enclave.sh   # optional: the agent in an attested enclave on Phala Cloud (docs/ENCLAVE.md)
```

Configuration lives outside the code, in `/srv/shield/config/`, and secrets are typed at hidden prompts: [`shield.env`](deploy/config-examples/shield.env.example) (BNB Chain RPC), [`agente.env`](deploy/config-examples/agente.env.example) (Agent API key) and [`copiloto.env`](deploy/config-examples/copiloto.env.example) (optional). The first commands an owner uses:

| Command | What it does |
| --- | --- |
| `shield-agente deposit --from usdc --chain base --amount 5` | Funds the reserve from another network, with no link to the loan on BNB Chain |
| `shield-agente deposit --from zec` | Funds it from a shielded Zcash balance, with a page that has the QR code and follows the money |
| `shield-agente zec on` | Lets the agent sell ZEC for dollars inside the confidential balance, when a rescue needs them; one Face ID signs it |
| `shield-agente deposit --from zec --keep` | ZEC from a shielded balance that stays in ZEC, behind the loan |
| `shield-agente protect --market <id> --borrower <addr>` | Seals the loan's vaults; one Face ID signs them |
| `shield-agente mode live` | Lets the defense pay. In simulation, the default, it only computes and logs |
| `shield-agente cash-out --to <u1…> --amount 5` | Takes money out of the reserve, to a shielded Zcash address or a wallet on BNB Chain. Two Face IDs: to open that way out, and some minutes later to close it |
| `shield-agente panel`, `auditor` | The owner's private panel, and an expiring link for an auditor that shows no rules and no exact balance |
| `shield-agente identity register` | Gives the agent its ID in BNB Chain's registry (ERC-8004) |
| `shield-agente guest open` | In the enclave: opens the website's button to everyone, for small, real rescues of your loan. `guest new` makes a link for somebody in particular |
| `shield-agente trial deploy`, `trial open` | In the enclave: the desk that lends visitors some 25 USDC of yours for half an hour. `trial close` takes no more of them, and `trial empty` brings the money back |
| `shield-agente people open` | In the enclave: lets others have an agent of their own in it, 25 at most unless `--max` says otherwise. `people check` asks NEAR Intents first whether it would take one, and signs nothing |
| `shield-agente talk` | In the enclave: the AI that visitors try to fool. `talk on` and `talk off` open and close it; `talk "..."` tries one message, and `talk test` ten |
| `shield position --market <id> --borrower <addr>` | The loan's health and what Shield would repay |

## Repository

```
contracts/         ShieldVault, its factory, Venus's adapter and the visitors' desk (Solidity), tests against Lista's Moolah, verification input
agente/            NEAR Intents agent, keeper, invisible vaults, defense loop, copilot (Node)
bin/shield/        the watcher's commands and services (Rust)
crates/lista/      Lista's contracts, NYSE's calendar, defense maths, the radar and its history (Rust)
puerta/            the agent's only way out, through the Nym mixnet (Rust)
web/               the website and the dapp: plain HTML, CSS and JavaScript, nothing from third parties
movil/             the app for iPhone and Android: a wallet whose key never leaves the phone, around the dapp (Expo)
deploy/            installers, systemd units, Caddy site, verification and publishing scripts, the enclave's image
estudio/           every liquidation of a stock-backed loan on Lista, played again with a reserve (Node)
verify.mjs         checks all of it from outside, with nothing to install (Node)
docs/              questions, problem, threat model, security, architecture, enclave, mixnet, evidence, ZEC top-ups, business and roadmap, glossary
```

| Contract | On BNB Smart Chain |
| --- | --- |
| `ShieldVaultFactory` | [`0x93C4565eBB6996BC030525E4a87787A46AdDefED`](https://bscscan.com/address/0x93c4565ebb6996bc030525e4a87787a46addefed#code), verified on BscScan and [Sourcify](https://repo.sourcify.dev/56/0x93c4565ebb6996bc030525e4a87787a46addefed). `npm test` recompiles it and fails unless the bytecode is the same, byte for byte |
| `TrialDesk` | [`0x822256090d049d25142412e931E600D9ddd08507`](https://bscscan.com/address/0x822256090d049d25142412e931e600d9ddd08507#code), verified on BscScan and [Sourcify](https://repo.sourcify.dev/56/0x822256090d049d25142412e931e600d9ddd08507), and so is [the code of its accounts](https://bscscan.com/address/0xd70483235fb68268bdad20d34144e0f9d244d2dc#code): the visitors' desk. Whoever empties it, its money goes to one wallet, written in it when it was made |
| `VenusAdapter`, and the factory over it | [`0x1a312C86a6B325FB0951934B3fEcD3a20221CC7a`](https://bscscan.com/address/0x1a312c86a6b325fb0951934b3fecd3a20221cc7a) and [`0x9Ef929eb6e644D0771271987884d89c3a7e0553D`](https://bscscan.com/address/0x9ef929eb6e644d0771271987884d89c3a7e0553d). The enclave put them there on 1 January 2027. Verified on BscScan and Sourcify ([one](https://repo.sourcify.dev/56/0x1a312c86a6b325fb0951934b3fecd3a20221cc7a), [the other](https://repo.sourcify.dev/56/0x9ef929eb6e644d0771271987884d89c3a7e0553d)). Their addresses come out of their code, and `npm test` in `agente/` works them out again |
| Vaults used so far | [The list](https://shield.h10xindex.xyz/verificar.html), each with its proof. The first was [`0x3A2B…1a70`](https://bscscan.com/address/0x3A2BdDFDdc03D4340D93D636412B90d53B611a70) |

Main dependencies: [`alloy`](https://github.com/alloy-rs/alloy) and SQLite in Rust; NEAR's official [Agent API SDK](https://www.npmjs.com/package/@near-intents-agent-api/sdk) 0.9.8, `ethers` 6.17 and Phala's `dcap-qvl` in Node; Nym's [`nym-sdk`](https://crates.io/crates/nym-sdk) 4.0.0 in the door, and its [`mix-tunnel`](https://www.npmjs.com/package/@nymproject/mix-tunnel) 0.3.7 in the browser; [`ethereumjs`](https://github.com/ethereumjs/ethereumjs-monorepo) 10.2 for the copy of the chain that can be crashed; solc 0.8.34 and Hardhat for the contracts. Outside services: a BNB Chain RPC, the Agent API, Uniswap and PancakeSwap from the visitor's own wallet, SQD's public archive (the radar's history), Hyperliquid's public prices for the study and the optional copilot, NEAR AI Cloud and NVIDIA's attestation service, and for the enclave, Phala Cloud, a contract on Base and the Nym mixnet.

## Built with the help of AI

We used Claude, Anthropic's AI, as help in this project: with the code, its tests and these documents. The decisions, the money and the signatures are ours. Nobody has to take our word for the result: `node verify.mjs` checks it.

## More

[Eight questions you may have](docs/QUESTIONS.md) · [The problem, with sources](docs/PROBLEM.md) · [NEAR Intents](docs/NEAR.md) · [Top-ups in ZEC](docs/ZEC.md) · [The enclave](docs/ENCLAVE.md) · [The mixnet](docs/NYM.md) · [Security](docs/SECURITY.md) · [Business model and roadmap](docs/BUSINESS.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
