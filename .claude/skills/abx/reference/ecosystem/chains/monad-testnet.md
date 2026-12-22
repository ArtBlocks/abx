# Monad Testnet ecosystem context

Select the experimental network with `ABX_CHAIN=monad-testnet` (chain ID `10143`).
Native fees and prices are in test MON. For self-funded writes, use the
[official faucet](https://faucet.monad.xyz/). Verified creators with an active embedded wallet can
sponsor the same zero-value operations as on Base Sepolia and Arbitrum Sepolia, including
`abx deploy-code` and its setup transactions. The rolling 24-hour sponsorship budget is shared
with those chains. Check the creator account's live eligibility, then use
`--embedded --require-sponsorship` to require sponsored gas. Use
`abx auth operation <operation-id>` to check an existing operation while admissions are paused.

Monad charges based on the transaction gas limit. Measure large on-chain reads against the RPC
the collector will use, and check the selected provider before relying on historical reads.
See [ABX network support](https://docs.abx.io/docs/reference/deployments) and
[Monad RPC limits and finality](https://docs.monad.xyz/reference/json-rpc/overview).
