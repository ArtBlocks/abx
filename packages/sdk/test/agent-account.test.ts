import assert from 'node:assert/strict';
import {test} from 'node:test';
import {decodeFunctionData, encodeAbiParameters, encodeEventTopics, parseAbi, type Address, type Hex, type PublicClient} from 'viem';
import {
  prepareAgentPublication, prepareAgentPublishingPermission, readAgentPublicationFromTransaction,
  readAgentPublishingAccount, type AgentPublishingAccount,
} from '../src/agent-account.js';
import {seriesCodeAbi} from '../src/abi/index.js';

const account = '0x0000000000000000000000000000000000000001';
const agent = '0x0000000000000000000000000000000000000002';
const org = '0x0000000000000000000000000000000000000003';
const owner = '0x0000000000000000000000000000000000000004';
const hook = '0x0000000000000000000000000000000000000005';
const root = ('0x' + '53'.repeat(32)) as Hex;
const txHash = ('0x' + '12'.repeat(32)) as Hex;
const target: AgentPublishingAccount = {chainId: 1, collection: org, tokenId: 7n, owner, account, deployed: true};

function projectClient(holder: Address, registered = true): PublicClient {
  return {
    getChainId: async () => 1,
    getBytecode: async () => '0x01',
    readContract: async ({functionName}: {functionName: string}) => {
      if (functionName === 'isOrg') return registered;
      if (functionName === 'ownerOf') return holder;
      throw new Error('Unexpected contract read ' + functionName);
    },
  } as unknown as PublicClient;
}

test('the account wraps only the project root write in a zero-value CALL', async () => {
  const tx = await prepareAgentPublication(projectClient(account), target, org, 42n, root);
  assert.equal(tx.to, account);
  assert.equal(tx.value, '0x0');
  const executeAbi = parseAbi(['function execute(address to,uint256 value,bytes data,uint8 operation)']);
  const {args: [to, value, data, operation]} = decodeFunctionData({abi: executeAbi, data: tx.data});
  assert.deepEqual([to, value, operation], [org, 0n, 0]);
  const inner = decodeFunctionData({abi: seriesCodeAbi, data});
  assert.deepEqual(inner, {
    functionName: 'configureTokenParam',
    args: [42n, '0x61627866732e636964' + '00'.repeat(23), root],
  });
});

test('a project must be registered with an ABX FS factory and owned by the publishing account', async () => {
  await assert.rejects(prepareAgentPublication(projectClient(owner), target, org, 42n, root), /must own/);
  await assert.rejects(prepareAgentPublication(projectClient(account, false), target, org, 42n, root), /not registered/);
});

test('SDK account reads and publish plans refuse an RPC for a different chain', async () => {
  const client = {getChainId: async () => 8453} as PublicClient;
  await assert.rejects(readAgentPublishingAccount(client, 1, org, 7n), /requires chain 1/);
  await assert.rejects(prepareAgentPublication(client, target, org, 42n, root), /requires chain 1/);
});

test('SDK plans refuse writes to a counterfactual account', async () => {
  const prediction = {...target, deployed: false};
  assert.throws(() => prepareAgentPublishingPermission(prediction, agent, true), /Create the ERC-6551/);
  await assert.rejects(prepareAgentPublication(projectClient(account), prediction, org, 42n, root), /Create the ERC-6551/);
});

test('grant and revoke encode explicit Tokenbound permissions for the agent key', () => {
  const abi = parseAbi(['function setPermissions(address[] callers,bool[] permissions)']);
  for (const grant of [true, false]) {
    const prepared = prepareAgentPublishingPermission(target, agent, grant);
    assert.equal(prepared.to, account);
    assert.deepEqual(decodeFunctionData({abi, data: prepared.data}).args, [[agent], [grant]]);
  }
});

test('publication recovery uses the exact version event from the trusted hook even after the head moves', async () => {
  const abi = parseAbi([
    'event ProjectVersionPublished(address indexed token, uint256 indexed tokenId, uint256 version, bytes32 indexed cid, uint8 kind, address publisher)',
  ]);
  const topics = encodeEventTopics({abi, eventName: 'ProjectVersionPublished', args: {token: org, tokenId: 42n, cid: root}});
  const receiptClient = (emitter: Address, publisher: Address) => ({
    ...projectClient(account),
    readContract: async ({functionName}: {functionName: string}) => {
      if (functionName === 'isOrg') return true;
      if (functionName === 'hook') return hook;
      throw new Error('Receipt recovery must not read the moving head');
    },
    getTransactionReceipt: async () => ({status: 'success', logs: [{
      address: emitter, topics,
      data: encodeAbiParameters([{type: 'uint256'}, {type: 'uint8'}, {type: 'address'}], [3n, 1, publisher]),
    }]}),
  }) as unknown as PublicClient;
  const args = {chainId: 1, org, projectId: 42n, root, account, txHash};
  assert.equal(await readAgentPublicationFromTransaction(receiptClient(hook, account), args), 3n);
  await assert.rejects(readAgentPublicationFromTransaction(receiptClient(org, account), args), /matching ABX FS publication/);
  await assert.rejects(readAgentPublicationFromTransaction(receiptClient(hook, agent), args), /matching ABX FS publication/);
});
