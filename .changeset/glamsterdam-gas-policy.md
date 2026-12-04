---
'@artblocks/abx-sdk': minor
'@artblocks/abx-cli': patch
---

Plan on-chain content and code-setup transactions with a per-chain gas schedule (`gasPolicyForChain`). Known EIP-8037 (Glamsterdam) chains use state-gas pricing without a runtime probe. For other non-Tempo chains, a read-only probe (`detectGasSchedule`) can discover an upgrade. On Ethereum Sepolia, ABX chunk-store uploads of roughly 31–33KB no longer exceed the default RPC's 50M `eth_estimateGas` ceiling. Code setup also accounts for the storage used by PostParam schemas and their Select options, so configuration can split across transactions before hitting the RPC limit.

On-chain content previews report the chain's code-deposit rate. The schedule check reports unavailable RPC measurements as failures.
Large dependency lists can also be split into ordered transactions.
