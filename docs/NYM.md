# The agent asks through the Nym mixnet

A defense can hide its reserve, its rules and its vault, and still be found by the questions it asks. Shield's agent has to read one loan on BNB Chain every minute, pay from NEAR Intents and hand the rescue to a relay. Whoever answers sees where each question comes from, and whoever watches the agent's connection sees when it stops reading and starts paying.

So the agent has no network. Everything it asks for goes to a second program, **the door**, which opens the connection through the [Nym](https://nym.com) mixnet or doesn't open it. The enclave's attestation measures both, so this is something to check and not something to believe.

Try the same from your browser: https://shield.h10xindex.xyz/nym.html reads a loan on BNB Chain through the mixnet, and shows the account the door keeps of its own traffic.

## Who learns what

| Who | Without the mixnet | With it |
| --- | --- | --- |
| The BNB Chain node | Which machine asks about a loan, how often and since when | An exit gateway's address, shared with strangers, that changes every few hours |
| NEAR Intents and the private relay | Where the agent that pays and rescues runs | What they are asked to do, and not from where |
| Whoever watches the machine's connection (its data centre, a carrier) | Which services it calls, and the burst that means a payment | The same steady stream to a Nym gateway, whether the agent pays or sleeps |
| The entry gateway | | That this machine uses Nym. Not what for |
| The exit gateway | | Which services someone calls. Not who, nor what they say: TLS goes up to the service |
| Apple, Google, Mozilla or Microsoft, if the owner turns alerts on | Where the agent that sends them runs | That something arrived for one device, and when. [What that when can say](THREAT_MODEL.md#7-residual-risks) is R18 |

What this is worth to a borrower: the payment that comes before a rescue can't be tied, by its network, to the machine that has been asking about a loan for weeks.

## How it works

```mermaid
flowchart LR
  subgraph TD["The enclave (Intel TDX)"]
    A["The agent<br/>keys, rules, vaults<br/><b>no network</b>"]
    D["The door<br/>no keys, a list of hosts"]
    A -- "Unix socket" --> D
  end
  D -- "one connection,<br/>constant traffic" --> E["Entry gateway"]
  E --> M["Three layers<br/>of mix nodes"]
  M --> X["Exit gateway"]
  X --> B["BNB Chain node"]
  X --> N["NEAR Intents"]
  X --> R["Private relay"]
  X --> O["The other seven"]
  A -. "TLS, from the agent to each service" .-> B
```

- **The agent** runs in a container with `network_mode: none`. It has its loopback and nothing else: no interface, no DNS, no route. That line is in the compose whose hash every attestation carries ([ENCLAVE.md](ENCLAVE.md)).
- **The door** ([`puerta/`](../puerta/), Rust) runs from the same image and holds no key. It takes `CONNECT host:443` on a Unix socket, looks the host up in [`flujos.json`](../puerta/flujos.json) and refuses any other. It resolves the name through the tunnel too. The mixnet client and the TCP/IP stack are Nym's ([`nym-sdk`](https://crates.io/crates/nym-sdk) and [`nym-smol-core`](https://crates.io/crates/nym-smol-core) 4.0.0), with their cover traffic and their timing left as Nym ships them. What joins the two is ours ([`cruce.rs`](../puerta/src/cruce.rs)), and [why](#one-lost-packet) is worth a section.
- **TLS ends at the agent.** The door, the mixnet and the exit carry ciphertext, so none of them can read or change what is asked.
- **Nothing had to be rewritten.** NEAR's SDK, `ethers`, Node's `fetch` and the Rust watcher already speak to a proxy when the environment names one ([`puerta.mjs`](../agente/src/puerta.mjs)). None of them can forget to use the mixnet, because there is no other way out: a library that ignored the proxy would get an error from the system.
- **A new identity and another exit** every few hours, at a random moment, or as soon as a tunnel stops working. Behind the door the agent asks public BNB Chain nodes without an account, because an account names whoever asks, whatever road the question takes.

### When the mixnet is down, or too slow

A mixnet is a network of volunteers and it will fail some day. A loan that isn't rescued loses money; a question that goes straight loses some privacy for a minute. So:

- With the mixnet down for 60 seconds, or a host out of its reach twice in a row (with three attempts each time), what saves a loan goes straight to its destination: the BNB Chain node, the private relay and NEAR Intents.
- The same for ten minutes if three reads of a loan in a row don't come back in time. The agent then asks by the door's second socket, the one for hurries. Which services go straight there is still the door's list, not the agent's word.
- Everything else waits for the mixnet: receipts, prices, the AI, top-ups.
- The door writes down each connection that went straight, and why. The website shows them.

Both sides of that have happened. On Christmas Day the agent made 3,600 connections through the mixnet and none straight, two rescues included. On 26 December, a little after 03:00 UTC, three reads in a row didn't come back in time. For ten minutes, ten reads of BNB Chain and two questions to NEAR Intents went straight, and then everything went back to the mixnet by itself. The [rescue of that morning](https://bscscan.com/tx/0xeff9520de9a09cfb57782d15cf7fd4ff3c2a5f6e1750ab07eb054a5bee71903d), two hours later, went through it whole.

`DOOR_FALLBACK=never` turns the exception off, for an owner who prefers it that way. Either way the setting is in the attested compose.

### One lost packet

Nym publishes a tunnel for programs like this one, [`nym-smolmix`](https://crates.io/crates/nym-smolmix), and the door first used it as it comes. On 22 December 2026 we left it for ten hours asking what the defense asks, once a minute. Of 1,821 questions, 269 had no answer, and 122 tunnels stopped working. A rescue can't rest on that, so we looked for the reason in Nym's code. There are two:

- **A lost answer stops the tunnel for good.** The exit sends each packet back [only once](https://github.com/nymtech/nym/blob/8acda75/service-providers/ip-packet-router/src/clients/connected_client_handler.rs), which is right for IP. But the library takes the answers out of [an ordered stream](https://github.com/nymtech/nym/blob/8acda75/sdk/rust/nym-sdk/src/mixnet/stream/mod.rs), and that one waits for the missing answer and holds back all that come after it. TCP would have repaired the loss in a second. Nothing reaches it any more.
- **A minute of silence too.** The exit [forgets a client](https://github.com/nymtech/nym/blob/8acda75/service-providers/ip-packet-router/src/constants.rs) that has sent nothing for 60 seconds, and doesn't tell it.

To be sure, we put Nym's real exit behind a mixnet of eleven nodes that runs in one process and loses the packets it is told to ([`puerta/banco`](../puerta/banco/)). The same exit, the same client and the same questions:

| Lost on each link (in all, on the way back) | Nym's tunnel: answers before it stopped | The door's: answers | Half of them within | 95 of 100 within |
| --- | --- | --- | --- | --- |
| Nothing | 180 of 180 | 180 of 180 | 1.0 s (Nym's, 1.3 s) | 1.1 s (1.5 s) |
| 0.5 % (2 %) | 4, 4 and 1 | 180 of 180 | 1.0 s | 2.3 s |
| 1 % (4 %) | 6, 5 and 0 | 180 of 180 | 1.0 s | 2.5 s |
| 2 % (7 %) | 1, 0 and 1 | 180 of 180 | 1.3 s | 4.0 s |
| 5 % (18 %) | Not tried | 180 of 180 | 2.7 s | 7.7 s |

Three tunnels in each row, with sixty questions each and answers of 4 KB; the times are those of the middle one. Nym's client for browsers, the one in our page, doesn't put the answers in order, so it doesn't stop like this.

So the door talks to the exit itself, in the same protocol:

- Each packet goes up as it comes. The numbers that the exit gives them only serve to count what gets lost.
- A question to a name server beyond the exit goes out every ten seconds. The exit doesn't forget the door, and if nothing at all comes back in ten seconds the tunnel is given up, before a rescue finds out.
- An exit has to answer eight of those questions before it carries anything. Six will do, and in less than two and a half seconds each. One that fails is left alone for six hours.
- A connection that isn't open in three seconds is tried again alongside, and one that was being opened when its tunnel died goes on through the next.
- The exit answers with reply blocks, prepaid envelopes that don't say who sent them. The door keeps about sixty in its store instead of ten more with every message. An exit spends the oldest first, so a pile of them means answers through nodes that were picked an hour ago.
- Its routes leave out the mix nodes that announce less than 90 %. Nym's client takes any above 50 %.

### What a read weighs

Every minute the defense reads its loan among other people's loans, so that the node can't tell which one it watches. Up to version 0.17.0 those were all the ones the radar knows. We had tried the road with questions of 4 KB, and on 24 December 2026, when the enclave moved behind the door, none of its reads came back: 1,944 borrowers in 151 markets are 29 questions, one after another, and the mixnet doesn't carry them in a minute. For twenty minutes the loan was guarded by an agent that couldn't see it. It was far from any risk, and nothing said so: the console read «Defending». What changed:

| A read among | Questions | Out | In |
| --- | --- | --- | --- |
| Every borrower the radar knows (1,944 in 151 markets) | 29 | 2.0 MB | 1.7 MB |
| A hundred of them, in eight markets | 3 | 103 KB | 89 KB, or some 5 KB if the node compresses |

- The enclave draws that hundred itself, with a secret it never shows, and they stay the same from one read to the next. Its loan is always one of them, and whoever knows this code can't tell which ones had to be there ([`elegirCubierta`](../agente/src/traslado.mjs)). Four in five have a loan open.
- `door report` times a whole read too, not only small questions.
- Three reads in a row that don't come back, and what saves the loan stops waiting for the mixnet.
- With no read in three minutes the console says «Not reading your loan», and the public page shows the time of the last pass that did read it.

## Routing report

As [Nym's documentation](https://nym.com/docs) asks for it (*Routing Report*), in four parts. The agent writes it by itself: `door report`, from the owner's console, asking all ten services. GitHub runs the same command with every version's image, through the real mixnet, and leaves it in [that run's summary](https://github.com/sentinel-shield-bnb/sentinel-shield/actions/workflows/image.yml).

### 1. Outbound flows

| Flow | Where | Road | If the mixnet is down |
| --- | --- | --- | --- |
| Read the loan, its market and its vaults; send the rescue if the relay doesn't take it; [the loans with no name](NEAR.md#a-loan-with-no-name) of whoever uses the app for phones, every question about them and every transaction; the rest of what the wallet of [whoever has an agent of their own](NEAR.md#an-agent-for-each-person) asks and sends, if they tick it; and see whether the address given to [the robbery](https://shield.h10xindex.xyz/near.html) has ever been used | `bsc-rpc.publicnode.com`, `bsc-dataseed.bnbchain.org`, `bsc-dataseed1.defibit.io` | Mixnet | Straight, counted |
| Hand the rescue to block builders | `bsc.blockrazor.xyz` | Mixnet | Straight, counted |
| The signed rules, the confidential balance and every payment, with the ones that a visitor asks for and NEAR refuses | `api.agentsonintents.com` | Mixnet | Straight, counted |
| Each payment's receipt | `log.agentsonintents.com` | Mixnet | Waits |
| Gas for the keeper, top-ups from other networks | `1click.chaindefuser.com` | Mixnet | Waits |
| What the stock trades at outside New York's hours | `api.hyperliquid.xyz` | Mixnet | Does without |
| [The AI that visitors talk to](https://shield.h10xindex.xyz/near.html), the private copilot and the proof of its GPU | `cloud-api.near.ai`, `nras.attestation.nvidia.com` | Mixnet | Waits |
| What a browser needs to check the enclave | `pccs.phala.network`, `api.trustedservices.intel.com`, `certificates.trustedservices.intel.com` | Mixnet | Waits |
| The list of borrowers the loan's reads hide in | `shield.h10xindex.xyz` | Mixnet | The last one |
| Alerts for the owner's devices, encrypted for each one | `web.push.apple.com`, `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com` | Mixnet | Wait |
| Nym's directory | `validator.nymtech.net` | Clearnet | The tunnel itself: the client must reach the mixnet |
| The entry gateway | One of Nym's, chosen at random | Clearnet | The tunnel itself |
| The echo check, its direct half | `checkip.amazonaws.com`, `icanhazip.com` or `api.ipify.org`, port 80 | Clearnet | Part 2 needs both roads to compare them |

Outside the agent, and in the open on purpose:

- **The website's data.** The Lista radar and the public price history run on the web server and read whole markets and years of blocks, about every borrower alike. There is nobody in them to protect, and a mixnet is the worst tool for that much data.
- **The owner's phone.** The console and the signing page talk to the enclave, to NEAR Intents and to a BNB Chain node like any browser.
- **A visitor's browser, unless they say otherwise.** The app asks two public nodes of BNB Chain about the visitor's wallet, and each sees the network address that asks. Whoever has an agent in the enclave can tick «Hide my network address too». From then on what the page asks and what the wallet signs travel encrypted to the enclave and leave through its door ([`personas.mjs`](../agente/src/personas.mjs): `nodo`). The node sees an exit gateway, and if the enclave doesn't answer nothing goes straight instead: the page asks first. The page that checks their rescues does the same: it says that a node would see their address, and asks it only if they press the button.
- **Not a loan of the app.** In the app for phones there is nothing to tick about a loan with an address of its own: what the page wants to know of it, about one address at a time, and each transaction, travel encrypted to the enclave and leave through its door. No node learns who asks. What one could still guess, by asking itself which questions come together, is in [R28](THREAT_MODEL.md#7-residual-risks).
- **The opening of a visitor's account.** The enclave sends it through the mixnet like everything else, and gives it signed to the visitor's page as well, whose browser takes it straight to a public node. That node sees the visitor, who was asking it already, and never the enclave. It is a transaction with nothing to hide: the desk and its accounts are public.
- **Who asks the enclave.** Visitors and our web server reach it through Phala's gateway. What it answers is public, or encrypted for the owner.

### 2. The address the Internet sees

The door asks one echo service for its address by both roads, when a tunnel opens and every half hour: `checkip.amazonaws.com`, or the next one if it doesn't answer. If both answers were the same it would leave that tunnel and open another. The public account says which service answered and that the addresses differ. It names the exits already left, never the one in use, and never this machine's address.

### 3. Bypass check

Nym's guide for Node.js detects connections that go round the mixnet by watching the process's sockets. That can't see UDP, DNS, child processes or worker threads. Here there is nothing to detect:

| Mechanism | What it stops | How it is checked |
| --- | --- | --- |
| The agent's container has no network interface but its loopback | Any connection, TCP or UDP, any DNS question, from the agent, its libraries, the watcher and every child process | At every start and every hour the agent tries to connect to `1.1.1.1:443` and `9.9.9.9:443` by itself. The system must answer `ENETUNREACH`. The result is public |
| The door opens listed hosts only | A poisoned library sending the agent's keys somewhere else | `door report` asks it for a host that isn't there. It must answer 403 |
| The browser page's Content Security Policy allows Nym's directory, its gateways and this site | The visitor's question going straight to a node | The page tries it in front of you, and the browser blocks it |

**Limits.** The door does have a network, or it couldn't reach the mixnet. What keeps it on that road is its own code, some 1,700 lines measured with the image, and the exception above. The dstack socket gives the agent attestations of its own machine and nothing beyond it.

### 4. Latency

The same questions from the same machine, our web server, by both roads; medians. First with Nym's `mix-fetch` client, on 22 December 2026, to know whether it could be done at all:

| Question | Direct | First through the mixnet | Later |
| --- | --- | --- | --- |
| BNB Chain, `bsc-rpc.publicnode.com` | 29 ms | 6.0 s | 951 ms |
| BNB Chain, `bsc-dataseed.bnbchain.org` | 7 ms | 6.8 s | 746 ms |
| Private relay (BlockRazor) | 4 ms | 14.5 s | 820 ms |
| NEAR Intents Agent API | 147 ms | 7.2 s | 1.0 s |
| 1Click | 117 ms | 8.2 s | 2.5 s |
| Hyperliquid | 350 ms | 9.6 s | 3.8 s |
| NEAR AI | 11 ms | 10.3 s | 5.8 s |

Tunnel ready in 5.4 s, three times out of three, through exits in Singapore, Australia and Austria.

Then both tunnels at once, for two hours on 23 December 2026. Each had its own door and its own exits, and asked what the defense asks: three questions a minute, and three more every ten minutes.

| | Nym's tunnel | The door's |
| --- | --- | --- |
| Answered | 252 of 339 (74 %) | **396 of 396** |
| Half of them within | 5.2 s | 3.3 s |
| 95 of 100 within | 24.7 s | 5.9 s |
| BNB Chain: half, and 95 of 100 | 4.1 s, 11.9 s | 2.5 s, 3.4 s |
| NEAR Intents Agent API | 4.9 s, 26.1 s | 3.0 s, 4.3 s |
| Private relay | 5.3 s, 24.2 s | 2.9 s, 5.2 s |
| Tunnels it went through | 40 | 2 |
| One vCPU, memory | 14 %, 52 MB | 13 %, 41 MB |

The first asked less because it was still waiting for its own answers. The mixnet lost one answer in two hundred, and a round trip inside the tunnel took 0.6 s. A third door with two tunnels at a time answered 395 of 396, a little sooner (3.0 s and 5.3 s), for twice the processor and twice the traffic. So the door keeps one.

What that does to a rescue: a pass takes a few seconds instead of one, and a rescue, from the decision to the block, about half a minute more. Shield looks once a minute and acts points before the limit, so the loan doesn't notice. Those questions were small. [What a read weighs](#what-a-read-weighs) is another matter.

And from inside the enclave, on Phala Cloud: `door report` of 25 December 2026, 05:31 UTC, version 0.17.1. The tunnel was ready in 7.8 s, nothing had gone straight since the enclave moved behind the door, the echo service had seen two different addresses, the system refused the agent a connection of its own (`ENETUNREACH`) and the door refused a host that isn't on the list.

| Question | First, with a new connection | Later, median of three |
| --- | --- | --- |
| BNB Chain, `bsc-rpc.publicnode.com` | 5.4 s | 571 ms |
| Private relay (BlockRazor) | 4.6 s | 516 ms |
| NEAR Intents Agent API | 5.4 s | 712 ms |
| NEAR's transparency log | 5.8 s | 3.0 s |
| 1Click | 6.2 s | 824 ms |
| Hyperliquid, every stock at once | 6.2 s | 5.3 s |
| NEAR AI | 3.8 s | 785 ms |
| Intel's certificates, Phala's copy | 3.1 s | 797 ms |
| Shield's website, `datos/shield.json` | 5.9 s | 6.4 s |
| **A whole read of the loan, among a hundred** | | 23.3 s |

That last row is what the defense asks every minute, and it has 50 seconds to come back. The first report, on the evening of 24 December, half an hour after the move, gave the same picture: from 2.9 to 5.5 s with a new connection, and most of the answers in about a second after that.

**What it costs.** The cover traffic is there all the time: about 130 KB/s out and 100 KB/s in, some 20 GB a day. Phala Cloud, where the enclave runs, doesn't charge for traffic.

## What the account doesn't say

The door's own account could undo the work, so what the website shows is coarse on purpose ([`puerta.mjs`](../agente/src/puerta.mjs): `salidaPublica`):

- **Whole days, never today.** A clock would say when the agent paid, and with that, which new address on BNB Chain is a loan's vault.
- **Rounded.** Two digits are enough to see the traffic, and too few to see one payment in it.
- **No count for what is only asked around a payment** or a top-up: the receipts' log, the relay, 1Click and the copilot.
- **Never the exit in use.** With it, a node's operator could pick the agent's questions out of a log.

## What it doesn't hide

- **Who the agent is to NEAR Intents.** It signs what it asks with its own key. The mixnet hides where it runs, not which agent it is.
- **What the questions look like.** A node still sees the same list of loans read every minute by somebody. It holds a hundred borrowers that a secret of the enclave's has drawn, so it doesn't say which one is defended ([R14](THREAT_MODEL.md#7-residual-risks)).
- **From the exit in use, that somebody runs Shield.** The services it carries, together, are a signature, and so is a question to a name server every ten seconds. A burst of them may tell it that a payment is on its way. It never sees who asks or from where, and it changes every few hours ([R16](THREAT_MODEL.md#7-residual-risks)).
- **What happens on BNB Chain.** A rescue is a public transaction.
- **That the machine uses Nym.** Its data centre sees it.
- **Everything, from someone who watches the whole network at once.** Mixing and cover traffic make that much harder. Nym doesn't claim it impossible, and neither do we.

## Run it

```bash
(cd puerta && cargo test --no-default-features --features standin)   # the door, with a stand-in for the mixnet: seconds
(cd agente && npm ci && npm test)                                    # the agent's side, with the whole enclave run without a network
(cd puerta && cargo run --release)                                   # the real one (Nym's client brings some 600 crates: 5 to 15 minutes)
sudo puerta/banco/corre.sh door 0.5 60                               # its tunnel through Nym's real exit, losing packets (10 to 20 minutes the first time)
```

With the door running (`DOOR_DIR` says where it leaves its sockets), any of the agent's commands goes through it: `SHIELD_PUERTA=<that folder> node agente/src/cli.mjs door report`.

## Where the code is

| Piece | Code |
| --- | --- |
| Which hosts, and why | [`puerta/flujos.json`](../puerta/flujos.json) |
| `CONNECT`, the list and what is refused | [`puerta/src/proxy.rs`](../puerta/src/proxy.rs), [`flujos.rs`](../puerta/src/flujos.rs) |
| Tunnels: opening, changing, giving up, the exception that saves a loan | [`puerta/src/gestor.rs`](../puerta/src/gestor.rs) |
| One tunnel: what goes to the exit and comes back, whether it is alive, reply blocks | [`puerta/src/cruce.rs`](../puerta/src/cruce.rs) |
| Which exit, and its test | [`puerta/src/nodos.rs`](../puerta/src/nodos.rs) |
| Names looked up through the tunnel | [`puerta/src/dns.rs`](../puerta/src/dns.rs) |
| The echo check and the account | [`puerta/src/eco.rs`](../puerta/src/eco.rs), [`cuenta.rs`](../puerta/src/cuenta.rs) |
| The agent's side: everything through the socket, its own try to get out, the public account | [`agente/src/puerta.mjs`](../agente/src/puerta.mjs), [`informe.mjs`](../agente/src/informe.mjs) |
| The two containers | [`docker-compose.plantilla.yml`](../deploy/enclave/docker-compose.plantilla.yml) |
| The page and its policy | [`web/nym.js`](../web/nym.js), [`deploy/shield.caddy`](../deploy/shield.caddy) |
| Tests | [`puerta/src/pruebas.rs`](../puerta/src/pruebas.rs), [`agente/test/puerta.test.mjs`](../agente/test/puerta.test.mjs) |
| A real exit and a mixnet that loses packets, in one process | [`puerta/banco`](../puerta/banco/) |
