import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {PublicClient} from 'viem';
import {
  DEFAULT_CHUNK_SIZE,
  LEGACY_GAS_POLICY,
  STATE_GAS_POLICY,
  TEMPO_GAS_POLICY,
  detectGasSchedule,
  estimateChunkGasForBytes,
  gasPolicyForChain,
  pinGas,
  probeGasSchedule,
  planChunks,
  planContentTxs,
  setupLegGas,
} from '../src/index.js';

const SEPOLIA = 11_155_111;

// `eth_estimateGas` on Glamsterdam-priced Sepolia for ABX's own chunk-store calldata.
const SEPOLIA_MEASURED = {chunk22k: 34_794_350, writeContent30k: 47_686_910, writeContent32k: 50_804_904};

const incompressible = (n: number) => Uint8Array.from({length: n}, (_, i) => (i * 2654435761) >>> 24);

test('gasPolicyForChain picks the schedule each supported chain actually prices with', () => {
  assert.equal(gasPolicyForChain(SEPOLIA).schedule, 'state-gas');
  assert.equal(gasPolicyForChain(42_431).schedule, 'tempo');
  for (const id of [1, 8453, 84532, 42161, 421614, undefined]) assert.equal(gasPolicyForChain(id).schedule, 'legacy');
  assert.equal(estimateChunkGasForBytes(22_000), 40_000 + 22_000 * 240);
});

test('state-gas packing never under-estimates what Sepolia measured, and one chunk fits the estimate ceiling', () => {
  const chunk = estimateChunkGasForBytes(DEFAULT_CHUNK_SIZE, SEPOLIA);
  assert.ok(chunk >= SEPOLIA_MEASURED.chunk22k, `${chunk} must cover the measured ${SEPOLIA_MEASURED.chunk22k}`);
  assert.ok(chunk <= STATE_GAS_POLICY.txGasBudget);
  assert.ok(STATE_GAS_POLICY.txGasBudget < STATE_GAS_POLICY.estimateGasAllowance);
});

test('a 32KB file no longer rides one writeContent over the 50M RPC ceiling on Sepolia', () => {
  const chunks = planChunks(incompressible(32_000), {fastlz: false});
  assert.equal(planContentTxs(chunks).mode, 'single', 'sanity: the legacy schedule packs it into one transaction');
  const plan = planContentTxs(chunks, {chainId: SEPOLIA});
  assert.equal(plan.mode, 'split');
  for (const batch of plan.mode === 'split' ? plan.batches : []) {
    const gas = batch.reduce((g, c) => g + estimateChunkGasForBytes(c.data.length, SEPOLIA), 0);
    assert.ok(gas <= STATE_GAS_POLICY.txGasBudget);
  }
  assert.ok(SEPOLIA_MEASURED.writeContent32k > STATE_GAS_POLICY.estimateGasAllowance, 'sanity: the single tx really was over');
});

test('content that fits under the ceiling still rides one atomic writeContent on Sepolia', () => {
  const chunks = planChunks(incompressible(20_000), {fastlz: false});
  assert.equal(planContentTxs(chunks, {chainId: SEPOLIA}).mode, 'single');
});

test('setup-leg estimates scale with storage pricing; legacy and Tempo stay unchanged', () => {
  assert.equal(setupLegGas('schema'), 45_000);
  assert.equal(setupLegGas('schema', 42_431), 45_000);
  assert.equal(setupLegGas('schema', SEPOLIA), 45_000 * STATE_GAS_POLICY.storageScale);
  assert.equal(LEGACY_GAS_POLICY.pinGasCap, undefined);
  assert.equal(TEMPO_GAS_POLICY.pinGasCap, 30_000_000n);
});

/** A fake RPC pricing a contract creation as `base + bytes × perByte`, like `eth_estimateGas` does. */
function pricedClient(chainId: number, base: number, perByte: number, calls = {n: 0}): PublicClient {
  return {
    chain: {id: chainId},
    estimateGas: async ({data}: {data: string}) => {
      calls.n++;
      return BigInt(base + ((data.length - 2) / 2 - 12) * perByte);
    },
  } as unknown as PublicClient;
}

test('detectGasSchedule measures state-gas pricing on a chain the static list calls legacy, and remembers it', async () => {
  const id = 900_001;
  assert.equal(gasPolicyForChain(id).schedule, 'legacy');
  const calls = {n: 0};
  const client = pricedClient(id, 210_580, 1_559, calls);
  assert.deepEqual(await Promise.all([detectGasSchedule(client), detectGasSchedule(client)]), ['state-gas', 'state-gas']);
  assert.equal(gasPolicyForChain(id).schedule, 'state-gas');
  await detectGasSchedule(client);
  assert.equal(calls.n, 2, 'concurrent and subsequent callers share one pair of estimates');
});

test('a known state-gas chain keeps its schedule, even if a diagnostic probe sees legacy pricing', async () => {
  const calls = {n: 0};
  const client = pricedClient(SEPOLIA, 53_958, 218, calls);
  assert.equal(await probeGasSchedule(client), 'legacy', 'the independent drift check can still see a discrepancy');
  assert.equal(await detectGasSchedule(client), 'state-gas');
  assert.equal(calls.n, 2, 'runtime detection skips confirmed chains');
  const chunks = planChunks(incompressible(32_000), {fastlz: false});
  assert.equal(planContentTxs(chunks, {chainId: SEPOLIA}).mode, 'split');
});

test('an Arbitrum-style L1 surcharge on every estimate is not mistaken for state gas', async () => {
  // Robinhood Testnet: an empty CREATE estimates at 184,102 (inside the EIP-8037 range), but the
  // per-byte cost is the legacy ~218.
  assert.equal(await probeGasSchedule(pricedClient(46_630, 184_102, 218)), 'legacy');
});

test('detection keeps the static schedule when the RPC gives no usable answer', async () => {
  const flat = {chain: {id: 900_002}, estimateGas: async () => 21_000n} as unknown as PublicClient;
  assert.equal(await detectGasSchedule(flat), 'legacy');
  const failing = {chain: {id: 900_004}, estimateGas: async () => Promise.reject(new Error('down'))} as unknown as PublicClient;
  assert.equal(await detectGasSchedule(failing), 'legacy');
  const hung = {chain: {id: 900_003}, estimateGas: () => new Promise(() => {})} as unknown as PublicClient;
  const started = Date.now();
  assert.equal(await detectGasSchedule(hung, {timeoutMs: 50}), 'legacy');
  assert.ok(Date.now() - started < 1_000);
  assert.equal(gasPolicyForChain(900_002).schedule, 'legacy');
});

test('Tempo is never probed', async () => {
  const calls = {n: 0};
  assert.equal(await detectGasSchedule(pricedClient(42_431, 210_580, 1_559, calls)), 'tempo');
  assert.equal(calls.n, 0);
});

test('pinGas applies no Tempo cap on Sepolia: a 35M state-gas estimate is pinned with headroom', async () => {
  const client = {chain: {id: SEPOLIA}, estimateGas: async () => 35_000_000n} as unknown as PublicClient;
  const gas = await pinGas(client, {from: '0x000000000000000000000000000000000000dEaD', to: null, data: '0x00'});
  assert.equal(gas, (35_000_000n * 125n) / 100n);
});
