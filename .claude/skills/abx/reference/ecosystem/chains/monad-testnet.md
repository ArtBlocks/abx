# Monad Testnet ecosystem context

Select the experimental network with `ABX_CHAIN=monad-testnet` (chain ID `10143`).
Native fees and prices are in test MON. For self-funded writes, use the
[official faucet](https://faucet.monad.xyz/). Sponsored gas is limited to enrolled pilot accounts and
eligible zero-value 1/1 deployments. Check the creator account's live sponsorship eligibility,
then use `--embedded --require-sponsorship` to require sponsored gas. Use
`abx auth operation <operation-id>` to check an existing operation while admissions are paused.

Monad charges based on the transaction gas limit. Measure large on-chain reads against the RPC
the collector will use, and check the selected provider before relying on historical reads.
See [ABX network support](https://docs.abx.io/docs/reference/deployments) and
[Monad RPC limits and finality](https://docs.monad.xyz/reference/json-rpc/overview).
