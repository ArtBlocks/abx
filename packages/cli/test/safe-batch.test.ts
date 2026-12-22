import assert from 'node:assert/strict';
import {test} from 'node:test';
import {safeTransactionBuilderBatch} from '../src/safe-batch.js';

test('the Safe import contains ordered raw calls and a Safe Transaction Builder v2.1.0 checksum', (t) => {
  t.mock.method(Date, 'now', () => 1_767_225_600_000);
  const safe = '0x0000000000000000000000000000000000000011';
  const module = '0x0000000000000000000000000000000000000022';
  const transactions = [{to: module, value: '0', data: '0x11223344'}, {to: safe, value: '0', data: '0x55667788'}] as const;
  const args = {chainId: 1, safe, name: 'Grant', description: 'Scoped roots', transactions};
  const batch = safeTransactionBuilderBatch(args);
  assert.equal(batch.version, '1.0');
  assert.equal(batch.chainId, '1');
  assert.equal(batch.meta.createdFromSafeAddress, safe);
  assert.deepEqual(batch.transactions, transactions.map((tx) => ({...tx, contractMethod: null, contractInputsValues: null})));
  assert.equal(batch.meta.checksum, '0x14e0f7694a7959f808529b4d4cae05eeda79a67446ed0884959b8d4937364546');
  assert.notEqual(safeTransactionBuilderBatch({...args, transactions: [...transactions].reverse()}).meta.checksum, batch.meta.checksum);
});
