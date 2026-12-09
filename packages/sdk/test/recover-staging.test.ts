import assert from 'node:assert/strict';
import {test} from 'node:test';
import {gunzipSync, gzipSync} from 'node:zlib';
import {bytesToHex, encodeAbiParameters, encodeEventTopics, type Address, type Hex, type PublicClient} from 'viem';
import {abxChunkStoreAbi} from '../src/abi/index.js';
import {flzCompress} from '../src/fastlz.js';
import {recoverStagedContent} from '../src/staging.js';

const STORE = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const MANIFEST = '0x3333333333333333333333333333333333333333';
const FIRST = '0x4444444444444444444444444444444444444444';
const SECOND = '0x5555555555555555555555555555555555555555';
const TX = ('0x' + 'ab'.repeat(32)) as Hex;
const content = new TextEncoder().encode('<svg>' + 'artwork'.repeat(80) + '</svg>');

type Chunk = {pointer: Address; code: Hex; compressed: boolean};

function sstoreCode(bytes: Uint8Array): Hex {
  return `0x00${bytesToHex(bytes).slice(2)}`;
}

function client(o: {
  chain?: number;
  status?: string;
  to?: Address;
  logAddr?: Address;
  manifestCode?: Hex;
  chunks?: Chunk[];
  receiptChunkCount?: bigint;
  reads?: Address[];
} = {}) {
  const {chunks = [{pointer: FIRST, code: sstoreCode(content), compressed: false}]} = o;
  const topics = encodeEventTopics({abi: abxChunkStoreAbi, eventName: 'ManifestWritten', args: {manifest: MANIFEST}});
  const logs = [{
    address: o.logAddr ?? STORE, topics, data: encodeAbiParameters([{type: 'uint256'}], [o.receiptChunkCount ?? BigInt(chunks.length)]),
    logIndex: 0, blockNumber: 1n, transactionHash: TX, transactionIndex: 0, blockHash: TX, removed: false,
  }];
  return {
    getChainId: async () => o.chain ?? 1,
    getTransactionReceipt: async () => ({status: o.status ?? 'success', to: o.to ?? STORE, logs}),
    getCode: async ({address}: {address: Address}) => {
      o.reads?.push(address);
      return address === MANIFEST ? o.manifestCode ?? '0x0012' : chunks.find((chunk) => chunk.pointer === address)?.code;
    },
    readContract: async ({functionName}: {functionName: string}) => {
      assert.equal(functionName, 'manifestChunks');
      return chunks.map(({pointer, compressed}) => ({pointer, compressed}));
    },
  } as unknown as PublicClient;
}

const base = {txHash: TX, content, compress: 'none' as const, chainId: 1, stores: [STORE]};

test('recovers separate raw and FastLZ chunks in manifest order', async () => {
  const reads: Address[] = [];
  const chunks = [
    {pointer: FIRST, code: sstoreCode(content.subarray(0, 5)), compressed: false},
    {pointer: SECOND, code: sstoreCode(flzCompress(content.subarray(5))), compressed: true},
  ];
  const recovered = await recoverStagedContent({...base, compress: 'fastlz', publicClient: client({chunks, reads})});
  assert.equal(recovered.manifest, MANIFEST);
  assert.equal(recovered.representation, 'reader');
  assert.deepEqual(reads, [MANIFEST, FIRST, SECOND]);
});

test('resolves gzip from the original decoded bytes even when the stored gzip header differs', async () => {
  const compressed = gzipSync(content);
  compressed.writeUInt32LE(1_700_000_000, 4);
  const chunks = [{pointer: FIRST, code: sstoreCode(compressed), compressed: false}];
  const recovered = await recoverStagedContent({
    ...base, compress: 'gzip', publicClient: client({chunks}),
    gunzip: (bytes, maxOutputLength) => gunzipSync(bytes, {maxOutputLength}),
  });
  assert.equal(recovered.representation, 'reader-gzip');
});

test('rejects decompressed chunks larger than the supplied artwork', async () => {
  const chunks = [{pointer: FIRST, code: sstoreCode(flzCompress(content)), compressed: true}];
  await assert.rejects(recoverStagedContent({
    ...base, content: content.subarray(0, 20), compress: 'fastlz', publicClient: client({chunks}),
  }), /FastLZ output exceeds the expected length/);
});

for (const [name, publicClient] of [
  ['wrong chain', client({chain: 2})],
  ['failed receipt', client({status: 'reverted'})],
  ['transaction to another contract', client({to: OTHER})],
  ['event from another contract', client({logAddr: OTHER})],
  ['manifest without code', client({manifestCode: '0x'})],
  ['inconsistent chunk count', client({receiptChunkCount: 2n})],
  ['chunk without SSTORE2 code', client({chunks: [{pointer: FIRST, code: '0x12', compressed: false}]})],
  ['mismatched bytes', client({chunks: [{pointer: FIRST, code: '0x0000', compressed: false}]})],
] as const) {
  test(`rejects ${name}`, async () => {
    await assert.rejects(recoverStagedContent({...base, publicClient}), /recover staging/);
  });
}
