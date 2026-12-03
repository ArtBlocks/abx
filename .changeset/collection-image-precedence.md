---
"@artblocks/abx-token-api": patch
---

Collection metadata now uses a collection-scope `image` field when one is set, instead of a token's image. Stored or computed collection images link to `/c/{chainId}/{contract}/data/image` over `https`. Collections without a collection `image`, or with a `url-template` one, keep the representative-token image.
