---
'@artblocks/abx-sdk': patch
---

`makeHotSender` now discards its cached nonce when a broadcast throws or a receipt can't be read, so the next send re-reads `max(pending, latest)` instead of trusting a stale local count. A mined revert still keeps the local increment. The SDK reference gains a "Long-running services" section.
