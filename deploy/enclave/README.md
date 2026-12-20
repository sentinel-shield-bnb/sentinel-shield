# The enclave the owner's phone trusts

`tee-app.json` here is what the owner's phone pins for Shield's agent in its TEE (Intel TDX on Phala
Cloud). `deploy/instalar_web.sh` publishes it next to the page and opens the website's
Content-Security-Policy to that enclave's origin (and its Onchain KMS RPC) only. Without the file
there is no enclave, and a key that claims to live in one is refused on the phone.

| Field | What the phone checks |
| --- | --- |
| `origen` | The enclave's address: the only one the page accepts from the server |
| `compose_hash` | The app the enclave runs (its `app-compose.json`, images pinned by digest), from RTMR3 |
| `app_id` | Optional: the app id in RTMR3 |
| `key_provider` | `{"name": "kms"}`; with `id`, that exact KMS |
| `medidas` | Accepted sets of MRTD and RTMR0-2: the firmware and boot chain, i.e. which OS booted. Several sets allow an OS update |
| `tcb`, `avisos` | Intel TCB statuses and advisory ids accepted; by default UpToDate and none |
| `kms_onchain` | Optional, with Phala's Onchain KMS: the page asks this public RPC whether the app's contract (its address is the app id) allows the compose hash |

## Making it

After deploying the CVM:

```bash
sudo -u shield /srv/shield/bin/shield-agente enclave-measure \
  --url https://<app-id>-8080.dstack-prod5.phala.network --out /tmp/tee-app.json
```

It asks the enclave for an attestation with a fresh nonce, checks Intel's signature, the nonce and
the RTMR3 log, and writes the draft. It is trust on first use: before copying it here, compare
`medidas` (and `os_image_hash`) with Phala's own verification of the same app (its OS image and
compose hash), and the compose hash with `docker-compose.yml` in this repository. Then commit it,
run `deploy/instalar_web.sh`, and check a signing request on the phone.

A new OS image or a new compose changes these values: measure again, add the new set to
`medidas` (keep the old one until the old CVM is gone) and publish.
