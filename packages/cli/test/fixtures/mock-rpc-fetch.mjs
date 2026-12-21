import {abxChunkStoreAbi, ABX_CORE_VERSION} from '@artblocks/abx-sdk';
import {encodeAbiParameters, encodeEventTopics, toFunctionSelector} from 'viem';

// Preloaded into a spawned CLI (`node --import <this file> …`): answers JSON-RPC over `fetch` so a
// deploy dry-run needs no network and no local port. Answers the chain id, code/balance/gas lookups
// and the factory's `predictDeterministicAddress`; REVERTS every other call, which is how a real
// transfer validator answers the probe's unknown-selector call (so `--721c recommended` probes "ok").
const PREDICT_SELECTOR = '0x5414dff0'; // predictDeterministicAddress(bytes32)
const CLONE_WORD = '0x' + '0'.repeat(62) + '22';
const recoveryTx = process.env.ABX_TEST_RECOVERY_TX;
const store = process.env.ABX_CHUNK_STORE;
const manifest = process.env.ABX_TEST_RECOVERY_MANIFEST;
const imageBytes = process.env.ABX_TEST_RECOVERY_IMAGE;
const chunk = '0x4444444444444444444444444444444444444444';
const realFetch = globalThis.fetch;
if (process.env.ABX_TEST_CONFIRM === '1') {
  Object.defineProperty(process.stdin, 'isTTY', {value: true});
}

function answer(req) {
  const {id, method, params} = req;
  let result;
  if (method === 'eth_chainId') result = process.env.ABX_TEST_RPC_CHAIN_ID ?? '0xaa36a7'; // sepolia by default
  else if (method === 'eth_getCode') {
    if (imageBytes && params[0] === chunk) result = '0x00' + imageBytes.slice(2);
    else if (manifest && params[0] === manifest) result = '0x0012';
    else result = '0x01';
  }
  else if (method === 'eth_getBalance') result = '0x0';
  else if (method === 'eth_gasPrice') result = '0x2';
  else if (method === 'eth_estimateGas') {
    const forbidden = process.env.ABX_TEST_ESTIMATE_FORBIDDEN_HEX;
    if (forbidden && params[0]?.data?.includes(forbidden)) {
      throw new Error('SVG bytes reached the staged RPC estimate');
    }
    if (process.env.ABX_TEST_ESTIMATE_GAS_UNAVAILABLE === '1') {
      return {jsonrpc: '2.0', id, error: {code: -32000, message: 'gas estimate unavailable'}};
    }
    result = '0x493e0';
  }
  else if (method === 'eth_getTransactionReceipt' && recoveryTx && params[0] === recoveryTx) {
    const blockHash = '0x' + '01'.repeat(32);
    result = {
      transactionHash: recoveryTx, transactionIndex: '0x0', blockHash, blockNumber: '0x1',
      from: manifest, to: store, cumulativeGasUsed: '0x1', gasUsed: '0x1',
      effectiveGasPrice: '0x1', contractAddress: null, type: '0x2', status: '0x1',
      logsBloom: '0x' + '00'.repeat(256),
      logs: [{
        address: store,
        topics: encodeEventTopics({abi: abxChunkStoreAbi, eventName: 'ManifestWritten', args: {manifest}}),
        data: encodeAbiParameters([{type: 'uint256'}], [1n]),
        blockHash, blockNumber: '0x1', transactionHash: recoveryTx, transactionIndex: '0x0', logIndex: '0x0', removed: false,
      }],
    };
  }
  else if (method === 'eth_call') {
    const data = params[0].data ?? params[0].input ?? '0x';
    if (data.slice(0, 10) === PREDICT_SELECTOR) result = CLONE_WORD;
    if (recoveryTx) {
      const selector = data.slice(0, 10);
      if (selector === toFunctionSelector('implementation()')) result = CLONE_WORD;
      if (selector === toFunctionSelector('abxVersion()')) result = encodeAbiParameters([{type: 'uint256'}], [ABX_CORE_VERSION]);
      if (selector === toFunctionSelector('totalSupply()')) result = encodeAbiParameters([{type: 'uint256'}], [1n]);
      if (selector === toFunctionSelector('supportsInterface(bytes4)')) result = encodeAbiParameters([{type: 'bool'}], [true]);
      if (selector === toFunctionSelector('specVersion()')) result = encodeAbiParameters([{type: 'uint256'}], [13n]);
    }
    if (imageBytes && params[0].to.toLowerCase() === store?.toLowerCase() &&
        data.slice(0, 10) === toFunctionSelector('manifestChunks(address)')) {
      result = encodeAbiParameters([{
        type: 'tuple[]', components: [{name: 'pointer', type: 'address'}, {name: 'compressed', type: 'bool'}],
      }], [[{pointer: chunk, compressed: false}]]);
    }

  }
  return result === undefined
    ? {jsonrpc: '2.0', id, error: {code: 3, message: 'execution reverted'}}
    : {jsonrpc: '2.0', id, result};
}

globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (new URL(url).origin !== 'http://rpc.mock.invalid') return realFetch(input, init);
  const body = JSON.parse(String(init?.body ?? '{}'));
  const out = Array.isArray(body) ? body.map(answer) : answer(body);
  return new Response(JSON.stringify(out), {status: 200, headers: {'content-type': 'application/json'}});
};
