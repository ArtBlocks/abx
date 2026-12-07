---
'@artblocks/abx-token-api': patch
---

Resolvers now include valid Solidity-rendered traits in their metadata projection. Custom renderer authors can use the same trait array for the contract and resolver views. The projection labels the authoritative token URI renderer and can serve other traits when the computed value is unavailable.
