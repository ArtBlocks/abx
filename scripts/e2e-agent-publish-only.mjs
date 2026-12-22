import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

// Transactions only reach the loopback fork. Upstream Ethereum supplies existing deployments.
const server = createServer();
await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
const {port} = server.address();
await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
const rpc = `http://127.0.0.1:${port}`;
const work = mkdtempSync(join(tmpdir(), 'abx-publish-only-'));
const env = {PATH: process.env.PATH, ABX_CHAIN: 'ethereum', ABX_RPC_URLS_ETHEREUM: rpc, ABX_DATA_DIR: work,
  ABXFS_CHAIN: 'ethereum', ABXFS_RPC_URL_1: rpc};
const abxEntry = fileURLToPath(new URL('../packages/cli/src/bin.ts', import.meta.url));
const tsx = createRequire(import.meta.url).resolve('tsx/esm');

function run(executable, args, options = {}) {
  const child = spawnSync(executable, args, {cwd: work, env: {...env, ...options.env}, encoding: 'utf8', timeout: 120_000});
  if (child.status !== 0) throw new Error(`${executable} ${options.label ?? args[0]} failed. ${child.error?.code ?? child.stderr.trim()}`);
  return child.stdout;
}

const cast = (sub, ...args) => run('cast', [sub, ...args, '--rpc-url', rpc]).trim();
const calldata = (...args) => run('cast', ['calldata', ...args]).trim();
const abx = (sub, args, key) => JSON.parse(run(process.execPath, ['--import', tsx, abxEntry, 'agent', sub, ...args, '--json'],
  {label: `agent ${sub}`, env: key ? {ABX_DEPLOYER_PK: key} : {}}));
const fsCli = (args, key) => run('abxfs', args, {env: key ? {ABXFS_PRIVATE_KEY: key} : {}});
const word = (n) => BigInt(n).toString(16).padStart(64, '0');
const addressEquals = (a, b) => assert.equal(a.toLowerCase(), b.toLowerCase());
const safeFactory = '0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67';
const safeSingleton = '0x41675C099F32341bf84BFc5382aF534df5C7461a';
const multiSendCallOnly = '0x9641d764fc13c8B624c04430C7356C1C7C8102e2';
const zero = '0x' + '00'.repeat(20);
const rootKey = '0x' + Buffer.from('abxfs.cid').toString('hex').padEnd(64, '0');
const roleKey = '0x' + Buffer.from('abxfs-publish-only-v1').toString('hex').padEnd(64, '0');

let fork;
try {
  fsCli(['--version']);
  fork = spawn('anvil', ['--silent', '--host', '127.0.0.1', '--port', String(port), '--fork-url',
    process.env.ABX_DEMO_FORK_RPC ?? 'https://ethereum-rpc.publicnode.com'], {cwd: work, env, stdio: 'ignore'});
  let forkError;
  fork.once('error', (err) => { forkError = err; });
  for (let attempt = 0; ; attempt++) {
    if (forkError || fork.exitCode !== null || attempt === 60) throw new Error('Could not start the Ethereum fork.');
    try {
      const response = await fetch(rpc, {method: 'POST', headers: {'content-type': 'application/json'}, signal: AbortSignal.timeout(750),
        body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: []})});
      if ((await response.json()).result === '0x1') break;
    } catch { /* Anvil is still starting. */ }
    await delay(500);
  }
  console.log(`Local Ethereum fork at block ${cast('block-number')}`);

  const [owner, worker] = JSON.parse(run('cast', ['wallet', 'new', '--number', '2', '--json']));
  for (const {address} of [owner, worker]) cast('rpc', 'anvil_setBalance', address, '0x8ac7230489e80000');
  cast('rpc', 'anvil_impersonateAccount', owner.address);
  function send(to, data) {
    const receipt = JSON.parse(cast('send', '--json', '--unlocked', '--from', owner.address, to, data));
    assert.equal(BigInt(receipt.status), 1n);
    return receipt;
  }

  const setup = calldata('setup(address[],uint256,address,bytes,address,address,uint256,address)',
    `[${owner.address}]`, '1', zero, '0x', zero, zero, '0', zero);
  const safeCreation = calldata('createProxyWithNonce(address,bytes,uint256)', safeSingleton, setup, '0');
  const safe = cast('call', safeFactory, 'createProxyWithNonce(address,bytes,uint256)(address)', safeSingleton, setup, '0');
  send(safeFactory, safeCreation);
  const prevalidatedOwner = `0x${word(owner.address)}${word(0)}01`;
  function safeCall(to, data, operation = 0) {
    const payload = calldata('execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)',
      to, '0', data, String(operation), '0', '0', '0', zero, zero, prevalidatedOwner);
    send(safe, payload);
  }
  function runSafeBatch(batch) {
    addressEquals(batch.meta.createdFromSafeAddress, safe);
    assert.equal(batch.chainId, '1');
    const packed = batch.transactions.map(({to, value, data}) => `00${to.slice(2)}${word(value)}${word((data.length - 2) / 2)}${data.slice(2)}`).join('');
    safeCall(multiSendCallOnly, calldata('multiSend(bytes)', `0x${packed}`), 1);
  }

  const orgOutput = fsCli(['org', 'create', 'Publish Only Test', '--yes'], owner.private_key);
  const org = orgOutput.match(/org: "Publish Only Test"\s+(0x[\da-fA-F]{40})/)?.[1];
  assert.ok(org, 'ABX FS did not report an org.');
  for (let i = 1; i <= 2; i++) {
    fsCli(['org', 'mint', org, '--to', safe, '--yes'], owner.private_key);
    addressEquals(cast('call', org, 'ownerOf(uint256)(address)', String(i)), safe);
  }
  function storeRelease(markdown) {
    writeFileSync(join(work, 'release.md'), markdown);
    return JSON.parse(fsCli(['upload', './release.md', '--yes', '--json'], worker.private_key)).root;
  }
  const release = '# A release by the scoped worker\n';
  const root = storeRelease(release);
  const grantArgs = [safe, org, '1', worker.address];
  assert.throws(() => abx('grant-publish', [safe, org, '1', owner.address]), /separate from the Safe owners/);
  const grant = abx('grant-publish', grantArgs);
  const roles = grant.transactions[1].to;
  assert.equal(grant.transactions.length, 5);
  runSafeBatch(grant);
  assert.throws(() => abx('grant-publish', grantArgs), /already exists/);
  console.log(`Configured a publish-only grant on Safe ${safe} for ABX FS project #1`);

  const configure = (id, key) => calldata('configureTokenParam(uint256,bytes32,bytes32)', id, key, root);
  const conditionError = run('cast', ['sig', 'ConditionViolation(uint8,bytes32)']).trim();
  async function denied(label, {to = org, data = configure('1', rootKey), value = '0', operation = '0', from = worker.address, status} = {}) {
    const payload = calldata('execTransactionWithRole(address,uint256,bytes,uint8,bytes32,bool)', to, value, data, operation, roleKey, 'true');
    const response = await fetch(rpc, {method: 'POST', headers: {'content-type': 'application/json'}, signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{from, to: roles, data: payload}, 'latest']})});
    const {error} = await response.json();
    assert.match(error?.message ?? '', /revert/i, `${label} must be refused by the deployed contracts`);
    if (status !== undefined) {
      assert.equal(error.data.slice(0, 10), conditionError, `${label} must fail the Zodiac policy before reaching ABX FS`);
      assert.equal(BigInt('0x' + error.data.slice(10, 74)), BigInt(status), label);
    }
  }

  // Zodiac's ConditionViolation statuses distinguish policy denials from downstream call failures.
  await denied('a different project in the same Safe', {data: configure('2', rootKey), status: 7});
  await denied('a different destination', {to: safe, status: 2});
  await denied('a different PostParams key', {data: configure('1', '0x' + '07'.repeat(32)), status: 7});
  await denied('a transfer of the project', {data: calldata('transferFrom(address,address,uint256)', safe, worker.address, '1'), status: 3});
  await denied('an operator approval', {data: calldata('setApprovalForAll(address,bool)', worker.address, 'true'), status: 3});
  await denied('a delegatecall', {operation: '1', status: 1});
  await denied('a call with ETH value', {value: '1', status: 4});
  await denied('a different sender', {from: owner.address});

  const published = abx('publish-scoped', [safe, org, '1', root, '--for', worker.address, '--send', '--yes'], worker.private_key);
  assert.equal(published.version, '1');
  assert.equal(published.verified, true);
  addressEquals(JSON.parse(cast('tx', published.txHash, '--json')).from, worker.address);
  assert.equal(fsCli(['read', root]), release);
  assert.match(fsCli(['info', '--org', org, '--project-id', '1']), new RegExp(`v1 ${root} .* by ${safe}`, 'i'));

  const nextRoot = storeRelease('# A second release reserved for the owner\n');
  const latest = calldata('configureTokenParam(uint256,bytes32,bytes32)', '1', rootKey, nextRoot);
  runSafeBatch(abx('revoke-publish', grantArgs));
  assert.throws(() => abx('revoke-publish', grantArgs), /already disabled/);
  await denied('a release after revocation', {data: latest});
  safeCall(org, latest);
  assert.match(fsCli(['info', '--org', org, '--project-id', '1']), new RegExp(`v2 ${nextRoot} .* by ${safe}`, 'i'));
  safeCall(org, calldata('transferFrom(address,address,uint256)', safe, owner.address, '1'));
  addressEquals(cast('call', org, 'ownerOf(uint256)(address)', '1'), owner.address);
  addressEquals(cast('call', org, 'ownerOf(uint256)(address)', '2'), safe);
  console.log('Verified worker-signed publication, all scope denials, revocation, and the owner’s publish and transfer rights.');
} finally {
  fork?.kill();
  rmSync(work, {recursive: true, force: true});
}
