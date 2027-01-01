# Shield for iPhone and Android

A wallet of BNB Chain with Shield inside, where everything starts hidden: buy tokenized shares and borrow against them on Lista, or BNB, bitcoin and ether on Venus, with no name on it, with an agent and its hidden money behind the loan. It is for one's own money: the trial with ours is only on [the website](https://shield.h10xindex.xyz).

**The key is in the phone and the page never gets it.** The four rooms (Wallet, Lend, Swap and Shield) are Shield's site, shown inside (`../web/movil.js`). When something has to be signed the page asks for it, and the app:

1. looks at what is asked, and takes nothing that isn't on its short list (`src/nucleo/puente.ts`);
2. reads the transaction by itself, byte by byte, without believing what the page says that it is (`src/nucleo/lectura.ts`);
3. asks BNB Chain which tokens those are and what Lista says that they are worth (`src/nucleo/nodo.ts`);
4. shows what leaves, what comes at least, who for and the fee (`src/nucleo/hoja.ts`), and asks for Face ID again if money goes to somebody else, if it doesn't know the contract or if the price is very bad;
5. signs (`src/nucleo/transaccion.ts`).

Only letting Uniswap, PancakeSwap, Lista or Venus take the exact amount that is about to be used isn't shown: by itself it moves nothing.

**Each loan has its own address,** out of the same words, and [nothing ties it to the wallet](../docs/NEAR.md#a-loan-with-no-name). What is done there is one transaction with several steps: the app reads each of them, shows them all on the same sheet, and signs it with the key of that address, once. To do them in order or not at all the address acts as one contract (EIP-7702), and the app hands it over to that one and to no other.

| | |
|---|---|
| The key | 12 words made in the phone, that can be seen again until they have been written down and later behind Face ID, or 12 or 24 words or a private key brought from another wallet. `m/44'/60'/0'/0/0`, as MetaMask and Trust Wallet |
| The loans' | `m/44'/60'/0'/0/1` to `11`, one for each share or coin and always the same one: other wallets show them as the accounts 2 to 12 of those words. For a wallet brought by its key, they come out of that key, and the app shows them in Settings |
| Where it is | the system's keychain, only on that phone, behind Face ID or a finger |
| The agent's owner | a passkey that comes out of the wallet's key, so the same words bring the agent back (`src/nucleo/pasaporte.ts`) |
| Cryptography | `@noble/curves`, `@noble/hashes`, `@scure/bip32`, `@scure/bip39` |

What it doesn't have yet: notices with the app closed, other networks, and an audit from outside. Keep small amounts in it.

## Tests

`npm ci && npm test && npm run typecheck`. The tests sign the same transactions as the site's own signer and compare them byte for byte, and make the app read everything that the site writes, and the same with something changed.

## Building it

With Expo (EAS): `bash compilar.sh android` and `bash compilar.sh ios`. [Where to get it](https://shield.h10xindex.xyz/get).
