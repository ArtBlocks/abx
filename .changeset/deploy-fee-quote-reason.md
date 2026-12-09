---
'@artblocks/abx-cli': patch
---

Deploy dry runs explain unavailable fee estimates in text and `plan.estimate.quote`. The status and reason distinguish missing inputs, deferred provider pricing, unsupported previews, and failed RPC fee lookups. Base fee components and Tempo's USD quote continue to report their original amounts.
