# @artblocks/abx-creator-wallet

## 0.4.4

### Patch Changes

- Updated dependencies [9d43fee]
- Updated dependencies [b6473e6]
  - @artblocks/abx-sdk@0.17.0

## 0.4.3

### Patch Changes

- Updated dependencies [c6c571c]
- Updated dependencies [5008eff]
  - @artblocks/abx-sdk@0.16.0

## 0.4.2

### Patch Changes

- Updated dependencies [500b13e]
  - @artblocks/abx-sdk@0.15.0

## 0.4.1

### Patch Changes

- 807baed: Add JSON recovery status for CLI integrations and preserve creator-wallet operation identity across
  interrupted writes. Distinguish proven pre-broadcast rejection from uncertain submission.

## 0.4.0

### Minor Changes

- 4807af7: Existing sponsored callers get an actionable pre-send refusal for an oversized request. Integrators can use the typed error to split independent batches.

  Apply a conservative gas limit to new sponsored requests on Base, Arbitrum, and their Sepolia testnets. The ABX dry run calls out when the estimate is too high for sponsorship.

### Patch Changes

- a9502c3: Support Tempo accounts that pay network fees in OUSD. Since Tempo's T13 upgrade, a transaction with no
  fee-token preference pays in pathUSD, or in OUSD when pathUSD cannot cover the whole fee. The hot-lane
  signer no longer pins pathUSD as the fee token, so OUSD-only accounts can send. Dry-run affordability
  checks, `abx doctor`, and creator-wallet quotes resolve the same token the protocol will charge.
- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
- Updated dependencies [a9502c3]
  - @artblocks/abx-sdk@0.14.0

## 0.3.3

### Patch Changes

- c12a0e3: Use flag-neutral sign-in wording when a saved account credential is missing, and name canonical `--embedded` (alias `--sponsor`) in the signing-lane conflict message.

## 0.3.2

### Patch Changes

- 2753e2f: Let creator-wallet callers retry the original operation safely after an uncertain submission and enforce an accepted self-paid execution fee ceiling before signing.

## 0.3.1

### Patch Changes

- Updated dependencies [11cc0c4]
- Updated dependencies [5acf643]
  - @artblocks/abx-sdk@0.13.0

## 0.3.0

### Minor Changes

- af9c8f0: Creator-wallet integrators can opt into required sponsorship. Existing callers keep automatic payer selection.

  Add `--require-sponsorship` to creator-wallet collection deploys, editions, and resumed code setup. Preview the policy in text and JSON and require sponsored gas for every staged write.

### Patch Changes

- Updated dependencies [d27ee56]
  - @artblocks/abx-sdk@0.12.0

## 0.2.1

### Patch Changes

- Updated dependencies [1ae460c]
  - @artblocks/abx-sdk@0.11.1

## 0.2.0

### Minor Changes

- 837e093: Additive for CLI and creator-wallet consumers.

  Run `abx auth access` to find the browser page for reviewing or revoking creator-wallet agent grants. Consumers of the creator-wallet package can use its exported `CREATOR_GRANTS_URL`.

- 8f9a920: Additive for SDK and creator-wallet consumers. Collection deploy plans now use schema version 5 and include a nullable sponsorship balance.

  Show the target network's remaining USD sponsorship budget and UTC check time in creator-wallet deploy previews. The SDK parses optional budget snapshots from the authenticated account response, and the wallet preview lookup can expose that same account read to callers.

### Patch Changes

- 484bb16: Drop-in for existing chains; adds disabled Tempo Moderato/Tempo registry entries plus Tempo-gated pinGas, chunk packing, TIP-20 fee preflight, and native-sale refusal.
- 484bb16: Tempo dry-runs report TIP-20 fee cost and balance under `simulation.feeToken` (with the token address and decimals) instead of the native-wei `estimatedCostWei`/`balanceWei` fields, and creator-wallet self-payment on Tempo no longer labels the fee-token requirement as ETH.
- Updated dependencies [8f9a920]
- Updated dependencies [d283214]
- Updated dependencies [be559ee]
- Updated dependencies [6d13788]
- Updated dependencies [381dbeb]
- Updated dependencies [484bb16]
  - @artblocks/abx-sdk@0.11.0

## 0.1.0

### Minor Changes

- 3a30a78: Share the creator wallet's account login, native grant storage, and transaction lifecycle through a Node client.

### Patch Changes

- Updated dependencies [3a30a78]
  - @artblocks/abx-sdk@0.10.6
