---
"@artblocks/abx-sdk": patch
---

Infer a file's MIME type from its extension when the URL has a query string or fragment, so `https://…/art.png?v=2` is `image/png` instead of `application/octet-stream`. Only the last path segment counts, so a dotted directory no longer reads as an extension.
