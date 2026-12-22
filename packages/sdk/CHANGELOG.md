# @artblocks/abx-sdk

## 0.17.0

### Minor Changes

- b6473e6: Create a dedicated ERC-6551 account for a minted ERC-721 and use it to publish stored roots to an ABX FS project it owns. The CLI can inspect, explicitly grant, or revoke a separate agent key's full execution and signing permission on that account.

### Patch Changes

- 9d43fee: Drop-in for CLI and SDK consumers.

  Update the npm descriptions and search keywords to surface digital editions, static hosting,
  record timestamping, and programmable wallet-owned objects.

## 0.16.0

### Minor Changes

- c6c571c: Add Agent NFT registration and verification for creators and SDK integrations. The new CLI commands build public ERC-8004 profiles, register or update an identity bound to a minted ERC-721 through Adapter, and verify the binding from the registry or a transaction receipt. The bundled skill covers new ABX launches and existing NFTs.
- 5008eff: Existing networks and deployment workflows remain compatible.

  Add Monad mainnet as a production beta with canonical deployments, MON fee display, and a public default RPC. The CLI can require sponsored gas on eligible creator accounts.

## 0.15.0

### Minor Changes

- 500b13e: Drop-in for existing network users. Add experimental Monad Testnet support with verified canonical contracts and MON-denominated prices and fee estimates.

## 0.14.0

### Minor Changes

- a9502c3: Tempo dry runs check fee-token affordability against the maximum fee the send signs (gas limit × max
  fee per gas), which Tempo reserves before execution, instead of the current gas price. An account
  whose pathUSD covers the gas price but not that maximum is now priced in OUSD or reported as short,
  matching what the protocol does. The dry-run simulation reports the amount as `feeToken.maxFee`, and
  the SDK exports `tempoMaxFeeInToken` for the protocol's rounding of a maximum fee into token units.
- a9502c3: Drop-in for all consumers: `readTempoFeeTokenBalance` adds a `source` field. Tempo dry runs and
  funding warnings suggest OUSD only when the signer has no fee-token preference. Tempo charges a
  stored preference, including pathUSD, without falling back to OUSD, so a short preference is now
  named as the token to fund. `readTempoFeeTokenBalance` reports how its token was chosen as `source`
  (`preference`, `fallback`, `explicit`, or `unknown`).
- a9502c3: Enable Tempo mainnet (`4217`) as a production beta network after canonical deployment and
  qualification on Tempo Moderato; existing networks and callers are unchanged.

  Use `ABX_CHAIN=tempo` for self-funded access with verified canonical contracts at the same addresses
  as Moderato. Fees and payments use real TIP-20 stablecoins, and the CLI prints the production-beta
  real-funds warning on every substantive invocation. Creator-wallet sponsorship is not enabled.

### Patch Changes

- a9502c3: Support Tempo accounts that pay network fees in OUSD. Since Tempo's T13 upgrade, a transaction with no
  fee-token preference pays in pathUSD, or in OUSD when pathUSD cannot cover the whole fee. The hot-lane
  signer no longer pins pathUSD as the fee token, so OUSD-only accounts can send. Dry-run affordability
  checks, `abx doctor`, and creator-wallet quotes resolve the same token the protocol will charge.

## 0.13.0

### Minor Changes

- 5acf643: Services and SDK consumers can adopt the optional descriptor field independently.

  `RenderServiceConstraints` gains optional `maxLoadMs`, the DOMContentLoaded deadline. This is separate from the later capture window. `abx remote` prints the load limit when the service declares it. `abx verify --remote` explains the reported failure and retry status when available, with instructions for publishing your own render. Creators with a remote credential can also see the re-render command.

### Patch Changes

- 11cc0c4: Reject artwork staging plans that exceed the 382-chunk manifest limit. Only suggest an inline SVG deployment when a gas estimate supports the alternative. Include on-chain image read-cost warnings in JSON deploy previews and point creators to `--dep` when a long inline script line cannot be split safely.

## 0.12.0

### Minor Changes

- d27ee56: Add `--recover-staging <txHash>` to the 1/1 and edition `--onchain-image` deploys, and `recoverStagedContent` to the SDK, to reuse a confirmed staging transaction after verifying chain, chunk store, receipt, and stored bytes.

## 0.11.1

### Patch Changes

- 1ae460c: CLI users and SDK callers receive text for 20-byte hexadecimal addresses in inline traits. The parser preserves casing and leading zeros and continues to infer numbers for decimals and short hex values.

## 0.11.0

### Minor Changes

- 8f9a920: Additive for SDK and creator-wallet consumers. Collection deploy plans now use schema version 5 and include a nullable sponsorship balance.

  Show the target network's remaining USD sponsorship budget and UTC check time in creator-wallet deploy previews. The SDK parses optional budget snapshots from the authenticated account response, and the wallet preview lookup can expose that same account read to callers.

- d283214: Plan on-chain content and code-setup transactions with a per-chain gas schedule (`gasPolicyForChain`). Known EIP-8037 (Glamsterdam) chains use state-gas pricing without a runtime probe. For other non-Tempo chains, a read-only probe (`detectGasSchedule`) can discover an upgrade. On Ethereum Sepolia, ABX chunk-store uploads of roughly 31–33KB no longer exceed the default RPC's 50M `eth_estimateGas` ceiling. Code setup also accounts for the storage used by PostParam schemas and their Select options, so configuration can split across transactions before hitting the RPC limit.

  On-chain content previews report the chain's code-deposit rate. The schedule check reports unavailable RPC measurements as failures.
  Large dependency lists can also be split into ordered transactions.

- 6d13788: Add opt-in Tempo Moderato support for SDK and CLI users; existing networks and callers are unchanged.

  Use `ABX_CHAIN=tempo-moderato` for experimental testnet access with verified canonical contracts and self-funded signing. The CLI quotes Tempo fees in USD and lets Tempo select the fee token for standard browser-wallet transactions. Tempo mainnet remains disabled.

- 381dbeb: No code changes for consumers: new collections use the gas-efficient renderer generation, and existing collections keep their current contracts until their owner opts in.

  The canonical `AbxMetadataRenderer` (spec v13) and `AbxGenerator` now build each document once instead of re-copying it field by field. Given the gas the generation they replace needs, every `tokenURI`, `contractURI` and generator document is byte-identical to it. Under gas pressure the two fail at different budgets, and for malformed return lengths near 2^64 revert data can differ. A code project whose dependency rides on chain uses roughly a sixth of the gas: about 25M instead of 169M for a dependency of 300 KB of base64, and 61M instead of 403M on an Ethereum fork serving p5, three, tone and cannon-es from Art Blocks' registry.

  - SDK: the deployments manifest points at the spec v13 renderer and the new per-chain generators. Each generator keeps its predecessor's constructor arguments. `isCurrentRenderer` now requires v13. A v12 renderer still serves correct metadata; it reports as stale because it costs more gas, not because its output differs.
  - CLI: `abx verify` names the current generator in its repoint hint, and says that a v12 renderer serves the same bytes for more gas.

- 484bb16: Drop-in for existing chains; adds disabled Tempo Moderato/Tempo registry entries plus Tempo-gated pinGas, chunk packing, TIP-20 fee preflight, and native-sale refusal.

### Patch Changes

- be559ee: `makeHotSender` now discards its cached nonce when a broadcast throws or a receipt can't be read, so the next send re-reads `max(pending, latest)` instead of trusting a stale local count. A mined revert still keeps the local increment. The SDK reference gains a "Long-running services" section.

## 0.10.6

### Patch Changes

- 3a30a78: Share the creator wallet's account login, native grant storage, and transaction lifecycle through a Node client.

## 0.10.5

### Patch Changes

- c1da38e: For creators and tools that statically inspect generative scripts.

  Avoid fabricated PostParam keys on minified input, report computed reads as uncertain, and distinguish animation delivery from marketplace stills and traits.

## 0.10.4

### Patch Changes

- 9865594: Development-only maintenance: update the HTML parser used by SDK conformance tests to its ESM-only release. The published runtime API and dependencies are unchanged.
- d5a80e1: Drop-in maintenance update for creators and SDK consumers: update production dependencies and normalize missing OS credential records across Keyring versions without retrying denied reads or deleting absent credentials.

## 0.10.3

### Patch Changes

- f298236: Contain malformed upstream responses, reject deprecated IPv6 transition destinations, and preserve indexing recovery boundaries without adding scans for healthy projects. Harden local preview and effects requests and keep wallet session URL files private.

## 0.10.2

### Patch Changes

- 0be353f: Publish through the main-only GitHub publishing environment and validate each package's restricted npm trusted publisher. Package runtime behavior is unchanged.

## 0.10.1

### Patch Changes

- d74b1eb: Keep transport configuration out of public project state; bound project-content fetching to public network destinations and limited decoded bodies. Authenticate local signing sessions, verify completed transaction intent, contain preview file reads, preserve queued indexer deltas, and require authentication for public effects listeners. Scope deterministic image writes to their collection and document reference hosting limits and migrations.

## 0.10.0

### Minor Changes

- 8091fe3: Serve each token's live application at the root of a fixed-length hashed content subdomain. Keep
  legacy resolver and collection links as compatible entrypoints, persist rebuildable token-root
  lookups in the reference self-hosted resolver, and honor advertised provider URL templates in remote
  captures. Document contract URI compatibility and the security limits of sandbox-only hosting.

### Patch Changes

- 4eb24b6: Preserve configured resolver path prefixes in live-view fallbacks and keep descriptor diagnostic
  base URLs from overriding remote capture transport when a direct content scheme is unavailable.

## 0.9.0

### Minor Changes

- 935fb00: Serve resolver project documents on collection-scoped content origins configured by
  ABX_CONTENT_DOMAIN. Preserve existing metadata and animation URLs, provide marketplace-compatible
  live-view wrappers and canonical direct links, and keep artifact bytes unchanged across redirects.
  Self-hosted documents use opaque-origin sandboxing when no content domain is configured. Advertise
  content addressing in service discovery and document the browser storage and wallet implications.
- 9e1129e: Drop-in for existing SDK consumers: `analyzeScript` adds an optional `inlineHtml` finding and the SDK exports `inlineScriptUnterminatedAt`. Detect raw script content that the current generated HTML cannot terminate. The CLI warns during inspect, ERC-721/ERC-1155 script deployment, and script replacement without executing or rewriting the source. Document context-specific author fixes and previewing before locking. No contract or generator behavior changes.

### Patch Changes

- b48af22: Effects runners capture direct collection content URLs from ABX_CONTENT_DOMAIN or remote service
  discovery. This keeps browser navigation status checks on the actual document and avoids marketplace
  wrappers in automated capture. Document the shared resolver/effects configuration in the bundled skill.

  Top-level browser live-view requests use HTTP redirects so existing capture clients see the final
  artwork status. Marketplace frames and server-side downloads retain the embeddable wrapper.

- 8be5eab: Keep the localhost root available as a local resolver control-plane alias when collection content
  uses localhost subdomains. Default effects-runner transport can still discover projects and state;
  collection subdomains continue to reject control routes, and production content roots stay restricted.

## 0.8.0

### Minor Changes

- f1654fd: Add automatic creator-wallet payment: sufficiently funded wallets pay native value and network
  fees; eligible zero-value calls otherwise use sponsorship. Introduce `--embedded` with `--sponsor`
  as its backwards-compatible alias, reuse one agent grant, and verify returned signing payloads
  against the local transaction intent before signing. Self-payment requires live provider support.
  Structured deploy plans use schema version 3 with the automatic payment policy.

## 0.7.1

### Patch Changes

- e497ffe: Mark Arbitrum Sepolia, Arbitrum, Base, and Ethereum mainnet as supported. Align the network registry,
  CLI capabilities, qualification notices, and public network table with their supported status.

## 0.7.0

### Minor Changes

- 4226fe8: Drop-in for existing service integrators: add optional managed-renderer constraints to service descriptors, and surface CPU/headless, capture-delay, and GPU-worker guidance in remote inspection, code deployment, and remote verification.

## 0.6.0

### Minor Changes

- 347f196: Discover an authenticated creator RPC through a remote's `abx-creator-rpc/v1` service interface,
  using ABX Services as the zero-config provider while preserving explicit RPC configuration and the
  shipped public endpoints as failover.

## 0.5.0

### Minor Changes

- 9cd961f: Drop-in for existing consumers; Ethereum is a new opt-in production-beta network.

  Add canonical Ethereum deployments, public RPC fallbacks, the recommended transfer validator, and the standard production warning.

## 0.4.2

### Patch Changes

- f4e091e: Fail over across independent public RPCs by default, show unavailable fallbacks in `abx doctor`, preserve submitted transaction hashes during receipt outages, add Base mainnet's qualified recommended 721C validator, and warn before a collection image masks every token render.

## 0.4.1

### Patch Changes

- 997e44d: Improve project inspection, render verification, PostParam authority guidance, creator-wallet setup, and deterministic contract-deploy previews.

## 0.4.0

### Minor Changes

- d891b2a: Drop-in for existing consumers; Arbitrum is a new opt-in production-beta network.

  Add canonical Arbitrum deployments and enable the network behind the standard production warning.

## 0.3.0

### Minor Changes

- 1cd7c8c: Drop-in for existing consumers; Arbitrum Sepolia is a new opt-in network.

  Add experimental Arbitrum Sepolia support and stage Arbitrum production metadata for its later canonical deployment.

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

## 0.1.0

### Minor Changes

- 21e3d6c: Drop-in for existing v2 integrations; new deployments use the canonical v3 contracts.
  Record the synchronized v3 factory generation and testnet deployments, retain full v2 service
  compatibility (including already-assigned v2 sale minters), and update the renderer scaffold to
  `abx-contracts` 3.0.0.
- 22abce8: Generalize the creator-wallet sponsorship lane to direct zero-value contract creation and
  receipt-dependent on-chain image staging. Add `abx deploy-contract` for exact Foundry artifact or
  initcode deployment through any signing lane.
- ea57f7a: Add provider-neutral remote interface discovery, the ABX Creators account API client, and the Base
  Sepolia creator-wallet `--sponsor` signing lane. A provider catalog may advertise its account and
  wallet interfaces at a separate HTTPS origin without changing existing same-origin remotes.
- 3ddba71: Drop-in for existing SDK callers; new consumers can inspect contract-generation compatibility.
  Add the append-only generation registry, stable lookup helpers, and lifecycle and operation support
  to provenance results.
- 9065128: Drop-in for existing clients; service consumers can now inspect verified contract-generation facts.
  Advertise understood generations and include a project generation in summaries and status responses
  only when factory provenance and the on-chain core version agree.

### Patch Changes

- 4d5e2b1: Return minimal metadata for unminted token positions and keep their image, data, and live-view URLs unavailable until mint.
- 56973c4: Preserve `maxInvocations` as an exact uint256 value instead of narrowing it through a JavaScript
  number. Reuse an existing hosted-service credential on login and add self-service API-key listing
  and revocation for accounts at their active-key limit.
- 2290b0a: Recover ambiguous creator-wallet submissions through the existing operation status instead of replaying them. Sponsored sends now keep polling safely when the provider response is temporarily unknown and surface the operation ID if reconciliation cannot complete.
- b9197bc: Record the exact-match canonical Robinhood Chain production deployment while keeping the network
  disabled until its services and low-value acceptance gates pass.
- 8ccbede: Enable Robinhood Chain production as beta after canonical deployment, paired-testnet qualification,
  and managed-service validation. Surface the same real-funds warning and testnet-first gate used for
  other production beta networks.
- d925eb1: Breaking only for SDK callers that directly prepared an unsupported sponsored `to: null` request;
  drop-in for existing hot, wallet, and unsigned deployments. Route sponsored custom-contract
  deployments through ABX's existing keyless CREATE2 proxy, expose the exact signer-bound salt and
  predicted address, verify code after confirmation, and document the proxy constructor-caller boundary.
- 8f35dae: Prepare package metadata, release notes, and public-facing source comments for the initial public
  source release.
- 719b9fe: Make the bundled skill read network and sponsorship support from CLI capabilities and the live
  service descriptor instead of a hardcoded network list. Refresh public documentation references in
  the published packages.
- c2400a7: Stage Robinhood Chain and its testnet as disabled qualification targets, keep the network registry
  focused on the current roadmap, and stop sale inspection from turning RPC read failures into false
  zero-state results.
- 3d7fe3c: Record the verified canonical Robinhood Chain Testnet deployment and enable the network for
  experimental qualification with explicit CLI and agent guidance.
- 7b462e2: Update the SDK's Viem dependency to the latest compatible patch release.
- ddb2e0b: Refuse irreversible URI locks when the current token or collection base uses `abx.io`. Clarify that
  managed resolver URLs must remain mutable unless a creator-controlled domain is routed and verified.
- 4512962: Enable Base production as beta, add a keyless read fallback, and surface production risk and paired-testnet guidance in the CLI, agent skill, and public docs.
- 76cfc6a: Follow each remote service interface's advertised origin so provider catalogs can separate token data from account and control APIs.
- 5522192: Record the source-verified Base production contract deployment while keeping Base disabled for CLI
  use until the separate beta-enablement release.

## 0.1.0-alpha.49

### Patch Changes

- 719b9fe: Make the bundled skill read network and sponsorship support from CLI capabilities and the live
  service descriptor instead of a hardcoded network list. Refresh public documentation references in
  the published packages.

## 0.1.0-alpha.48

### Patch Changes

- 4d5e2b1: Return minimal metadata for unminted token positions and keep their image, data, and live-view URLs unavailable until mint.

## 0.1.0-alpha.47

### Patch Changes

- 56973c4: Preserve `maxInvocations` as an exact uint256 value instead of narrowing it through a JavaScript
  number. Reuse an existing hosted-service credential on login and add self-service API-key listing
  and revocation for accounts at their active-key limit.

## 0.1.0-alpha.46

### Patch Changes

- ddb2e0b: Refuse irreversible URI locks when the current token or collection base uses `abx.io`. Clarify that
  managed resolver URLs must remain mutable unless a creator-controlled domain is routed and verified.
- 76cfc6a: Follow each remote service interface's advertised origin so provider catalogs can separate token data from account and control APIs.

## 0.1.0-alpha.45

### Patch Changes

- d925eb1: Breaking only for SDK callers that directly prepared an unsupported sponsored `to: null` request;
  drop-in for existing hot, wallet, and unsigned deployments. Route sponsored custom-contract
  deployments through ABX's existing keyless CREATE2 proxy, expose the exact signer-bound salt and
  predicted address, verify code after confirmation, and document the proxy constructor-caller boundary.

## 0.1.0-alpha.44

### Minor Changes

- 22abce8: Generalize the creator-wallet sponsorship lane to direct zero-value contract creation and
  receipt-dependent on-chain image staging. Add `abx deploy-contract` for exact Foundry artifact or
  initcode deployment through any signing lane.

## 0.1.0-alpha.43

### Patch Changes

- 2290b0a: Recover ambiguous creator-wallet submissions through the existing operation status instead of replaying them. Sponsored sends now keep polling safely when the provider response is temporarily unknown and surface the operation ID if reconciliation cannot complete.

## 0.1.0-alpha.42

### Minor Changes

- ea57f7a: Add provider-neutral remote interface discovery, the ABX Creators account API client, and the Base
  Sepolia creator-wallet `--sponsor` signing lane. A provider catalog may advertise its account and
  wallet interfaces at a separate HTTPS origin without changing existing same-origin remotes.

## 0.1.0-alpha.41

### Patch Changes

- 8ccbede: Enable Robinhood Chain production as beta after canonical deployment, paired-testnet qualification,
  and managed-service validation. Surface the same real-funds warning and testnet-first gate used for
  other production beta networks.

## 0.1.0-alpha.40

### Patch Changes

- b9197bc: Record the exact-match canonical Robinhood Chain production deployment while keeping the network
  disabled until its services and low-value acceptance gates pass.

## 0.1.0-alpha.39

### Patch Changes

- 3d7fe3c: Record the verified canonical Robinhood Chain Testnet deployment and enable the network for
  experimental qualification with explicit CLI and agent guidance.
- 7b462e2: Update the SDK's Viem dependency to the latest compatible patch release.

## 0.1.0-alpha.38

### Patch Changes

- c2400a7: Stage Robinhood Chain and its testnet as disabled qualification targets, keep the network registry
  focused on the current roadmap, and stop sale inspection from turning RPC read failures into false
  zero-state results.

## 0.1.0-alpha.37

### Patch Changes

- 4512962: Enable Base production as beta, add a keyless read fallback, and surface production risk and paired-testnet guidance in the CLI, agent skill, and public docs.

## 0.1.0-alpha.36

### Patch Changes

- 5522192: Record the source-verified Base production contract deployment while keeping Base disabled for CLI
  use until the separate beta-enablement release.

## 0.1.0-alpha.35

### Minor Changes

- 21e3d6c: Drop-in for existing v2 integrations; new deployments use the v3 production-candidate contracts.
  Record the synchronized v3 factory generation and testnet deployments, retain full v2 service
  compatibility (including already-assigned v2 sale minters), and update the renderer scaffold to
  `abx-contracts` 3.0.0.

## 0.1.0-alpha.34

### Minor Changes

- 3ddba71: Drop-in for existing SDK callers; new consumers can inspect contract-generation compatibility.
  Add the append-only generation registry, stable lookup helpers, and lifecycle and operation support
  to provenance results.
- 9065128: Drop-in for existing clients; service consumers can now inspect verified contract-generation facts.
  Advertise understood generations and include a project generation in summaries and status responses
  only when factory provenance and the on-chain core version agree.

## 0.1.0-alpha.33

### Patch Changes

- 9242a05: Prepare package metadata, release notes, and public-facing source comments for the initial public
  source release.
