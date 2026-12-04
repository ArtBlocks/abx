---
"@artblocks/abx-cli": minor
"@artblocks/abx-creator-wallet": minor
"@artblocks/abx-sdk": minor
---

Additive for SDK and creator-wallet consumers. Collection deploy plans now use schema version 5 and include a nullable sponsorship balance.

Show the target network's remaining USD sponsorship budget and UTC check time in creator-wallet deploy previews. The SDK parses optional budget snapshots from the authenticated account response, and the wallet preview lookup can expose that same account read to callers.
