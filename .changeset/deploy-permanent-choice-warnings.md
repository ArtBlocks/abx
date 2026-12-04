---
"@artblocks/abx-cli": patch
---

Deploy previews and `--confirm` prompts now warn about two permanent choices: a royalty cap of 0 (royalties can never be enabled) and deploying without a transfer validator (one can't be added later). The warnings also appear in the plan's `warnings` with `--json`.
