---
'@artblocks/abx-token-api': patch
---

Serve stored on-chain collection `banner_image` and `featured_image` (`inline`, `inline-gzip`, `reader`, `reader-gzip`) at `/c/{chainId}/{contract}/data/{field}`: a valid `data:image/*` URI decodes to its exact bytes with the declared image type, anything else stays `application/octet-stream`. For stored image data, the top-level URL and `artifacts` entry share that route. Existing stored locator text keeps its top-level value.
