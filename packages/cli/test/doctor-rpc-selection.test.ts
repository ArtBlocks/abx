import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {clearRuntimeRpcEndpoint, configureRuntimeRpcEndpoint, redactRpcUrl, resolveRpcUrls} from '@artblocks/abx-sdk';
import {describeRpcSelection} from '../src/commands/scaffold.ts';

const CHAIN = 'base-sepolia';
const PRIMARY = 'https://primary.example/v2/secretkey1234';
const SECOND = 'https://archive.example/v2/otherkey5678';

function withEnv(vars: Record<string, string>, fn: () => void) {
  const keys = ['ABX_RPC_URLS', 'ABX_RPC_URLS_BASE_SEPOLIA'];
  const saved = keys.map((key) => process.env[key]);
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, vars);
  try {
    fn();
  } finally {
    for (const [index, key] of keys.entries()) {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    }
  }
}

function archiveProbe(url: string) {
  return {url, label: redactRpcUrl(url), verdict: 'best' as const};
}

test('labels the configured primary and a separate archive probe without printing credentials', () => {
  withEnv({ABX_RPC_URLS: `${PRIMARY},${SECOND}`}, () => {
    const out = describeRpcSelection(CHAIN, resolveRpcUrls(CHAIN)[0], archiveProbe(SECOND));
    assert.match(out, /first in order: primary\.example\/…\/…1234 \(ABX_RPC_URLS\)/);
    assert.match(out, /best archive probe: archive\.example\/…\/…5678/);
    assert.doesNotMatch(out, /secretkey|otherkey/);
  });
});

test('reports the chain-specific override and does not repeat the same endpoint', () => {
  withEnv({ABX_RPC_URLS: SECOND, ABX_RPC_URLS_BASE_SEPOLIA: PRIMARY}, () => {
    const out = describeRpcSelection(CHAIN, resolveRpcUrls(CHAIN)[0], archiveProbe(PRIMARY));
    assert.match(out, /ABX_RPC_URLS_BASE_SEPOLIA/);
    assert.doesNotMatch(out, /best archive probe/);
  });
});

test('distinguishes the primary and archive fallback even when their redacted labels match', () => {
  const alternate = 'https://primary.example/v2/different-token-1234';
  withEnv({ABX_RPC_URLS: `${PRIMARY},${alternate}`}, () => {
    assert.equal(redactRpcUrl(PRIMARY), redactRpcUrl(alternate));
    assert.match(describeRpcSelection(CHAIN, resolveRpcUrls(CHAIN)[0], archiveProbe(alternate)), /best archive probe/);
  });
});

test('distinguishes advertised creator RPC from public defaults', () => {
  withEnv({}, () => {
    assert.match(describeRpcSelection(CHAIN, resolveRpcUrls(CHAIN)[0]), /public defaults/);
    configureRuntimeRpcEndpoint(CHAIN, {url: PRIMARY, headers: {authorization: 'Bearer fixture'}});
    try {
      const out = describeRpcSelection(CHAIN, resolveRpcUrls(CHAIN)[0]);
      assert.match(out, /advertised creator RPC/);
      assert.doesNotMatch(out, /Bearer|fixture|secretkey/);
    } finally {
      clearRuntimeRpcEndpoint(CHAIN);
    }
  });
});


test('doctor CLI reports the first configured RPC and a stronger archive probe', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'abx-doctor-rpc-'));
  t.after(() => rm(dataDir, {recursive: true, force: true}));
  const primaryToken = 'fixture-primary-secret-1234';
  const archiveToken = 'fixture-archive-secret-5678';
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const {id, method, params} = JSON.parse(body);
    const ok = (result: unknown) => ({jsonrpc: '2.0', id, result});
    const error = (message: string) => ({jsonrpc: '2.0', id, error: {code: -32000, message}});
    let response: ReturnType<typeof ok> | ReturnType<typeof error> = error('RPC method unavailable in the doctor fixture');
    if (method === 'eth_blockNumber') response = ok('0x100000');
    if (method === 'eth_chainId') response = ok('0x14a34');
    if (method === 'eth_getBlockByNumber') response = ok({number: params[0], transactions: [], timestamp: '0x1'});
    if (method === 'eth_getCode') response = ok('0x');
    if (method === 'eth_getLogs') {
      const {fromBlock, toBlock} = params[0];
      response = req.url === `/${primaryToken}` && fromBlock !== toBlock
        ? error('block range is too large')
        : ok([]);
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(response));
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const root = `http://127.0.0.1:${address.port}`;
  const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));
  const {stdout, stderr} = await promisify(execFile)(process.execPath, ['--import', 'tsx', main, 'doctor'], {
    env: {
      ...process.env,
      ABX_CHAIN: CHAIN,
      ABX_DATA_DIR: dataDir,
      ABX_NO_UPDATE_CHECK: '1',
      ABX_DEPLOYER_PK: '',
      ABX_SERVICES_API_KEY: '',
      ABX_RPC_URLS_BASE_SEPOLIA: `${root}/${primaryToken},${root}/${archiveToken}`,
    },
    timeout: 30_000,
  });
  const output = stdout + stderr;
  assert.match(output, /first in order: 127\.0\.0\.1:\d+\/…\/…1234 \(ABX_RPC_URLS_BASE_SEPOLIA\)/);
  assert.match(output, /best archive probe: 127\.0\.0\.1:\d+\/…\/…5678/);
  assert.doesNotMatch(output, /fixture-(primary|archive)-secret/);
});
