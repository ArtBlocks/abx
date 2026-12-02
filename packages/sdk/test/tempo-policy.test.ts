import {test} from 'node:test';
import assert from 'node:assert/strict';
import {zeroAddress, type Address, type PublicClient} from 'viem';
import {
  TEMPO_CHUNK_GAS_PER_BYTE,
  TEMPO_ESTIMATE_GAS_ALLOWANCE,
  TEMPO_PATH_USD,
  TEMPO_PIN_GAS_CAP,
  TEMPO_TX_GAS_BUDGET,
  estimateChunkGasForBytes,
  estimateGasAllowanceForChain,
  formatTempoFeeCost,
  isTempoChainId,
  isTempoNativeSale,
  resolveTempoFeeToken,
  tempoFeeCostInToken,
  txGasBudgetForChain,
} from '../src/index.js';

test('isTempoChainId recognizes Moderato and mainnet only', () => {
  assert.equal(isTempoChainId(42_431), true);
  assert.equal(isTempoChainId(4_217), true);
  assert.equal(isTempoChainId(8453), false);
  assert.equal(isTempoChainId(undefined), false);
});

test('Tempo packing constants keep a 22KB chunk under the 30M allowance', () => {
  const gas = estimateChunkGasForBytes(22_000, 42_431);
  assert.equal(gas, 40_000 + 22_000 * TEMPO_CHUNK_GAS_PER_BYTE);
  assert.ok(gas <= TEMPO_ESTIMATE_GAS_ALLOWANCE);
  assert.ok(gas <= TEMPO_TX_GAS_BUDGET);
  assert.equal(txGasBudgetForChain(42_431), TEMPO_TX_GAS_BUDGET);
  assert.equal(estimateGasAllowanceForChain(42_431), TEMPO_ESTIMATE_GAS_ALLOWANCE);
  // Non-Tempo stays on the historical defaults.
  assert.equal(estimateChunkGasForBytes(22_000), 40_000 + 22_000 * 240);
});

test('formatTempoFeeCost and tempoFeeCostInToken follow gas × gasPrice / 1e18 USD', () => {
  const gas = 100_000n;
  const gasPrice = 1_000_000_000_000n; // 1e12 → 0.1 USD at 100k gas
  assert.equal(formatTempoFeeCost(gas, gasPrice), '0.1 USD');
  assert.equal(tempoFeeCostInToken(gas, gasPrice, 18), gas * gasPrice);
  assert.equal(tempoFeeCostInToken(gas, gasPrice, 6), (gas * gasPrice) / 10n ** 12n);
});

test('isTempoNativeSale rejects priced zero-address sales and allows free/ERC-20', () => {
  const erc20 = '0x20c0000000000000000000000000000000000000' as Address;
  assert.equal(isTempoNativeSale(zeroAddress, 1n), true);
  assert.equal(isTempoNativeSale(zeroAddress, 0n), false);
  assert.equal(isTempoNativeSale(erc20, 1n), false);
});

test('resolveTempoFeeToken falls back to pathUSD when FeeManager has no preference', async () => {
  const client = {
    // Actions.fee.getUserToken uses readContract under the hood; force a miss.
    readContract: async () => {
      throw new Error('fee manager unavailable');
    },
  } as unknown as PublicClient;
  const token = await resolveTempoFeeToken(client, '0x1111111111111111111111111111111111111111');
  assert.equal(token.toLowerCase(), TEMPO_PATH_USD.toLowerCase());
  assert.ok(TEMPO_PIN_GAS_CAP === 30_000_000n);
});
