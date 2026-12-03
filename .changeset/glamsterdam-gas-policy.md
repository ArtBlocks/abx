---
'@artblocks/abx-sdk': minor
'@artblocks/abx-cli': patch
---

Plan on-chain content and code-setup transactions with a per-chain gas schedule (`gasPolicyForChain`). Before planning, ABX measures whether the chain uses EIP-8037 (Glamsterdam) state-gas pricing with one read-only probe (`detectGasSchedule`), falling back to a built-in list when the RPC cannot answer. On Ethereum Sepolia, ABX FS uploads of roughly 31–33KB no longer exceed the 50M `eth_estimateGas` ceiling of the default RPC, and setup batches and fee guidance reflect the ~6.5× higher storage cost. Other chains are unchanged.
