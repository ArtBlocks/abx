import assert from 'node:assert/strict';
import {test} from 'node:test';
import {decodeFunctionData, parseAbi, type Address, type Hex, type PublicClient} from 'viem';
import {
  prepareAgentPublication, prepareAgentPublishingPermission, type AgentPublishingAccount,
} from '../src/agent-account.js';
import {seriesCodeAbi} from '../src/abi/index.js';

const account = '0x0000000000000000000000000000000000000001';
const agent = '0x0000000000000000000000000000000000000002';
const org = '0x0000000000000000000000000000000000000003';
const owner = '0x0000000000000000000000000000000000000004';
const root = ('0x' + '53'.repeat(32)) as Hex;
const target: AgentPublishingAccount = {chainId: 1, collection: org, tokenId: 7n, owner, account, deployed: true};

function projectClient(holder: Address, registered = true): PublicClient {
  return {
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

test('grant and revoke encode explicit Tokenbound permissions for the agent key', () => {
  const abi = parseAbi(['function setPermissions(address[] callers,bool[] permissions)']);
  for (const grant of [true, false]) {
    const prepared = prepareAgentPublishingPermission(target, agent, grant);
    assert.equal(prepared.to, account);
    assert.deepEqual(decodeFunctionData({abi, data: prepared.data}).args, [[agent], [grant]]);
  }
});
