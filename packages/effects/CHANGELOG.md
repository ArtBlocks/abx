# @artblocks/abx-effects

## 0.1.26

### Patch Changes

- Updated dependencies [9d43fee]
- Updated dependencies [b6473e6]
  - @artblocks/abx-sdk@0.17.0
  - @artblocks/abx-storage@0.1.26

## 0.1.25

### Patch Changes

- Updated dependencies [c6c571c]
- Updated dependencies [5008eff]
  - @artblocks/abx-sdk@0.16.0
  - @artblocks/abx-storage@0.1.25

## 0.1.24

### Patch Changes

- Updated dependencies [500b13e]
  - @artblocks/abx-sdk@0.15.0
  - @artblocks/abx-storage@0.1.24

## 0.1.23

### Patch Changes

- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
  - @artblocks/abx-sdk@0.14.0
  - @artblocks/abx-storage@0.1.23

## 0.1.22

### Patch Changes

- Updated dependencies [11cc0c4]
- Updated dependencies [5acf643]
  - @artblocks/abx-sdk@0.13.0
  - @artblocks/abx-storage@0.1.22

## 0.1.21

### Patch Changes

- Updated dependencies [d27ee56]
  - @artblocks/abx-sdk@0.12.0
  - @artblocks/abx-storage@0.1.21

## 0.1.20

### Patch Changes

- Updated dependencies [1ae460c]
  - @artblocks/abx-sdk@0.11.1
  - @artblocks/abx-storage@0.1.20

## 0.1.19

### Patch Changes

- Updated dependencies [8f9a920]
- Updated dependencies [d283214]
- Updated dependencies [be559ee]
- Updated dependencies [6d13788]
- Updated dependencies [381dbeb]
- Updated dependencies [484bb16]
  - @artblocks/abx-sdk@0.11.0
  - @artblocks/abx-storage@0.1.19

## 0.1.18

### Patch Changes

- Updated dependencies [3a30a78]
  - @artblocks/abx-sdk@0.10.6
  - @artblocks/abx-storage@0.1.18

## 0.1.17

### Patch Changes

- Updated dependencies [c1da38e]
  - @artblocks/abx-sdk@0.10.5
  - @artblocks/abx-storage@0.1.17

## 0.1.16

### Patch Changes

- d5a80e1: Drop-in maintenance update for creators and SDK consumers: update production dependencies and normalize missing OS credential records across Keyring versions without retrying denied reads or deleting absent credentials.
- 146ae1c: Drop-in correctness fix for render-effect users: refuse image and trait outputs after uncaught document exceptions or page crashes. Healthy scripts keep the existing bounded completion fallback, and console diagnostics alone remain nonfatal.
- Updated dependencies [9865594]
- Updated dependencies [d5a80e1]
  - @artblocks/abx-sdk@0.10.4
  - @artblocks/abx-storage@0.1.16

## 0.1.15

### Patch Changes

- f298236: Contain malformed upstream responses, reject deprecated IPv6 transition destinations, and preserve indexing recovery boundaries without adding scans for healthy projects. Harden local preview and effects requests and keep wallet session URL files private.
- Updated dependencies [f298236]
  - @artblocks/abx-sdk@0.10.3
  - @artblocks/abx-storage@0.1.15

## 0.1.14

### Patch Changes

- 0be353f: Publish through the main-only GitHub publishing environment and validate each package's restricted npm trusted publisher. Package runtime behavior is unchanged.
- Updated dependencies [0be353f]
  - @artblocks/abx-sdk@0.10.2
  - @artblocks/abx-storage@0.1.14

## 0.1.13

### Patch Changes

- d74b1eb: Keep transport configuration out of public project state; bound project-content fetching to public network destinations and limited decoded bodies. Authenticate local signing sessions, verify completed transaction intent, contain preview file reads, preserve queued indexer deltas, and require authentication for public effects listeners. Scope deterministic image writes to their collection and document reference hosting limits and migrations.
- Updated dependencies [d74b1eb]
  - @artblocks/abx-sdk@0.10.1
  - @artblocks/abx-storage@0.1.13

## 0.1.12

### Patch Changes

- 4eb24b6: Preserve configured resolver path prefixes in live-view fallbacks and keep descriptor diagnostic
  base URLs from overriding remote capture transport when a direct content scheme is unavailable.
- 8091fe3: Serve each token's live application at the root of a fixed-length hashed content subdomain. Keep
  legacy resolver and collection links as compatible entrypoints, persist rebuildable token-root
  lookups in the reference self-hosted resolver, and honor advertised provider URL templates in remote
  captures. Document contract URI compatibility and the security limits of sandbox-only hosting.
- Updated dependencies [4eb24b6]
- Updated dependencies [8091fe3]
  - @artblocks/abx-sdk@0.10.0
  - @artblocks/abx-storage@0.1.12

## 0.1.11

### Patch Changes

- b48af22: Effects runners capture direct collection content URLs from ABX_CONTENT_DOMAIN or remote service
  discovery. This keeps browser navigation status checks on the actual document and avoids marketplace
  wrappers in automated capture. Document the shared resolver/effects configuration in the bundled skill.

  Top-level browser live-view requests use HTTP redirects so existing capture clients see the final
  artwork status. Marketplace frames and server-side downloads retain the embeddable wrapper.

- 11b9636: `abx-effects --help` and `-h` now print usage and exit instead of starting the runner, and an unrecognized first argument exits 1 with usage instead of starting the HTTP server and sweep loop. `--once` and the no-argument runner are unchanged.
- Updated dependencies [935fb00]
- Updated dependencies [b48af22]
- Updated dependencies [9e1129e]
- Updated dependencies [8be5eab]
  - @artblocks/abx-sdk@0.9.0
  - @artblocks/abx-storage@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [f1654fd]
  - @artblocks/abx-sdk@0.8.0
  - @artblocks/abx-storage@0.1.10

## 0.1.9

### Patch Changes

- Updated dependencies [e497ffe]
  - @artblocks/abx-sdk@0.7.1
  - @artblocks/abx-storage@0.1.9

## 0.1.8

### Patch Changes

- Updated dependencies [4226fe8]
  - @artblocks/abx-sdk@0.7.0
  - @artblocks/abx-storage@0.1.8

## 0.1.7

### Patch Changes

- Updated dependencies [347f196]
  - @artblocks/abx-sdk@0.6.0
  - @artblocks/abx-storage@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [9cd961f]
  - @artblocks/abx-sdk@0.5.0
  - @artblocks/abx-storage@0.1.6

## 0.1.5

### Patch Changes

- Updated dependencies [f4e091e]
  - @artblocks/abx-sdk@0.4.2
  - @artblocks/abx-storage@0.1.5

## 0.1.4

### Patch Changes

- Updated dependencies [997e44d]
  - @artblocks/abx-sdk@0.4.1
  - @artblocks/abx-storage@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies [d891b2a]
  - @artblocks/abx-sdk@0.4.0
  - @artblocks/abx-storage@0.1.3

## 0.1.2

### Patch Changes

- Updated dependencies [1cd7c8c]
  - @artblocks/abx-sdk@0.3.0
  - @artblocks/abx-storage@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [7947ba9]
  - @artblocks/abx-sdk@0.2.0
  - @artblocks/abx-storage@0.1.1

## 0.1.0

### Patch Changes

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
  - @artblocks/abx-storage@0.1.0

## 0.1.0-alpha.49

### Patch Changes

- 719b9fe: Make the bundled skill read network and sponsorship support from CLI capabilities and the live
  service descriptor instead of a hardcoded network list. Refresh public documentation references in
  the published packages.
- Updated dependencies [719b9fe]
  - @artblocks/abx-sdk@0.1.0-alpha.49
  - @artblocks/abx-storage@0.1.0-alpha.49

## 0.1.0-alpha.48

### Patch Changes

- Updated dependencies [4d5e2b1]
  - @artblocks/abx-sdk@0.1.0-alpha.48
  - @artblocks/abx-storage@0.1.0-alpha.48

## 0.1.0-alpha.47

### Patch Changes

- Updated dependencies [56973c4]
  - @artblocks/abx-sdk@0.1.0-alpha.47
  - @artblocks/abx-storage@0.1.0-alpha.47

## 0.1.0-alpha.46

### Patch Changes

- Updated dependencies [ddb2e0b]
- Updated dependencies [76cfc6a]
  - @artblocks/abx-sdk@0.1.0-alpha.46
  - @artblocks/abx-storage@0.1.0-alpha.46

## 0.1.0-alpha.45

### Patch Changes

- Updated dependencies [d925eb1]
  - @artblocks/abx-sdk@0.1.0-alpha.45
  - @artblocks/abx-storage@0.1.0-alpha.45

## 0.1.0-alpha.44

### Patch Changes

- Updated dependencies [22abce8]
  - @artblocks/abx-sdk@0.1.0-alpha.44
  - @artblocks/abx-storage@0.1.0-alpha.44

## 0.1.0-alpha.43

### Patch Changes

- Updated dependencies [2290b0a]
  - @artblocks/abx-sdk@0.1.0-alpha.43
  - @artblocks/abx-storage@0.1.0-alpha.43

## 0.1.0-alpha.42

### Patch Changes

- Updated dependencies [ea57f7a]
  - @artblocks/abx-sdk@0.1.0-alpha.42
  - @artblocks/abx-storage@0.1.0-alpha.42

## 0.1.0-alpha.41

### Patch Changes

- Updated dependencies [8ccbede]
  - @artblocks/abx-sdk@0.1.0-alpha.41
  - @artblocks/abx-storage@0.1.0-alpha.41

## 0.1.0-alpha.40

### Patch Changes

- Updated dependencies [b9197bc]
  - @artblocks/abx-sdk@0.1.0-alpha.40
  - @artblocks/abx-storage@0.1.0-alpha.40

## 0.1.0-alpha.39

### Patch Changes

- Updated dependencies [3d7fe3c]
- Updated dependencies [7b462e2]
  - @artblocks/abx-sdk@0.1.0-alpha.39
  - @artblocks/abx-storage@0.1.0-alpha.39

## 0.1.0-alpha.38

### Patch Changes

- Updated dependencies [c2400a7]
  - @artblocks/abx-sdk@0.1.0-alpha.38
  - @artblocks/abx-storage@0.1.0-alpha.38

## 0.1.0-alpha.37

### Patch Changes

- Updated dependencies [4512962]
  - @artblocks/abx-sdk@0.1.0-alpha.37
  - @artblocks/abx-storage@0.1.0-alpha.37

## 0.1.0-alpha.36

### Patch Changes

- Updated dependencies [5522192]
  - @artblocks/abx-sdk@0.1.0-alpha.36
  - @artblocks/abx-storage@0.1.0-alpha.36

## 0.1.0-alpha.35

### Patch Changes

- Updated dependencies [21e3d6c]
- Updated dependencies [a73922c]
  - @artblocks/abx-sdk@0.1.0-alpha.35
  - @artblocks/abx-storage@0.1.0-alpha.35

## 0.1.0-alpha.34

### Patch Changes

- Updated dependencies [3ddba71]
- Updated dependencies [9065128]
  - @artblocks/abx-sdk@0.1.0-alpha.34
  - @artblocks/abx-storage@0.1.0-alpha.34

## 0.1.0-alpha.33

### Patch Changes

- 9242a05: Prepare package metadata, release notes, and public-facing source comments for the initial public
  source release.
- Updated dependencies [9242a05]
  - @artblocks/abx-sdk@0.1.0-alpha.33
  - @artblocks/abx-storage@0.1.0-alpha.33
