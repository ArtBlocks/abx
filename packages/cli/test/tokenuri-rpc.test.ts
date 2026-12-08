import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url));
const mock = fileURLToPath(new URL('./fixtures/tokenuri-rpc.mjs', import.meta.url));
const address = '0x0000000000000000000000000000000000001234';
const revert = {code: 3, message: 'execution reverted: gas cap exceeded (private-provider-details)'};

function run(edition: boolean, response: string | {code: number; message: string}, code: string | null = '0x6000') {
  const result = spawnSync(process.execPath, [
    '--import', 'tsx', '--import', mock, bin, 'tokenuri', address, '--token', '7', '--json',
  ], {
    encoding: 'utf8',
    timeout: 15_000,
    env: {
      ...process.env,
      ABX_CHAIN: 'base-sepolia',
      ABX_RPC_URLS_BASE_SEPOLIA: 'http://rpc.mock.invalid/path-secret?key=query-secret',
      ABX_NO_UPDATE_CHECK: '1',
      ABX_TEST_TOKENURI: JSON.stringify({edition, response, code}),
    },
  });
  assert.ifError(result.error);
  assert.doesNotMatch(result.stderr, /rpc\.mock\.invalid|path-secret|query-secret|private-provider-details|RPC Request failed/i);
  return result;
}

for (const edition of [false, true]) {
  const method = edition ? 'uri' : 'tokenURI';

  test(`tokenuri diagnoses an explicit RPC gas refusal from ${method}`, () => {
    const message = edition ? 'gas limit exceeds the configured gas cap' : 'gas required exceeds allowance (50000000)';
    const result = run(edition, {code: -32000, message: message + ' private-provider-details'}, '0x');
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.includes(`${method}(7)`));
    assert.match(result.stderr, /refused by the RPC.*gas allowance or cap.*ABX_RPC_URLS_BASE_SEPOLIA/);
    assert.doesNotMatch(result.stderr, /no contract|wallet|signer|deploy/i);
  });

  test(`tokenuri leaves an ambiguous ${method} revert open`, () => {
    const result = run(edition, revert);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.includes(`${method}(7)`));
    assert.match(result.stderr, /may lack.*may be unminted/);
    assert.doesNotMatch(result.stderr, /gas cap|gas allowance|no contract/i);
  });

  test(`tokenuri preserves successful ${method} stdout and exit status`, () => {
    const document = {name: 'Metadata'};
    const uri = 'ipfs://example/metadata.json';
    const response = edition ? uri : `data:application/json;base64,${Buffer.from(JSON.stringify(document)).toString('base64')}`;
    const result = run(edition, response);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, (edition ? uri : JSON.stringify(document, null, 2)) + '\n');
    assert.equal(result.stderr, '');
  });
}

test('tokenuri keeps an explicit execution revert with a gas-cap message inconclusive', () => {
  const result = run(false, {code: 3, message: 'gas cap exceeded'});
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /may lack.*may be unminted/);
  assert.doesNotMatch(result.stderr, /refused by the RPC/);
});

test('tokenuri distinguishes an unavailable bytecode check from empty bytecode', () => {
  const unavailable = run(false, revert, null);
  assert.equal(unavailable.status, 1);
  assert.equal(unavailable.stdout, '');
  assert.match(unavailable.stderr, /bytecode check .* was unavailable/);
  assert.doesNotMatch(unavailable.stderr, /no contract/i);

  const empty = run(false, revert, '0x');
  assert.equal(empty.status, 1);
  assert.equal(empty.stdout, '');
  assert.match(empty.stderr, /no contract at .* according to the RPC bytecode check/);
});
