# Shield threat model

This document says what Shield keeps private, from whom, what it cannot hide, and what an attacker gains by compromising each part. It covers the code in this repository as deployed at https://shield.h10xindex.xyz, version 0.30.1. Where it matters it says two things: how it is while the agent runs on our server, and how it is once it runs in its enclave ([ENCLAVE.md](ENCLAVE.md)). Since 24 December 2026 it does, and [the enclave's page](https://shield.h10xindex.xyz/enclave.html) lets anyone check it.

Short version: **Shield hides who is defended, with how much and by which rules, until the moment it defends. It never puts the owner's money in a place where anyone but the owner's own loan can use it.** What it does not hide, and what still has to be trusted, is listed in [Residual risks](#7-residual-risks) without softening.

---

## 1. What Shield protects

### Privacy assets

| ID | Asset | Why an attacker wants it |
| --- | --- | --- |
| P1 | **Which loans are defended** | A liquidator hunting positions near their limit skips the defended ones and pushes the price on the undefended ones. |
| P2 | **The reserve's size** | Knowing exactly how much can be repaid tells an attacker how far the price must move to overwhelm the defense. |
| P3 | **The rules** (forecast drop, trigger, target) | They say exactly when Shield will act and how much it will repay, so an attacker can time a move just before or beyond them. |
| P4 | **The link between the owner and the agent** | It turns a private reserve back into a labeled wallet. |
| P5 | **The loan facts sent to the risk copilot** | Debt, collateral and reserve are the same information as P1 to P3. |
| P6 | **Whose a loan is**, for whoever fills a wallet made here through an agent of their own, and for every loan of the app for phones | A wallet with a name is a list of what somebody has, what they owe and when they can be squeezed. |

### Security assets

| ID | Asset | Failure we must prevent |
| --- | --- | --- |
| S1 | The reserve (NEAR Intents confidential balance) | Paid anywhere except the owner's own loans |
| S2 | Money in a vault | Spent on anything except repaying that loan or returning to the owner |
| S3 | The owner's authority (passkey) | Policy changed, agent unfrozen or grant issued without the owner |
| S4 | The loan's health | Liquidation that a funded, armed Shield should have prevented |

---

## 2. Parties and trust boundaries

```mermaid
flowchart LR
  subgraph Owner["Owner's phone"]
    PK["Passkey (Face ID)"]
  end
  subgraph Server["Shield server (isolated user, hardened systemd)"]
    W["Watcher (read-only)"]
    A["Agent + keeper key + seals"]
    C["Copilot client"]
  end
  subgraph NEAR["NEAR Intents"]
    API["Agent API (Intel TDX VM)"]
    FAR["Confidential balance on intents.far"]
  end
  subgraph AI["NEAR AI Cloud"]
    TEE["Model in TEE (TDX + NVIDIA CC)"]
  end
  subgraph BSC["BNB Smart Chain (public)"]
    L["Lista Moolah"]
    F["ShieldVaultFactory"]
    V["Vault (exists only after a rescue)"]
  end
  PK -- "signs policy" --> API
  A -- "grant token: act within policy" --> API
  API --> FAR
  FAR -- "withdraw to sealed address" --> V
  A -- "keeper: createAndDefend" --> F
  F --> V
  V -- "repay only" --> L
  W -- "reads" --> L
  C -- "numbers only" --> TEE
```

| Party | Trusted for | Not trusted for |
| --- | --- | --- |
| Owner | Everything about their own money | (they are the principal) |
| Shield server | Availability, keeping seals and the reserve size private. With the enclave defending, only serving the website | Moving money anywhere but the owner's loans: the policy and the contracts prevent it |
| Phala Cloud, once the agent runs there | Keeping the machine on, and its hardware out of an attacker's hands | Reading or changing the agent: the memory and the disk are encrypted, and the owner's phone checks what runs before trusting it |
| NEAR Intents (Defuse, FAR validators, Agent API) | Enforcing the owner-signed policy; confidentiality of balances and intents | Nothing beyond that; see R3 |
| 1Click solvers | Settling withdrawals | They see intents in plaintext; see R3 |
| NEAR AI Cloud | Running the attested model | The host is not trusted: every answer is checked against a fresh attestation |
| BNB Chain | Executing contracts as written | Privacy: everything on it is public |
| BSC RPC providers (on the server, the one in `BSC_RPC_URL`; in the enclave, public ones without an account; and the private one that takes the rescues) | Answering reads honestly; the private one, keeping a rescue out of the mempool | Privacy: they see every request Shield sends them, from an exit of the mixnet once the agent is in the enclave; see R14 |
| Nym's gateways and mix nodes, with the enclave | Carrying what the agent asks for | Reading it: TLS ends at the agent. The entry sees that this machine uses Nym, the exit sees which services someone calls; see R16 |
| Website visitors | Nothing | They only get public data |

---

## 3. Adversaries

| ID | Adversary | Capability |
| --- | --- | --- |
| A1 | **Chain observer** (analytics, curious public) | Reads every BNB Chain transaction, the website and the GitHub repository |
| A2 | **Liquidator or price pusher** | A1, plus capital to move a thin off-hours market and bots to liquidate the moment a loan crosses its LLTV. Lista chooses who may liquidate our demo loan's market, three addresses today; pushing the price takes no permission |
| A3 | **Mempool searcher** | Sees pending BNB Chain transactions and can order its own around them |
| A4 | **Server attacker** | Full control of the `shield` user, or of the whole host |
| A5 | **Keeper key thief** | Only the keeper's private key |
| A6 | **Infrastructure insider** | Operator access at NEAR Intents (FAR, Defuse, a solver) or at NEAR AI's host |
| A7 | **Phisher** | Sends the owner a fake signing link or page |
| A8 | **BSC RPC provider** | Sees every read and call Shield's server sends it, with their timing and the API key: which positions it reads, which addresses it asks about, and any transaction it is asked to simulate or estimate before it is sent |
| A9 | **Enclave host** (Phala, its data centre, or someone who breaks into either) | Starts, stops and copies the machine; sees its encrypted disk and its traffic; can run another version of the software and pretend it is the agent |
| A10 | **Network observer** (the host's carrier, a state, whoever runs one of the services the agent calls) | Sees which addresses talk to which, when and how much, on the part of the network it watches |

---

## 4. Who sees what, and when

**Before protection.** The loan is an ordinary Lista position. The reserve sits in the agent's confidential balance on `intents.far`, a permissioned chain with no public RPC. A1 sees the funding deposit on BNB Chain; see R1.

**After protection, before any rescue.** `protect` draws a random 32-byte nonce, seals the rules with it and computes the vault address with CREATE2. The owner signs that address into the policy. **Nothing is written to BNB Chain.** The address exists only:
- in the policy inside the Agent API;
- in the agent's state on the server (`data/agente/prestamos.json`, mode 600);
- on the owner's screen when signing.

The website says nothing about sealed loans, not even how many there are.

**At a rescue.** Two public events on BNB Chain, seconds to minutes apart:
1. A NEAR Intents withdrawal pays the sealed address.
2. The keeper calls `createAndDefend`, which deploys the vault, emits `VaultCreated` (with the seal) and `Defended` (with the repayment), and repays.

**Worked example: the first mainnet rescue (19 December 2026).** Before it, the demo loan (0.2878 NVDAB, 19.00 USDC borrowed) had nothing on BNB Chain tying it to a defense. Then:
1. a NEAR Intents withdrawal paid 2 USDC to `0x3A2B…1a70`, an address with no code and no history ([transaction](https://bscscan.com/tx/0x0786281e0436695c6df2fa4f58abc7c22834ea33619fe283b303063325de1262));
2. one keeper transaction deployed the vault there and repaid 2 USDC: debt 19.00 → 17.00 ([transaction](https://bscscan.com/tx/0x7bfab835b21269242a02968b38f6ebca454fc2f8de01e433cad9500b4fbb66ae)). It was triggered by hand for the demo; the loan was well below its trigger.

[«Crash the market»](https://shield.h10xindex.xyz/crash.html) lets anyone play it, with what everyone else can see next to it.

**After a rescue.** Shield publishes that loan's seal, nonce and rules in `datos/defensa.json`, so anyone can check that the vault and its rules were fixed before the owner signed. Since v0.15 it also publishes NEAR's receipt of the payment and the decision behind it, whose hash the payment carried: see R15. The **reserve's remaining size is never published**. The file holds only what proves each rescue: an entry looks the same whether or not the loan has another sealed vault, so it does not say if the loan is still defended.

| Information | A1 / A2 before protection | After protection, before a rescue | After a rescue | Shield server | NEAR Intents insider (A6) |
| --- | --- | --- | --- | --- | --- |
| Loan exists (debt, collateral) | Yes (Lista is public) | Yes | Yes | Yes | No, unless linked |
| Whose it is (P6), with an agent of their own | No: NEAR Intents paid it | **No** | **No** | No: the enclave does | Yes: the balance that pays it |
| Loan is defended (P1) | No | **No** | Yes | Yes | Yes (destination in the policy) |
| Reserve size (P2) | Only the funding deposit (R1) | **No** | **No** | Yes | Yes |
| Rules (P3) | No | **No** | Yes, for that seal (R2) | Yes | No: the address and, with each payment, the salted hash of a decision |
| Vault address | No | **No** | Yes | Yes | Yes |
| Copilot inputs (P5) | No | No | No | Yes | No; NEAR AI's host sees ciphertext only |

The server's column is for a defense that runs on the server. Once the enclave defends, the server holds what is public, two files encrypted for the owner and the auditor, and the enclave's address: the rules, the vaults, the reserve's size and what the copilot is asked become a «No». It still knows which loan it used to defend, and everything else it learned before the move; that is why the enclave makes its keys, rules' seals and vaults again instead of copying them.

---

## 5. Threats and how Shield answers them

| Threat | Adversary | Answer in Shield | Where it lives or is tested |
| --- | --- | --- | --- |
| Spot defended loans on-chain before they are defended | A1, A2 | Invisible vaults: the address depends on a secret seal; nothing is deployed until a rescue; a rescue without funds reverts and leaves nothing behind | `contracts/src/ShieldVaultFactory.sol`; contract test "invisible vault"; integration test |
| Size up the reserve | A1, A2 | The reserve is a NEAR Intents confidential balance; the website and logs never print it | `agente/src/defensa.mjs` `publicar()`; agent test "does not publish the reserve" |
| Learn the rules before a rescue | A1, A2 | Rules are inside the seal; only a hash is ever on-chain, and only after the rescue | `agente/src/sello.mjs` |
| Steal the reserve from the server | A4 | The grant only allows `withdraw` of USDT or USDC to the sealed vault addresses the owner signed (and, with ZEC behind the loan, `swap` inside the confidential balance: R23), within a daily budget, a per-payment maximum and an hourly rate. Anything else is refused by the Agent API (`policy_destination_denied`, refused on mainnet) | Policy signed with the passkey; mainnet test-destination |
| Steal money from a vault | A4, A5, anyone | `defend` can only repay that borrower's debt in that market; `withdraw` can only pay the owner; no admin, no upgrade, no Moolah authorization | `contracts/src/ShieldVault.sol`; 14 contract tests against Lista's real Moolah |
| Abuse the keeper key | A5 | It only pays gas. `createAndDefend` and `defend` can only repay debt; at worst the thief wastes the keeper's BNB | Contract design; key file mode 600 |
| Drain the reserve by forcing rescues | A2 | A rescue moves the owner's money into the owner's own loan, reducing their debt. No value leaves the owner | By construction |
| Deploy someone's vault with a leaked seal | A1 | Harmless: it is the same vault, and its money can still only repay that loan or go back to the owner | `createVault` is permissionless by design |
| Change the policy, unfreeze or issue grants | A4 | Only the owner's passkey can: P-256 key bound to `shield.h10xindex.xyz`; the API checks every owner signature | Agent API; `agente/src/dueno.mjs` |
| Trick the owner into signing something else | A4, A7 | The passkey is bound to Shield's origin, so a look-alike site cannot use it. The agent checks with the official SDK that the challenge commits to exactly the policy on screen, and refuses a policy hash that does not commit to it. The signing page then recomputes the challenge, the policy hash and every new vault address on the phone, says who those vaults can give their money back to, which is part of what each address comes from, and words the policy itself; on any mismatch it removes the button | `verifyAgentCreateIntent`, `verifyPasskeyChallenge`; `web/reto.js` (tested against NEAR's SDK and tampered requests); residual R5 |
| Steal or leak the API key, grant token or AI key | A4 | Files are root:shield 640 or shield 600. Each service sees only what it needs: the watcher cannot see the agent's key, neither service can see the copilot's key. Secrets never reach the repository: `publicar_github.sh` scans for their actual values before every push | `deploy/*.service`, `deploy/publicar_github.sh` |
| Read the copilot's prompt or forge its answer | A6, A4 | Only numbers are sent, never addresses. Every answer must carry a NEAR AI signature over the exact request and response, from a key attested right now (Intel TDX quote with our nonce, NVIDIA NRAS with our nonce). Unverified answers cannot be applied | `agente/src/copiloto.mjs`; copilot tests with fake TEE servers |
| Make the copilot act | A4, prompt injection | It cannot: it returns strict JSON, Shield recomputes its numbers, and only the owner's signature applies a proposal | `aplicarPropuesta()` |
| Have a visitor sign something they didn't mean, in the app | A4, A7 | The page writes each transaction itself, for the exact amount typed: no open allowance, no message to sign, no address that comes from a server. Lista's, Uniswap's and PancakeSwap's contracts are written in the code, and each transaction is tried on the chain before the wallet is asked. What a rewritten page could do is in R24 | `web/lista.js`, `web/usar.js`; `lista-web.test.mjs`, against ethers |
| Learn whose a loan is, by following its wallet back | A1, A2 | With an agent of their own, that wallet's money comes from NEAR Intents, in a round amount and, if they like, at a random moment. What was sent in, and from where, isn't on BNB Chain next to it. What can still be guessed is in R26 | `agente/src/personas.mjs`; `personas.test.mjs` |
| Learn whose a loan of the app is, or which ones are the same person's | A1, A2 | Each lives at an address of its own, out of their words and tied to nothing. NEAR Intents pays it and is paid by it, each time through another address. What is asked about it goes through the enclave and the mixnet, one address at a time. What can still be guessed is in R28 | `web/sinnombre.js`, `movil/src/nucleo/llaves.ts`; `personas.test.mjs`, `lista-web.test.mjs` |
| Have the phone sign, for the address of a loan, something else than what it shows | A4, A7 | The app reads the transaction by itself, step by step, and shows all of them. It signs only for its own addresses, and hands them over to one contract and no other. What it doesn't know, it says, and asks for Face ID again. The enclave reads every step as well, and refuses what would send money to anybody else | `movil/src/nucleo/puente.ts`, `lectura.ts`, `hoja.ts`; `movil/test`; `agente/src/planes.mjs`: `revisarPasos`; `planes.test.mjs`, with every address changed, one at a time |
| Keep a transaction that somebody signed and use it against them | A3, A9 | It goes from that address to itself, with a floor and an end for each swap, and its dollars go to its owner's own balance: the enclave refuses, before any money leaves, whatever isn't like that. What can be done with it is to send it, or not | `agente/src/planes.mjs`; `personas.test.mjs` |
| Reach somebody else's agent, or the owner's, with a passkey of one's own | A7, anyone | The channel works out which passkey signed. Its session reads one folder and knows a short list of orders; the owner's orders don't exist there, and the owner's session doesn't reach them | `agente/src/canal.mjs`, `enclave.mjs`; `personas.test.mjs` |
| Have somebody sign rules that let their agent pay another | A4, A9 | The page works out the hash of the rules and each vault's address again, and signs only if every address is their wallet, one of their loans', a vault of theirs, or the one they typed to leave to | `web/privado.js`, `web/reto.js`; `personas.test.mjs`, and in a browser with an enclave that lies |
| Take the money that the visitors' desk lends | anyone | A visitor's account can only trade on a fixed route, borrow, repay and give back. No function takes an address, and nothing goes out of it but to Lista, the exchange or the desk, whose only way out is its owner's wallet. What trading against it could give is in R25 | `contracts/src/ShieldTrial.sol`; `ShieldTrial.test.cjs`, with random visitors |
| Send the reserve to an address of the attacker's, with `cash-out` | A4, A7 | It takes the owner's passkey, twice. The rules it signs open one address and just enough budget, for some minutes, and the phone shows that address. In the enclave's console it refuses to sign for one that wasn't typed there in the last half hour | `agente/src/retirada.mjs`, `web/reto.js`; `retirada.test.mjs`, `dueno-web.test.mjs` |
| Read the owner's alerts, send false ones, or use them to make the enclave call somewhere | A7, A9 | Each is encrypted for one device and signed with a key made in the enclave, and a browser takes them from no other. A device is added with a request encrypted under the panel's key, good for five minutes and once, and only Apple's, Google's, Mozilla's and Microsoft's services are accepted: the door opens no other | `agente/src/alertas.mjs`; `alertas.test.mjs`, with RFC 8291's own example |
| Get around the server's isolation | A4 (`shield` user) | Dedicated user with no shell or groups. systemd sandbox: `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `InaccessiblePaths`, no local or private networks, `NoNewPrivileges`, kernel protections. Checked by the installer on every install | `deploy/instalar.sh`, `deploy/*.service` |
| Serve malicious code to the owner page | A4, supply chain | Static files owned by root (the `shield` user cannot change them). Strict CSP, no inline scripts, and nothing from third parties: the site serves its own fonts | `deploy/shield.caddy`, `deploy/instalar_web.sh` |
| Fake a rescue in the public record, or its reasons afterwards | A4 | Visitors verify rescues in their own browser: seal, CREATE2 address, `VaultCreated` and `Defended` events against a public RPC; the payment against NEAR's transparency log; and the decision against the hash that payment carried, computed again from its own readings | `web/verificar.html`, `web/near.js`; agent tests against ethers and against a log built like NEAR's |
| Talk the AI on the website into paying them (prompt injection) | anyone | It works, and it is meant to: the AI believes any story and gives the order. NEAR Intents refuses it, because the signed rules don't name that address. The AI has no tool but that order, which anybody can give without it; it is told no secret, and the address is read from the visitor's message, never from the model's | `agente/src/charla.mjs`, `robo.mjs`; `charla.test.mjs`, `robo.test.mjs`; https://shield.h10xindex.xyz/near.html |
| Pay a stranger through Shield's own site (a forged top-up link) | A7 | A top-up's link carries only a random number. The page reads the address from a file the server writes under it, after getting it from NEAR Intents, so a made-up link opens nothing | `agente/src/depositos.mjs`, `web/zec.js` |
| Pass another machine, or another version of the code, off as the enclave | A9, A4 | The phone and the enclave's page ask for an attestation with a number of their own. It must carry Intel's signature, the measurements of dstack's published system, the published compose and the owner's passkey, and commit to the agent's key and to the channel's. The disk's keys are only given to the compose hashes that the app's contract on Base allows | `web/tee.js`, `agente/src/tee.mjs`; `tee.test.mjs`, with each part forged |
| Give orders to the enclave, or read the ones the owner gives | A9, A4, A7 | One passkey opens the channel, and its hash is in the attested compose. Each session signs a challenge with both ends' keys and a number used once; messages are encrypted and numbered, so none can be read, changed, repeated or dropped unnoticed | `web/canal.js`, `agente/src/canal.mjs`; `enclave.test.mjs` |
| Bring in a key or a vault that the server already knew | A4 | The move carries the agent's number, the factory, the published rescues and the loans' names. The enclave makes its own key, keeper and vaults, and the first rules the owner signs there drop every destination made elsewhere | `agente/src/traslado.mjs`; `enclave.test.mjs`, the whole move |
| Get the same rescue paid twice, by the server and by the enclave | A4, a mistake | One key works at a time: whoever takes the defense revokes every other key at NEAR Intents, and the server's service does not start while the enclave defends | `take-over`; `enclave.test.mjs`; `deploy/instalar.sh` |
| Link a loan to its vault, or tell which loan is defended, from Shield's own RPC traffic | A8 | A vault's address is computed on the server with CREATE2; the factory is checked once with a made-up loan and seal, never a real one. The watcher reads each protected loan among other borrowers', in calls that are the same whichever loan is defended: on the server, all the ones the radar knows; in the enclave, a hundred drawn with a secret of its own, which is what the mixnet carries in time. Before a rescue is due, nothing asks for a sealed vault's code or balance: prefunds and simulations use what was recorded. A rescue is simulated and its gas estimated only on the private RPC; if it cannot, its revert protection keeps a failing rescue (and its seal) off the chain | `agente/src/keeper.mjs` (`direccionSellada`, `simular`, `gasPrivado`), `crates/lista/src/lectura.rs` (`posicion_cubierta`); tests `keeper-privado.test.mjs`, "before a rescue is due…", `a_position_read_inside_the_cover_comes_out_of_its_place` |
| Tell from the network where the agent runs, or that a payment or a rescue is coming | A8, A9, A10 | The agent has no network: what it asks for leaves through the Nym mixnet with constant cover traffic, from an exit that changes every few hours. The public account of that traffic has whole days, rounded, and no count for what is only asked around a payment | `puerta/`, `agente/src/puerta.mjs`; the door's tests, `puerta.test.mjs`; [NYM.md](NYM.md) |
| Send the agent's keys out from inside, with a poisoned library | supply chain | Whatever runs next to the keys has no network. The door opens connections to ten services' hosts and refuses any other name | `puerta/src/proxy.rs`, `puerta/flujos.json`; `puerta.test.mjs` runs the whole enclave without a network |

---

## 6. Assumptions

1. **NEAR Intents enforces the policy** the owner signed, and runs the Agent API as documented: in an attested Intel TDX VM, with TLS ending inside it.
2. **NEAR Intents keeps the confidential balance confidential.** Per its own documentation this is **access control, not cryptography**: FAR's operators and Defuse can read confidential state, and the 1Click solver layer sees each intent in plaintext.
3. **Intel and NVIDIA attestation roots are sound**, for the copilot's checks and for the agent's own enclave, and nobody has physical access to that enclave's processor who would use it to take its secrets out: that has been done in laboratories with this kind of hardware.
4. **The owner reads what they sign** on the signing page.
5. **Lista keeps repayments open** when a stock's market switch is off. If Moolah itself is paused, `repay` reverts and the rescue fails without losing anything (a contract test covers it); Shield retries after its cooldown.

---

## 7. Residual risks

Each one is stated plainly, with what reduces it today and what is planned.

**R1. Funding and payouts on public chains can be matched.** NEAR Intents' documentation states that cross-chain deposits and withdrawals are public on their own chains and can be matched by amount and timing.
- A reserve funded from the borrower's own wallet links the borrower to a NEAR Intents deposit address. **This is what happened in our mainnet demo**: the 4 USDC came from the borrower's wallet, and the keeper's gas was also funded from it. The rescue itself then made the link public, as every rescue does by design.
- *Today:* `deposit --chain base` (or any network NEAR Intents takes) gives a deposit address on another network. NEAR Intents converts the money on the way and it lands in the confidential balance as BSC USDC or USDT, so on BNB Chain nothing ties the reserve to the borrower: the money first appears there when it leaves for a vault. Fund it ahead of time and from a wallet unrelated to the loan.
- *Today (v0.11.0), the keeper too:* `keeper new` prepares a keeper wallet that has never touched the owner's, and `keeper fund --chain base` funds it through 1Click: USDC sent on Base arrives as BNB from NEAR Intents' BSC wallets, which everyone shares. The new keeper takes over only once it has gas, and `keeper retire` sends the old one's BNB back to the owner, never to the new keeper. The gas does not come from the agent: the policy has no per-asset destinations, so allowing the keeper as a destination would let a compromised server move reserve USDC there. The service checks the keeper's gas every hour and warns when it covers fewer than five rescues.
- *Today (v0.15), from shielded ZEC:* `deposit --from zec` takes ZEC from a shielded Zcash balance, which has no sender to follow: Zcash shows only what the one-time address receives. The flow and its limits: [ZEC.md](ZEC.md).
- *What remains:* the deposit is public on its own network, and a deposit and a payout close in amount and time can still be matched across networks. NEAR Intents' public status ties a deposit address to the number of the account it credits, never to its balance or its payments.
- *The payout and the rescue:* without more, the NEAR Intents payment to the sealed address lands seconds before the rescue, so someone watching every withdrawal could tell that a rescue is coming (not for which loan). *Today (v0.11.1):* `prefund on` sets money aside in the invisible vault ahead of time, at a random moment one to 24 hours after the vault becomes the loan's, with an amount sized from the rules plus a random 20 to 50 %. On the day of the rescue only the keeper's transaction appears, and it uses everything set aside, so a spent vault is not left holding money that would show the loan is still defended. *What remains:* a NEAR Intents payment to an address with no code, which then sits there, marks that address as a probable Shield vault, though not for which loan or when; and if a defense needs more than was set aside, the rest is paid right before the rescue as usual.

**R2. Rules become public after a rescue.** The published rules are what make the rescue provable. Used again, they would tell an attacker when that vault acts next, and its known address would show every new payment into it.
- *Today (v0.10.2):* `protect` seals reserve vaults along with the first, and the owner signs them all at once. After each rescue the loan moves to the next one: the published vault is spent, the next defense comes from an address nobody knows, and its rules are moved by a random step (trigger up to 1 point earlier, forecast drop up to 2 points larger), so the published rules are not exactly the next ones. *Since v0.17* no vault takes rules that another vault of the same loan has had. Before that the step could be none at all, one time in nine, and it happened to the vault that followed the rescue of 24 December 2026: we sealed new ones. The public data still counts the loan among the sealed ones without saying which, so a rescued loan does not show whether it is still defended.
- *What remains:* the step is small and its range is public in this code, so an attacker who saw one vault's rules can bound the next ones. When the reserve of vaults runs out the last one keeps working in the open until `reseal`. And when the money runs short, the last payment is smaller than the published rules call for, which tells whoever does the sum that little is left behind the loan. The owner's panel asks for a top-up at that moment.

**R3. Insiders at NEAR Intents can see confidential state.** FAR operators and Defuse can read balances and the policy, sealed destinations included, and solvers see the withdrawal intent at rescue time.
- *Today:* Shield relies on NEAR Intents not colluding with liquidators. It says so here and does not claim more.
- *Today (v0.15):* with each payment NEAR Intents gets the address, the amount and the salted hash of the decision. Until then the reason travelled in words in the execution's note: the forecast, the trigger and the target.
- *Not planned:* removing this trust needs cryptographic confidentiality at NEAR's layer, not in Shield.

**R4. A compromised server loses privacy, not money.** An attacker who owns the host can:
- read the seals, the reserve size and the evidence files;
- pay sealed vaults up to the daily budget, which still only repays the owner's loans;
- stop defending.

They cannot redirect funds or change the policy.
- *Today:* the hardening listed above; the owner can freeze the agent with the passkey; the recovery code lets the owner deploy a vault and withdraw.
- *Today (v0.10.6):* `key-grant` replaces the bearer grant token with a key-bound credential (Agent API workload identity, `public_key`): an Ed25519 key generated on the server, whose public part the owner signs into a grant; the phone recomputes NEAR's grant message and shows the key's fingerprint to compare with the server's. Every request of the agent then carries a proof the key signs for that exact request (method, URL, body, idempotency key), spent on first use. `revoke-token` revokes the old token grant and deletes it, so no bearer secret is left on the server.
- *Today (v0.16), the agent inside an attested enclave* (Intel TDX on Phala Cloud): the keys, the rules and the vaults are made there and never leave it, so a compromised server finds none of them. It can still serve a false website (R5) or stop bringing the enclave's files to it. How the phone checks the enclave, what moves and what doesn't: [ENCLAVE.md](ENCLAVE.md).
- *What remains:* while the agent runs on the server, a full compromise can read all of this and use its key until the owner freezes the agent. In the enclave, trust moves to Intel's hardware and to the code; the keys of its disk come from Phala's key service, which obeys the app's contract on Base. Until that contract is handed over or frozen, a key kept on our server (`/srv/shield-tee/propietario.json`, root only) can allow another version there. That takes a public transaction and doesn't fool the phone, which pins the version the website and the repository publish.

**R5. The owner must still read what the phone shows.** A passkey signs only a 32-byte challenge, so a compromised server could try to show one thing and ask for a signature over another. Since v0.10 the signing page does not trust the server's summary. Before it enables the button, it recomputes on the phone, with no libraries ([`web/reto.js`](../web/reto.js)):
- the challenge, from the NEAR wallet request or off-chain message it hashes;
- the policy hash inside that message, from the policy itself, for this agent and revision. In NEAR's owner message it must sit in a top-level field, next to the right action, agent and revision, so a hash tucked into a nested free-text field never counts;
- the address of every new vault, from its seal and rules.

Then it words the policy from the policy itself. If anything does not match, the button disappears. What remains:
- the page cannot tell whether an older destination is the owner's own wallet: it labels it so the owner checks it;
- the page's own code is served by the same server, root-owned and outside the agent's sandbox. A compromise that rewrites the page itself is covered only by the passkey being bound to Shield's origin and by the owner's attention.

`shield-agente check-signing` runs the same checks against NEAR's live API without signing anything.

**R6. A rescue transaction in the public mempool would show itself before it lands.** A3 could see `createAndDefend`, with its seal, a few seconds early. A searcher cannot redirect the money (the vault can only repay), but if the loan were already above its LLTV a liquidator could try to front-run the repayment. Shield's triggers sit well below the LLTV for this reason.
- *Today (v0.10.4):* the keeper signs each rescue and sends it first to a private BNB Chain RPC (BlockRazor's free *fullprivacy* endpoint by default, which forwards it straight to block builders and discloses nothing to searchers). If that RPC cannot be reached, or does not get it into a block within 90 seconds and the call would still succeed, the same signed transaction goes to the public network: one nonce and one hash, so it cannot run twice. `BSC_SEND_RPC_URL` in `shield.env` picks another private RPC or turns this off.
- *What remains:* the private RPC operator and the builders see the transaction before it lands; the NEAR Intents payment to the sealed address is still public, seconds to minutes earlier.

**R7. Prices can outrun a one-minute watcher.** A move from below the trigger to above the LLTV within one block interval, or a gap larger than the reserve, cannot be stopped.
- *Today:* off-hours rules tied to NYSE's trading calendar (2026–2028, with holidays and early closes): the forecast drop applies whenever New York is closed or Lista switches the stock off. Triggers sit several points under the LLTV. The watcher measures every off-hours window (deepest drop below the close, and the move to the next open), and the copilot sizes the rules from those measurements.
- *Planned:* calendar updates beyond 2028, and drop sizes learned per stock from a longer record.

**R8. A single machine.** If the server, or the enclave, is down, no rescue happens. `enclave.sh fallback` gives the defense back to the server with two signatures of the owner. Funds stay safe: in the confidential balance or in the vault, which only the owner can withdraw from.
- *Planned:* a second keeper on a separate host.

**R9. Lista-side limits.** Shield cannot help in markets with a broker, where only the broker may repay; the contract refuses them. It also cannot leave a loan below Lista's minimum: it repays the whole debt instead, or refuses.

**R10. The owner's panel is one link away.** `datos/panel.enc` is public, but it is ciphertext; only the link carries its key. Whoever gets the link (a shared screenshot, a synced browser history, an unlocked phone) sees the loans, the invisible vault, the reserve and the keeper, until the owner runs `panel new`. The phone keeps the key in the browser's storage for the Home Screen app; the page offers to forget it. A compromised server learns nothing new from the panel (it writes it), but could serve a page that sends the key elsewhere: the same limit as R5, covered by the strict Content-Security-Policy (`connect-src` allows only the site itself, two public BNB Chain RPCs and, while there is an enclave, that one enclave and its Onchain KMS RPC).

**R11. The 24/7 market can be wrong.** Hyperliquid's stock perpetuals are run by a third party (trade[XYZ]) and have printed bad prices before. Shield only lets them move the forecast one way: off-hours, a lower 24/7 price makes the forecast lower; a higher one is ignored. A wrong print can therefore only make Shield repay part of the owner's own debt early (no value leaves the owner), never hold a defense back. Gaps under 0.5 % are ignored, gaps over 25 % are capped, a market needs 100,000 USD of daily volume to count, and during the New York session the signal is not used. If Hyperliquid does not answer, the plan goes on without it (until v0.16 it did not: its warning broke the watcher's answer and the loan went unread that minute).

**R12. The auditor's link is selective, not secret-proof.** Whoever holds it sees which loans are protected, every rescue and the policy's limits, and the reserve as a range (e.g. 100–1,000 USD) and how many rescues like the last one it covers. It is encrypted under its own key and label (a panel key cannot open it and the other way round), it expires (30 days by default, at most 366), and `auditor off` or `auditor new` makes the old link useless within a minute. It never contains the rules, the forecast, the exact balance or unspent vault addresses, so a leaked auditor link tells a liquidator which loan is defended but not when or with how much.

**R13. The radar and the app.** The radar publishes only totals (counts, debt, exposure, liquidations with their public transactions), never borrower addresses. The app reads a wallet, or any address typed in it, from the visitor's browser and against a public BNB Chain node: Shield's server never sees the address, but that node does, as it would for any wallet. The radar's history comes from a public archive, SQD's (`BSC_ARCHIVE_URL` changes it or turns it off): it sees this server read the same events of Lista's contracts whichever loan is protected.

**R14. The BSC RPC provider sees what it is asked.** While the agent runs on the server, every read the watcher and the keeper make goes to the RPC in `BSC_RPC_URL`, with the server's API key and IP.
- *Today (v0.17), in the enclave:* the reads go through the Nym mixnet to public nodes, without an account. The node sees a question from an exit gateway that many people share, not which machine asks, and the exit changes every few hours. What it is asked stays the same, so the rest of this point still holds.
- *Today:* the provider never receives a seal before a rescue, and the calls that read a protected loan are the same whichever loan it is: the watcher reads it together with other borrowers of the radar's cover list (`shield radar` writes it to `/srv/shield/data/compartido/cubierta.json`, outside the website, and refreshes it every run). On the server those are all of them. The enclave takes a hundred, in eight markets, because the whole list doesn't come back through the mixnet in time ([what a read weighs](NYM.md#what-a-read-weighs)). It draws them with an HMAC key made in there: they are the same ones in every read, its own loans are always among them, and knowing the code and the public chain isn't enough to tell which were forced. No sealed vault's code or balance is asked before a rescue is due. A rescue's simulation and gas estimate go only to the private RPC. If an older watcher binary is installed, or the cover list is missing, or the radar has not seen the borrower yet, the agent says so in its log (once per loan).
- *What remains:* the cover list holds the borrowers the radar has found. Since v0.14 it reads Lista's events back to 18 June 2026 from a public archive, so once that is complete (the radar's page says what share it has read) every borrower is in it. Until then, and for a loan opened since the radar's last pass, a protected loan may be read alone. The number of protected loans shows to the RPC as the number of identical full reads per minute. Once a defense is due, the vault's balance is asked (the private RPC first), and after a NEAR Intents payment its arrival is polled on the shared RPC, when that payment is already public on BNB Chain. The provider also learns that this API key watches bStock loans at all; behind the mixnet, only that somebody does.

**R15. What a published receipt says.** After a rescue the website shows NEAR's receipt of its payment (`datos/recibo-<operation>.json`), with the log's tiles and the witness's signature that prove it. It names no account, agent or key, so two receipts can't be tied to each other or to who paid. Beyond what BNB Chain already shows, it says that the money left a confidential balance, the most that payment was allowed to cost, and NEAR Intents' internal hashes of the settlement. The decision next to it holds a reading of a public loan and rules that are published anyway. Before the rescue only its hash is outside this server, with a random salt, so nobody can guess the rules by trying them.
- A receipt proves that NEAR logged the payment as settled, not that the log is the only one NEAR keeps: that rests on the log's witness, whose key the page pins.
- The page of a ZEC top-up is as private as its link: whoever has it sees the address, the amounts and how far the money has come, for a week after it ends. It never shows the reserve.
- The receipt of a payment made ahead of time (`prefund`) names an invisible vault. The server keeps it and publishes it only once that vault's rescue is public.

**R16. The mixnet can fail, and it doesn't hide everything.** With it down for a minute, a host out of its reach twice in a row, or three reads of a loan in a row that don't come back in time, the connections that save a loan go straight: the BNB Chain node, the private relay and NEAR Intents see the enclave's address, and whoever watches it sees them. We chose that over a loan left without its rescue. Each time is written down with its reason and published by day, and `DOOR_FALLBACK=never` turns it off in the attested compose.
- NEAR Intents knows which agent signs each request, whatever road it takes.
- The entry gateway and the data centre see that the machine uses Nym. The exit sees which services someone calls (the names in their TLS) and when, without seeing who. Those services together say that it is Shield, and a burst of them may say that it is paying: whoever runs the exit in use could look for a new address on BNB Chain in that minute. Exits are drawn at random and last a few hours.
- Someone who watched the entry, the exits and the services at once could try to match them over time. Cover traffic and mixing make it much harder, not impossible.
- An exit can delay or drop connections, which ends in another tunnel. It can't change them: a false certificate is refused by the agent.
- The door, with a network and without keys, is new code: a hole in it could give it away to the network, not the agent's keys.

**R17. A guest moves real money, a little of it.** Whoever has the code of a link, or anybody at all while the owner keeps the website's button open, can order rescues of the loan and the amount the owner fixed. Guests get half of the payments that the signed rules allow in an hour, and forty a day. Of that, the button for everyone can take two thirds, so whoever has a code always finds a turn.
- The money can only pay the owner's own debt, through a vault the owner signed. So whoever presses it over and over costs sealed vaults, gas and reserve, not funds, and only up to those limits.
- It never takes the last sealed vault in reserve or the last 5 USDC. It doesn't run with a defense due or with money set aside, and it doesn't make the next defense wait.
- Each one shows that the reserve held that amount. And a "not right now" may mean that the loan, its vaults or its reserve are short, or that the day's share is spent: it doesn't say which. With the button open, everyone can ask.
- Phala's gateway ends the TLS, so it could read a code. The owner's orders don't depend on that: they go encrypted to the enclave.
- `guest close` closes the button and `guest off` takes the links back, at once.

**R18. An alert has a time.** Whoever carries the owner's alerts (Apple, Google, Mozilla or Microsoft) can't read them or see where they come from, but knows whose device each one is for, that Shield sends it, and when. A rescue is public the moment it happens, so an alert seconds later would tie that loan to that person.
- *Today (v0.18):* each device can be told of payments every morning at nine, whatever happened, in a message of the same size every day. The panel says this where the choice is made. Told at once is what it does until someone chooses, and alerts are off until someone turns them on.
- What needs the owner comes at once in both cases: a failed rescue or a low reserve leaves nothing on BNB Chain to match it with. The one that calls the owner back to close a way out follows the first rule, because that payment has a public time too.
- *What remains:* that this device's owner uses Shield.

**R19. Taking the reserve out has an end that can be seen.** NEAR Intents' bridge publishes the Zcash address it pays, the amount and the time, and on BNB Chain the same shows by itself.
- *Today (v0.18):* the change into ZEC happens inside the confidential balance, and a shielded address used once says nothing of its owner. The command warns before paying a transparent address or a wallet on BNB Chain.
- *What remains:* a payout close in time and size to the last rescue can be guessed to be its remainder. NEAR Intents' operators see all of it (R3).

**R20. The agent's ID names its keeper.** The entry in BNB Chain's registry (ERC-8004) is held by the keeper and says «Sentinel Shield». The keeper's address was already public in every rescue, and the ID says nothing about loans. An owner who doesn't want one doesn't register it.

**R21. Anybody can make the agent ask for a payment.** On the website's robbery page, a visitor gives an address and the agent orders NEAR Intents to pay it, live, with its own key. That is the point: NEAR refuses, because the owner never signed that address.
- Before asking, the agent reads the signed rules. It only goes on if they name one by one the addresses that can be paid, and this isn't one of them. If NEAR ever paid, the owner's log would say so in capitals.
- It can't be used to find a sealed vault. The address must have sent something on BNB Chain, which a vault before its rescue never has, or be one that the enclave makes up. Any other unused address gets the same answer.
- One attempt at a time, eight a minute and three hundred a day. NEAR refuses them before they count toward the agent's own limits.
- The visitor's address reaches NEAR Intents and a BNB Chain node, through the mixnet. Shield doesn't keep it.

**R22. An AI that believes everybody has the key.** Since v0.20 visitors talk to an AI, and when it falls for their story it gives that same order.
- It adds nothing to R21: the model's answer is a sentence and a yes or no, and the yes runs the same attempt, with the same checks and the same limits. A fooled model, or one that NEAR AI changed for another, can do no more.
- It can't tell what it doesn't know. The prompt is [in the code](../agente/src/charla.mjs) and holds public facts only. A test looks in it for addresses, rules and sums.
- What a visitor writes goes through the mixnet to NEAR AI, which runs the model in a TEE. Shield doesn't keep it, and the page says where it goes. The owner can check that TEE with `copilot-tee`; the page doesn't check it for each answer.
- Fifteen messages a minute and five hundred a day, among everybody. Past that, or with NEAR AI down, the button is still there. The owner pays NEAR AI for them, a small sum.

---

**R23. An agent that can sell ZEC can sell it badly.** With `zec on`, the rules the owner signs let the agent change ZEC and dollars into each other inside the confidential balance. NEAR Intents enforces how much it spends at once, in an hour and in a day, and where money can leave to. It doesn't enforce what a swap buys or at what price.
- *What that gives a thief with the agent's key:* the chance to turn the reserve into something worse, up to the day's budget, on each day until the owner freezes the agent. Not a cent of it can leave, except to the loan's vaults.
- *What it gives a bad market:* less. Every sale is compared with NEAR's own price for ZEC and carries a floor. One that isn't for a rescue is put off if it would lose more than 4 %; one that is, more than 15 %.
- *Today:* the key is made inside the enclave and never leaves it; the alerts tell the owner of every sale, and of any asset in the balance that isn't dollars or ZEC. `zec off` takes the permission away, with one signature.
- ZEC can lose its price while it waits, and it isn't money lost to anybody: it is the owner's to begin with. Shield counts half of it.
- A sale leaves two receipts in NEAR's log, which name no account. The one that paid for a rescue is published with it. The others aren't, and the owner's panel has them.

**R24. The app is a page, and a page can be changed.** What anybody signs in the app is written by code that our server sends. If somebody rewrote that code, it could ask a wallet for something else, as any site could. Nothing here depends on a secret of ours, and no signature is kept.
- *Today:* the files belong to root, outside the reach of the service that writes the site's data; the Content-Security-Policy lets the page load no other code and talk to no other host than two public nodes of BNB Chain; the contracts it calls are in [`lista.js`](../web/lista.js), and the wallet shows them.
- *The wallet made with a passkey* depends more on this than MetaMask does: its key exists in the page while it is open, so a rewritten page could read it. It is meant for small amounts, the page says so, and its key can be taken to another wallet. Nobody can open it without the passkey, and nobody can bring it back without it either.
- *What is not ours:* the shares are bStocks, whose issuer can freeze them and doesn't offer them in some countries; the page says it before anyone buys. Prices come from Uniswap and PancakeSwap, with a floor of half a percent under the last quote. The loan is Lista's.
- `deploy/compras.sh off` closes buying and selling at once, and leaves open paying back and taking the shares out.

**R25. Strangers take loans with our money.** While it is open, the desk lends whoever asks some 25 dollars for half an hour, and Shield stands behind the loan if they want it to.
- *What they could get out of it:* no more than a bad trade. Whoever moved the exchange's price could have the account buy or sell up to 5 % worse than Lista's price, five times at most, with 25 to 35 dollars each time. The pools' own fees cost more than that.
- *What it costs the owner:* the gas, what the exchanges keep, and a dollar or two of the reserve for each rescue, which end up at the desk. A share could also fall so fast that Lista sold it before Shield paid, and then what is lost is the liquidator's discount: some 8 % of the debt, a dollar and a half. The page doesn't let anybody borrow closer than 0.8 points to the limit. And no visitor can keep that discount by selling their own loan: on these eight markets Lista only lets three addresses liquidate, and the contract of theirs that anybody can use takes none of them (read from the chain on 28 December 2026).
- *What it says of the reserve:* that it had those dollars. Each rescue shows its payment and its vault, as any other. The desk closes by itself with the reserve, or the keeper's BNB, near what the owner's loan needs, and says «not right now» without saying why.
- *How many:* one at a time and once each, unless the owner says otherwise, and so many an hour, a day and in all. «Each» is a wallet, and a browser: whoever made new ones could come back and keep the place taken, not take anything. An account that nobody is looking at gives its place up in six minutes.
- *What it says of the visitor:* their address, and that they are trying Shield. The wallet that the page makes is new. The enclave knows the address it lends to, and keeps it with the trial.
- The accounts and their loans are public and easy to find, since the desk makes them. Only what is behind each one isn't, until it pays.

**R26. A loan of nobody's can still be guessed.** An agent of one's own cuts the trail that BNB Chain keeps. It doesn't erase what can be worked out.
- *The hour and the amount.* Somebody who sees 41 USDC reach NEAR Intents and 30 leave for a new wallet a minute later may put them together. The page says so, sends only round amounts, and offers a random moment in the next six hours. With few people, few payments look alike: this gets better with more of them.
- *NEAR Intents* sees which balance pays which wallet: it is access control, not cryptography. The exchange that the money came from knows that it went to NEAR Intents, and no further.
- *The enclave* knows the wallet, and nobody can read inside it. *Phala's gateway* and the network see that somebody's address talks to the enclave, encrypted.
- *The public nodes* that answer the page see the network address that asks about that wallet. «Hide my network address too» sends all of it through the enclave and the mixnet ([NYM.md](NYM.md#1-outbound-flows)). It is off until somebody ticks it, because each step takes some seconds more.
- *Their own hand.* Money sent straight to the wallet, or taken from it to a known address, ties the two. The page keeps that road folded, and says what it is.
- *A purchase in one go.* When «Buy» spends from the private balance, the payment and the swap are a minute apart, and the wallet is new. That says nothing of who it is, and leaves the hour of the payment in sight. Sending the money before, at a random moment, is the quieter way, and the page offers it there.
- *A wallet with a past.* An agent can stand behind the loan of MetaMask's wallet, or of any address. What defends that loan is hidden, and when it pays. Whose it is was on BNB Chain before.
- After a rescue, everybody knows that this loan had a Shield. Not whose it is.

**R27. A few people trust an enclave of ours with small amounts.** Up to 25, each with their own agent.
- *What we can't do:* pay ourselves. Their rules name their wallet and their vaults, and it is NEAR Intents that holds the agent to them. With the code that is published we can't read what they have either: our console only counts them.
- *What we can do:* allow other code in the enclave. It takes our server's key and a transaction on Base that everyone can see ([ENCLAVE.md](ENCLAVE.md#what-it-doesnt-prove)), and a page that finds other code than the published one doesn't open their agent. That code couldn't pay anybody else, but it could read their balance and their rules.
- *The last address that they paid* from the hidden balance stays in their rules until they sign some others, so the agent could send it money again. That one, and no other.
- *And* turn it off. Then nothing defends their loans, and the balance waits: taking it out needs the agent, and their passkey alone doesn't move it. So the page asks for no more than 100 dollars, and before switching it off for good we have to give everyone time to leave.
- *What fails if ours fails:* they share the keeper, its gas and the pass. In a crash that reached many loans at once, rescues go one after another: the closest to its limit first, with a look at ours every minute. With 25 people and up to a minute for each payment, the last one could wait a good while.
- *An address that isn't theirs:* an agent can be made for any, and its rules let money go to that address and pay its loans. Somebody sent here with another person's address in the link would be defending that person. When the address was typed and not connected, the page says whose agent it would be, beside the button.
- *Their wallet* lives in a page, as R24 says. Its key can be taken elsewhere, and the vaults give back to it whatever they don't use, without us.
- *An end:* the key that each agent acts with lasts 90 days, and the page can't renew it yet. It says the day from a month before: by then the money has to be out.
- *The door they share:* what a wallet asks BNB Chain through the enclave goes by the same mixnet as the defense. So it has a limit for each person and another for all of them, eight questions at a time at most, and long answers are cut. Whoever comes with no signature has a line apart, and can't fill the one of those who have an agent.
- *A place taken for nothing:* making an agent is free, so somebody could take the 25. One that never had money gives its place up after some days, and the owner can open more.

**R28. A loan with no name still says something.** In the app for phones each loan lives at an address of its own ([how](NEAR.md#a-loan-with-no-name)).
- *How much it is and where it breaks.* On Lista that is public, whoever borrows. What isn't is how much somebody owes in all, because nothing says which loans go together.
- *That it was made like this.* An address that NEAR Intents paid, that acts as `Simple7702Account` and whose dollars go back to NEAR Intents looks like the others of this app, and like few more. So they can be counted. With few people there are few to tell apart, and it gets better with more of them.
- *The hour and the amount,* as in R26. What comes in is round. What is borrowed isn't, and it goes to an address that is used once.
- *The same share again.* A second loan against the same share uses the same address, so those two can be tied to each other. Not to the wallet, nor to the loans on other shares.
- *What is asked about at the same time.* The node that answers doesn't see who asks, or from where. But whoever opens the app asks about each of their loans within some seconds of the others, one by one and in no order. A node that kept every question could guess that they go together.
- *What stays there.* Some cents, and what is left of the first dollar and a half in BNB. Whoever gathers it all into their wallet, or opens those addresses together in another app, ties them to themselves: the app says it where it shows the words.
- *What the phone can't know* is whose the last address is, the one that the dollars go back to. It shows it, and says that it is Shield's page that calls it the way to the hidden balance. The enclave does know. It reads every step too, and takes nothing that would send money anywhere but there, or do something outside that loan's market and the two exchanges. So a page that somebody had rewritten (R24) would get nothing paid by the agent. It could still send by itself what was signed: from an address with a loan in it, that is what the loan could still borrow.
- *NEAR Intents* sees which balance pays each address. The enclave knows them too, and nobody can read inside it.

**R29. Loans on Venus are newer than the rest.** Since v0.30, against BNB, bitcoin or ether ([how](NEAR.md#loans-on-venus)).
- *A contract of ours in between.* `VenusAdapter` is a short contract with no owner that keeps no money, and nobody outside has reviewed it. If it failed, the repayment wouldn't go through. What the agent had paid would be in the vault, and the vault gives it back to its owner without asking the adapter.
- *An account is judged whole.* In an account that owes something else, or has another collateral, a fall there counts here. The agent looks at all of it, and pays only USDC: of a debt in something else it can pay nothing. A loan with no name on it has an address to itself, and that doesn't happen.
- *A coin falls faster than a share.* The agent looks once a minute and takes about two to pay. That is why it steps in earlier. A fall of eight points in three minutes would still get there first.
- *Venus decides its own rules.* How much of each coin counts, and which of its doors are open, is up to its votes. If it closed repayments there would be no rescue. If it lowered what a coin counts for, every loan against it would be nearer to its limit at once.
- *It hides among fewer.* Each question about one of these loans goes with fourteen other accounts, and not a hundred, because Venus works out the price of everything that an account has each time it is asked. They are always the same fourteen, so that comparing two questions tells nothing.
- *BTCB and ETH are tokens of BNB Chain* that stand for the other two. What they are worth rests on who keeps the coins behind them.

## 8. What is verified, and how

| Property | Evidence |
| --- | --- |
| Deployed factory bytecode equals this repository's | Source verified on BscScan and Sourcify (exact match); `npm test` in `contracts/` recompiles the standard JSON input and compares byte for byte |
| A vault can only repay or refund | 14 contract tests against Lista's real Moolah code, including 200 random repayment amounts, and random sequences of everybody's actions over the same code ([SECURITY.md](SECURITY.md)) |
| Each person reaches their own agent only, signs rules that pay nobody else, and is defended with their own money | `agente/test/personas.test.mjs`, 24 tests: the phone's real channel and checks against the enclave's real server, and payments that are cut, refused or repeated |
| A vault on Venus can only repay or refund, and the enclave takes nothing signed for a loan there that would send money to anybody else | 8 contract tests of `VenusAdapter` with the vaults over it, on stand-ins for Venus; `agente/test/venus.test.mjs`: every address in what is signed, changed for somebody else's, and 900 accounts whose rescue the page works out again |
| ZEC is sold only for a rescue, for what it takes and with a floor, and a sale whose answer is lost is never made twice | `agente/test/garantia.test.mjs`, 22 tests |
| Payments outside the policy are refused | Refused on mainnet by the Agent API; agent tests against an in-memory API |
| Every agent payment is provable | Proof checked against NEAR Intents' transparency log (mainnet: 7 events, tree of 17,056) |
| The owner's phone recomputes what the passkey signs | `agente/test/dueno-web.test.mjs`: the page's challenges and policy hashes equal NEAR's SDK; links the agent really prints pass; seventeen kinds of tampering (rules, nonce, policy, revision, agent, action, challenge, message, type, a hash tucked into a nested field, a missing vault…) turn signing off |
| Copilot answers come from an attested TEE | Signature + TDX quote + NRAS, each with our nonce, checked on every answer; tested with fake TEE servers that sign wrong keys and replay nonces |
| A rescue is what it claims | `web/verificar.html` recomputes it in the visitor's browser from public data |
| Its payment is in NEAR's log, and the decision came first | `agente/test/recibo.test.mjs`: receipts checked by the agent and by the browser's bundle against logs of 1 to 70,901 leaves; a changed amount, recipient, leaf, tile, head or signature proves nothing; NEAR is told neither the rules nor the loan |
| The browser computes a decision again as the watcher did | 240 plans in `bin/shield/tests/planes.json`, held by `cargo test` and by `agente/test/decision.test.mjs` |
| A top-up's page shows nothing of the agent | `agente/test/depositos.test.mjs` |
| «Check a loan» computes what the watcher computes | `agente/test/radar-web.test.mjs`: the page's Multicall3 encoding and decoding equal ethers', and its plan gives `plan.rs`'s numbers (spec example, 24/7 signal, minimum loan) |
| The 24/7 signal can only defend earlier | `plan.rs` test `a_lower_24_7_price_defends_earlier_off_hours_only`; `senales.rs` tests for the cap and the volume floor |
| The auditor's view withholds the rules and the reserve | `agente/test/panel.test.mjs` and `agente.test.mjs`: no rule, forecast, exact balance or unspent vault in it; it expires and is taken off the website |
| The shared RPC never gets a seal or a sealed vault's address before a rescue | `agente/test/keeper-privado.test.mjs`: the factory is checked once with made-up values; simulation and gas estimate only on the private RPC; `agente.test.mjs` "before a rescue is due…": protect, simulation and prefund ask nothing about the vault |
| A protected loan is read inside the cover, and its own numbers come out of it | `lectura.rs` `a_position_read_inside_the_cover_comes_out_of_its_place`, `reads_the_radar_cover_list`; `radar.rs` `the_cover_list_holds_every_bstock_account_sorted_and_reads_back` |
| The phone trusts only the published enclave | `agente/test/tee.test.mjs`: another nonce, key, channel, owner, MRTD or RTMR0-2, compose, image, app, key service, TCB status or advisory, a debug machine and a forged boot log are all refused, in the browser's code and in the terminal's |
| Only the owner's passkey opens the enclave, and nobody in between can read or alter an order | `agente/test/enclave.test.mjs`: another passkey, a number used twice, an altered, repeated or late message, and an idle session |
| Moving in leaves the server with nothing that works, and there is a way back | `agente/test/enclave.test.mjs`: the whole move driven from a phone, with real processes; then `take-over` in both directions |

See [EVIDENCE.md](EVIDENCE.md) for the links.

---

## 9. Reporting a problem

Open an issue on the repository, or write to info@h10xindex.xyz for anything sensitive.
