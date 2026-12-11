import {test} from 'node:test';
import assert from 'node:assert/strict';
import {zeroAddress, type Address, type PublicClient} from 'viem';
import {
  TEMPO_CHUNK_GAS_PER_BYTE,
  TEMPO_ESTIMATE_GAS_ALLOWANCE,
  TEMPO_FALLBACK_FEE_TOKENS,
  TEMPO_OUSD,
  TEMPO_PATH_USD,
  TEMPO_PIN_GAS_CAP,
  TEMPO_TX_GAS_BUDGET,
  estimateChunkGasForBytes,
  estimateGasAllowanceForChain,
  formatTempoFeeCost,
  isTempoChainId,
  isTempoNativeSale,
  readTempoFeeTokenBalance,
  resolveTempoFeeToken,
  tempoFeeCostInToken,
  txGasBudgetForChain,
} from '../src/index.js';

const ACCOUNT = '0x1111111111111111111111111111111111111111' as Address;
const PREFERRED = '0x20c0000000000000000000000000000000000001' as Address;

/** FeeManager preference plus per-token balances; every TIP-20 here has 6 decimals. */
function feeClient(opts: {preference?: Address; balances?: Record<string, bigint>}): PublicClient {
  return {
    readContract: async ({address, functionName}: {address: Address; functionName: string}) => {
      if (functionName === 'userTokens') return opts.preference ?? zeroAddress;
      if (functionName === 'decimals') return 6;
      if (functionName === 'balanceOf') return opts.balances?.[address.toLowerCase()] ?? 0n;
      throw new Error(`unexpected ${functionName}`);
    },
  } as unknown as PublicClient;
}

const balances = (pathUsd: bigint, ousd: bigint) => ({[TEMPO_PATH_USD.toLowerCase()]: pathUsd, [TEMPO_OUSD.toLowerCase()]: ousd});
// 100_000 gas × 1e13 = 1e18 (1 USD) = 1_000_000 base units of a 6-decimal token.
const ONE_USD_FEE = 100_000n * 10n ** 13n;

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

test('the T13 fallback order is pathUSD, then OUSD', () => {
  assert.deepEqual(TEMPO_FALLBACK_FEE_TOKENS, [TEMPO_PATH_USD, TEMPO_OUSD]);
});

test('resolveTempoFeeToken honors a FeeManager preference even when it cannot cover the fee', async () => {
  const client = feeClient({preference: PREFERRED, balances: balances(10_000_000n, 10_000_000n)});
  assert.equal(await resolveTempoFeeToken(client, ACCOUNT, ONE_USD_FEE), PREFERRED);
});

test('resolveTempoFeeToken picks pathUSD when it covers the maximum fee', async () => {
  const client = feeClient({balances: balances(1_000_000n, 5_000_000n)});
  assert.equal(await resolveTempoFeeToken(client, ACCOUNT, ONE_USD_FEE), TEMPO_PATH_USD);
});

test('resolveTempoFeeToken picks OUSD for an account whose pathUSD cannot cover the fee', async () => {
  assert.equal(await resolveTempoFeeToken(feeClient({balances: balances(0n, 1_000_000n)}), ACCOUNT, ONE_USD_FEE), TEMPO_OUSD);
  // Balances are never combined: 0.6 pathUSD + 0.6 OUSD does not pay a 1 USD fee in pathUSD.
  assert.equal(await resolveTempoFeeToken(feeClient({balances: balances(600_000n, 1_000_000n)}), ACCOUNT, ONE_USD_FEE), TEMPO_OUSD);
});

test('resolveTempoFeeToken reports a shortfall against pathUSD when neither fallback token covers the fee', async () => {
  const client = feeClient({balances: balances(600_000n, 600_000n)});
  assert.equal(await resolveTempoFeeToken(client, ACCOUNT, ONE_USD_FEE), TEMPO_PATH_USD);
});

test('resolveTempoFeeToken rounds the maximum fee up to whole base units, as the protocol does', async () => {
  // 1e12 + 1 (1e18-scaled USD) is just over one base unit, so it needs two.
  const client = feeClient({balances: balances(1n, 2n)});
  assert.equal(await resolveTempoFeeToken(client, ACCOUNT, 10n ** 12n + 1n), TEMPO_OUSD);
});

test('without a fee amount, the first fallback token holding a balance is reported', async () => {
  assert.equal(await resolveTempoFeeToken(feeClient({balances: balances(0n, 1n)}), ACCOUNT), TEMPO_OUSD);
  assert.equal(await resolveTempoFeeToken(feeClient({balances: balances(1n, 1n)}), ACCOUNT), TEMPO_PATH_USD);
  assert.equal(await resolveTempoFeeToken(feeClient({}), ACCOUNT), TEMPO_PATH_USD);
});

test('readTempoFeeTokenBalance reads the balance of the token the fallback selects', async () => {
  const client = feeClient({balances: balances(0n, 2_500_000n)});
  assert.deepEqual(await readTempoFeeTokenBalance(client, ACCOUNT, undefined, ONE_USD_FEE), {
    token: TEMPO_OUSD,
    source: 'fallback',
    balance: 2_500_000n,
    decimals: 6,
  });
});

test('readTempoFeeTokenBalance reports a stored pathUSD preference as a preference, not the fallback', async () => {
  // An account that saved pathUSD pays in pathUSD or not at all, however much OUSD it holds.
  const client = feeClient({preference: TEMPO_PATH_USD, balances: balances(1n, 5_000_000n)});
  assert.deepEqual(await readTempoFeeTokenBalance(client, ACCOUNT, undefined, ONE_USD_FEE), {
    token: TEMPO_PATH_USD,
    source: 'preference',
    balance: 1n,
    decimals: 6,
  });
});

test('readTempoFeeTokenBalance reports how the token was chosen', async () => {
  const shortfall = await readTempoFeeTokenBalance(feeClient({balances: balances(1n, 1n)}), ACCOUNT, undefined, ONE_USD_FEE);
  assert.deepEqual([shortfall.token, shortfall.source], [TEMPO_PATH_USD, 'fallback']);

  const named = await readTempoFeeTokenBalance(feeClient({preference: PREFERRED}), ACCOUNT, TEMPO_OUSD);
  assert.deepEqual([named.token, named.source], [TEMPO_OUSD, 'explicit']);

  const unreadable = {
    readContract: async ({functionName}: {functionName: string}) => {
      if (functionName === 'userTokens') throw new Error('fee manager unavailable');
      return functionName === 'decimals' ? 6 : 0n;
    },
  } as unknown as PublicClient;
  const unknown = await readTempoFeeTokenBalance(unreadable, ACCOUNT, undefined, ONE_USD_FEE);
  assert.deepEqual([unknown.token, unknown.source], [TEMPO_PATH_USD, 'unknown']);
});
