import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {promisify} from 'node:util';
import {encodeAbiParameters, getAddress, toFunctionSelector, type Hex} from 'viem';

const run = promisify(execFile);
const main = resolve(import.meta.dirname, '../src/main.ts');
const token = '0x00000000000000000000000000000000000000aa';
const minter = '0x00000000000000000000000000000000000000bb';
const zero = '0x0000000000000000000000000000000000000000';

test('minter previews and unsigned buys each emit one machine-readable document', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'abx-minter-json-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const word = (value: bigint) => encodeAbiParameters([{type: 'uint256'}], [value]);
  const sales = encodeAbiParameters(
    [{type: 'bool'}, {type: 'address'}, {type: 'uint256'}, {type: 'uint256'}, {type: 'uint256'}],
    [true, zero, 1_000_000_000_000_000n, 10n, 0n],
  );
  const calls = new Map<string, Hex>([
    [toFunctionSelector('maxInvocations()'), word(10n)],
    [toFunctionSelector('sales(address)'), sales],
    [toFunctionSelector('owner()'), encodeAbiParameters([{type: 'address'}], [token])],
    [toFunctionSelector('minter()'), encodeAbiParameters([{type: 'address'}], [minter])],
    [toFunctionSelector('primaryPayee()'), encodeAbiParameters([{type: 'address'}], [token])],
    [toFunctionSelector('paused()'), word(0n)],
    [toFunctionSelector('totalSupply()'), word(1n)],
  ]);
  const methods: string[] = [];
  let saleLookupUnavailable = false;
  const rpc = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const {id, method, params} = JSON.parse(body);
    methods.push(method);
    const selector = method === 'eth_call' ? params[0].data.slice(0, 10) : undefined;
    const call = selector && !(saleLookupUnavailable && selector === toFunctionSelector('primaryPayee()'))
      ? calls.get(selector)
      : undefined;
    const result = method === 'eth_chainId' ? '0xaa36a7'
      : method === 'eth_getBalance' ? '0xde0b6b3a7640000'
      : method === 'eth_getCode' ? '0x01'
      : method === 'eth_estimateGas' ? '0x5208'
      : method === 'eth_gasPrice' || method === 'eth_maxPriorityFeePerGas' ? '0x1'
      : method === 'eth_getTransactionCount' ? '0x0'
      : method === 'eth_getBlockByNumber' ? {number: '0x1', baseFeePerGas: '0x1', timestamp: '0x1'}
      : call;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({jsonrpc: '2.0', id, ...(result === undefined
      ? {error: {code: 3, message: 'execution reverted'}}
      : {result})}));
  });
  await new Promise<void>((ready) => rpc.listen(0, '127.0.0.1', ready));
  try {
    const address = rpc.address();
    assert.ok(address && typeof address === 'object');
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ABX_CHAIN: 'sepolia',
      ABX_DEPLOYER_PK: '',
      ABX_NO_UPDATE_CHECK: '1',
      ABX_DATA_DIR: dir,
      ABX_RPC_URLS_SEPOLIA: `http://127.0.0.1:${address.port}`,
    };
    delete env.ABX_PUBLIC_BASE_URL;
    const cli = (action: string, flags: string[]) => run(
      process.execPath,
      ['--import', 'tsx', main, 'minter', action, token, '--minter-contract', minter, '--json', ...flags],
      {env, timeout: 30_000},
    );
    const buy = await cli('buy', ['--dry-run']);
    const plan = JSON.parse(buy.stdout);
    assert.equal(plan.dryRun, true);
    assert.equal(plan.sent, false);
    assert.equal(plan.token, token);
    assert.ok(plan.transaction && plan.simulation && plan.readiness);
    assert.match(buy.stderr, /buying 1 token/);

    const configure = await cli('configure', ['--dry-run', '--price', '0.001', '--allocation', '10']);
    const terms = JSON.parse(configure.stdout);
    assert.equal(terms.dryRun, true);
    assert.equal(terms.sent, false);
    assert.equal(typeof terms.readiness.status, 'string');
    assert.deepEqual(terms.saleReadiness, {assigned: true, primaryPayee: getAddress(token), paused: false});
    assert.match(configure.stderr, /configuring sale/);

    const unsigned = await cli('buy', ['--unsigned', '--for', token]);
    const envelope = JSON.parse(unsigned.stdout);
    assert.equal(envelope.dryRun, false);
    assert.equal(envelope.sent, false);
    assert.equal(envelope.txs.length, 1);
    assert.equal(envelope.txs[0].to.toLowerCase(), minter);

    const unsignedConfigureFlags = ['--unsigned', '--for', token, '--price', '0.001', '--allocation', '10'];
    const unsignedConfigure = await cli('configure', unsignedConfigureFlags);
    const configureEnvelope = JSON.parse(unsignedConfigure.stdout);
    assert.equal(configureEnvelope.sent, false);
    assert.equal(configureEnvelope.txs.length, 1);
    assert.equal(configureEnvelope.txs[0].to.toLowerCase(), minter);
    assert.deepEqual(configureEnvelope.saleReadiness, terms.saleReadiness);
    assert.match(unsignedConfigure.stderr, /minter is assigned/);

    saleLookupUnavailable = true;
    const unavailable = await cli('configure', unsignedConfigureFlags);
    const partialEnvelope = JSON.parse(unavailable.stdout);
    assert.equal(partialEnvelope.sent, false);
    assert.deepEqual(partialEnvelope.txs, configureEnvelope.txs);
    assert.equal(partialEnvelope.saleReadiness, undefined);
    assert.match(unavailable.stderr, /Sale readiness is unavailable/);
    assert.ok(methods.every((method) => !method.startsWith('eth_send')));
  } finally {
    rpc.close();
  }
});
