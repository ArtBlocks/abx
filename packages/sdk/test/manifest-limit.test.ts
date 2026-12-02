// The chunk manifest is ONE SSTORE2 data contract, so content has a hard chunk ceiling. These tests
// pin the contract math the ceiling comes from, and that the planner refuses past it with a message
// that points at real ways out (and not at FastLZ, which does not lower the chunk count).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodeAbiParameters, zeroAddress} from 'viem';
import {DEFAULT_CHUNK_SIZE, MAX_MANIFEST_CHUNKS, planChunks, planContentTxs} from '../src/chunks.ts';
import {planStagedContent} from '../src/staging.ts';

const CODE_LIMIT = 24_576; // EIP-170

// AbxChunkStore stores abi.encode(Chunk[]) as SSTORE2 data (1 STOP byte + payload). Chunk = (address, bool).
const manifestCodeSize = (n: number): number =>
  encodeAbiParameters(
    [{type: 'tuple[]', components: [{name: 'pointer', type: 'address'}, {name: 'compressed', type: 'bool'}]}],
    [Array.from({length: n}, () => ({pointer: zeroAddress, compressed: false}))],
  ).length /* hex chars → bytes below */;

const bytesOf = (n: number): number => (manifestCodeSize(n) - 2) / 2 + 1; // strip 0x, add the STOP byte

test('MAX_MANIFEST_CHUNKS is exactly the largest manifest that fits one contract', () => {
  assert.ok(bytesOf(MAX_MANIFEST_CHUNKS) <= CODE_LIMIT, `${MAX_MANIFEST_CHUNKS} chunks = ${bytesOf(MAX_MANIFEST_CHUNKS)} B`);
  assert.ok(bytesOf(MAX_MANIFEST_CHUNKS + 1) > CODE_LIMIT, `${MAX_MANIFEST_CHUNKS + 1} chunks = ${bytesOf(MAX_MANIFEST_CHUNKS + 1)} B`);
  assert.equal(MAX_MANIFEST_CHUNKS, 382);
});

const chunksOf = (n: number) => planChunks(new Uint8Array(n * DEFAULT_CHUNK_SIZE));

test('planContentTxs: 382 chunks plan, 383 throw', () => {
  assert.doesNotThrow(() => planContentTxs(chunksOf(382)));
  assert.throws(() => planContentTxs(chunksOf(383)), /383 chunks/);
});

test('planStagedContent: the same ceiling applies, counted after the chosen compression', () => {
  assert.doesNotThrow(() => planStagedContent(new Uint8Array(382 * DEFAULT_CHUNK_SIZE), 'none'));
  assert.throws(() => planStagedContent(new Uint8Array(383 * DEFAULT_CHUNK_SIZE), 'none'), /383 chunks/);
});

test('fastlz does not lower the chunk count, so it is not a way out', () => {
  const raw = new Uint8Array(383 * DEFAULT_CHUNK_SIZE); // zeros: FastLZ shrinks every chunk
  assert.equal(planChunks(raw, {fastlz: true}).length, 383);
  assert.throws(() => planStagedContent(raw, 'fastlz'), /383 chunks/);
});

test('the error names the size, the limit and the ways out — gzip (off-chain decode), a backend, a smaller file', () => {
  let msg = '';
  try {
    planStagedContent(new Uint8Array(383 * DEFAULT_CHUNK_SIZE), 'none');
  } catch (e) {
    msg = (e as Error).message;
  }
  assert.match(msg, /8\.4 MB/, 'the size');
  assert.match(msg, /382-chunk limit/);
  assert.match(msg, /--compress gzip/);
  assert.match(msg, /off-chain/);
  assert.match(msg, /backend/);
  assert.match(msg, /smaller file/);
  assert.doesNotMatch(msg, /fastlz/i);
});
