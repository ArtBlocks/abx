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
import {test, type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {promisify} from 'node:util';
import {decodeFunctionData, encodeAbiParameters, encodeFunctionData, encodeFunctionResult, formatUnits, toFunctionSelector, toHex, zeroAddress, type Hex} from 'viem';
import {
  DEFAULT_TX_GAS_BUDGET,
  MEASURED_ESTIMATE_GAS_ALLOWANCE,
  TEMPO_ESTIMATE_GAS_ALLOWANCE,
  TEMPO_TX_GAS_BUDGET,
  dependencySetupCalls,
  editionCodeAbi,
  encodeTag,
  estimateChunkGasForBytes,
  estimateGasAllowanceForChain,
  parseDependencyRef,
  rpcEnvVar,
  seriesCodeAbi,
  seriesCodeFactoryAbi,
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
const TEMPO_ID = 42_431;
const choices = (n: number) => Array.from({length: n}, (_, i) => `choice${i}`).join('|');
const onchainDeps = (n: number) => Array.from({length: n}, (_, i) => toHex(i + 1, {size: 20}));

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
  const leg = chunkSetupLeg(0, hexOfBytes(22_000), '0xaa', TEMPO_ID);
  assert.ok(leg.gas > MEASURED_ESTIMATE_GAS_ALLOWANCE, 'sanity: default ceiling would refuse this Tempo-priced chunk');
  assert.ok(leg.gas <= TEMPO_ESTIMATE_GAS_ALLOWANCE, 'sanity: Tempo allowance must accept one 22KB chunk');
  assert.doesNotThrow(() => planCodeSetupBatches({chunks: [leg], config: [], mints: []}, {chainId: TEMPO_ID}));
  // Two 22KB chunks exceed Tempo's 24M packing budget and must split.
  const two = [0, 1].map((i) => chunkSetupLeg(i, hexOfBytes(22_000), toHex(new Uint8Array([i])), TEMPO_ID));
  const total = two.reduce((g, l) => g + l.gas, 0);
  assert.ok(total > TEMPO_TX_GAS_BUDGET);
  const batches = planCodeSetupBatches({chunks: two, config: [], mints: []}, {chainId: TEMPO_ID});
  assert.ok(batches.length > 1);
});

test('Tempo schema gas covers measured short options and accounts for long UTF-8 options', () => {
  const leg = (options: string) => schemaSetupLeg('mood', schemaCall(`mood:Select[${options}]:Creator`), TEMPO_ID);
  const short = leg('a'.repeat(31));
  const oneWord = leg('é'.repeat(16)); // 32 bytes, not 16
  const twoWords = leg('é'.repeat(17)); // 34 bytes
  assert.ok(oneWord.gas >= short.gas + 250_000);
  assert.ok(twoWords.gas >= oneWord.gas + 250_000);

  const plan = (config: SetupLeg[]) =>
    planCodeSetupBatches({chunks: [], config, mints: []}, {chainId: TEMPO_ID});
  const first = leg(choices(60));
  const second = schemaSetupLeg('palette', schemaCall(`palette:Select[${choices(60)}]:Creator`), TEMPO_ID);
  assert.ok(first.gas + 21_000 >= 17_481_705, 'covers the Moderato single-schema multicall estimate');
  assert.deepEqual(plan([first, second]), [[first], [second]]);
  const nearCeiling = leg(choices(100));
  assert.ok(nearCeiling.gas + 21_000 >= 28_512_389, 'covers the measured gas even near the ceiling');
  assert.deepEqual(plan([nearCeiling]), [[nearCeiling]], 'an indivisible leg can use headroom above the packing budget');
  assert.throws(() => plan([leg(choices(110))]), /param schema 'mood'.*exceeds.*eth_estimateGas ceiling/);
});

test('Tempo prices dependency writes alongside schemas and preserves dependency order across batches', () => {
  const deps = onchainDeps(32);
  const calls = dependencySetupCalls(deps.map(parseDependencyRef), CONTRACT);
  const schema = schemaSetupLeg('mood', schemaCall(`mood:Select[${choices(60)}]:Creator`), TEMPO_ID);
  const config = [schema, ...depsSetupLegs(calls, TEMPO_ID)];
  // The actual 60 option slots + 32 two-slot dependency records already exceed 30M,
  // before the registry pointer, array lengths, schema head, calldata, or execution.
  assert.ok((60 + 32 * 2) * 250_000 > TEMPO_ESTIMATE_GAS_ALLOWANCE);
  const batches = planCodeSetupBatches({chunks: [], config, mints: []}, {chainId: TEMPO_ID});
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.flatMap((batch) => batch.flatMap(({calls}) => calls)), [...schema.calls, ...calls]);
  for (const batch of batches) {
    assert.ok(21_000 + batch.reduce((gas, leg) => gas + leg.gas, 0) <= TEMPO_TX_GAS_BUDGET);
  }
  const txs = codeSetupTxsFromBatches(batches, {contract: CONTRACT, chainId: TEMPO_ID, deps});
  assert.deepEqual(txs.flatMap((tx) => tx.fields!.dependencies.split(',')), deps);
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

async function mockSetupCli(t: TestContext, chain: string, chainId: number, opts: {
  editionResume?: boolean; rendererOnly?: boolean; alreadyMinted?: number; failGasPrice?: boolean;
} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'abx-schema-gas-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const script = join(dir, 'sketch.js');
  await writeFile(script, 'document.body.textContent = "ABX schema gas fixture";');
  const existingKey = encodeTag('existing');
  const zeroWord = toHex(0n, {size: 32});
  const addressWord = encodeAbiParameters([{type: 'address'}], [CONTRACT]);
  const methods: string[] = [];
  const requestBodies: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requestBodies.push(body);
    const {id, method, params} = JSON.parse(body);
    methods.push(method);
    let result: Hex | undefined;
    if (method === 'eth_chainId') result = toHex(chainId);
    if (method === 'eth_getCode') result = '0x01';
    if (method === 'eth_gasPrice' && !opts.failGasPrice) result = '0x2';
    if (method === 'eth_estimateGas') result = toHex(300_000);
    if (method === 'eth_getBalance') result = toHex(10n ** 18n);
    if (method === 'eth_call') {
      const data: Hex = params[0].data ?? params[0].input;
      const selector = data.slice(0, 10);
      if (selector === toFunctionSelector('predictDeterministicAddress(bytes32)')) result = addressWord;
      if (selector === toFunctionSelector('owner()')) result = addressWord;
      if (selector === toFunctionSelector('supportsInterface(bytes4)')) result = toHex(opts.editionResume ? 1 : 0, {size: 32});
      if (selector === toFunctionSelector('scriptChunkCount()')) result = zeroWord;
      if (selector === toFunctionSelector('specVersion()')) result = toHex(13, {size: 32});
      if (selector === toFunctionSelector('seedSource()')) result = addressWord;
      if (selector === toFunctionSelector('totalSupply()')) result = toHex(opts.alreadyMinted ?? 0, {size: 32});
      if (selector === toFunctionSelector('totalSupply(uint256)')) {
        result = toHex(BigInt(`0x${data.slice(10)}`) < BigInt(opts.alreadyMinted ?? 0) ? 2 : 0, {size: 32});
      }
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
    ABX_CHAIN: chain, ABX_DEPLOYER_PK: '', ABX_NO_UPDATE_CHECK: '1', ABX_DATA_DIR: dir,
    [rpcEnvVar(chain)]: `http://127.0.0.1:${endpoint.port}`,
  };
  const content = opts.rendererOnly ? ['--image-renderer', CONTRACT, '--onchain-uri'] : ['--script', script];
  const run = (...extra: string[]) => promisify(execFile)(process.execPath, ['--import', import.meta.resolve('tsx'),
    resolve(import.meta.dirname, '../src/main.ts'), 'deploy-code', ...content,
    '--for', CONTRACT, '--name', 'Schema Test', '--symbol', 'TEST', '--public-base-url', 'https://example.test',
    '--unsigned', '--json', ...extra], {env, cwd: dir, timeout: 30_000});
  const preview = async (...extra: string[]) => {
    const {stdout} = await run('--dry-run', ...extra);
    const output = JSON.parse(stdout);
    assert.equal(output.sent, false);
    return output;
  };
  return {methods, requestBodies, preview, run};
}

test('Sepolia previews split schema-heavy 721 and edition deploys, and resume prices only missing schemas', async (t) => {
  const {methods, preview} = await mockSetupCli(t, 'sepolia', CHAIN_ID);
  const schemaFlags = Array.from({length: 6}, (_, i) => ['--schema', `variant${i}:Select[${choices(100)}]:Creator`]).flat();
  assert.equal((await preview(...schemaFlags)).plan.transactions.approvals, 4); // factory + chunk + two schema batches
  const edition = await preview(...schemaFlags, '--copies', '2');
  assert.equal(edition.plan.transactions.approvals, 4);
  assert.equal(edition.plan.estimate.quote.reason, 'unsupported-estimate');
  const resume = await preview(...schemaFlags, '--resume', CONTRACT, '--schema', `existing:Select[${choices(535)}]:Creator`);
  assert.equal(resume.plan.transactions.approvals, 3); // no factory or already-stored schema
  assert.equal(resume.plan.resume.sentLegs, 7);
  assert.match(resume.plan.estimate.quote.message, /remaining setup transactions/);
  assert.ok(methods.every((method) => !method.startsWith('eth_send')));
});

test('Tempo code previews split 60 + 60 options and quote USD without sending artwork to RPCs', async (t) => {
  const {methods, requestBodies, preview} = await mockSetupCli(t, 'tempo-moderato', TEMPO_ID);
  const schemaFlags = ['--schema', `mood:Select[${choices(60)}]:Creator`, '--schema', `palette:Select[${choices(60)}]:Creator`];
  const artwork = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><title>Unpublished test artwork</title></svg>').toString('base64');
  for (const [family, extra] of [['code', []], ['code-edition', ['--copies', '3']]] as const) {
    const {plan} = await preview(...schemaFlags, '--banner-image', artwork, ...extra);
    assert.equal(plan.family, family);
    assert.equal(plan.transactions.approvals, 4); // factory + chunk + one batch per schema
    const {gasApprox, ethApprox, usdApprox} = plan.estimate;
    assert.ok(BigInt(gasApprox) > 2n * 17_481_705n, 'quote includes both setup batches');
    assert.equal(ethApprox, null);
    assert.equal(usdApprox, formatUnits(BigInt(gasApprox) * 2n, 18));
  }
  assert.equal(methods.filter((method) => method === 'eth_gasPrice').length, 2);
  assert.ok(!methods.includes('eth_estimateGas'), 'Tempo code previews price gas locally');
  for (const body of requestBodies) {
    assert.ok(!body.includes(artwork) && !body.toLowerCase().includes(toHex(artwork).slice(2)));
  }
  assert.ok(methods.every((method) => !method.startsWith('eth_send')));
});

test('Tempo reports an unavailable fee when the gas price lookup fails', async (t) => {
  const {run, methods} = await mockSetupCli(t, 'tempo-moderato', TEMPO_ID, {failGasPrice: true});
  const {stdout, stderr} = await run('--dry-run');
  const {sent, plan} = JSON.parse(stdout);
  assert.equal(sent, false);
  assert.equal(plan.estimate.usdApprox, null);
  assert.ok(plan.estimate.gasApprox);
  assert.equal(plan.estimate.quote.reason, 'rpc-failure');
  assert.match(stderr, /Fee estimate unavailable.*RPC/);
  assert.ok(methods.every((method) => !method.startsWith('eth_send')));
});

test('Tempo CLI previews split mixed schema and dependency setup for both token standards', async (t) => {
  const {methods, preview} = await mockSetupCli(t, 'tempo-moderato', TEMPO_ID);
  const mixed = ['--schema', `mood:Select[${choices(60)}]:Creator`, '--dep', onchainDeps(32).join(',')];
  assert.equal((await preview(...mixed)).plan.transactions.approvals, 4); // factory + chunk + two config batches
  assert.equal((await preview(...mixed, '--copies', '3')).plan.transactions.approvals, 4);
  assert.ok(methods.every((method) => !method.startsWith('eth_send')));
});

test('Tempo refuses an indivisible oversized schema before deploy preparation and only prices missing schemas on resume', async (t) => {
  const {methods, preview, run} = await mockSetupCli(t, 'tempo-moderato', TEMPO_ID);
  const oversized = `existing:Select[${choices(110)}]:Creator`;
  const refusal = /param schema 'existing'.*exceeds.*eth_estimateGas ceiling.*fewer\/shorter Select options/;
  for (const copies of [[], ['--copies', '3']]) {
    for (const mode of [[], ['--dry-run']]) {
      await assert.rejects(run('--bootstrap-factory', '--schema', oversized, ...copies, ...mode), refusal);
    }
  }
  assert.ok(methods.every((method) => method === 'eth_chainId'), 'refusal precedes any factory or renderer access');

  const resume = await preview('--resume', CONTRACT, '--schema', oversized);
  assert.equal(resume.plan.transactions.approvals, 1); // just the missing script chunk
  assert.equal(resume.plan.resume.sentLegs, 1);
  assert.ok(methods.every((method) => !method.startsWith('eth_send')));
});

for (const edition of [false, true]) {
  test(`Tempo ${edition ? 'ERC-1155' : 'ERC-721'} previews and resumes gas-bounded reserve mints`, async (t) => {
    const {methods, preview, run} = await mockSetupCli(t, 'tempo-moderato', TEMPO_ID, {editionResume: edition, alreadyMinted: 5});
    const counts = ['--max', '100', '--mint-count', '40', ...(edition ? ['--mint-amount', '2'] : [])];
    const freshFlags = edition ? ['--copies', '3', ...counts] : counts;
    const {plan} = await preview(...freshFlags);
    const {stdout} = await run('--yes', ...freshFlags);
    const {txs, sent} = JSON.parse(stdout);
    assert.equal(sent, false);
    assert.equal(plan.transactions.approvals, txs.length);
    const abi = edition ? editionCodeAbi : seriesCodeAbi;
    const batchCalls = (data: Hex) => {
      const {functionName, args} = decodeFunctionData({abi, data});
      assert.equal(functionName, 'multicall');
      return args![0] as readonly Hex[];
    };
    assert.equal(decodeFunctionData({abi, data: batchCalls(txs[1].data)[0]}).functionName, 'setScriptChunk');
    const mintBatches = txs.slice(2).map((tx: {data: Hex}) => batchCalls(tx.data));
    assert.deepEqual(mintBatches.map((batch: readonly Hex[]) => batch.length), edition ? [19, 19, 2] : [26, 14]);
    mintBatches.flat().forEach((data: Hex, i: number) => {
      assert.deepEqual(decodeFunctionData({abi, data}), {functionName: 'mint', args: edition ? [CONTRACT, BigInt(i), 2n] : [CONTRACT]});
    });

    // Five ids already minted. The contradictory --no-seed is a creation-time flag; resume
    // must read the deployed (seeded) configuration and use it to size the remaining 35 mints.
    const resumed = await preview(...counts, '--resume', CONTRACT, '--no-seed');
    assert.equal(resumed.plan.transactions.approvals, 3); // chunk + two mint batches
    assert.deepEqual(resumed.plan.transactions.legs, ['chunks', 'mints']);
    assert.equal(resumed.plan.resume.sentLegs, 36);
    assert.ok(methods.every((method) => !method.startsWith('eth_send')));
  });
}

test('Tempo renderer-only keeps small mints in init but batches a large reserve after factory deployment', async (t) => {
  const {methods, preview, run} = await mockSetupCli(t, 'tempo-moderato', TEMPO_ID, {rendererOnly: true});
  for (const [count, batchCount] of [['1', 1], ['40', 3]] as const) {
    const flags = ['--max', '100', '--mint-count', count];
    assert.equal((await preview(...flags)).plan.transactions.approvals, batchCount);
    const {stdout} = await run('--yes', ...flags);
    const {txs} = JSON.parse(stdout);
    assert.equal(txs.length, batchCount);
    const deploy = decodeFunctionData({abi: seriesCodeFactoryAbi, data: txs[0].data});
    assert.equal(deploy.functionName, 'deployDeterministic');
    assert.ok(deploy.args[0].tokenURIRenderer !== zeroAddress, 'the renderer still rides factory init');
    assert.equal(deploy.args[0].mintCount, count === '1' ? 1n : 0n);
    if (count === '40') {
      assert.deepEqual(txs.slice(1).map((tx: {data: Hex}) => {
        const batch = decodeFunctionData({abi: seriesCodeAbi, data: tx.data});
        assert.equal(batch.functionName, 'multicall');
        return (batch.args![0] as readonly Hex[]).length;
      }), [26, 14]);
    }
  }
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
