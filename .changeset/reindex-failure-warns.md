---
'@artblocks/abx-cli': patch
---

Owner writes no longer fail after the transaction confirms when the local re-index can't finish. If the post-write re-index hits an RPC error or the `eth_getLogs` scan cap, the CLI keeps a successful exit code and emits a warning. `abx mint --json` still reports the minted token IDs, with the warning on stderr: the on-chain change is done and the local index was not refreshed. The warning names the fix: run `abx index <address>` (add `--yes` to chunk past the request cap), or put a wide-range RPC first in `ABX_RPC_URLS_<CHAIN>` (`abx doctor` grades them). RPC URLs in the reason are redacted. Re-index progress goes to stderr under `--json` so stdout remains available for structured output.
