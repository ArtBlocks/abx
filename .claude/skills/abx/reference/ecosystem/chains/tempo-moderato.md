# Tempo Moderato ecosystem context

Chain ID `42431`; select with `ABX_CHAIN=tempo-moderato`. This is an experimental
testnet, separate from Tempo mainnet. Use a self-funded wallet and
[Tempo's testnet faucet](https://docs.tempo.xyz/quickstart/faucet). Fees use a TIP-20
stablecoin: the signer's fee-token preference, else pathUSD, or OUSD when pathUSD cannot cover
the whole fee. Paid listings must specify an ERC-20 payment token; use the token's actual
decimals for raw prices.

Do not assume mainnet balances, registry addresses, liquidity, or tool support apply
on the testnet. Moderato has no default Art Blocks dependency registry.
See [ABX network support](https://docs.abx.io/docs/reference/deployments) and
`abx capabilities --json` for current status.
