// Test preload for reindex-failure.test.ts. It does two things inside the CLI process, with no sockets:
//   1. Serves a mock chain by intercepting `fetch` for ABX_TEST_RPC_URL (viem's http transport uses
//      fetch): `owner()` reads as the signer, any transaction is accepted and confirmed at once.
//   2. Makes the local indexer's `reindex` throw, so the post-write re-index fails.
// `ABX_TEST_REINDEX_FAIL=scan` throws the SDK's getLogs scan-cap error; `=rpc` throws a transport-style
// error that echoes the RPC URL (as viem does), to prove the warning redacts it.
import {SelfHostIndexer} from '@artblocks/abx-indexer';
import {GetLogsScanTooLargeError} from '@artblocks/abx-sdk';
import {keccak256, pad, toBytes, toHex} from 'viem';

const RPC_URL = process.env.ABX_TEST_RPC_URL;
const SIGNER = process.env.ABX_TEST_SIGNER;
const CONTRACT = process.env.ABX_TEST_CONTRACT;
const TX_HASH = process.env.ABX_TEST_TX_HASH;
const TRANSFER_TOPIC = keccak256(toBytes('Transfer(address,address,uint256)'));
const word = (v) => pad(v, {size: 32});

const block = {
  number: '0x10', hash: word('0x10'), parentHash: word('0x0f'), timestamp: '0x65000000', baseFeePerGas: '0x3b9aca00',
  gasLimit: '0x1c9c380', gasUsed: '0x0', miner: SIGNER, transactions: [],
};
const receipt = {
  transactionHash: TX_HASH, transactionIndex: '0x0', blockHash: block.hash, blockNumber: '0x10', from: SIGNER, to: CONTRACT,
  cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, status: '0x1', type: '0x2',
  logsBloom: `0x${'0'.repeat(512)}`,
  logs: [{
    address: CONTRACT, topics: [TRANSFER_TOPIC, word('0x0'), word(SIGNER), word(toHex(7))], data: '0x', blockNumber: '0x10',
    transactionHash: TX_HASH, transactionIndex: '0x0', blockHash: block.hash, logIndex: '0x0', removed: false,
  }],
};
const results = {
  eth_chainId: '0x14a34', // base-sepolia, 84532
  eth_blockNumber: '0x10',
  eth_getBlockByNumber: block,
  eth_gasPrice: '0x3b9aca00',
  eth_maxPriorityFeePerGas: '0x3b9aca',
  eth_feeHistory: {oldestBlock: '0xf', baseFeePerGas: ['0x3b9aca00', '0x3b9aca00'], gasUsedRatio: [0.1], reward: [['0x3b9aca']]},
  eth_getTransactionCount: '0x0',
  eth_getBalance: '0xde0b6b3a7640000',
  eth_estimateGas: '0x5208',
  eth_getCode: '0x6001',
  eth_sendRawTransaction: TX_HASH,
  eth_getTransactionByHash: null,
  eth_getTransactionReceipt: receipt,
};

// eth_call: a 1/1 that `SIGNER` owns — no ERC-1155 (supportsInterface → false), no maxInvocations (reverts),
// and `owner()` (and any other read) answers with the signer.
const SUPPORTS_INTERFACE = '0x01ffc9a7';
const MAX_INVOCATIONS = keccak256(toBytes('maxInvocations()')).slice(0, 10);
function ethCall(call) {
  const data = String(call.params?.[0]?.data ?? call.params?.[0]?.input ?? '');
  if (data.startsWith(SUPPORTS_INTERFACE)) return {result: word('0x0')};
  if (data.startsWith(MAX_INVOCATIONS)) return {error: {code: 3, message: 'execution reverted', data: '0x'}};
  return {result: word(SIGNER)};
}

function answer(call) {
  if (call.method === 'eth_call') return {jsonrpc: '2.0', id: call.id, ...ethCall(call)};
  if (call.method in results) return {jsonrpc: '2.0', id: call.id, result: results[call.method]};
  return {jsonrpc: '2.0', id: call.id, error: {code: -32601, message: `mock: ${call.method} unavailable`}};
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!RPC_URL || url !== RPC_URL) return realFetch(input, init);
  const body = JSON.parse(String(init?.body ?? '{}'));
  const reply = Array.isArray(body) ? body.map(answer) : answer(body);
  return new Response(JSON.stringify(reply), {status: 200, headers: {'content-type': 'application/json'}});
};

SelfHostIndexer.prototype.reindex = async function () {
  if (process.env.ABX_TEST_REINDEX_FAIL === 'scan') throw new GetLogsScanTooLargeError(5_000_000n, 10n, 500_000, 3000);
  throw new Error(`HTTP request failed.\n\nURL: ${RPC_URL}\nDetails: socket hang up`);
};
