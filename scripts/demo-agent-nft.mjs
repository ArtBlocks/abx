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
const [mode = '--nft-owned', ...extraArgs] = process.argv.slice(2);
if (extraArgs.length || !['--agent-owned', '--nft-owned'].includes(mode)) {
  throw new Error('Usage: node scripts/demo-agent-nft.mjs [--agent-owned | --nft-owned]');
}
const nftOwned = mode === '--nft-owned';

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
  ABXFS_ORG: '', // Keep the named upload independent of the machine's saved org.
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

function parseCastResult(output) {
  const result = JSON.parse(output);
  // Current Foundry wraps --json output in a versioned result envelope.
  if (result?.schema_version !== undefined) {
    assert.equal(result.success, true, 'Foundry reported an unsuccessful result.');
    return result.data;
  }
  return result;
}

function sendAsHolder(plan, holder) {
  const [tx] = plan.txs;
  assert.equal(plan.txs.length, 1);
  assert.equal(tx.chainId, 1);
  assert.equal(BigInt(tx.value), 0n);
  sameAddress(tx.expectedSigner, holder);
  const receipt = parseCastResult(cast('send', '--unlocked', '--from', holder, '--json', tx.to, tx.data));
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
  console.log(`Local Ethereum fork at block ${forkBlock} · Bored Ape #0 · ${mode.slice(2)} project`);

  const wallets = parseCastResult(run('Create disposable demo signers', 'cast', ['wallet', 'new', '--number', '3', '--json']));
  assert.ok(Array.isArray(wallets) && wallets.length === 3, 'Foundry did not return the three disposable wallets.');
  const [admin, worker, buyer] = wallets;
  const nft = [collection, tokenId];
  const {owner: holder} = agentJson('target', nft);
  for (const address of [holder, admin.address, worker.address]) {
    cast('rpc', 'anvil_setBalance', address, '0x8ac7230489e80000');
  }
  cast('rpc', 'anvil_impersonateAccount', holder);

  mkdirSync(join(work, 'release'));
  const journal = ['First journal entry.', 'Second journal entry.'].map((entry) => `# Bored Ape #0 journal\n\n${entry}\n`);
  const releases = [];
  function upload(markdown, targetArgs = []) {
    writeFileSync(join(work, 'release', 'journal.md'), markdown);
    const result = JSON.parse(fsCli('upload', ['upload', './release', ...targetArgs, '--yes', '--json'], worker.private_key));
    assert.match(result.root, /^0x[\da-fA-F]{64}$/);
    return result;
  }
  function publishDirect(markdown, targetArgs) {
    const result = upload(markdown, targetArgs);
    assert.equal(result.published, true);
    assert.match(result.org, /^0x[\da-fA-F]{40}$/);
    assert.match(String(result.tokenId), /^\d+$/);
    return {org: result.org, projectId: String(result.tokenId), version: String(result.versionNumber),
      root: result.root, txHash: result.publishTxHash, markdown};
  }

  let org, projectId, accountTx;
  let publisher = worker.address;
  if (nftOwned) {
    if (!agentJson('account', nft).deployed) {
      accountTx = sendAsHolder(agentJson('account', [...nft, '--create', '--unsigned']), holder);
    }
    const {account, deployed} = agentJson('account', nft);
    assert.equal(deployed, true);
    publisher = account;
    console.log('Publishing account ' + account);

    const created = fsCli('org create', ['org', 'create', 'Agent Journal Demo', '--yes'], admin.private_key);
    org = created.match(/org: "Agent Journal Demo"\s+(0x[\da-fA-F]{40})/)?.[1];
    assert.ok(org, 'ABX FS did not report the new org address.');
    const minted = fsCli('org mint', ['org', 'mint', org, '--to', account, '--yes'], admin.private_key);
    projectId = minted.match(/project #(\d+) in org .* minted to /)?.[1];
    assert.ok(projectId, 'ABX FS did not report the project ID.');
  } else {
    const first = publishDirect(journal[0], ['--name', 'Agent Journal Demo']);
    ({org, projectId} = first);
    releases.push(first);
  }
  const assertProjectOwner = () => sameAddress(cast('call', org, 'ownerOf(uint256)(address)', projectId), publisher);
  assertProjectOwner();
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

  function transferNFT() {
    const receipt = parseCastResult(cast('send', '--unlocked', '--from', holder, '--json', collection,
      'transferFrom(address,address,uint256)', holder, buyer.address, tokenId));
    assert.equal(BigInt(receipt.status), 1n);
    sameAddress(agentJson('target', nft).owner, buyer.address);
    assertProjectOwner();
    return receipt.transactionHash;
  }

  let grantTx, revokeTx, transferTx;
  const checkSigner = () => agentJson('account', [...nft, '--check-signer', worker.address]).authorized;
  if (nftOwned) {
    assert.equal(checkSigner(), false);
    grantTx = sendAsHolder(agentJson('grant', [...nft, worker.address, '--allow-full-account-access', '--unsigned']), holder);
    assert.equal(checkSigner(), true);
  } else {
    transferTx = transferNFT();
  }

  for (const markdown of journal.slice(releases.length)) {
    if (nftOwned) {
      const {root} = upload(markdown);
      const publish = agentJson('publish', [...nft, org, projectId, root, '--for', worker.address, '--send', '--yes'],
        {ABX_DEPLOYER_PK: worker.private_key});
      assert.equal(publish.verified, true);
      releases.push({version: publish.version, root, txHash: publish.txHash, markdown});
    } else {
      const release = publishDirect(markdown, projectArgs);
      sameAddress(release.org, org);
      assert.equal(release.projectId, projectId);
      releases.push(release);
    }
  }

  const history = info().toLowerCase().split('\n');
  for (const [index, {version, root, txHash, markdown}] of releases.entries()) {
    assert.equal(Number(version), index + 1);
    sameAddress(parseCastResult(cast('tx', txHash, '--json')).from, worker.address);
    assert.ok(history.some((line) => line.trim().startsWith('v' + version + ' ' + root.toLowerCase() + ' ') &&
      line.endsWith('by ' + publisher.toLowerCase())), 'ABX FS history did not attribute the release to the project owner.');
    assert.equal(fsCli('read', ['read', root, '--path', 'journal.md']), markdown);
  }
  if (nftOwned) {
    revokeTx = sendAsHolder(agentJson('revoke', [...nft, worker.address, '--unsigned']), holder);
    assert.equal(checkSigner(), false);
    transferTx = transferNFT();
    const transferred = agentJson('account', nft);
    sameAddress(transferred.owner, buyer.address);
    sameAddress(transferred.account, publisher);
  }
  assertProjectOwner();
  console.log(JSON.stringify({
    network: 'local Ethereum fork', mode: mode.slice(2), forkBlock, collection, tokenId, agentId: identity.agentId,
    account: nftOwned ? publisher : undefined, projectOwner: publisher, worker: worker.address,
    org, projectId, projectUrl, accountTx, registrationTx, grantTx, revokeTx, transferTx, newNftHolder: buyer.address,
    releases: releases.map(({version, root, txHash}) => ({version, root, txHash})),
  }, null, 2));
} finally {
  fork?.kill();
  rmSync(work, {recursive: true, force: true});
}
