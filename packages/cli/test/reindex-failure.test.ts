// A confirmed owner write must not fail because the LOCAL re-index afterwards could not finish.
//
// The transaction is already on chain when `reindexIfKnown` runs, so an RPC error or the getLogs
// scan cap (GetLogsScanTooLargeError) used to escape the command: exit non-zero, and under --json
// nothing on stdout. These tests drive the real CLI (`abx pause`, `abx mint`) against a mock chain
// that confirms the transaction, with the indexer's `reindex` forced to throw. Both the mock chain
// and the failure live in test/fixtures/fail-reindex.mjs, a preload that intercepts `fetch`.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {privateKeyToAccount} from 'viem/accounts';
import {keccak256, toBytes, type Hex} from 'viem';
import {GetLogsScanTooLargeError} from '@artblocks/abx-sdk';
import {SqliteStore} from '@artblocks/abx-indexer';
import {reindexFailureWarning} from '../src/ownerops.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MAIN = resolve(HERE, '../src/main.ts');
const PRELOAD = resolve(HERE, 'fixtures/fail-reindex.mjs');
const PK = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as Hex; // well-known test key
const SIGNER = privateKeyToAccount(PK).address;
const CONTRACT = '0x1111111111111111111111111111111111111111';
const SECRET = 'SUPERSECRETKEY1234567890';
const RPC_URL = `https://rpc.example.test/v2/${SECRET}`;
const TX_HASH = keccak256(toBytes('reindex-failure-test'));

async function runCli(args: string[], failure: 'scan' | 'rpc'): Promise<{code: number; stdout: string; stderr: string}> {
  const dir = await mkdtemp(join(tmpdir(), 'abx-reindex-failure-'));
  try {
    // The project is registered on this node, so the post-write path tries to re-index it.
    new SqliteStore(dir).register({address: CONTRACT, chainKey: 'base-sepolia', fromBlock: '0', factory: null, registeredAt: 1});
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ABX_CHAIN: 'base-sepolia', ABX_DEPLOYER_PK: PK, ABX_NO_UPDATE_CHECK: '1', ABX_DATA_DIR: dir,
      ABX_RPC_URLS_BASE_SEPOLIA: RPC_URL, ABX_TEST_RPC_URL: RPC_URL, ABX_TEST_REINDEX_FAIL: failure,
      ABX_TEST_SIGNER: SIGNER, ABX_TEST_CONTRACT: CONTRACT, ABX_TEST_TX_HASH: TX_HASH,
    };
    delete env.ABX_RPC_URLS;
    return await new Promise((res) => {
      execFile(process.execPath, ['--import', 'tsx', '--import', PRELOAD, MAIN, ...args], {env, timeout: 90_000}, (err, stdout, stderr) => {
        const code = err && typeof (err as {code?: number}).code === 'number' ? (err as {code: number}).code : err ? 1 : 0;
        res({code, stdout, stderr});
      });
    });
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}

test('pause --json: a scan-cap re-index failure warns on stderr and keeps exit 0', async () => {
  const r = await runCli(['pause', CONTRACT, '--json'], 'scan');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /transaction confirmed/);
  assert.match(r.stderr, /5000000 blocks at about 10 blocks per eth_getLogs/);
  assert.match(r.stderr, new RegExp(`abx index ${CONTRACT}`));
  assert.match(r.stderr, /--yes/);
  assert.match(r.stderr, /ABX_RPC_URLS_BASE_SEPOLIA/);
  assert.match(r.stderr, /abx doctor/);
  assert.ok(!r.stderr.includes(SECRET) && !r.stdout.includes(SECRET), 'no raw RPC URL or key');
});

test('pause: a generic RPC re-index failure warns, exits 0, and redacts the RPC URL', async () => {
  const r = await runCli(['pause', CONTRACT], 'rpc');
  assert.equal(r.code, 0, r.stderr);
  const all = `${r.stdout}\n${r.stderr}`;
  assert.match(all, /transaction confirmed/);
  assert.match(all, /socket hang up/);
  assert.match(all, new RegExp(`abx index ${CONTRACT}`));
  assert.match(all, /ABX_RPC_URLS_BASE_SEPOLIA/);
  assert.ok(!all.includes(SECRET), 'the RPC key must not appear');
});

test('mint --json still reports the minted token id when the re-index fails', async () => {
  const r = await runCli(['mint', CONTRACT, '--json'], 'rpc');
  assert.equal(r.code, 0, r.stderr);
  const payload = JSON.parse(r.stdout) as {sent: boolean; txHash: string; tokenIds: string[]};
  assert.equal(payload.sent, true);
  assert.equal(payload.txHash, TX_HASH);
  assert.deepEqual(payload.tokenIds, ['7']);
  assert.match(r.stderr, /transaction confirmed/);
  assert.ok(!r.stderr.includes(SECRET));
});

test('reindexFailureWarning names the block span and window from a GetLogsScanTooLargeError', () => {
  const text = reindexFailureWarning(CONTRACT, new GetLogsScanTooLargeError(1234n, 10n, 9999, 3000));
  assert.match(text, /1234 blocks/);
  assert.match(text, /10 blocks per eth_getLogs/);
  assert.match(text, /abx index/);
});
