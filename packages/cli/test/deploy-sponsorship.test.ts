import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url));
const wallet = '0x1111111111111111111111111111111111111111';
const run = promisify(execFile);

test('deploy-contract preview reads the account once and distinguishes an unavailable budget from zero', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'abx-deploy-budget-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const initcode = join(dir, 'initcode.hex');
  writeFileSync(initcode, '0x60006000f3\n');
  const checkedAt = new Date().toISOString();
  const capabilities = {wallet: true, sponsorship: true, sponsoredChains: [8453, 42161], selfPayment: true, walletChains: [8453]};
  const budget = {checkedAt, balances: [{chainIds: [8453, 42161], remainingMicros: 1_250_001}]};
  let accountBudget: unknown = budget;
  let sponsoredChains = capabilities.sponsoredChains;
  const preload = join(dir, 'fetch.mjs');
  const log = join(dir, 'account-requests.jsonl');
  writeFileSync(preload, `
    import {appendFileSync} from 'node:fs';
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.url === 'https://rpc.example/') {
        const {id, method} = await request.json();
        return Response.json({jsonrpc: '2.0', id, result: method === 'eth_chainId' ? '0x2105' : '0x'});
      }
      if (request.url !== 'https://creator.example/v1/account' || request.method !== 'GET') {
        throw new Error('Unexpected fetch: ' + request.method + ' ' + request.url);
      }
      appendFileSync(process.env.ABX_TEST_REQUEST_LOG, JSON.stringify({
        method: request.method, authorization: request.headers.get('authorization'),
      }) + '\\n');
      return Response.json(JSON.parse(process.env.ABX_TEST_ACCOUNT));
    };
  `);
  const accountRequests = () => existsSync(log)
    ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    : [];
  const preview = (...args: string[]) => run(process.execPath, [
    '--import', import.meta.resolve('tsx'), '--import', preload, bin,
    'deploy-contract', '--initcode', initcode, '--dry-run', ...args,
  ], {
    cwd: dir,
    timeout: 20_000,
    env: {
      ...process.env, ABX_CHAIN: 'base', ABX_NO_UPDATE_CHECK: '1', ABX_SERVICES_API_KEY: 'fixture-key',
      ABX_CREATORS_API_URL: 'https://creator.example', ABX_RPC_URLS_BASE: 'https://rpc.example/',
      ABX_TEST_REQUEST_LOG: log,
      ABX_TEST_ACCOUNT: JSON.stringify({
        accountId: 'acct_test',
        wallet: {address: wallet, provider: 'privy', providerAppId: 'app_test'},
        capabilities: {...capabilities, sponsoredChains},
        sponsorshipBudget: accountBudget,
      }),
    },
  });

  const {stdout} = await preview('--embedded');
  assert.ok(stdout.includes(`$1.250001 USD (checked at ${checkedAt})`), stdout);
  assert.match(stdout, /rechecked on submit if sponsorship is used/);
  assert.match(stdout, /simulation\s+unknown/);
  assert.deepEqual(accountRequests(), [{method: 'GET', authorization: 'Bearer fixture-key'}]);

  const json = await preview('--sponsor', '--json');
  assert.match(json.stdout, /"remainingMicros": 1250001/);
  assert.ok(json.stdout.includes(checkedAt));
  assert.match(json.stdout, /"paymentPolicy": "prefer-self-payment"/);

  accountBudget = {...budget, balances: [{chainIds: [8453], remainingMicros: 0}]};
  assert.match((await preview('--sponsor')).stdout, /\$0\.00 USD/);
  for (const unavailable of [
    undefined,
    {...budget, balances: [{chainIds: [42161], remainingMicros: 1_000_000}]},
    {...budget, checkedAt: 'malformed'},
    {...budget, checkedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()},
  ]) {
    accountBudget = unavailable;
    assert.match((await preview('--sponsor')).stdout, /Remaining sponsorship budget: unknown/);
  }
  accountBudget = budget;
  sponsoredChains = [42161];
  assert.doesNotMatch((await preview('--embedded')).stdout, /Remaining sponsorship budget/);

  const reads = accountRequests().length;
  assert.doesNotMatch((await preview('--sign')).stdout, /Remaining sponsorship budget/);
  assert.equal(accountRequests().length, reads);
});
