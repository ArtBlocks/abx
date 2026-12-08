import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bytesToHex, encodeAbiParameters, encodeEventTopics, type Address, type Hex} from 'viem';
import {abxChunkStoreAbi} from '../src/abi/index.js';
import {recoverStagedContent} from '../src/staging.js';

const STORE = '0x1111111111111111111111111111111111111111' as Address;
const OTHER = '0x2222222222222222222222222222222222222222' as Address;
const MANIFEST = '0x3333333333333333333333333333333333333333' as Address;
const TX = ('0x' + 'ab'.repeat(32)) as Hex;
const content = new TextEncoder().encode('<svg/>');

function manifestLog(address: Address) {
  const topics = encodeEventTopics({abi: abxChunkStoreAbi, eventName: 'ManifestWritten', args: {manifest: MANIFEST}});
  return {address, topics, data: encodeAbiParameters([{type: 'uint256'}], [1n]), logIndex: 0, blockNumber: 1n, transactionHash: TX, transactionIndex: 0, blockHash: TX, removed: false};
}

function client(o: {chain?: number; status?: string; to?: Address; logAddr?: Address; stored?: Hex; code?: string; calls?: string[]} = {}) {
  return {
    getChainId: async () => o.chain ?? 1,
    getTransactionReceipt: async () => ({status: o.status ?? 'success', to: o.to ?? STORE, logs: [manifestLog(o.logAddr ?? STORE)]}),
    getCode: async () => o.code ?? '0x60',
    readContract: async () => {
      o.calls?.push('read');
      return o.stored ?? bytesToHex(content);
    },
  } as never;
}

const base = {txHash: TX, content, compress: 'none' as const, chainId: 1, stores: [STORE]};

test('recoverStagedContent: verified tx returns the existing manifest and sends nothing', async () => {
  const r = await recoverStagedContent({...base, publicClient: client()});
  assert.equal(r.manifest.toLowerCase(), MANIFEST);
  assert.equal(r.representation, 'reader');
});

test('recoverStagedContent: gzip tags reader-gzip', async () => {
  const r = await recoverStagedContent({...base, compress: 'gzip', publicClient: client()});
  assert.equal(r.representation, 'reader-gzip');
});

for (const [name, c, args] of [
  ['wrong chain', client({chain: 2}), {}],
  ['failed receipt', client({status: 'reverted'}), {}],
  ['tx to another contract', client({to: OTHER}), {}],
  ['event from another contract', client({logAddr: OTHER}), {}],
  ['manifest without code', client({code: '0x'}), {}],
  ['mismatched bytes', client({stored: '0x00'}), {}],
  ['unsupported codec', client(), {compress: 'brotli'}],
] as const) {
  test(`recoverStagedContent: rejects ${name}`, async () => {
    await assert.rejects(recoverStagedContent({...base, ...args, publicClient: c} as never), /recover staging/);
  });
}
