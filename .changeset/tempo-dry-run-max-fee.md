---
'@artblocks/abx-sdk': minor
'@artblocks/abx-cli': patch
---

Tempo dry runs check fee-token affordability against the maximum fee the send signs (gas limit × max
fee per gas), which Tempo reserves before execution, instead of the current gas price. An account
whose pathUSD covers the gas price but not that maximum is now priced in OUSD or reported as short,
matching what the protocol does. The dry-run simulation reports the amount as `feeToken.maxFee`, and
the SDK exports `tempoMaxFeeInToken` for the protocol's rounding of a maximum fee into token units.
