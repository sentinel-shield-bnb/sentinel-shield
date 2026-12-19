# What works today, with evidence

Each claim Shield makes, its status, and where to check it. **Live** means it ran on BNB Smart Chain or NEAR Intents mainnet with real funds. **Built** means it is in this repository with automated tests, but has not run on mainnet yet. **Planned** means it is not built.

## On mainnet

| Claim | Status | Evidence |
| --- | --- | --- |
| The watcher reads Lista on-chain every minute (market switch, oracle prices, six bStocks) | Live since Dec 2026 | https://shield.h10xindex.xyz and its public data at https://shield.h10xindex.xyz/datos/shield.json |
| Lista's contract addresses are checked on-chain before use (code, oracle wiring, minimum loan, pause state) | Live | `shield status`, run by the installer on every install |
| An agent on the NEAR Intents Agent API, created by the owner with a passkey (Face ID) | Live | Agent `9ae293f58272de110c82a8da095f355cf41631e6a9724aa301bd5707792a575e`, status ACTIVE |
| Its policy allows only `withdraw` of BNB Chain USDT/USDC from the confidential balance, to owner-signed destinations, within a budget | Live | `shield-agente policy`: revision 3, APPLIED, synced |
| A payment to an address outside the policy is refused without moving anything | Live | `shield-agente test-destination`: refused by the API |
| A confidential payment from the agent to BNB Chain | Live | Operation `op_k79R_qyyZgG56z0_U85froP4V5bvJVxWoyNkbiP201g`, BNB Chain transaction [`0x9156…7672`](https://bscscan.com/tx/0x91564821a1b337dad43517fcacd8941bec0931d2cd8c79f849a2705ff99a7672) |
| Every payment is provable against NEAR Intents' transparency log | Live | `shield-agente proof op_k79R…P201g`: 7 events verified, tree of 17,056 |
| The owner can freeze and unfreeze the agent | Live | Both signed with the passkey: SUCCESS |
| Deposits from BNB Chain into the confidential balance | Live | `shield-agente deposit` and `balance`: latest, 4 USDC credited |
| The invisible-vault factory is deployed and its source verified | Live | [`0x93C4…DefED`](https://bscscan.com/address/0x93c4565ebb6996bc030525e4a87787a46addefed#code) on BscScan (Pass) and [Sourcify](https://repo.sourcify.dev/56/0x93c4565ebb6996bc030525e4a87787a46addefed) (exact match); deployment [`0x1738…acef`](https://bscscan.com/tx/0x17385ed68e26f77821b70cd999cf83404c7ab137022c8cbe7e3cdc33175facef) |
| The keeper is a gas-only wallet | Live | [`0xd6d8…4Cdb`](https://bscscan.com/address/0xd6d840028978936B2117c699f03ffa1B7f494Cdb) |
| The risk copilot answers from a TEE attested right now | Live | NEAR AI key `0x3b753b4406613c5e70ae640508632b600424fa0c`: Intel TDX quote UpToDate and 8 NVIDIA GH100 accepted by NRAS, both with Shield's nonce. Evidence JSON kept on the server for each answer |
| Off-hours mode: the forecast drop applies whenever the New York market is closed, from NYSE's calendar, and the watcher measures every off-hours stretch on Lista's prices | Live since v0.9.1 | `shield report` on Saturday 19 Dec, 03:02 New York time: NYSE closed since Friday 16:00, six stocks measured; CRCLB up to +3.33 %, NVDAB up to +1.39 % above Friday's close. Public data: `offHours` in https://shield.h10xindex.xyz/datos/shield.json |
| The owner's phone can check what the passkey signs: NEAR's live API signs a policy change as an owner message whose `policy_commitment` Shield recomputes exactly | Live since v0.10 | `shield-agente check-signing` on 19 Dec 2026, against agent `9ae293f5…575e`: challenge recomputed, commitment for revision 5 recomputed (`19e94e6e…`); nothing signed |
| Reserve vaults, signed on the phone after its own checks: `reseal` sealed two reserve vaults for the demo loan; the phone recomputed the challenge, the policy inside NEAR's message and its `target_id`, and both vault addresses before Face ID; the loan then moved off its public vault | Live since v0.10.2 | Policy revision 4 → 5 on agent `9ae293f5…575e`, 19 Dec 2026. The new vaults' addresses stay private until each is used |
| The reserve funded from another network: 3 USDC sent on Base reached the confidential balance as BSC USDC, with no transaction on BNB Chain | Live since v0.10.3 | Deposit `op_QnCvyocdENjlb_WoBHWEwXN5K_JDo66NaIUAKNVV4JM`, 19 Dec 2026: SUCCESS, 2.999094 USDC credited |
| The first automatic rescue: the service, in live mode with New York closed, applied the off-hours rule, paid the invisible vault from the confidential balance, sent the rescue privately and moved the loan to its reserve vault | Live since v0.10.5 | 19 Dec 2026, 11:37 UTC. Payment [0x050d2569…](https://bscscan.com/tx/0x050d25691100229698c95fda381a77b3d4949a83b2e0b10d9ce40bd8685d1a98), operation `op_Tk9J9vS8m7vqiZ7OQ2iugQ5LJPEjJus9zfV-reaKbZ0`; rescue [0x3968b94e…](https://bscscan.com/tx/0x3968b94e4cca0be5adbd4f357aa9f51b61fd7ed3d182a7f244e1d07688b0615b) (sent through a private RPC); vault [0x5b78817F3D0569F95261c38F0cAfC5EC9EaFFb5D](https://shield.h10xindex.xyz/verificar.html#vault=0x5b78817F3D0569F95261c38F0cAfC5EC9EaFFb5D); debt 17.0002 → 15.3869 USDC |
| The keeper replaced by one funded from another network: 1Click turned 1.9 USDC on Base into BNB, delivered from NEAR Intents' BSC wallets to a new keeper that never touched the owner's wallets; it took over once it had gas, and the old keeper's BNB went back to the owner | Live since v0.11.0 | 19 Dec 2026. Funding [0x94e6c692…](https://bscscan.com/tx/0x94e6c69229d675dba84ef01d67ac8de08b34beab12960be5d236ab9d59c026de) (0.00417 BNB to keeper [0x7b9dc56d…](https://bscscan.com/address/0x7b9dc56dd96543c5B5E4DdFD8E6D88C26EC1c5d5)); old keeper emptied to the owner [0x9ba0e503…](https://bscscan.com/tx/0x9ba0e50398f1bc72bf0ab75210fe467e42f8228c04f71709f546a0d9564603d7). A first attempt was refunded on Base by 1Click (`QUOTE_EXPIRED`: the deposit arrived after the request's two-hour deadline, which the command then misreported); since v0.12 it gives 24 hours and shows the real deadline |
| The owner's private panel: written every minute only encrypted (AES-256-GCM), opened on the phone with the key from the owner's link; demo data for everyone else | Built in v0.12 | https://shield.h10xindex.xyz/panel.html (demo); `agente/test/panel.test.mjs` checks the encryption against WebCrypto and that the agent's private key never reaches it |
| A demo loan on Lista (NVDAB/USDC, LLTV 75 %) | Live | Market `0x0f0b5f3b…c17a`: 0.2878 NVDAB collateral, 19 USDC borrowed (LTV 47.4 %), 17 after the rescue (LTV 41.8 %) |
| **First rescue on mainnet** (19 Dec 2026): the owner sealed an invisible vault and signed it into the policy with Face ID; the agent paid 2 USDC from its confidential balance to the sealed address; one keeper transaction deployed the vault and repaid 2 USDC on Lista (debt 19.00 → 17.00) | Live | Sealed vault [`0x3A2B…1a70`](https://bscscan.com/address/0x3A2BdDFDdc03D4340D93D636412B90d53B611a70) (no code until the rescue). Confidential payment `op_zdn8RXlClCon3y1-aj5X65FqKw8SkiQ-Y_hCW4dp9BU`, BNB Chain [`0x0786…1262`](https://bscscan.com/tx/0x0786281e0436695c6df2fa4f58abc7c22834ea33619fe283b303063325de1262) (fee 0.03 USD, 1.48 %). Rescue [`0x7bfa…66ae`](https://bscscan.com/tx/0x7bfab835b21269242a02968b38f6ebca454fc2f8de01e433cad9500b4fbb66ae). Seal, nonce and rules published in [`datos/defensa.json`](https://shield.h10xindex.xyz/datos/defensa.json); verify it at https://shield.h10xindex.xyz/verificar.html |

## Built and tested

| Claim | Evidence |
| --- | --- |
| A vault can only repay that loan or refund its owner, and never leaves the debt below Lista's minimum | 14 contract tests against Lista's real Moolah code (`cd contracts && npm test`), including 200 random repayment amounts |
| Rescue without funds deploys nothing; with funds, one transaction deploys and repays | Contract test "invisible vault" and the local-chain integration test (`npm run integracion`) |
| The browser verifier computes exactly what the agent and the factory compute | `agente/test/verificar-web.test.mjs` against ethers |
| Copilot verification rejects another key, a changed answer or a stale nonce | `agente/test/copiloto.test.mjs` with fake NEAR AI and NRAS servers |
| The agent never shows a signing link whose challenge does not match the policy on screen | `agente/test/agente.test.mjs` |
| After each rescue the loan moves to a new sealed vault, signed beforehand with the first; the spent vault is published, the reserve never | `agente/test/agente.test.mjs`: four rescues through a three-vault reserve, the public data checked after each; `reseal` |
| The owner's phone recomputes the challenge, the policy hash and each new vault address before signing, and refuses tampered requests | `agente/test/dueno-web.test.mjs` against NEAR's SDK; `shield-agente check-signing` against the live API |
| Deployed bytecode equals a fresh compile of this repository | `npm test` in `contracts/` recompiles the standard JSON input |
| Watcher maths: repayment to target, Moolah's rounding, liquidation incentive, New York time, NYSE sessions, holidays and early closes, off-hours moves | 45 Rust tests (`cargo test`) |

## Planned

See [THREAT_MODEL.md, section 7](THREAT_MODEL.md#7-residual-risks) and the [roadmap](BUSINESS.md#roadmap).
