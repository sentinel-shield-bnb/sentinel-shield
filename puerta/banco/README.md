# A real exit and a mixnet that loses packets

Two tunnels through the same exit gateway: Nym's own [`nym-smolmix`](https://crates.io/crates/nym-smolmix) 4.0.0 and the door's ([`cruce.rs`](../src/cruce.rs)). It shows why the door has its own. What came out of it: [docs/NYM.md](../../docs/NYM.md#one-lost-packet).

Everything that matters is Nym's code, at commit [`8acda75`](https://github.com/nymtech/nym/tree/8acda75): the exit (`nym-ip-packet-router`, with its TUN interface), the clients and what each node does with a Sphinx packet. What this adds is the network between them ([`mundo.rs`](src/mundo.rs)): eleven nodes in one process, joined by links that take between 8 and 30 ms and lose the share of packets you say. [`nym.patch`](nym.patch) opens three doors in Nym's code that a program like this needs, and changes nothing of what is measured.

```bash
sudo ./corre.sh smolmix 0.5 60          # Nym's tunnel, 0.5 % of the packets lost per link, 60 questions
sudo ./corre.sh door 0.5 60             # the door's
sudo SILENCE=1 ./corre.sh smolmix 0 3   # nothing lost, and 90 seconds without asking
sudo CUT=1 ./corre.sh door 0.5 5        # how long it takes to notice that the mixnet has gone
sudo CUT=1 ./corre.sh entera 2 1 120    # the whole door with two tunnels, and one of them goes dead
```

It needs Linux, Rust and root, for the exit's interface. It runs in a network namespace of its own, so it reaches nothing and nothing reaches it. The first time it clones Nym's repository and builds the exit: between 10 and 20 minutes.

Nym's exit gateway is GPL-3.0. It is built here, on your machine, and it is in nothing that Shield distributes.
