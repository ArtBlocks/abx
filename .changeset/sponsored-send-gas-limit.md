---
"@artblocks/abx-creator-wallet": minor
"@artblocks/abx-cli": patch
---

Existing sponsored callers get an actionable pre-send refusal for an oversized request. Integrators can use the typed error to split independent batches.

Apply a conservative gas limit to new sponsored requests on Base, Arbitrum, and their Sepolia testnets. The ABX dry run calls out when the estimate is too high for sponsorship.
