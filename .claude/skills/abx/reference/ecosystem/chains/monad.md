# Monad ecosystem context

Select the production beta with `ABX_CHAIN=monad` (chain ID `143`). Native fees and prices
are in MON. Rehearse the same flow on [Monad Testnet](monad-testnet.md) before using real MON.
Verified creators with an active embedded wallet can sponsor the same zero-value operations
as on Base and Arbitrum, including `abx deploy-code` and its setup transactions.
Monad uses the same rolling 24-hour sponsorship budget as Base and Arbitrum mainnets. Check the
account's live capability before using `--embedded --require-sponsorship`.

Review the maximum fee before signing because Monad charges for the declared transaction gas limit.
See [ABX network support](https://docs.abx.io/docs/reference/deployments) and
[Monad gas pricing](https://docs.monad.xyz/developer-essentials/differences).
