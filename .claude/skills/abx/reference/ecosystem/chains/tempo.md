# Tempo ecosystem context

Chain ID `4217`; select with `ABX_CHAIN=tempo`. This is a production beta network: fees and
payments use real TIP-20 stablecoins. Without a fee-token preference, Tempo charges pathUSD, or
OUSD when pathUSD cannot cover the whole fee; fund the signer with either. A signer with a
fee-token preference pays in that token with no fallback, so fund the preference. Paid listings must
specify an ERC-20 payment token; use
the token's actual decimals for raw prices. Native-currency sales are unavailable.

No additional chain-specific entries are populated yet. Use [multichain integrations](../multichain.md)
and [ERC-20s and token creation](../tokens.md) for candidate tools and ideas; these references do not
establish their availability on this chain. Verify the exact deployment and selected official tool's
support before proposing an integration. Tempo has no default Art Blocks dependency registry.

For testing, read [Tempo Moderato context](tempo-moderato.md). See
[ABX network support](https://docs.abx.io/docs/reference/deployments) and `abx capabilities --json`
for current status.
