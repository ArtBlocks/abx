---
'@artblocks/abx-sdk': minor
'@artblocks/abx-cli': patch
---

Drop-in for all consumers: `readTempoFeeTokenBalance` adds a `source` field. Tempo dry runs and
funding warnings suggest OUSD only when the signer has no fee-token preference. Tempo charges a
stored preference, including pathUSD, without falling back to OUSD, so a short preference is now
named as the token to fund. `readTempoFeeTokenBalance` reports how its token was chosen as `source`
(`preference`, `fallback`, `explicit`, or `unknown`).
