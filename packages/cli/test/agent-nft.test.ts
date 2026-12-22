import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {test} from 'node:test';
import {promisify} from 'node:util';
import {decodeFunctionData, encodeAbiParameters, encodeEventTopics, parseAbiParameters, toFunctionSelector, zeroAddress} from 'viem';
import {agentNftAdapterAbi, agentNftDeployment} from '@artblocks/abx-sdk';

const run = promisify(execFile);
const cli = resolve(import.meta.dirname, '../src/main.ts');
const {adapter, registry} = agentNftDeployment(11155111);
const collection = '0x0000000000000000000000000000000000000123';
const owner = '0x0000000000000000000000000000000000000456';
const ubid = ('0x' + 'bc'.repeat(32)) as `0x${string}`;
const tx = ('0x' + 'ae'.repeat(32)) as `0x${string}`;
const profile = 'https://example.com/agent.json';

async function abx(args: string[], rpc?: string) {
  const result = await run('node', ['--import', 'tsx', cli, 'agent', ...args], {
    env: {...process.env, ABX_CHAIN: 'sepolia', ABX_NO_UPDATE_CHECK: '1', ...(rpc ? {ABX_RPC_URLS_SEPOLIA: rpc} : {})},
  });
  return JSON.parse(result.stdout);
}

test('agent profile prints standalone JSON with optional chat and publication links', async () => {
  const result = await abx(['profile', '--name', 'Ape', '--description', 'An artist', '--image', 'ipfs://example',
    '--web', 'https://example.com/chat/11155111/' + collection + '/7', '--mcp', 'https://example.com/mcp',
    '--publication', 'https://example.com/releases',
    '--agent-id', '17']);
  assert.equal(result.type, 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1');
  assert.deepEqual(result.services, [
    {name: 'web', endpoint: 'https://example.com/chat/11155111/' + collection + '/7'},
    {name: 'MCP', endpoint: 'https://example.com/mcp'},
    {name: 'ABXFS', endpoint: 'https://example.com/releases'},
  ]);
  assert.deepEqual(result.registrations, [{agentId: 17, agentRegistry: 'eip155:11155111:' + registry}]);
});

test('agent key grants require explicit approval for full account access', async () => {
  await assert.rejects(abx(['grant', collection, '7', owner, '--unsigned', '--json']),
    /Pass --allow-full-account-access/);
});

test('agent command simulates, prepares, and verifies a bound identity for a foreign ERC-721', async (t) => {
  const calls: string[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const {method, params, id} = JSON.parse(body);
    calls.push(method);
    let result: unknown;
    try {
      if (method === 'eth_chainId') result = '0xaa36a7';
      else if (method === 'eth_estimateGas') result = '0x493e0';
      else if (method === 'eth_getGasPrice') result = '0x1';
      else if (method === 'eth_getBalance') result = '0xde0b6b3a7640000';
      else if (method === 'eth_getCode') result = '0x6000';
      else if (method === 'eth_call') {
        const {to, data} = params[0];
        const selector = data.slice(0, 10);
        const is = (signature: string) => selector === toFunctionSelector(signature);
        if (is('identityRegistry()')) result = encodeAbiParameters(parseAbiParameters('address'), [registry]);
        else if (is('supportsInterface(bytes4)')) result = encodeAbiParameters(parseAbiParameters('bool'), [true]);
        else if (is('ownerOf(uint256)')) result = encodeAbiParameters(parseAbiParameters('address'), [to.toLowerCase() === registry ? adapter : owner]);
        else if (is('hashBinding(uint8,address,uint256)') || is('bindingHashOf(uint256)')) result = ubid;
        else if (is('register(uint8,address,uint256,string)')) result = encodeAbiParameters(parseAbiParameters('uint256'), [17n]);
        else if (is('getMetadata(uint256,string)')) result = encodeAbiParameters(parseAbiParameters('bytes'), [adapter]);
        else if (is('bindingOf(uint256)')) result = encodeAbiParameters(parseAbiParameters('uint8, address, uint256'), [0, collection, 7n]);
        else if (is('tokenURI(uint256)')) result = encodeAbiParameters(parseAbiParameters('string'), [profile]);
        else if (is('getAgentWallet(uint256)')) result = encodeAbiParameters(parseAbiParameters('address'), [zeroAddress]);
      } else if (method === 'eth_getTransactionReceipt') {
        result = {status: '0x1', blockNumber: '0x1', transactionHash: tx, logs: [{
          address: adapter,
          topics: encodeEventTopics({abi: agentNftAdapterAbi, eventName: 'AgentBound', args: {
            agentId: 17n, standard: 0, boundAddress: collection,
          }}),
          data: encodeAbiParameters(parseAbiParameters('uint256, address'), [7n, owner]),
          transactionHash: tx, blockNumber: '0x1', transactionIndex: '0x0', logIndex: '0x0',
        }]};
      }
      response.end(JSON.stringify({jsonrpc: '2.0', id, ...(result !== undefined ? {result} : {
        error: {code: -32601, message: 'Unhandled test RPC method ' + method},
      })}));
    } catch {
      response.end(JSON.stringify({jsonrpc: '2.0', id, error: {code: -32603, message: 'Mock RPC handler failed'}}));
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>((done, reject) => server.close((err) => err ? reject(err) : done())));
  const listening = server.address();
  assert.ok(listening && typeof listening !== 'string');
  const rpc = 'http://127.0.0.1:' + listening.port;

  const target = await abx(['target', collection, '7', '--json'], rpc);
  assert.equal(target.owner, owner);
  assert.match(target.adapterScanUrl, new RegExp(ubid + '$'));

  const args = ['register', collection, '7', '--uri', profile, '--unsigned', '--json'];
  const preview = await abx([...args, '--dry-run'], rpc);
  assert.equal(preview.sent, false);
  assert.equal(preview.expectedSigner, owner);
  assert.equal(preview.transaction.to, adapter);
  const unsigned = await abx(args, rpc);
  assert.equal(unsigned.sent, false);
  assert.deepEqual(decodeFunctionData({abi: agentNftAdapterAbi, data: unsigned.txs[0].data}), {
    functionName: 'register', args: [0, collection, 7n, profile],
  });
  assert.equal(unsigned.txs[0].expectedSigner, owner);
  const inspected = await abx(['inspect', '--tx', tx, '--json'], rpc);
  assert.equal(inspected.verified, true);
  assert.equal(inspected.agentId, '17');
  assert.equal(inspected.agentUri, profile);
  assert.equal(inspected.collection, collection);
  assert.equal(inspected.tokenId, '7');
  assert.equal(inspected.agentWallet, null);
  const unchanged = await abx(['update', '17', '--uri', profile, '--unsigned', '--json'], rpc);
  assert.equal(unchanged.unchanged, true);
  assert.deepEqual(unchanged.txs, []);
  assert.equal(calls.some((method) => method.startsWith('eth_send')), false);
});
