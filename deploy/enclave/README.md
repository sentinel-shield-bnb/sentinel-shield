# The enclave, for whoever runs it

What it is and how to check it: [docs/ENCLAVE.md](../../docs/ENCLAVE.md). This page is for deploying it.

You need Shield installed on a server ([`deploy/instalar.sh`](../instalar.sh)), a [Phala Cloud](https://cloud.phala.com) account with balance, an API key of it, and 0.0015 ETH on Base for the app's contract.

```bash
bash deploy/enclave/enclave.sh deploy      # creates the machine, checks it and pins it on the website
bash deploy/enclave/enclave.sh activate    # once it is set up from the phone: the enclave defends, the server stops
bash deploy/enclave/enclave.sh fallback    # the way back: the server defends again
```

| Order | What it does |
| --- | --- |
| `deploy` | Finds this version's image, writes the compose with the owner's passkey in it, registers the app on Base, creates the machine, waits for it, checks its attestation and publishes it. It goes on if the terminal closes |
| `resume` | Shows a deployment that is still running, or picks up one that was cut |
| `activate`, `fallback` | Which one defends: the enclave or the server. Never both |
| `status` | What the enclave attests now against what the website publishes, who owns its contract and who is defending |
| `update` | Moves the machine to this version's image. Its disk and its keys stay |
| `owner 0x…`, `freeze` | Hands the contract that allows the code to a wallet of yours, or to nobody |
| `forget` | Deletes from the server the keys and seals the enclave has replaced |
| `delete` | Deletes the machine and its disk |

`node deploy/enclave/check.mjs` checks the enclave from any computer, against the files published here. GitHub runs it every hour.

`KMS=phala bash enclave.sh deploy` uses Phala's own key service instead of a contract on Base. It is faster and needs no ETH, but then it is Phala who decides which code gets the disk's keys.

## Before switching it off

The keeper's key and the vaults' seals exist only on the enclave's disk. From the console, in this order:

1. `mode simulation`
2. `keeper retire --all --to <your wallet>` empties the keeper.
3. `cash-out --amount all` empties the reserve, to your shielded Zcash address or to a wallet of yours on BNB Chain. You sign twice.
4. `prefund` says whether a sealed vault holds money. If one does, `rescue` that loan first, or keep its recovery code (`seal`).

Then `enclave.sh delete` on the server.

## Files

| File | What it is |
| --- | --- |
| [`Dockerfile`](Dockerfile) | The image: the watcher, the door, the agent, Node and nothing else. No shell tools beyond the base's, no npm, everything owned by root |
| [`docker-compose.plantilla.yml`](docker-compose.plantilla.yml) | The compose, before the image's digest and the owner's passkey are written in: the agent without a network, and its door ([docs/NYM.md](../../docs/NYM.md)) |
| [`medidas.json`](medidas.json) | What dstack's published operating system measures, computed from its image |
| [`phala/`](phala/) | Phala's command line, pinned with its lockfile |
| `tee-app.json`, `app-compose.json`, `docker-compose.yml` | What the deployed enclave runs and what the website pins. They appear once there is one |
| [`tee-app.ejemplo.json`](tee-app.ejemplo.json) | The format of `tee-app.json` |

What the phone and the enclave's page check, field by field:

| Field of `tee-app.json` | Check |
| --- | --- |
| `origen` | The only address the pages talk to; the website's Content-Security-Policy allows no other |
| `compose_hash`, `imagen` | The compose in the boot log (RTMR3), and its one image, by digest |
| `app_id` | The app in the boot log, which is also its contract's address |
| `key_provider` | Who gives the disk's keys: `kms`, and with `id` that exact one |
| `dueno` | SHA-256 of the owner's passkey, the only one that can open the channel |
| `medidas` | Accepted sets of MRTD and RTMR0-2. `os` says the set was computed from the published image |
| `tcb`, `avisos` | Intel's accepted security levels and advisories |
| `kms_onchain` | The contract on Base, and the public node where the page asks whether it allows this compose |
