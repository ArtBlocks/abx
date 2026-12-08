---
'@artblocks/abx-cli': patch
'@artblocks/abx-sdk': patch
---

Reject artwork staging plans that exceed the 382-chunk manifest limit. Only suggest an inline SVG deployment when a gas estimate supports the alternative. Include on-chain image read-cost warnings in JSON deploy previews and point creators to `--dep` when a long inline script line cannot be split safely.
