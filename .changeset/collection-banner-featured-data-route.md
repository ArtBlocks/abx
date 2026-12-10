---
'@artblocks/abx-token-api': patch
---

Serve stored collection `banner_image` and `featured_image` bytes at `/c/{chainId}/{contract}/data/{field}`. This includes valid `data:image/*` URIs saved as URL fields by the CLI. The data route returns the decoded bytes with their declared image type, and metadata and artifacts link to that route. Untyped inline or reader-backed bytes use `application/octet-stream`. External locators retain their values, and the onchain renderer still returns embedded images.
