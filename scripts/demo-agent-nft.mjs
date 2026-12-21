import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

// Reuse the deployed contracts and an existing token. The upstream RPC supplies fork state only.
const collection = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D';
const tokenId = '0';
const abxEntry = fileURLToPath(new URL('../packages/cli/src/bin.ts', import.meta.url));
const tsxLoader = createRequire(import.meta.url).resolve('tsx/esm');
const forkRpc = process.env.ABX_DEMO_FORK_RPC ?? 'https://ethereum-rpc.publicnode.com';

async function localPort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const {port} = server.address();
  await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  return port;
}

const port = await localPort();
const rpc = 'http://127.0.0.1:' + port;
const work = mkdtempSync(join(tmpdir(), 'abx-agent-nft-demo-'));
const env = {
  PATH: process.env.PATH,
  ABX_CHAIN: 'ethereum',
  ABX_RPC_URLS_ETHEREUM: rpc,
  ABX_DATA_DIR: work,
  ABXFS_CHAIN: 'ethereum',
  ABXFS_RPC_URL_1: rpc,
};

function run(label, executable, args, overrides = {}) {
  const result = spawnSync(executable, args, {
    env: {...env, ...overrides}, cwd: work, encoding: 'utf8', timeout: 120_000,
  });
  if (result.status !== 0) {
    throw new Error(label + ' failed. ' + (result.error?.code ?? result.stderr.trim()));
  }
  return result.stdout;
}

const abx = (sub, args, overrides) => run('abx agent ' + sub, process.execPath,
  ['--import', tsxLoader, abxEntry, 'agent', sub, ...args], overrides);
const agentJson = (sub, args, overrides) => JSON.parse(abx(sub, [...args, '--json'], overrides));
const fsCli = (label, args, key) => run('abxfs ' + label, 'abxfs', args, key ? {ABXFS_PRIVATE_KEY: key} : {});
const cast = (sub, ...args) => run('cast ' + sub, 'cast', [sub, ...args, '--rpc-url', rpc]).trim();
const sameAddress = (actual, expected) => assert.equal(actual.toLowerCase(), expected.toLowerCase());

function sendAsHolder(plan, holder) {
  const [tx] = plan.txs;
  assert.equal(plan.txs.length, 1);
  assert.equal(tx.chainId, 1);
  assert.equal(BigInt(tx.value), 0n);
  sameAddress(tx.expectedSigner, holder);
  const receipt = JSON.parse(cast('send', '--unlocked', '--from', holder, '--json', tx.to, tx.data));
  assert.equal(BigInt(receipt.status), 1n);
  return receipt.transactionHash;
}

let fork;
try {
  run('ABX version', process.execPath, ['--import', tsxLoader, abxEntry, 'version']);
  fsCli('version', ['--version']);
  fork = spawn('anvil', ['--silent', '--host', '127.0.0.1', '--port', String(port), '--fork-url', forkRpc], {
    cwd: work, env, stdio: 'ignore',
  });
  let forkError;
  fork.once('error', (error) => { forkError = error; });
  for (let i = 0; i < 60; i++) {
    if (forkError || fork.exitCode !== null) throw new Error('Anvil could not start the Ethereum fork.');
    try {
      const response = await fetch(rpc, {
        method: 'POST', headers: {'content-type': 'application/json'}, signal: AbortSignal.timeout(750),
        body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: []}),
      });
      const {result} = await response.json();
      if (result === '0x1') break;
    } catch { /* The local listener may still be starting. */ }
    if (i === 59) throw new Error('The local Ethereum fork did not become ready.');
    await delay(500);
  }
  const forkBlock = cast('block-number');
  console.log('Local Ethereum fork at block ' + forkBlock + ' · Bored Ape #0');

  const [admin, worker] = JSON.parse(run('Create disposable demo signers', 'cast', ['wallet', 'new', '--number', '2', '--json']));
  const nft = [collection, tokenId];
  const {owner: holder} = agentJson('target', nft);
  for (const address of [holder, admin.address, worker.address]) {
    cast('rpc', 'anvil_setBalance', address, '0x8ac7230489e80000');
  }
  cast('rpc', 'anvil_impersonateAccount', holder);

  const accountTx = sendAsHolder(agentJson('account', [...nft, '--create', '--unsigned']), holder);
  const {account, deployed} = agentJson('account', nft);
  assert.equal(deployed, true);
  console.log('Publishing account ' + account);

  const created = fsCli('org create', ['org', 'create', 'Agent Journal Demo', '--yes'], admin.private_key);
  const org = created.match(/org: "Agent Journal Demo"\s+(0x[\da-fA-F]{40})/)?.[1];
  assert.ok(org, 'ABX FS did not report the new org address.');
  const minted = fsCli('org mint', ['org', 'mint', org, '--to', account, '--yes'], admin.private_key);
  const projectId = minted.match(/project #(\d+) in org .* minted to /)?.[1];
  assert.ok(projectId, 'ABX FS did not report the project ID.');
  sameAddress(cast('call', org, 'ownerOf(uint256)(address)', projectId), account);
  const projectArgs = ['--org', org, '--project-id', projectId];
  const info = () => fsCli('info', ['info', ...projectArgs]);
  const projectUrl = info().match(/^\s*page:\s+(https:\/\/\S+)/m)?.[1];
  assert.ok(projectUrl, 'ABX FS did not report a project URL.');

  const profile = abx('profile', ['--name', 'Bored Ape #0 Journal Demo', '--description', 'Local fork publishing demo',
    '--image', 'https://example.com/fork-demo.png', '--publication', projectUrl]);
  writeFileSync(join(work, 'agent.json'), profile);
  const registrationTx = sendAsHolder(agentJson('register', [...nft, '--profile', 'agent.json', '--unsigned']), holder);
  const identity = agentJson('inspect', ['--tx', registrationTx]);
  assert.equal(identity.verified, true);
  sameAddress(identity.collection, collection);
  assert.equal(identity.tokenId, tokenId);
  const registeredProfile = JSON.parse(Buffer.from(identity.agentUri.split(',')[1], 'base64').toString());
  assert.ok(registeredProfile.services.some(({name, endpoint}) => name === 'ABXFS' && endpoint === projectUrl));
  console.log('Verified ERC-8004 agent #' + identity.agentId + ' linked to ABX FS project #' + projectId);

  const checkSigner = () => agentJson('account', [...nft, '--check-signer', worker.address]).authorized;
  assert.equal(checkSigner(), false);
  const grantTx = sendAsHolder(agentJson('grant', [...nft, worker.address, '--allow-full-account-access', '--unsigned']), holder);
  assert.equal(checkSigner(), true);

  mkdirSync(join(work, 'release'));
  const releases = [];
  for (const entry of ['First journal entry.', 'Second journal entry.']) {
    const markdown = '# Bored Ape #0 journal\n\n' + entry + '\n';
    writeFileSync(join(work, 'release', 'journal.md'), markdown);
    const {root} = JSON.parse(fsCli('upload', ['upload', './release', '--yes', '--json'], worker.private_key));
    assert.match(root, /^0x[\da-fA-F]{64}$/);
    const publish = agentJson('publish', [...nft, org, projectId, root, '--for', worker.address, '--send', '--yes'],
      {ABX_DEPLOYER_PK: worker.private_key});
    assert.equal(publish.verified, true);
    assert.equal(Number(publish.version), releases.length + 1);
    sameAddress(JSON.parse(cast('tx', publish.txHash, '--json')).from, worker.address);
    releases.push({version: publish.version, root, txHash: publish.txHash, markdown});
  }

  const history = info().toLowerCase().split('\n');
  for (const {version, root, markdown} of releases) {
    assert.ok(history.some((line) => line.trim().startsWith('v' + version + ' ' + root.toLowerCase() + ' ') &&
      line.endsWith('by ' + account.toLowerCase())), 'ABX FS history did not attribute the release to the account.');
    assert.equal(fsCli('read', ['read', root, '--path', 'journal.md']), markdown);
  }
  const revokeTx = sendAsHolder(agentJson('revoke', [...nft, worker.address, '--unsigned']), holder);
  assert.equal(checkSigner(), false);
  console.log(JSON.stringify({
    network: 'local Ethereum fork', forkBlock, collection, tokenId, agentId: identity.agentId,
    account, worker: worker.address, org, projectId, projectUrl, accountTx, registrationTx, grantTx, revokeTx,
    releases: releases.map(({version, root, txHash}) => ({version, root, txHash})),
  }, null, 2));
} finally {
  fork?.kill();
  rmSync(work, {recursive: true, force: true});
}
