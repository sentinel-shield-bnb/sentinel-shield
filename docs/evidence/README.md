# The proofs of every rescue

What [the website](https://shield.h10xindex.xyz/verificar.html) publishes of each rescue, copied here with every version so that they can be checked without it:

- `defensa.json`: the rescues of our own loan. For each one, the seal of its vault, now open, and what it repaid.
- `trials.json`: those of the loans that visitors take out with our money.
- `recibo-*.json`: NEAR's receipts of the payments behind them, and of the ZEC that was sold for one. Each brings the leaves of NEAR's public log that prove it, with the signature of the log's witness, and the decision whose hash the payment carried.

None of it has to be believed. From the root of this repository, with nothing to install:

```bash
node verify.mjs rescues --saved        # these files, against BNB Chain and the signature of NEAR's log
node verify.mjs                        # the website's, the contracts and the enclave
```

A vault that has not been used is a secret, so there is nothing here about any.
