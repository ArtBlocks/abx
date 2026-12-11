---
'@artblocks/abx-sdk': minor
'@artblocks/abx-cli': minor
---

Enable Tempo mainnet (`4217`) as a production beta network after canonical deployment and
qualification on Tempo Moderato; existing networks and callers are unchanged.

Use `ABX_CHAIN=tempo` for self-funded access with verified canonical contracts at the same addresses
as Moderato. Fees and payments use real TIP-20 stablecoins, and the CLI prints the production-beta
real-funds warning on every substantive invocation. Creator-wallet sponsorship is not enabled.
