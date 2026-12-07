---
'@artblocks/abx-sdk': minor
'@artblocks/abx-cli': patch
---

Services and SDK consumers can adopt the optional descriptor field independently.

`RenderServiceConstraints` gains optional `maxLoadMs`, the DOMContentLoaded deadline. This is separate from the later capture window. `abx remote` prints the load limit when the service declares it. `abx verify --remote` explains the reported failure and retry status when available, with instructions for publishing your own render. Creators with a remote credential can also see the re-render command.
