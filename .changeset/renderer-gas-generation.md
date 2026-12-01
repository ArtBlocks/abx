---
'@artblocks/abx-sdk': minor
'@artblocks/abx-cli': minor
---

No code changes for consumers: new collections use the gas-efficient renderer generation, and existing collections keep their current contracts until their owner opts in.

The canonical `AbxMetadataRenderer` (spec v13) and `AbxGenerator` now build each document once instead of re-copying it field by field. Given the gas the generation they replace needs, every `tokenURI`, `contractURI` and generator document is byte-identical to it. Under gas pressure the two fail at different budgets, and for malformed return lengths near 2^64 revert data can differ. A code project whose dependency rides on chain uses roughly a sixth of the gas: about 25M instead of 169M for a dependency of 300 KB of base64, and 61M instead of 403M on an Ethereum fork serving p5, three, tone and cannon-es from Art Blocks' registry.

- SDK: the deployments manifest points at the spec v13 renderer and the new per-chain generators. Each generator keeps its predecessor's constructor arguments. `isCurrentRenderer` now requires v13. A v12 renderer still serves correct metadata; it reports as stale because it costs more gas, not because its output differs.
- CLI: `abx verify` names the current generator in its repoint hint, and says that a v12 renderer serves the same bytes for more gas.
