/**
 * `deploy-code`'s gas-bounded setup-transaction splitting (w7 sweep): a `deploy-code` setup used to
 * ride ONE atomic multicall no matter how large the on-chain script was. A 60KB script (3 chunks)
 * produced a setup transaction wanting 17,307,586 gas against the ~16,777,216 (2^24)
 * `eth_estimateGas` ceiling (not the block gas limit) and failed with a useless "gas limit too high",
 * leaving a verifiably half-configured contract on chain.
 *
 * Unit tests of `planCodeSetupBatches`/`codeSetupTxsFromBatches` cover the four things the fix
 * promises: a small setup stays exactly one
 * transaction (no behavior change for the common case); a large one splits into gas-bounded batches,
 * ordered chunks → config → mints, mints strictly last; and a single leg that alone exceeds the
 * `eth_estimateGas` ceiling refuses BEFORE building anything, with real numbers. A mocked Sepolia
 * RPC checks that fresh and resume CLI previews actually use the same schema pricing.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {promisify} from 'node:util';
import {encodeAbiParameters, encodeFunctionData, encodeFunctionResult, toFunctionSelector, toHex, zeroAddress, type Hex} from 'viem';
import {
  DEFAULT_TX_GAS_BUDGET,
  MEASURED_ESTIMATE_GAS_ALLOWANCE,
  TEMPO_ESTIMATE_GAS_ALLOWANCE,
  TEMPO_TX_GAS_BUDGET,
  encodeTag,
  estimateChunkGasForBytes,
  estimateGasAllowanceForChain,
  seriesCodeAbi,
  txGasBudgetForChain,
} from '@artblocks/abx-sdk';
import {
  chunkSetupLeg,
  schemaSetupLeg,
  depsSetupLegs,
  uriSetupLeg,
  mintSetupLeg,
  planCodeSetupBatches,
  codeSetupTxsFromBatches,
  type SetupLeg,
} from '../src/commands/deploy.js';
import {parseSchemaSpec} from '../src/schema.js';

const CONTRACT = '0x1111111111111111111111111111111111111111' as const;
const CHAIN_ID = 11155111;
const choices = (n: number) => Array.from({length: n}, (_, i) => `choice${i}`).join('|');

/** A throwaway calldata blob of `n` zero bytes — content never matters for these tests, only length
 *  (which drives the chunk's gas estimate) and identity (so batch membership is checkable). */
function hexOfBytes(n: number, fill = 0): Hex {
  return toHex(new Uint8Array(n).fill(fill));
}

function schemaCall(spec: string): Hex {
  const {key, paramType, auth, authAddress, lockAfter, min, max, selectOptions} = parseSchemaSpec(spec);
  return encodeFunctionData({
    abi: seriesCodeAbi,
    functionName: 'setParamSchema',
    args: [encodeTag(key), paramType, auth, authAddress ?? zeroAddress, lockAfter, min, max, selectOptions],
  });
}

test('planCodeSetupBatches: an empty setup is zero batches', () => {
  assert.deepEqual(planCodeSetupBatches({chunks: [], config: [], mints: []}), []);
});

test('planCodeSetupBatches: a small setup (a few chunks + a schema + a mint) stays ONE combined transaction — no behavior change for the common case', () => {
  const chunks = [chunkSetupLeg(0, hexOfBytes(2_000), '0xaa')];
  const config = [schemaSetupLeg('palette', '0xbb')];
  const mints = [mintSetupLeg('0xcc')];
  const batches = planCodeSetupBatches({chunks, config, mints});
  assert.equal(batches.length, 1, 'everything still fits one transaction');
  assert.deepEqual(
    batches[0].map((l) => l.kind),
    ['chunk', 'schema', 'mint'],
    'the single batch preserves chunks-then-config-then-mints order even though nothing forced a split',
  );
});

test('planCodeSetupBatches: a large script (60KB / 3 chunks) splits into MULTIPLE gas-bounded transactions', () => {
  // Mirrors the reported failure: a 60KB script chunked at ~22KB (DEFAULT_SCRIPT_CHUNK_SIZE) is 3
  // chunks. Each one alone already exceeds half the tx budget, so no two can share a transaction.
  const chunkBytes = [22_000, 22_000, 16_000];
  const chunks = chunkBytes.map((n, i) => chunkSetupLeg(i, hexOfBytes(n), toHex(new Uint8Array([i]))));
  const totalChunkGas = chunkBytes.reduce((g, n) => g + estimateChunkGasForBytes(n), 0);
  assert.ok(totalChunkGas > DEFAULT_TX_GAS_BUDGET, 'sanity: the reported case truly cannot fit one tx');
  assert.ok(totalChunkGas < MEASURED_ESTIMATE_GAS_ALLOWANCE * 3, 'sanity: still well within what MULTIPLE txs can carry');

  const batches = planCodeSetupBatches({chunks, config: [], mints: []});
  assert.ok(batches.length > 1, `expected >1 setup transaction, got ${batches.length}`);
  // Every batch fits the budget — the whole point of the split.
  for (const batch of batches) {
    const gas = batch.reduce((g, l) => g + l.gas, 0);
    assert.ok(gas <= DEFAULT_TX_GAS_BUDGET, `batch gas ${gas} must stay under the ${DEFAULT_TX_GAS_BUDGET} budget`);
  }
  // No chunk is dropped or duplicated, and order is preserved.
  const seen = batches.flatMap((b) => b.map((l) => l.chunkBytes?.[0]));
  assert.deepEqual(seen, chunkBytes);
});

test('planCodeSetupBatches: chunks, config, and mints never share a batch once a split is needed — mints strictly last', () => {
  // Oversized chunks force a split; a cheap schema/dep/uri config leg and a mint leg ride along.
  const chunks = [0, 1, 2].map((i) => chunkSetupLeg(i, hexOfBytes(22_000), toHex(new Uint8Array([i]))));
  const config = [schemaSetupLeg('palette', '0xaa'), ...depsSetupLegs(['0xbb', '0xcc']), uriSetupLeg(['0xdd', '0xee'])];
  const mints = [mintSetupLeg('0xf1'), mintSetupLeg('0xf2'), mintSetupLeg('0xf3')];
  const batches = planCodeSetupBatches({chunks, config, mints});
  assert.ok(batches.length > 1, 'the oversized chunks force a split');

  const kindsPerBatch = batches.map((b) => new Set(b.map((l) => l.kind)));
  for (const kinds of kindsPerBatch) {
    // A batch is homogeneous in GROUP terms: chunk-only, config-only (schema/deps/uri may mix with
    // each other), or mint-only — never chunk+mint, config+mint, or chunk+config.
    const hasMint = kinds.has('mint');
    const hasChunk = kinds.has('chunk');
    const hasConfig = kinds.has('schema') || kinds.has('deps') || kinds.has('uri');
    assert.ok(Number(hasMint) + Number(hasChunk) + Number(hasConfig) <= 1, `batch mixes groups: ${[...kinds].join(',')}`);
  }
  // The LAST batch(es) are exactly the mint batch(es); nothing mint-shaped appears before a non-mint
  // leg later in the sequence.
  const firstMintBatchIndex = kindsPerBatch.findIndex((k) => k.has('mint'));
  assert.ok(firstMintBatchIndex !== -1, 'mints must appear somewhere');
  for (let i = firstMintBatchIndex; i < kindsPerBatch.length; i++) {
    assert.ok(kindsPerBatch[i].has('mint') && kindsPerBatch[i].size === 1, `batch ${i} after the first mint batch must be mint-only`);
  }
});

test('planCodeSetupBatches: refuses BEFORE building anything when a single leg alone exceeds the eth_estimateGas ceiling', () => {
  // An indivisible leg that batching cannot fix must never reach a raw "gas limit too high".
  const oversizedBytes = 100_000; // 40_000 + 100_000*240 ≈ 24,040,000 > MEASURED_ESTIMATE_GAS_ALLOWANCE
  const hugeLeg: SetupLeg = chunkSetupLeg(0, hexOfBytes(oversizedBytes), '0xaa');
  assert.ok(hugeLeg.gas > MEASURED_ESTIMATE_GAS_ALLOWANCE, 'sanity: this leg really is too big alone');
  assert.throws(
    () => planCodeSetupBatches({chunks: [hugeLeg], config: [], mints: []}),
    (err: Error) => {
      assert.ok(err.message.includes((hugeLeg.gas + 21_000).toLocaleString()), `message should name the transaction gas: ${err.message}`);
      assert.ok(
        err.message.includes(MEASURED_ESTIMATE_GAS_ALLOWANCE.toLocaleString()),
        `message should name the real ceiling: ${err.message}`,
      );
      assert.doesNotMatch(err.message, /^gas limit too high$/i);
      return true;
    },
  );
});

test('planCodeSetupBatches: Tempo allowance accepts a 22KB chunk that the default 16.7M ceiling would refuse', () => {
  const tempoId = 42_431;
  const leg = chunkSetupLeg(0, hexOfBytes(22_000), '0xaa', tempoId);
  assert.ok(leg.gas > MEASURED_ESTIMATE_GAS_ALLOWANCE, 'sanity: default ceiling would refuse this Tempo-priced chunk');
  assert.ok(leg.gas <= TEMPO_ESTIMATE_GAS_ALLOWANCE, 'sanity: Tempo allowance must accept one 22KB chunk');
  assert.doesNotThrow(() => planCodeSetupBatches({chunks: [leg], config: [], mints: []}, {chainId: tempoId}));
  // Two 22KB chunks exceed Tempo's 24M packing budget and must split.
  const two = [0, 1].map((i) => chunkSetupLeg(i, hexOfBytes(22_000), toHex(new Uint8Array([i])), tempoId));
  const total = two.reduce((g, l) => g + l.gas, 0);
  assert.ok(total > TEMPO_TX_GAS_BUDGET);
  const batches = planCodeSetupBatches({chunks: two, config: [], mints: []}, {chainId: tempoId});
  assert.ok(batches.length > 1);
});

test('planCodeSetupBatches: Sepolia state gas splits a 30KB script the legacy schedule would send as one ~47M setup', () => {
  const sepolia = 11_155_111;
  const legs = (chainId?: number) => ({
    chunks: [22_000, 8_000].map((n, i) => chunkSetupLeg(i, hexOfBytes(n), toHex(new Uint8Array([i])), chainId)),
    config: [schemaSetupLeg('palette', schemaCall('palette:HexColor:Creator'), chainId)],
    mints: [mintSetupLeg('0xcc', chainId)],
  });
  assert.equal(planCodeSetupBatches(legs()).length, 1, 'sanity: legacy pricing fits one transaction');
  const batches = planCodeSetupBatches(legs(sepolia), {chainId: sepolia});
  assert.ok(batches.length > 1);
  for (const batch of batches) {
    assert.ok(batch.reduce((g, l) => g + l.gas, 0) <= txGasBudgetForChain(sepolia));
  }
});

test('Sepolia schema estimates price the head slot and UTF-8 data slots for long choices', () => {
  const leg = (option: string) => schemaSetupLeg('mood', schemaCall(`mood:Select[${option}]:Creator`), CHAIN_ID);
  const short = leg('a'.repeat(31));
  const oneWord = leg('é'.repeat(16)); // 32 bytes, not 16
  const twoWords = leg('é'.repeat(17)); // 34 bytes
  const stateGasPerSlot = 97_920;
  assert.ok(oneWord.gas >= short.gas + stateGasPerSlot);
  assert.ok(twoWords.gas >= oneWord.gas + stateGasPerSlot);
});

test('Sepolia splits schema-heavy setup in order and refuses a single schema above the estimate allowance', () => {
  const schemas = Array.from({length: 6}, (_, i) => {
    const key = `variant${i}`;
    return schemaSetupLeg(key, schemaCall(`${key}:Select[${choices(100)}]:Creator`), CHAIN_ID);
  });
  const options = {chainId: CHAIN_ID};
  const plan = (config: SetupLeg[]) => planCodeSetupBatches({chunks: [], config, mints: []}, options);
  // The old fixed estimate packed this as one tx even though just the 600 option slots cost >50M.
  assert.ok(6 * 100 * 97_920 > estimateGasAllowanceForChain(CHAIN_ID));
  const batches = plan(schemas);
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.flat(), schemas);
  for (const batch of batches) {
    assert.ok(21_000 + batch.reduce((gas, leg) => gas + leg.gas, 0) <= txGasBudgetForChain(CHAIN_ID));
  }
  const tooLarge = schemaSetupLeg('oversized', schemaCall(`oversized:Select[${choices(535)}]:Creator`), CHAIN_ID);
  assert.throws(() => plan([tooLarge]), /param schema 'oversized'.*exceeds.*eth_estimateGas ceiling.*fewer\/shorter Select options/);
});

test('Sepolia splits large dependency sets in index order and labels each transaction', () => {
  const deps = Array.from({length: 200}, (_, index) => `dependency-${index}`);
  const calls = deps.map((_, index) => encodeFunctionData({
    abi: seriesCodeAbi, functionName: 'setDependency', args: [BigInt(index), 0, encodeTag('library')],
  }));
  calls.push(encodeFunctionData({abi: seriesCodeAbi, functionName: 'setDependencyRegistry', args: [CONTRACT]}));
  const config = depsSetupLegs(calls, CHAIN_ID);
  const batches = planCodeSetupBatches({chunks: [], config, mints: []}, {chainId: CHAIN_ID});
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.flatMap((batch) => batch.flatMap((leg) => leg.calls)), calls);
  const txs = codeSetupTxsFromBatches(batches, {contract: CONTRACT, chainId: CHAIN_ID, deps});
  assert.equal(txs.map((tx) => tx.fields?.dependencies).join(','), deps.join(','));
});

test('Sepolia previews split schema-heavy 721 and edition deploys, and resume prices only missing schemas', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'abx-schema-gas-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const script = join(dir, 'sketch.js');
  await writeFile(script, 'document.body.textContent = "ABX schema gas fixture";');
  const existingKey = encodeTag('existing');
  const zeroWord = toHex(0n, {size: 32});
  const addressWord = encodeAbiParameters([{type: 'address'}], [CONTRACT]);
  const methods: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const {id, method, params} = JSON.parse(body);
    methods.push(method);
    let result: Hex | undefined;
    if (method === 'eth_chainId') result = toHex(CHAIN_ID);
    if (method === 'eth_getCode') result = '0x01';
    if (method === 'eth_gasPrice') result = '0x2';
    if (method === 'eth_estimateGas') result = toHex(30_000_000);
    if (method === 'eth_getBalance') result = toHex(10n ** 18n);
    if (method === 'eth_call') {
      const data: Hex = params[0].data ?? params[0].input;
      const selector = data.slice(0, 10);
      if (selector === toFunctionSelector('predictDeterministicAddress(bytes32)')) result = addressWord;
      if (selector === toFunctionSelector('owner()')) result = addressWord;
      if (selector === toFunctionSelector('supportsInterface(bytes4)')) result = zeroWord;
      if (selector === toFunctionSelector('scriptChunkCount()')) result = zeroWord;
      if (selector === toFunctionSelector('paramSchema(bytes32)')) {
        result = encodeFunctionResult({
          abi: seriesCodeAbi,
          functionName: 'paramSchema',
          result: [`0x${data.slice(10)}` === existingKey, 0, 0, zeroAddress, 0, zeroWord, zeroWord, []],
        });
      }
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({jsonrpc: '2.0', id, ...(result === undefined
      ? {error: {code: -32601, message: 'Unavailable'}}
      : {result})}));
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  const endpoint = server.address();
  assert.ok(endpoint && typeof endpoint === 'object');
  const env = {
    ...process.env,
    ABX_CHAIN: 'sepolia', ABX_DEPLOYER_PK: '', ABX_NO_UPDATE_CHECK: '1', ABX_DATA_DIR: dir,
    ABX_RPC_URLS_SEPOLIA: `http://127.0.0.1:${endpoint.port}`,
  };
  const schemaFlags = Array.from({length: 6}, (_, i) => ['--schema', `variant${i}:Select[${choices(100)}]:Creator`]).flat();
  const preview = async (...extra: string[]) => {
    const {stdout} = await promisify(execFile)(process.execPath, ['--import', import.meta.resolve('tsx'),
      resolve(import.meta.dirname, '../src/main.ts'), 'deploy-code', '--script', script, ...schemaFlags,
      '--for', CONTRACT, '--name', 'Schema Test', '--symbol', 'TEST', '--public-base-url', 'https://example.test',
      '--unsigned', '--dry-run', '--json', ...extra], {env, cwd: dir, timeout: 30_000});
    const output = JSON.parse(stdout);
    assert.equal(output.sent, false);
    return output;
  };
  assert.equal((await preview()).plan.transactions.approvals, 4); // factory + chunk + two schema batches
  assert.equal((await preview('--copies', '2')).plan.transactions.approvals, 4);
  const resume = await preview('--resume', CONTRACT, '--schema', `existing:Select[${choices(535)}]:Creator`);
  assert.equal(resume.plan.transactions.approvals, 3); // no factory or already-stored schema
  assert.equal(resume.plan.resume.sentLegs, 7);
  assert.ok(methods.every((method) => !method.startsWith('eth_send')));
});

test('codeSetupTxsFromBatches: rebuilds each batch\'s own chunk/schema/dependency/on-chain-URI labeling', () => {
  const chunks = [chunkSetupLeg(0, hexOfBytes(3_563), '0xaa')];
  const config = [schemaSetupLeg('palette', '0xbb'), uriSetupLeg(['0xcc', '0xdd'])];
  const mints = [mintSetupLeg('0xee')];
  const batches = planCodeSetupBatches({chunks, config, mints}); // small ⇒ one combined batch
  assert.equal(batches.length, 1);
  const txs = codeSetupTxsFromBatches(batches, {contract: CONTRACT, chainId: CHAIN_ID, deps: ['p5@1.0.0']});
  assert.equal(txs.length, 1);
  assert.match(txs[0].summary, /store your program/i);
  assert.match(txs[0].summary, /palette/i);
  assert.match(txs[0].summary, /on-chain metadata resolution/i);
  // No dependency leg rode this batch, so the summary must not claim one.
  assert.doesNotMatch(txs[0].summary, /dependenc/i);
});
