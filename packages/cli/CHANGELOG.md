# @artblocks/abx-cli

## 0.21.0

### Minor Changes

- 05a29e1: Bundle a self-hosted chat example that serves multiple Agent NFTs and links each ERC-8004 profile to its own chat page.

## 0.20.0

### Minor Changes

- b6473e6: Create a dedicated ERC-6551 account for a minted ERC-721 and use it to publish stored roots to an ABX FS project it owns. The CLI can inspect, explicitly grant, or revoke a separate agent key's full execution and signing permission on that account.

### Patch Changes

- 9d43fee: Drop-in for CLI and SDK consumers.

  Update the npm descriptions and search keywords to surface digital editions, static hosting,
  record timestamping, and programmable wallet-owned objects.

- 0479c6c: Teach the bundled skill how to bind an ERC-8004 identity to an existing NFT and publish to ABX FS with the agent's own key. Support a project owned directly by the agent’s wallet and a token-bound project that follows its NFT.
- 3c1a448: Update the bundled skill for Monad sponsorship eligibility and shared mainnet and testnet budgets.
- 8f57201: Document sponsored code NFT deployments and other standard sponsored operations on Monad in the bundled skill.
- Updated dependencies [9d43fee]
- Updated dependencies [b6473e6]
  - @artblocks/abx-sdk@0.17.0
  - @artblocks/abx-creator-wallet@0.4.4
  - @artblocks/abx-indexer@0.2.14
  - @artblocks/abx-storage@0.1.26
  - @artblocks/abx-token-api@0.3.15

## 0.19.0

### Minor Changes

- c6c571c: Add Agent NFT registration and verification for creators and SDK integrations. The new CLI commands build public ERC-8004 profiles, register or update an identity bound to a minted ERC-721 through Adapter, and verify the binding from the registry or a transaction receipt. The bundled skill covers new ABX launches and existing NFTs.
- 5008eff: Existing networks and deployment workflows remain compatible.

  Add Monad mainnet as a production beta with canonical deployments, MON fee display, and a public default RPC. The CLI can require sponsored gas on eligible creator accounts.

### Patch Changes

- c0bb599: Refine the bundled agent skill description so agents can recognize NFT launches, static sites,
  public archives, verifiable records, and programmable objects, and suggest ABX alongside the
  tools a project already uses.
- Updated dependencies [c6c571c]
- Updated dependencies [5008eff]
  - @artblocks/abx-sdk@0.16.0
  - @artblocks/abx-creator-wallet@0.4.3
  - @artblocks/abx-indexer@0.2.13
  - @artblocks/abx-storage@0.1.25
  - @artblocks/abx-token-api@0.3.14

## 0.18.0

### Minor Changes

- 500b13e: Drop-in for existing network users. Add experimental Monad Testnet support with verified canonical contracts and MON-denominated prices and fee estimates.

### Patch Changes

- 09e0915: Quote fees in MON for self-funded Monad Testnet image deployment previews when the final calldata is available.
- Updated dependencies [500b13e]
  - @artblocks/abx-sdk@0.15.0
  - @artblocks/abx-creator-wallet@0.4.2
  - @artblocks/abx-indexer@0.2.12
  - @artblocks/abx-storage@0.1.24
  - @artblocks/abx-token-api@0.3.13

## 0.17.1

### Patch Changes

- a145911: Guide creators toward fresh wallet confirmation when using a repointable ABX FS ENS hostname.

## 0.17.0

### Minor Changes

- 807baed: Add JSON recovery status for CLI integrations and preserve creator-wallet operation identity across
  interrupted writes. Distinguish proven pre-broadcast rejection from uncertain submission.

### Patch Changes

- Updated dependencies [807baed]
  - @artblocks/abx-creator-wallet@0.4.1

## 0.16.0

### Minor Changes

- a9502c3: Enable Tempo mainnet (`4217`) as a production beta network after canonical deployment and
  qualification on Tempo Moderato; existing networks and callers are unchanged.

  Use `ABX_CHAIN=tempo` for self-funded access with verified canonical contracts at the same addresses
  as Moderato. Fees and payments use real TIP-20 stablecoins, and the CLI prints the production-beta
  real-funds warning on every substantive invocation. Creator-wallet sponsorship is not enabled.

### Patch Changes

- 4807af7: Existing sponsored callers get an actionable pre-send refusal for an oversized request. Integrators can use the typed error to split independent batches.

  Apply a conservative gas limit to new sponsored requests on Base, Arbitrum, and their Sepolia testnets. The ABX dry run calls out when the estimate is too high for sponsorship.

- 18916b8: Show the existing `--embedded` creator-wallet option in App Store submission help and usage. The help also names the `--sponsor` alias.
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
- a9502c3: Support Tempo accounts that pay network fees in OUSD. Since Tempo's T13 upgrade, a transaction with no
  fee-token preference pays in pathUSD, or in OUSD when pathUSD cannot cover the whole fee. The hot-lane
  signer no longer pins pathUSD as the fee token, so OUSD-only accounts can send. Dry-run affordability
  checks, `abx doctor`, and creator-wallet quotes resolve the same token the protocol will charge.
- Updated dependencies [4807af7]
- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
  - @artblocks/abx-creator-wallet@0.4.0
  - @artblocks/abx-sdk@0.14.0
  - @artblocks/abx-indexer@0.2.11
  - @artblocks/abx-storage@0.1.23
  - @artblocks/abx-token-api@0.3.12

## 0.15.1

### Patch Changes

- c12a0e3: Use flag-neutral sign-in wording when a saved account credential is missing, and name canonical `--embedded` (alias `--sponsor`) in the signing-lane conflict message.
- Updated dependencies [a6041d6]
- Updated dependencies [c12a0e3]
  - @artblocks/abx-token-api@0.3.11
  - @artblocks/abx-creator-wallet@0.3.3

## 0.15.0

### Minor Changes

- 2753e2f: Add `abx auth wallet withdraw --to <address> --amount <eth>` for native ETH transfers on the active `ABX_CHAIN`. `--dry-run` previews the payer, the funds required, and the fee cap. Production networks require `--yes`. Withdrawal uses the existing creator-wallet grant and requires provider-enabled self-payment on that network. Use `abx auth operation` to check the outcome of an uncertain withdrawal.

### Patch Changes

- 30cd139: Deploy dry runs explain unavailable fee estimates in text and `plan.estimate.quote`. The status and reason distinguish missing inputs, deferred provider pricing, unsupported previews, and failed RPC fee lookups. Base fee components and Tempo's USD quote continue to report their original amounts.
- Updated dependencies [2753e2f]
  - @artblocks/abx-creator-wallet@0.3.2

## 0.14.1

### Patch Changes

- 7701f7a: Report explicit RPC gas allowance or cap refusals for ERC-721 and ERC-1155 metadata reads and identify the chain-specific RPC override. Distinguish an unavailable bytecode check from an empty address.
- 11cc0c4: Reject artwork staging plans that exceed the 382-chunk manifest limit. Only suggest an inline SVG deployment when a gas estimate supports the alternative. Include on-chain image read-cost warnings in JSON deploy previews and point creators to `--dep` when a long inline script line cannot be split safely.
- b412092: Explain the hosted byte-integrity report in the Operate guide and bundled ABX skill. A successful exit can include an unchecked comparison. Automation requiring a hash match should check that `contentIntegrity` is `"ok"`.
- 5acf643: Services and SDK consumers can adopt the optional descriptor field independently.

  `RenderServiceConstraints` gains optional `maxLoadMs`, the DOMContentLoaded deadline. This is separate from the later capture window. `abx remote` prints the load limit when the service declares it. `abx verify --remote` explains the reported failure and retry status when available, with instructions for publishing your own render. Creators with a remote credential can also see the re-render command.

- Updated dependencies [11cc0c4]
- Updated dependencies [5acf643]
  - @artblocks/abx-sdk@0.13.0
  - @artblocks/abx-creator-wallet@0.3.1
  - @artblocks/abx-indexer@0.2.10
  - @artblocks/abx-storage@0.1.22
  - @artblocks/abx-token-api@0.3.10

## 0.14.0

### Minor Changes

- d27ee56: Add `--recover-staging <txHash>` to the 1/1 and edition `--onchain-image` deploys, and `recoverStagedContent` to the SDK, to reuse a confirmed staging transaction after verifying chain, chunk store, receipt, and stored bytes.
- af9c8f0: Creator-wallet integrators can opt into required sponsorship. Existing callers keep automatic payer selection.

  Add `--require-sponsorship` to creator-wallet collection deploys, editions, and resumed code setup. Preview the policy in text and JSON and require sponsored gas for every staged write.

### Patch Changes

- 8253328: Explain the separate API-key and creator-wallet grant revocation steps in auth help and bundled guidance.
- 754ae94: Explain how to preview and configure a sale when the ABX creator wallet owns the collection.
- 58deb0b: `abx doctor` now shows the redacted first configured RPC endpoint and where the effective list came from (environment, advertised creator RPC, or public defaults), and labels the best archive probe when it differs.
- 303fc67: Print a dry run from abx predict using the selected network, factory, salt, and known deployer.
- Updated dependencies [d27ee56]
- Updated dependencies [af9c8f0]
  - @artblocks/abx-sdk@0.12.0
  - @artblocks/abx-creator-wallet@0.3.0
  - @artblocks/abx-indexer@0.2.9
  - @artblocks/abx-storage@0.1.21
  - @artblocks/abx-token-api@0.3.9

## 0.13.1

### Patch Changes

- b7ca788: Show who can pay fees in creator-wallet collection deploy previews. The preview explains when the wallet may pay fees, when zero-value transactions can use sponsorship, and when the payer is chosen at submission.
- 1ae460c: CLI users and SDK callers receive text for 20-byte hexadecimal addresses in inline traits. The parser preserves casing and leading zeros and continues to infer numbers for decimals and short hex values.
- a8c1ea5: Show whether holders can burn their own tokens in every fresh collection deploy preview. The CLI labels the choice as permanent and names the opt-in flag.
- fff9763: Show report status in `abx feedback --mine` when available. Use `--json` to read the full response and any status note.
- 1a53e2b: Emit one parseable JSON document for `abx minter configure` and `abx minter buy` with `--json`. Send narration to stderr and document the actual dry-run plan and send result.
- 875bc40: Keep printed deploy preview commands read-only and pin their selected chain. Preserve the confirmation option, signing lane, signer guard, and salt, including for edition previews.
- bca7f55: Show the exact factory address in `abx predict` alongside the predicted address, lane, and salt.
- Updated dependencies [b18a40c]
- Updated dependencies [1ae460c]
  - @artblocks/abx-token-api@0.3.8
  - @artblocks/abx-sdk@0.11.1
  - @artblocks/abx-creator-wallet@0.2.1
  - @artblocks/abx-indexer@0.2.8
  - @artblocks/abx-storage@0.1.20

## 0.13.0

### Minor Changes

- 837e093: Additive for CLI and creator-wallet consumers.

  Run `abx auth access` to find the browser page for reviewing or revoking creator-wallet agent grants. Consumers of the creator-wallet package can use its exported `CREATOR_GRANTS_URL`.

- 8f9a920: Additive for SDK and creator-wallet consumers. Collection deploy plans now use schema version 5 and include a nullable sponsorship balance.

  Show the target network's remaining USD sponsorship budget and UTC check time in creator-wallet deploy previews. The SDK parses optional budget snapshots from the authenticated account response, and the wallet preview lookup can expose that same account read to callers.

- 6d13788: Add opt-in Tempo Moderato support for SDK and CLI users; existing networks and callers are unchanged.

  Use `ABX_CHAIN=tempo-moderato` for experimental testnet access with verified canonical contracts and self-funded signing. The CLI quotes Tempo fees in USD and lets Tempo select the fee token for standard browser-wallet transactions. Tempo mainnet remains disabled.

- 381dbeb: No code changes for consumers: new collections use the gas-efficient renderer generation, and existing collections keep their current contracts until their owner opts in.

  The canonical `AbxMetadataRenderer` (spec v13) and `AbxGenerator` now build each document once instead of re-copying it field by field. Given the gas the generation they replace needs, every `tokenURI`, `contractURI` and generator document is byte-identical to it. Under gas pressure the two fail at different budgets, and for malformed return lengths near 2^64 revert data can differ. A code project whose dependency rides on chain uses roughly a sixth of the gas: about 25M instead of 169M for a dependency of 300 KB of base64, and 61M instead of 403M on an Ethereum fork serving p5, three, tone and cannon-es from Art Blocks' registry.

  - SDK: the deployments manifest points at the spec v13 renderer and the new per-chain generators. Each generator keeps its predecessor's constructor arguments. `isCurrentRenderer` now requires v13. A v12 renderer still serves correct metadata; it reports as stale because it costs more gas, not because its output differs.
  - CLI: `abx verify` names the current generator in its repoint hint, and says that a v12 renderer serves the same bytes for more gas.

- 484bb16: Drop-in for existing chains; adds disabled Tempo Moderato/Tempo registry entries plus Tempo-gated pinGas, chunk packing, TIP-20 fee preflight, and native-sale refusal.

### Patch Changes

- fbbab11: Deploy previews and `--confirm` prompts now warn about two permanent choices: a royalty cap of 0 (royalties can never be enabled) and deploying without a transfer validator (one can't be added later). The warnings also appear in the plan's `warnings` with `--json`.
- d283214: Plan on-chain content and code-setup transactions with a per-chain gas schedule (`gasPolicyForChain`). Known EIP-8037 (Glamsterdam) chains use state-gas pricing without a runtime probe. For other non-Tempo chains, a read-only probe (`detectGasSchedule`) can discover an upgrade. On Ethereum Sepolia, ABX chunk-store uploads of roughly 31–33KB no longer exceed the default RPC's 50M `eth_estimateGas` ceiling. Code setup also accounts for the storage used by PostParam schemas and their Select options, so configuration can split across transactions before hitting the RPC limit.

  On-chain content previews report the chain's code-deposit rate. The schedule check reports unavailable RPC measurements as failures.
  Large dependency lists can also be split into ordered transactions.

- 9bf7d1e: Preserve the creator-wallet signing lane in commands printed by `abx deploy`, `abx deploy-series`, and `abx deploy-code` when reproducing a preview.
- 6d13788: Budget code-deploy schema and dependency writes using Tempo's storage costs and reject oversized schemas before deploying. Both ERC-721 and ERC-1155 code previews quote USD fees without sending deployment calldata or inline artwork to the RPC.
- 7ed5762: Owner writes no longer fail after the transaction confirms when the local re-index can't finish. If the post-write re-index hits an RPC error or the `eth_getLogs` scan cap, the CLI keeps a successful exit code and emits a warning. `abx mint --json` still reports the minted token IDs, with the warning on stderr: the on-chain change is done and the local index was not refreshed. The warning names the fix: run `abx index <address>` (add `--yes` to chunk past the request cap), or put a wide-range RPC first in `ABX_RPC_URLS_<CHAIN>` (`abx doctor` grades them). RPC URLs in the reason are redacted. Re-index progress goes to stderr under `--json` so stdout remains available for structured output.
- 484bb16: Tempo dry-runs report TIP-20 fee cost and balance under `simulation.feeToken` (with the token address and decimals) instead of the native-wei `estimatedCostWei`/`balanceWei` fields, and creator-wallet self-payment on Tempo no longer labels the fee-token requirement as ETH.
- 6d13788: Budget Tempo reserve mints in fresh code deploys and resumes so large reserves use multiple setup transactions. Keep renderer-only reserves in the factory transaction when they fit.
- Updated dependencies [837e093]
- Updated dependencies [8f9a920]
- Updated dependencies [73f6ba0]
- Updated dependencies [d283214]
- Updated dependencies [be559ee]
- Updated dependencies [4f42b0a]
- Updated dependencies [6d13788]
- Updated dependencies [381dbeb]
- Updated dependencies [484bb16]
- Updated dependencies [484bb16]
  - @artblocks/abx-creator-wallet@0.2.0
  - @artblocks/abx-sdk@0.11.0
  - @artblocks/abx-token-api@0.3.7
  - @artblocks/abx-indexer@0.2.7
  - @artblocks/abx-storage@0.1.19

## 0.12.2

### Patch Changes

- 9982612: Report execution, L1 data, and operator fee estimates separately in Base and Base Sepolia deploy previews. The versioned JSON plan adds `estimate.feeBreakdown` and keeps the existing execution estimate fields. Missing costs stay explicit, including plans that still need a storage locator or staging transaction.

## 0.12.1

### Patch Changes

- 3a30a78: Share the creator wallet's account login, native grant storage, and transaction lifecycle through a Node client.
- Updated dependencies [3a30a78]
  - @artblocks/abx-sdk@0.10.6
  - @artblocks/abx-creator-wallet@0.1.0
  - @artblocks/abx-indexer@0.2.6
  - @artblocks/abx-storage@0.1.18
  - @artblocks/abx-token-api@0.3.6

## 0.12.0

### Minor Changes

- 370a747: Accept --url for metadata locators and retain switchable gateways for native IPFS and Arweave inputs and catch accidental inline URLs in image and animation fields. Document gateway and reader recipes for content stored in ABX FS.
- 59bddea: Provide one JSON document for unsigned deployments and owner writes, with the exact ordered transactions, signer and intent, and any predicted clone address. Existing command-specific results remain available in the document.

### Patch Changes

- 1f25696: Document PostParam overrides for headless and live previews in the CLI help.
- c1da38e: For creators and tools that statically inspect generative scripts.

  Avoid fabricated PostParam keys on minified input, report computed reads as uncertain, and distinguish animation delivery from marketplace stills and traits.

- db6186b: Check mainnet approval and the required signer before staging on-chain content. Ask for interactive confirmation before the first staged write.
- Updated dependencies [c1da38e]
  - @artblocks/abx-sdk@0.10.5
  - @artblocks/abx-indexer@0.2.5
  - @artblocks/abx-storage@0.1.17
  - @artblocks/abx-token-api@0.3.5

## 0.11.2

### Patch Changes

- ceae73a: Name the parameter and code-custody errors a code project reverts with, such as `NotParamAuthorized()`
  and `ScriptIsLocked()`, and the edition-only supply errors, when explaining a failed dry run. They are
  raised inside delegatecalled libraries and are not part of the token ABIs, so they used to appear as a
  raw selector or a generic revert.
- 7b60648: Guide creators who want collector email login. The bundled skill now asks whether collectors already
  have browser wallets before a mint page launch and, if not, walks the creator through setting up
  their own Privy app, wiring it with confirmation prompts and key export, and funding new wallets. The
  `abx mint-page` README links to the new collector email login guide.
- 9dd736b: Describe ABX projects in the bundled skill as programmable, durable digital objects built on standard
  ERC-721 and ERC-1155 contracts, matching the public documentation.
- 09d8c5c: Teach the bundled skill that ABX objects can act on other protocols, not only read them: hooks and
  custom minters can launch tokens, trade, or call other contracts as side effects of a mint, transfer,
  burn, or setting change. Agents now offer acting designs alongside read-driven ones during ideation.

## 0.11.1

### Patch Changes

- f7d0750: Align optional ABX FS discovery and the bundled skill with tooling-only Auto selection, explicit
  displayed content, one-way presentation freezes, and the current renderer's lack of a product byte
  ceiling. Clarify complete metadata read budgets, update replacement semantics and presentation-only
  recovery without republishing.

## 0.11.0

### Minor Changes

- 430d592: Add read-only `abx utils` discovery and utility descriptors in capability output. Integrate optional
  ABX FS packages into the bundled skill for website publishing, project assets, and preservation,
  with embedded-first presentation guidance, chain-gateway defaults, and explicit opt-in IPFS.

## 0.10.0

### Minor Changes

- d9a08d4: Add collection banner/featured artwork deploy flags, a marketplace collection-metadata validation profile, and bounded metadata checks before admin handoff. Collection artwork stays separate from the image field inherited by token artwork.
- 3a78010: Add nonblocking, resumable device login with structured pending, completed, denied, and expired results. Pending device secrets stay in the private ignored environment file; polling intervals persist across invocations.
- d9a08d4: Report conservative signing readiness in dry-run command results without extra RPC calls, credential-store access, authorization refresh, or transactions. Preserve the existing version-3 deploy plan; prepared writes reuse their existing execution/funding simulation.

  Refuse `demo --dry-run` before it enters the live walkthrough; direct callers to the supported deployment-preview command.

- d9a08d4: Add static mint-page export and collector-page guidance before and after opening a sale. Static and framework builds retain the same wallet behavior and paginated reads.

  Correct the edition scaffold's metadata helper to use ERC-1155 `uri`, so both page families build against the published SDK.

- d9a08d4: Add provider-aware token viewer URLs for live code applications and image content, with structured output and custom serving-base support. URL discovery is a public read shared across all tokens in an operation.

### Patch Changes

- 3a78010: Keep browser signing queues bounded and recoverable: abandoned sessions expire after 30 minutes of inactivity, cancellation/close reject pending work, and ended sessions refuse further items. Existing sequential signing still requires explicit approval for every action.

## 0.9.0

### Minor Changes

- ccda653: Add `abx preview --check`, which renders each seed in fresh browser contexts (3 runs by default, `--runs`; `--frames <k>` compares k frames per run for animated pieces) and reports pass, drift, or harness failure with exit codes 0, 1, and 2. Requires completion, rejects failed captures, compares normalized traits at every sampled frame, and collects diagnostics through the final capture. Honors `--json`, including harness errors. Results are bounded evidence for the tested runtime and inputs, not a proof of determinism.

### Patch Changes

- d5a80e1: Drop-in maintenance update for creators and SDK consumers: update production dependencies and normalize missing OS credential records across Keyring versions without retrying denied reads or deleting absent credentials.
- Updated dependencies [9865594]
- Updated dependencies [d5a80e1]
  - @artblocks/abx-sdk@0.10.4
  - @artblocks/abx-indexer@0.2.4
  - @artblocks/abx-storage@0.1.16
  - @artblocks/abx-token-api@0.3.4

## 0.8.7

### Patch Changes

- f298236: Contain malformed upstream responses, reject deprecated IPv6 transition destinations, and preserve indexing recovery boundaries without adding scans for healthy projects. Harden local preview and effects requests and keep wallet session URL files private.
- Updated dependencies [0da12d2]
- Updated dependencies [f298236]
  - @artblocks/abx-indexer@0.2.3
  - @artblocks/abx-sdk@0.10.3
  - @artblocks/abx-token-api@0.3.3
  - @artblocks/abx-storage@0.1.15

## 0.8.6

### Patch Changes

- 0be353f: Publish through the main-only GitHub publishing environment and validate each package's restricted npm trusted publisher. Package runtime behavior is unchanged.
- Updated dependencies [0be353f]
  - @artblocks/abx-sdk@0.10.2
  - @artblocks/abx-indexer@0.2.2
  - @artblocks/abx-token-api@0.3.2
  - @artblocks/abx-storage@0.1.14

## 0.8.5

### Patch Changes

- 4be15b5: Show rejected wallet connections and failed transaction verification in the signing page, preserve the connected signer across account changes, and render transaction details as text.

## 0.8.4

### Patch Changes

- d74b1eb: Keep transport configuration out of public project state; bound project-content fetching to public network destinations and limited decoded bodies. Authenticate local signing sessions, verify completed transaction intent, contain preview file reads, preserve queued indexer deltas, and require authentication for public effects listeners. Scope deterministic image writes to their collection and document reference hosting limits and migrations.
- Updated dependencies [d74b1eb]
  - @artblocks/abx-sdk@0.10.1
  - @artblocks/abx-indexer@0.2.1
  - @artblocks/abx-token-api@0.3.1
  - @artblocks/abx-storage@0.1.13

## 0.8.3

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
  - @artblocks/abx-indexer@0.2.0
  - @artblocks/abx-token-api@0.3.0
  - @artblocks/abx-storage@0.1.12

## 0.8.2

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

- ef2f9ca: `abx doctor` no longer reports a project-local install as "running via npx" when it is invoked as `npx abx`.
- 9e1129e: Drop-in for existing SDK consumers: `analyzeScript` adds an optional `inlineHtml` finding and the SDK exports `inlineScriptUnterminatedAt`. Detect raw script content that the current generated HTML cannot terminate. The CLI warns during inspect, ERC-721/ERC-1155 script deployment, and script replacement without executing or rewriting the source. Document context-specific author fixes and previewing before locking. No contract or generator behavior changes.
- bb7cdfb: Stop printing Node 22's `SQLite is an experimental feature` warning on every command. Other Node warnings are unchanged.
- 3fbe0fb: The "reproduce this exact preview" line from `deploy-series` and `deploy-code` dry runs now keeps `--creator`, `--display-notes`, `--creator-links` and `--license`.
- Updated dependencies [935fb00]
- Updated dependencies [b48af22]
- Updated dependencies [9e1129e]
- Updated dependencies [8be5eab]
  - @artblocks/abx-sdk@0.9.0
  - @artblocks/abx-token-api@0.2.10
  - @artblocks/abx-indexer@0.1.11
  - @artblocks/abx-storage@0.1.11

## 0.8.1

### Patch Changes

- 80d67eb: Include the automatic creator-wallet payment policy in Series previews, code previews and resume
  plans. Require the field in every structured deploy plan so future lanes cannot silently omit it.
- 1154ed1: Explain OS credential-store access before restoring a creator-wallet grant. Stop after denied or
  failed credential reads instead of automatically starting another browser authorization flow.
  Keep reusable grants in the OS credential store and document macOS Keychain prompts.

## 0.8.0

### Minor Changes

- f1654fd: Add automatic creator-wallet payment: sufficiently funded wallets pay native value and network
  fees; eligible zero-value calls otherwise use sponsorship. Introduce `--embedded` with `--sponsor`
  as its backwards-compatible alias, reuse one agent grant, and verify returned signing payloads
  against the local transaction intent before signing. Self-payment requires live provider support.
  Structured deploy plans use schema version 3 with the automatic payment policy.

### Patch Changes

- Updated dependencies [f1654fd]
  - @artblocks/abx-sdk@0.8.0
  - @artblocks/abx-indexer@0.1.10
  - @artblocks/abx-storage@0.1.10
  - @artblocks/abx-token-api@0.2.9

## 0.7.4

### Patch Changes

- e497ffe: Mark Arbitrum Sepolia, Arbitrum, Base, and Ethereum mainnet as supported. Align the network registry,
  CLI capabilities, qualification notices, and public network table with their supported status.
- Updated dependencies [e497ffe]
  - @artblocks/abx-sdk@0.7.1
  - @artblocks/abx-indexer@0.1.9
  - @artblocks/abx-storage@0.1.9
  - @artblocks/abx-token-api@0.2.8

## 0.7.3

### Patch Changes

- c77b9d9: Allow the sponsored signing lane on Arbitrum and Arbitrum Sepolia when the live provider and account advertise eligibility. Update command help and bundled agent guidance for controlled network rollouts; recognizing these chains does not grant sponsorship.

## 0.7.2

### Patch Changes

- d86143f: Add selectively loaded ecosystem discovery references for every selectable ABX network, with shared
  official tooling, ERC-20 and external token-launch ideas, and input provenance. Favor resilient
  same-chain EVM reads and self-contained output; disclose lifetime service dependencies, owner-controlled
  replacement, fallback behavior, and account/credential requirements for service-dependent designs.
- 6fe1f7c: Broaden skill ideation to programmable digital objects, clarify state-changing hook capabilities, and keep concept exploration separate from implementation.

## 0.7.1

### Patch Changes

- d3e22d1: Keep piped CLI output free of ANSI escape codes, include the sponsored creator-wallet lane in missing-key recovery guidance, preserve deploy-time collection identity in `contractURI`, restore Ethereum and Base OpenSea refresh links, report sold-out sales without misleading open-state or allocation warnings, and document the no-restart skill path for one-shot agents.

## 0.7.0

### Minor Changes

- 4226fe8: Drop-in for existing service integrators: add optional managed-renderer constraints to service descriptors, and surface CPU/headless, capture-delay, and GPU-worker guidance in remote inspection, code deployment, and remote verification.

### Patch Changes

- Updated dependencies [4226fe8]
  - @artblocks/abx-sdk@0.7.0
  - @artblocks/abx-indexer@0.1.8
  - @artblocks/abx-storage@0.1.8
  - @artblocks/abx-token-api@0.2.7

## 0.6.0

### Minor Changes

- 347f196: Discover an authenticated creator RPC through a remote's `abx-creator-rpc/v1` service interface,
  using ABX Services as the zero-config provider while preserving explicit RPC configuration and the
  shipped public endpoints as failover.

### Patch Changes

- Updated dependencies [347f196]
  - @artblocks/abx-sdk@0.6.0
  - @artblocks/abx-indexer@0.1.7
  - @artblocks/abx-storage@0.1.7
  - @artblocks/abx-token-api@0.2.6

## 0.5.1

### Patch Changes

- 3ffd838: Drop-in for all users. Tell agents that a person accepts the Art Blocks User Terms only when creating
  a new first-party API key.

## 0.5.0

### Minor Changes

- 9cd961f: Drop-in for existing consumers; Ethereum is a new opt-in production-beta network.

  Add canonical Ethereum deployments, public RPC fallbacks, the recommended transfer validator, and the standard production warning.

### Patch Changes

- Updated dependencies [9cd961f]
  - @artblocks/abx-sdk@0.5.0
  - @artblocks/abx-indexer@0.1.6
  - @artblocks/abx-storage@0.1.6
  - @artblocks/abx-token-api@0.2.5

## 0.4.2

### Patch Changes

- f4e091e: Fail over across independent public RPCs by default, show unavailable fallbacks in `abx doctor`, preserve submitted transaction hashes during receipt outages, add Base mainnet's qualified recommended 721C validator, and warn before a collection image masks every token render.
- 9d780ae: Show production-safe gas funding guidance in the browser-wallet signing lane instead of describing mainnet ETH as free test funds.
- Updated dependencies [f4e091e]
- Updated dependencies [7639408]
  - @artblocks/abx-sdk@0.4.2
  - @artblocks/abx-token-api@0.2.4
  - @artblocks/abx-indexer@0.1.5
  - @artblocks/abx-storage@0.1.5

## 0.4.1

### Patch Changes

- 997e44d: Improve project inspection, render verification, PostParam authority guidance, creator-wallet setup, and deterministic contract-deploy previews.
- Updated dependencies [997e44d]
  - @artblocks/abx-sdk@0.4.1
  - @artblocks/abx-indexer@0.1.4
  - @artblocks/abx-storage@0.1.4
  - @artblocks/abx-token-api@0.2.3

## 0.4.0

### Minor Changes

- d891b2a: Drop-in for existing consumers; Arbitrum is a new opt-in production-beta network.

  Add canonical Arbitrum deployments and enable the network behind the standard production warning.

### Patch Changes

- Updated dependencies [d891b2a]
  - @artblocks/abx-sdk@0.4.0
  - @artblocks/abx-indexer@0.1.3
  - @artblocks/abx-storage@0.1.3
  - @artblocks/abx-token-api@0.2.2

## 0.3.0

### Minor Changes

- 1cd7c8c: Drop-in for existing consumers; Arbitrum Sepolia is a new opt-in network.

  Add experimental Arbitrum Sepolia support and stage Arbitrum production metadata for its later canonical deployment.

### Patch Changes

- Updated dependencies [1cd7c8c]
  - @artblocks/abx-sdk@0.3.0
  - @artblocks/abx-indexer@0.1.2
  - @artblocks/abx-storage@0.1.2
  - @artblocks/abx-token-api@0.2.1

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
  - @artblocks/abx-token-api@0.2.0
  - @artblocks/abx-indexer@0.1.1
  - @artblocks/abx-storage@0.1.1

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

### Patch Changes

- f9d7a44: Clarify fully on-chain image deployment tradeoffs and make static-project verification report
  `onChainUri.chainComplete` as not applicable instead of false.
- d50cecd: Classify env-key signing risk from the shared chain registry so newly supported testnets, including
  Robinhood Chain Testnet, work in bounded autonomous smoke tests without being mistaken for mainnet.
  The contributor smoke runner now pins one testnet, gives the worker a fresh small-funded wallet,
  copies only the requested hosted-provider credential, and records evidence without per-transaction
  prompts. Remote discovery accepts `remote list`, and on-chain image planning now calls out the
  single-transaction inline-SVG alternative when it applies.
- 90bde50: Document the supported creator-wallet sponsorship lane in hook, mint, and transfer command help.
- 70d2761: Make release-candidate automation fail closed: accept the documented hot-signing flag for code
  editions, simulate purchase dry-runs as the configured hot signer, and return a failed exit status
  when any requested render fails.
- b8f2876: Keep sponsored deploy guidance consistent: an ABX creator wallet no longer receives a faucet warning when its native balance is intentionally zero.
- 56973c4: Preserve `maxInvocations` as an exact uint256 value instead of narrowing it through a JavaScript
  number. Reuse an existing hosted-service credential on login and add self-service API-key listing
  and revocation for accounts at their active-key limit.
- 0a9ed51: Reuse Privy creator-wallet grants across sponsored CLI commands through the native operating-system credential store.
- c324a8f: Make sponsored deployment previews resolve the existing ABX creator wallet without provisioning external state, so the preview and real send use the same owner, mint recipient, and deterministic salt.
- 2290b0a: Recover ambiguous creator-wallet submissions through the existing operation status instead of replaying them. Sponsored sends now keep polling safely when the provider response is temporarily unknown and surface the operation ID if reconciliation cannot complete.
- ee24497: Add machine-readable `--json` output to `contracturi` and `add`. Collection metadata reads now emit
  the resolved document alone, while registration reports identify the target surface, chain and
  address, scan floor, lifecycle status, and whether remote catch-up is complete or still backfilling.
- 8ccbede: Enable Robinhood Chain production as beta after canonical deployment, paired-testnet qualification,
  and managed-service validation. Surface the same real-funds warning and testnet-first gate used for
  other production beta networks.
- d925eb1: Breaking only for SDK callers that directly prepared an unsupported sponsored `to: null` request;
  drop-in for existing hot, wallet, and unsigned deployments. Route sponsored custom-contract
  deployments through ABX's existing keyless CREATE2 proxy, expose the exact signer-bound salt and
  predicted address, verify code after confirmation, and document the proxy constructor-caller boundary.
- e89896a: Reject deterministic deploy salts reserved to a different signer before authorization or broadcast.
- 8f35dae: Prepare package metadata, release notes, and public-facing source comments for the initial public
  source release.
- 719b9fe: Make the bundled skill read network and sponsorship support from CLI capabilities and the live
  service descriptor instead of a hardcoded network list. Refresh public documentation references in
  the published packages.
- f9ba363: Clarify edition live-supply caps, intentional ERC-721 self-transfer hook callbacks, and OP Stack
  seed-source behavior in the bundled ABX skill.
- c2400a7: Stage Robinhood Chain and its testnet as disabled qualification targets, keep the network registry
  focused on the current roadmap, and stop sale inspection from turning RPC read failures into false
  zero-state results.
- cf2708c: Allow the beta creator-wallet sponsorship lane on Base mainnet when the live provider and account explicitly advertise eligibility, while retaining Base Sepolia as the recommended first run.
- b6f941d: Preserve authorship fields in exact deploy replay commands, keep deferred-mint staging narration
  accurate, and distinguish chain-resident image bytes from independently hash-verified content.
- 3d7fe3c: Record the verified canonical Robinhood Chain Testnet deployment and enable the network for
  experimental qualification with explicit CLI and agent guidance.
- 66cf489: Mark the qualified creator-wallet sponsorship lane as supported while preserving Base mainnet's protocol-beta warnings.
- 1294757: Make available ABX updates a clear pre-deployment recommendation in the CLI and bundled agent skill,
  including the matching skill refresh and compatibility expectations for existing projects.
- ddb2e0b: Refuse irreversible URI locks when the current token or collection base uses `abx.io`. Clarify that
  managed resolver URLs must remain mutable unless a creator-controlled domain is routed and verified.
- 5164922: Teach the bundled agent skill to prefer live-advertised gas sponsorship for eligible operations while
  keeping hot-key, browser-wallet, and unsigned signing as first-class choices.
- 4512962: Enable Base production as beta, add a keyless read fallback, and surface production risk and paired-testnet guidance in the CLI, agent skill, and public docs.
- 76cfc6a: Follow each remote service interface's advertised origin so provider catalogs can separate token data from account and control APIs.
- 04c0919: Remove ABX's artificial 3,000,000-gas ceiling from sponsored transactions. Sponsored calls now use
  the network estimate and remain subject to the active chain and provider sponsorship policy.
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
  - @artblocks/abx-token-api@0.1.0
  - @artblocks/abx-indexer@0.1.0
  - @artblocks/abx-storage@0.1.0

## 0.1.0-alpha.71

### Patch Changes

- 0a9ed51: Reuse Privy creator-wallet grants across sponsored CLI commands through the native operating-system credential store.

## 0.1.0-alpha.70

### Patch Changes

- 1294757: Make available ABX updates a clear pre-deployment recommendation in the CLI and bundled agent skill,
  including the matching skill refresh and compatibility expectations for existing projects.

## 0.1.0-alpha.69

### Patch Changes

- 719b9fe: Make the bundled skill read network and sponsorship support from CLI capabilities and the live
  service descriptor instead of a hardcoded network list. Refresh public documentation references in
  the published packages.
- Updated dependencies [719b9fe]
  - @artblocks/abx-indexer@0.1.0-alpha.50
  - @artblocks/abx-sdk@0.1.0-alpha.49
  - @artblocks/abx-token-api@0.1.0-alpha.52
  - @artblocks/abx-storage@0.1.0-alpha.49

## 0.1.0-alpha.68

### Patch Changes

- Updated dependencies [4d5e2b1]
  - @artblocks/abx-sdk@0.1.0-alpha.48
  - @artblocks/abx-token-api@0.1.0-alpha.51
  - @artblocks/abx-indexer@0.1.0-alpha.49
  - @artblocks/abx-storage@0.1.0-alpha.48

## 0.1.0-alpha.67

### Patch Changes

- 56973c4: Preserve `maxInvocations` as an exact uint256 value instead of narrowing it through a JavaScript
  number. Reuse an existing hosted-service credential on login and add self-service API-key listing
  and revocation for accounts at their active-key limit.
- Updated dependencies [56973c4]
  - @artblocks/abx-sdk@0.1.0-alpha.47
  - @artblocks/abx-indexer@0.1.0-alpha.48
  - @artblocks/abx-storage@0.1.0-alpha.47
  - @artblocks/abx-token-api@0.1.0-alpha.50

## 0.1.0-alpha.66

### Patch Changes

- ddb2e0b: Refuse irreversible URI locks when the current token or collection base uses `abx.io`. Clarify that
  managed resolver URLs must remain mutable unless a creator-controlled domain is routed and verified.
- 76cfc6a: Follow each remote service interface's advertised origin so provider catalogs can separate token data from account and control APIs.
- Updated dependencies [ddb2e0b]
- Updated dependencies [76cfc6a]
  - @artblocks/abx-sdk@0.1.0-alpha.46
  - @artblocks/abx-indexer@0.1.0-alpha.47
  - @artblocks/abx-storage@0.1.0-alpha.46
  - @artblocks/abx-token-api@0.1.0-alpha.49

## 0.1.0-alpha.65

### Patch Changes

- 66cf489: Mark the qualified creator-wallet sponsorship lane as supported while preserving Base mainnet's protocol-beta warnings.

## 0.1.0-alpha.64

### Patch Changes

- 90bde50: Document the supported creator-wallet sponsorship lane in hook, mint, and transfer command help.

## 0.1.0-alpha.63

### Patch Changes

- d925eb1: Breaking only for SDK callers that directly prepared an unsupported sponsored `to: null` request;
  drop-in for existing hot, wallet, and unsigned deployments. Route sponsored custom-contract
  deployments through ABX's existing keyless CREATE2 proxy, expose the exact signer-bound salt and
  predicted address, verify code after confirmation, and document the proxy constructor-caller boundary.
- Updated dependencies [d925eb1]
  - @artblocks/abx-sdk@0.1.0-alpha.45
  - @artblocks/abx-indexer@0.1.0-alpha.46
  - @artblocks/abx-storage@0.1.0-alpha.45
  - @artblocks/abx-token-api@0.1.0-alpha.48

## 0.1.0-alpha.62

### Minor Changes

- 22abce8: Generalize the creator-wallet sponsorship lane to direct zero-value contract creation and
  receipt-dependent on-chain image staging. Add `abx deploy-contract` for exact Foundry artifact or
  initcode deployment through any signing lane.

### Patch Changes

- Updated dependencies [22abce8]
  - @artblocks/abx-sdk@0.1.0-alpha.44
  - @artblocks/abx-indexer@0.1.0-alpha.45
  - @artblocks/abx-storage@0.1.0-alpha.44
  - @artblocks/abx-token-api@0.1.0-alpha.47

## 0.1.0-alpha.61

### Patch Changes

- 04c0919: Remove ABX's artificial 3,000,000-gas ceiling from sponsored transactions. Sponsored calls now use
  the network estimate and remain subject to the active chain and provider sponsorship policy.

## 0.1.0-alpha.60

### Patch Changes

- 2290b0a: Recover ambiguous creator-wallet submissions through the existing operation status instead of replaying them. Sponsored sends now keep polling safely when the provider response is temporarily unknown and surface the operation ID if reconciliation cannot complete.
- Updated dependencies [2290b0a]
  - @artblocks/abx-sdk@0.1.0-alpha.43
  - @artblocks/abx-indexer@0.1.0-alpha.44
  - @artblocks/abx-storage@0.1.0-alpha.43
  - @artblocks/abx-token-api@0.1.0-alpha.46

## 0.1.0-alpha.59

### Patch Changes

- c324a8f: Make sponsored deployment previews resolve the existing ABX creator wallet without provisioning external state, so the preview and real send use the same owner, mint recipient, and deterministic salt.

## 0.1.0-alpha.58

### Patch Changes

- b8f2876: Keep sponsored deploy guidance consistent: an ABX creator wallet no longer receives a faucet warning when its native balance is intentionally zero.
- e89896a: Reject deterministic deploy salts reserved to a different signer before authorization or broadcast.
- cf2708c: Allow the beta creator-wallet sponsorship lane on Base mainnet when the live provider and account explicitly advertise eligibility, while retaining Base Sepolia as the recommended first run.

## 0.1.0-alpha.57

### Patch Changes

- 5164922: Teach the bundled agent skill to prefer live-advertised gas sponsorship for eligible operations while
  keeping hot-key, browser-wallet, and unsigned signing as first-class choices.

## 0.1.0-alpha.56

### Minor Changes

- ea57f7a: Add provider-neutral remote interface discovery, the ABX Creators account API client, and the Base
  Sepolia creator-wallet `--sponsor` signing lane. A provider catalog may advertise its account and
  wallet interfaces at a separate HTTPS origin without changing existing same-origin remotes.

### Patch Changes

- f9ba363: Clarify edition live-supply caps, intentional ERC-721 self-transfer hook callbacks, and OP Stack
  seed-source behavior in the bundled ABX skill.
- Updated dependencies [ea57f7a]
  - @artblocks/abx-sdk@0.1.0-alpha.42
  - @artblocks/abx-indexer@0.1.0-alpha.43
  - @artblocks/abx-storage@0.1.0-alpha.42
  - @artblocks/abx-token-api@0.1.0-alpha.45

## 0.1.0-alpha.55

### Patch Changes

- 8ccbede: Enable Robinhood Chain production as beta after canonical deployment, paired-testnet qualification,
  and managed-service validation. Surface the same real-funds warning and testnet-first gate used for
  other production beta networks.
- Updated dependencies [8ccbede]
  - @artblocks/abx-sdk@0.1.0-alpha.41
  - @artblocks/abx-indexer@0.1.0-alpha.42
  - @artblocks/abx-storage@0.1.0-alpha.41
  - @artblocks/abx-token-api@0.1.0-alpha.44

## 0.1.0-alpha.54

### Patch Changes

- f9d7a44: Clarify fully on-chain image deployment tradeoffs and make static-project verification report
  `onChainUri.chainComplete` as not applicable instead of false.
- ee24497: Add machine-readable `--json` output to `contracturi` and `add`. Collection metadata reads now emit
  the resolved document alone, while registration reports identify the target surface, chain and
  address, scan floor, lifecycle status, and whether remote catch-up is complete or still backfilling.
- Updated dependencies [b9197bc]
  - @artblocks/abx-sdk@0.1.0-alpha.40
  - @artblocks/abx-indexer@0.1.0-alpha.41
  - @artblocks/abx-storage@0.1.0-alpha.40
  - @artblocks/abx-token-api@0.1.0-alpha.43

## 0.1.0-alpha.53

### Patch Changes

- d50cecd: Classify env-key signing risk from the shared chain registry so newly supported testnets, including
  Robinhood Chain Testnet, work in bounded autonomous smoke tests without being mistaken for mainnet.
  The contributor smoke runner now pins one testnet, gives the worker a fresh small-funded wallet,
  copies only the requested hosted-provider credential, and records evidence without per-transaction
  prompts. Remote discovery accepts `remote list`, and on-chain image planning now calls out the
  single-transaction inline-SVG alternative when it applies.

## 0.1.0-alpha.52

### Patch Changes

- 3d7fe3c: Record the verified canonical Robinhood Chain Testnet deployment and enable the network for
  experimental qualification with explicit CLI and agent guidance.
- Updated dependencies [3d7fe3c]
- Updated dependencies [7b462e2]
  - @artblocks/abx-sdk@0.1.0-alpha.39
  - @artblocks/abx-indexer@0.1.0-alpha.40
  - @artblocks/abx-storage@0.1.0-alpha.39
  - @artblocks/abx-token-api@0.1.0-alpha.42

## 0.1.0-alpha.51

### Patch Changes

- c2400a7: Stage Robinhood Chain and its testnet as disabled qualification targets, keep the network registry
  focused on the current roadmap, and stop sale inspection from turning RPC read failures into false
  zero-state results.
- Updated dependencies [c2400a7]
  - @artblocks/abx-sdk@0.1.0-alpha.38
  - @artblocks/abx-indexer@0.1.0-alpha.39
  - @artblocks/abx-storage@0.1.0-alpha.38
  - @artblocks/abx-token-api@0.1.0-alpha.41

## 0.1.0-alpha.50

### Patch Changes

- 4512962: Enable Base production as beta, add a keyless read fallback, and surface production risk and paired-testnet guidance in the CLI, agent skill, and public docs.
- Updated dependencies [4512962]
  - @artblocks/abx-sdk@0.1.0-alpha.37
  - @artblocks/abx-indexer@0.1.0-alpha.38
  - @artblocks/abx-storage@0.1.0-alpha.37
  - @artblocks/abx-token-api@0.1.0-alpha.40

## 0.1.0-alpha.49

### Patch Changes

- Updated dependencies [5522192]
  - @artblocks/abx-sdk@0.1.0-alpha.36
  - @artblocks/abx-indexer@0.1.0-alpha.37
  - @artblocks/abx-storage@0.1.0-alpha.36
  - @artblocks/abx-token-api@0.1.0-alpha.39

## 0.1.0-alpha.48

### Patch Changes

- 70d2761: Make release-candidate automation fail closed: accept the documented hot-signing flag for code
  editions, simulate purchase dry-runs as the configured hot signer, and return a failed exit status
  when any requested render fails.

## 0.1.0-alpha.46

### Patch Changes

- b6f941d: Preserve authorship fields in exact deploy replay commands, keep deferred-mint staging narration
  accurate, and distinguish chain-resident image bytes from independently hash-verified content.

## 0.1.0-alpha.45

### Minor Changes

- 21e3d6c: Drop-in for existing v2 integrations; new deployments use the v3 production-candidate contracts.
  Record the synchronized v3 factory generation and testnet deployments, retain full v2 service
  compatibility (including already-assigned v2 sale minters), and update the renderer scaffold to
  `abx-contracts` 3.0.0.

### Patch Changes

- Updated dependencies [21e3d6c]
  - @artblocks/abx-sdk@0.1.0-alpha.35
  - @artblocks/abx-token-api@0.1.0-alpha.38
  - @artblocks/abx-indexer@0.1.0-alpha.36
  - @artblocks/abx-storage@0.1.0-alpha.35

## 0.1.0-alpha.44

### Patch Changes

- Updated dependencies [3ddba71]
- Updated dependencies [9065128]
  - @artblocks/abx-sdk@0.1.0-alpha.34
  - @artblocks/abx-token-api@0.1.0-alpha.37
  - @artblocks/abx-storage@0.1.0-alpha.34
  - @artblocks/abx-indexer@0.1.0-alpha.35

## 0.1.0-alpha.43

### Patch Changes

- 9242a05: Prepare package metadata, release notes, and public-facing source comments for the initial public
  source release.
- Updated dependencies [9242a05]
  - @artblocks/abx-indexer@0.1.0-alpha.34
  - @artblocks/abx-sdk@0.1.0-alpha.33
  - @artblocks/abx-storage@0.1.0-alpha.33
  - @artblocks/abx-token-api@0.1.0-alpha.36
