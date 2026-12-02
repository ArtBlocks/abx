---
'@artblocks/abx-cli': patch
'@artblocks/abx-creator-wallet': patch
---

Tempo dry-runs report TIP-20 fee cost and balance under `simulation.feeToken` (with the token address and decimals) instead of the native-wei `estimatedCostWei`/`balanceWei` fields, and creator-wallet self-payment on Tempo no longer labels the fee-token requirement as ETH.
