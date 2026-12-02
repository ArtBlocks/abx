---
'@artblocks/abx-cli': patch
'@artblocks/abx-sdk': patch
---

Make four dry-run answers honest. Reproduce lines for `deploy`, `deploy-series` and `deploy-code` now keep `--embedded`, so a creator-wallet preview re-runs in the same lane. On-chain content past the 382-chunk manifest limit (~8.4 MB) is refused up front, in dry runs and real runs, with the ways out. The "inline this SVG" hint only appears for small SVGs. The tokenURI read-cost warning now lands in `--json` `plan.warnings`. The long-script-line error points libraries to `--dep`.
