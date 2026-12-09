---
'@artblocks/abx-cli': minor
---

Add `abx auth wallet withdraw --to <address> --amount <eth>` for native ETH transfers on the active `ABX_CHAIN`. `--dry-run` previews the payer, the funds required, and the fee cap. Production networks require `--yes`. Withdrawal uses the existing creator-wallet grant and requires provider-enabled self-payment on that network. Use `abx auth operation` to check the outcome of an uncertain withdrawal.
