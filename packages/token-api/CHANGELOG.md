# @artblocks/abx-token-api

## 0.3.15

### Patch Changes

- Updated dependencies [9d43fee]
- Updated dependencies [b6473e6]
  - @artblocks/abx-sdk@0.17.0
  - @artblocks/abx-indexer@0.2.14
  - @artblocks/abx-storage@0.1.26

## 0.3.14

### Patch Changes

- Updated dependencies [c6c571c]
- Updated dependencies [5008eff]
  - @artblocks/abx-sdk@0.16.0
  - @artblocks/abx-indexer@0.2.13
  - @artblocks/abx-storage@0.1.25

## 0.3.13

### Patch Changes

- Updated dependencies [500b13e]
  - @artblocks/abx-sdk@0.15.0
  - @artblocks/abx-indexer@0.2.12
  - @artblocks/abx-storage@0.1.24

## 0.3.12

### Patch Changes

- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
  - @artblocks/abx-sdk@0.14.0
  - @artblocks/abx-indexer@0.2.11
  - @artblocks/abx-storage@0.1.23

## 0.3.11

### Patch Changes

- a6041d6: Serve stored collection `banner_image` and `featured_image` bytes at `/c/{chainId}/{contract}/data/{field}`. This includes valid `data:image/*` URIs saved as URL fields by the CLI. The data route returns the decoded bytes with their declared image type, and metadata and artifacts link to that route. Untyped inline or reader-backed bytes use `application/octet-stream`. External locators retain their values, and the onchain renderer still returns embedded images.

## 0.3.10

### Patch Changes

- Updated dependencies [11cc0c4]
- Updated dependencies [5acf643]
  - @artblocks/abx-sdk@0.13.0
  - @artblocks/abx-indexer@0.2.10
  - @artblocks/abx-storage@0.1.22

## 0.3.9

### Patch Changes

- Updated dependencies [d27ee56]
  - @artblocks/abx-sdk@0.12.0
  - @artblocks/abx-indexer@0.2.9
  - @artblocks/abx-storage@0.1.21

## 0.3.8

### Patch Changes

- b18a40c: Resolvers now include valid Solidity-rendered traits in their metadata projection. Custom renderer authors can use the same trait array for the contract and resolver views. The projection labels the authoritative token URI renderer and can serve other traits when the computed value is unavailable.
- Updated dependencies [1ae460c]
  - @artblocks/abx-sdk@0.11.1
  - @artblocks/abx-indexer@0.2.8
  - @artblocks/abx-storage@0.1.20

## 0.3.7

### Patch Changes

- 73f6ba0: Collection metadata now uses a collection-scope `image` field when one is set, instead of a token's image. Stored or computed collection images link to `/c/{chainId}/{contract}/data/image` over `https`. Collections without a collection `image`, or with a `url-template` one, keep the representative-token image.
- 4f42b0a: Compatible with existing self-hosted resolvers and Store implementations.

  Use indexed SQLite projections for single-token and collection metadata reads. These requests no longer hydrate every token or the full event history.

- Updated dependencies [8f9a920]
- Updated dependencies [d283214]
- Updated dependencies [be559ee]
- Updated dependencies [4f42b0a]
- Updated dependencies [6d13788]
- Updated dependencies [381dbeb]
- Updated dependencies [484bb16]
  - @artblocks/abx-sdk@0.11.0
  - @artblocks/abx-indexer@0.2.7
  - @artblocks/abx-storage@0.1.19

## 0.3.6

### Patch Changes

- Updated dependencies [3a30a78]
  - @artblocks/abx-sdk@0.10.6
  - @artblocks/abx-indexer@0.2.6
  - @artblocks/abx-storage@0.1.18

## 0.3.5

### Patch Changes

- Updated dependencies [c1da38e]
  - @artblocks/abx-sdk@0.10.5
  - @artblocks/abx-indexer@0.2.5
  - @artblocks/abx-storage@0.1.17

## 0.3.4

### Patch Changes

- d5a80e1: Drop-in maintenance update for creators and SDK consumers: update production dependencies and normalize missing OS credential records across Keyring versions without retrying denied reads or deleting absent credentials.
- Updated dependencies [9865594]
- Updated dependencies [d5a80e1]
  - @artblocks/abx-sdk@0.10.4
  - @artblocks/abx-indexer@0.2.4
  - @artblocks/abx-storage@0.1.16

## 0.3.3

### Patch Changes

- f298236: Contain malformed upstream responses, reject deprecated IPv6 transition destinations, and preserve indexing recovery boundaries without adding scans for healthy projects. Harden local preview and effects requests and keep wallet session URL files private.
- Updated dependencies [0da12d2]
- Updated dependencies [f298236]
  - @artblocks/abx-indexer@0.2.3
  - @artblocks/abx-sdk@0.10.3
  - @artblocks/abx-storage@0.1.15

## 0.3.2

### Patch Changes

- 0be353f: Publish through the main-only GitHub publishing environment and validate each package's restricted npm trusted publisher. Package runtime behavior is unchanged.
- Updated dependencies [0be353f]
  - @artblocks/abx-sdk@0.10.2
  - @artblocks/abx-indexer@0.2.2
  - @artblocks/abx-storage@0.1.14

## 0.3.1

### Patch Changes

- d74b1eb: Keep transport configuration out of public project state; bound project-content fetching to public network destinations and limited decoded bodies. Authenticate local signing sessions, verify completed transaction intent, contain preview file reads, preserve queued indexer deltas, and require authentication for public effects listeners. Scope deterministic image writes to their collection and document reference hosting limits and migrations.
- Updated dependencies [d74b1eb]
  - @artblocks/abx-sdk@0.10.1
  - @artblocks/abx-indexer@0.2.1
  - @artblocks/abx-storage@0.1.13

## 0.3.0

### Minor Changes

- 8091fe3: Serve each token's live application at the root of a fixed-length hashed content subdomain. Keep
  legacy resolver and collection links as compatible entrypoints, persist rebuildable token-root
  lookups in the reference self-hosted resolver, and honor advertised provider URL templates in remote
  captures. Document contract URI compatibility and the security limits of sandbox-only hosting.

### Patch Changes

- Updated dependencies [4eb24b6]
- Updated dependencies [8091fe3]
  - @artblocks/abx-sdk@0.10.0
  - @artblocks/abx-indexer@0.2.0
  - @artblocks/abx-storage@0.1.12

## 0.2.10

### Patch Changes

- 935fb00: Serve resolver project documents on collection-scoped content origins configured by
  ABX_CONTENT_DOMAIN. Preserve existing metadata and animation URLs, provide marketplace-compatible
  live-view wrappers and canonical direct links, and keep artifact bytes unchanged across redirects.
  Self-hosted documents use opaque-origin sandboxing when no content domain is configured. Advertise
  content addressing in service discovery and document the browser storage and wallet implications.
- b48af22: Effects runners capture direct collection content URLs from ABX_CONTENT_DOMAIN or remote service
  discovery. This keeps browser navigation status checks on the actual document and avoids marketplace
  wrappers in automated capture. Document the shared resolver/effects configuration in the bundled skill.

  Top-level browser live-view requests use HTTP redirects so existing capture clients see the final
  artwork status. Marketplace frames and server-side downloads retain the embeddable wrapper.

- Updated dependencies [935fb00]
- Updated dependencies [b48af22]
- Updated dependencies [9e1129e]
- Updated dependencies [8be5eab]
  - @artblocks/abx-sdk@0.9.0
  - @artblocks/abx-indexer@0.1.11
  - @artblocks/abx-storage@0.1.11

## 0.2.9

### Patch Changes

- Updated dependencies [f1654fd]
  - @artblocks/abx-sdk@0.8.0
  - @artblocks/abx-indexer@0.1.10
  - @artblocks/abx-storage@0.1.10

## 0.2.8

### Patch Changes

- Updated dependencies [e497ffe]
  - @artblocks/abx-sdk@0.7.1
  - @artblocks/abx-indexer@0.1.9
  - @artblocks/abx-storage@0.1.9

## 0.2.7

### Patch Changes

- Updated dependencies [4226fe8]
  - @artblocks/abx-sdk@0.7.0
  - @artblocks/abx-indexer@0.1.8
  - @artblocks/abx-storage@0.1.8

## 0.2.6

### Patch Changes

- Updated dependencies [347f196]
  - @artblocks/abx-sdk@0.6.0
  - @artblocks/abx-indexer@0.1.7
  - @artblocks/abx-storage@0.1.7

## 0.2.5

### Patch Changes

- Updated dependencies [9cd961f]
  - @artblocks/abx-sdk@0.5.0
  - @artblocks/abx-indexer@0.1.6
  - @artblocks/abx-storage@0.1.6

## 0.2.4

### Patch Changes

- 7639408: Reject non-canonical token ids across metadata, live-view, and artifact routes instead of treating numeric aliases as unminted tokens.
- Updated dependencies [f4e091e]
  - @artblocks/abx-sdk@0.4.2
  - @artblocks/abx-indexer@0.1.5
  - @artblocks/abx-storage@0.1.5

## 0.2.3

### Patch Changes

- Updated dependencies [997e44d]
  - @artblocks/abx-sdk@0.4.1
  - @artblocks/abx-indexer@0.1.4
  - @artblocks/abx-storage@0.1.4

## 0.2.2

### Patch Changes

- Updated dependencies [d891b2a]
  - @artblocks/abx-sdk@0.4.0
  - @artblocks/abx-indexer@0.1.3
  - @artblocks/abx-storage@0.1.3

## 0.2.1

### Patch Changes

- Updated dependencies [1cd7c8c]
  - @artblocks/abx-sdk@0.3.0
  - @artblocks/abx-indexer@0.1.2
  - @artblocks/abx-storage@0.1.2

## 0.2.0

### Minor Changes

- 7947ba9: Drop-in for read-only consumers. Hosts that serve stored images should adopt `storedImageType`.

  On-chain raster images now display correctly. Stored `image` bytes are labelled with the new reserved
  `abx_image_type` field, and fall back to `image/svg+xml` when it is unset. Before this change, a JPEG
  or PNG staged with `--onchain-image` was served as SVG, which browsers show as a broken image.

  - SDK: `METADATA_FIELD.imageType`, `storedImageType`, `isDeclarableImageType`, and
    `DEFAULT_STORED_IMAGE_TYPE`. `isCurrentRenderer` now requires renderer spec v12, and the
    canonical renderer address points at the v12 build.
  - CLI: `deploy --onchain-image`, `deploy-series --onchain-image`, and `set-field --field image --file`
    declare a raster's type from its file extension. They refuse formats browsers don't draw, such as
    TIFF, PSD, video, and files without an extension, before anything is staged.
  - Token API: the image route, the `/data/image` route, and the `artifacts` manifest serve the
    declared type.

### Patch Changes

- Updated dependencies [7947ba9]
  - @artblocks/abx-sdk@0.2.0
  - @artblocks/abx-indexer@0.1.1
  - @artblocks/abx-storage@0.1.1

## 0.1.0

### Minor Changes

- 21e3d6c: Drop-in for existing v2 integrations; new deployments use the canonical v3 contracts.
  Record the synchronized v3 factory generation and testnet deployments, retain full v2 service
  compatibility (including already-assigned v2 sale minters), and update the renderer scaffold to
  `abx-contracts` 3.0.0.
- 9065128: Drop-in for existing clients; service consumers can now inspect verified contract-generation facts.
  Advertise understood generations and include a project generation in summaries and status responses
  only when factory provenance and the on-chain core version agree.

### Patch Changes

- 4d5e2b1: Return minimal metadata for unminted token positions and keep their image, data, and live-view URLs unavailable until mint.
- 8f35dae: Prepare package metadata, release notes, and public-facing source comments for the initial public
  source release.
- 719b9fe: Make the bundled skill read network and sponsorship support from CLI capabilities and the live
  service descriptor instead of a hardcoded network list. Refresh public documentation references in
  the published packages.
- Updated dependencies [21e3d6c]
- Updated dependencies [22abce8]
- Updated dependencies [4d5e2b1]
- Updated dependencies [56973c4]
- Updated dependencies [2290b0a]
- Updated dependencies [b9197bc]
- Updated dependencies [8ccbede]
- Updated dependencies [d925eb1]
- Updated dependencies [ea57f7a]
- Updated dependencies [3ddba71]
- Updated dependencies [8f35dae]
- Updated dependencies [719b9fe]
- Updated dependencies [9065128]
- Updated dependencies [c2400a7]
- Updated dependencies [3d7fe3c]
- Updated dependencies [7b462e2]
- Updated dependencies [ddb2e0b]
- Updated dependencies [4512962]
- Updated dependencies [76cfc6a]
- Updated dependencies [5522192]
  - @artblocks/abx-sdk@0.1.0
  - @artblocks/abx-indexer@0.1.0
  - @artblocks/abx-storage@0.1.0

## 0.1.0-alpha.52

### Patch Changes

- 719b9fe: Make the bundled skill read network and sponsorship support from CLI capabilities and the live
  service descriptor instead of a hardcoded network list. Refresh public documentation references in
  the published packages.
- Updated dependencies [719b9fe]
  - @artblocks/abx-indexer@0.1.0-alpha.50
  - @artblocks/abx-sdk@0.1.0-alpha.49
  - @artblocks/abx-storage@0.1.0-alpha.49

## 0.1.0-alpha.51

### Patch Changes

- 4d5e2b1: Return minimal metadata for unminted token positions and keep their image, data, and live-view URLs unavailable until mint.
- Updated dependencies [4d5e2b1]
  - @artblocks/abx-sdk@0.1.0-alpha.48
  - @artblocks/abx-indexer@0.1.0-alpha.49
  - @artblocks/abx-storage@0.1.0-alpha.48

## 0.1.0-alpha.50

### Patch Changes

- Updated dependencies [56973c4]
  - @artblocks/abx-sdk@0.1.0-alpha.47
  - @artblocks/abx-indexer@0.1.0-alpha.48
  - @artblocks/abx-storage@0.1.0-alpha.47

## 0.1.0-alpha.49

### Patch Changes

- Updated dependencies [ddb2e0b]
- Updated dependencies [76cfc6a]
  - @artblocks/abx-sdk@0.1.0-alpha.46
  - @artblocks/abx-indexer@0.1.0-alpha.47
  - @artblocks/abx-storage@0.1.0-alpha.46

## 0.1.0-alpha.48

### Patch Changes

- Updated dependencies [d925eb1]
  - @artblocks/abx-sdk@0.1.0-alpha.45
  - @artblocks/abx-indexer@0.1.0-alpha.46
  - @artblocks/abx-storage@0.1.0-alpha.45

## 0.1.0-alpha.47

### Patch Changes

- Updated dependencies [22abce8]
  - @artblocks/abx-sdk@0.1.0-alpha.44
  - @artblocks/abx-indexer@0.1.0-alpha.45
  - @artblocks/abx-storage@0.1.0-alpha.44

## 0.1.0-alpha.46

### Patch Changes

- Updated dependencies [2290b0a]
  - @artblocks/abx-sdk@0.1.0-alpha.43
  - @artblocks/abx-indexer@0.1.0-alpha.44
  - @artblocks/abx-storage@0.1.0-alpha.43

## 0.1.0-alpha.45

### Patch Changes

- Updated dependencies [ea57f7a]
  - @artblocks/abx-sdk@0.1.0-alpha.42
  - @artblocks/abx-indexer@0.1.0-alpha.43
  - @artblocks/abx-storage@0.1.0-alpha.42

## 0.1.0-alpha.44

### Patch Changes

- Updated dependencies [8ccbede]
  - @artblocks/abx-sdk@0.1.0-alpha.41
  - @artblocks/abx-indexer@0.1.0-alpha.42
  - @artblocks/abx-storage@0.1.0-alpha.41

## 0.1.0-alpha.43

### Patch Changes

- Updated dependencies [b9197bc]
  - @artblocks/abx-sdk@0.1.0-alpha.40
  - @artblocks/abx-indexer@0.1.0-alpha.41
  - @artblocks/abx-storage@0.1.0-alpha.40

## 0.1.0-alpha.42

### Patch Changes

- Updated dependencies [3d7fe3c]
- Updated dependencies [7b462e2]
  - @artblocks/abx-sdk@0.1.0-alpha.39
  - @artblocks/abx-indexer@0.1.0-alpha.40
  - @artblocks/abx-storage@0.1.0-alpha.39

## 0.1.0-alpha.41

### Patch Changes

- Updated dependencies [c2400a7]
  - @artblocks/abx-sdk@0.1.0-alpha.38
  - @artblocks/abx-indexer@0.1.0-alpha.39
  - @artblocks/abx-storage@0.1.0-alpha.38

## 0.1.0-alpha.40

### Patch Changes

- Updated dependencies [4512962]
  - @artblocks/abx-sdk@0.1.0-alpha.37
  - @artblocks/abx-indexer@0.1.0-alpha.38
  - @artblocks/abx-storage@0.1.0-alpha.37

## 0.1.0-alpha.39

### Patch Changes

- Updated dependencies [5522192]
  - @artblocks/abx-sdk@0.1.0-alpha.36
  - @artblocks/abx-indexer@0.1.0-alpha.37
  - @artblocks/abx-storage@0.1.0-alpha.36

## 0.1.0-alpha.38

### Minor Changes

- 21e3d6c: Drop-in for existing v2 integrations; new deployments use the v3 production-candidate contracts.
  Record the synchronized v3 factory generation and testnet deployments, retain full v2 service
  compatibility (including already-assigned v2 sale minters), and update the renderer scaffold to
  `abx-contracts` 3.0.0.

### Patch Changes

- Updated dependencies [21e3d6c]
- Updated dependencies [a73922c]
  - @artblocks/abx-sdk@0.1.0-alpha.35
  - @artblocks/abx-indexer@0.1.0-alpha.36
  - @artblocks/abx-storage@0.1.0-alpha.35

## 0.1.0-alpha.37

### Minor Changes

- 9065128: Drop-in for existing clients; service consumers can now inspect verified contract-generation facts.
  Advertise understood generations and include a project generation in summaries and status responses
  only when factory provenance and the on-chain core version agree.

### Patch Changes

- Updated dependencies [3ddba71]
- Updated dependencies [9065128]
  - @artblocks/abx-sdk@0.1.0-alpha.34
  - @artblocks/abx-storage@0.1.0-alpha.34
  - @artblocks/abx-indexer@0.1.0-alpha.35

## 0.1.0-alpha.36

### Patch Changes

- 9242a05: Prepare package metadata, release notes, and public-facing source comments for the initial public
  source release.
- Updated dependencies [9242a05]
  - @artblocks/abx-indexer@0.1.0-alpha.34
  - @artblocks/abx-sdk@0.1.0-alpha.33
  - @artblocks/abx-storage@0.1.0-alpha.33
