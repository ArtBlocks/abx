---
'@artblocks/abx-sdk': patch
'@artblocks/abx-cli': patch
'@artblocks/abx-creator-wallet': patch
---

Support Tempo accounts that pay network fees in OUSD. Since Tempo's T13 upgrade, a transaction with no
fee-token preference pays in pathUSD, or in OUSD when pathUSD cannot cover the whole fee. The hot-lane
signer no longer pins pathUSD as the fee token, so OUSD-only accounts can send. Dry-run affordability
checks, `abx doctor`, and creator-wallet quotes resolve the same token the protocol will charge.
