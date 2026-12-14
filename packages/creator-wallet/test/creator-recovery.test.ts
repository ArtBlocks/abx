import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test, type TestContext} from 'node:test';
import type {CreatorAccount, CreatorOperation, PreparedTx, PublicClient} from '@artblocks/abx-sdk';
import {creatorOperationJournal, CreatorOperationRecoveryError} from '../src/creator-recovery.js';
import {CreatorSponsorshipGasLimitError, sendCreatorOperation, sponsoredOperationStatus, SPONSORED_CALL_GAS_BUDGET} from '../src/creator-signer.js';

const wallet = '0x1111111111111111111111111111111111111111';
const target = '0x2222222222222222222222222222222222222222';
const chainId = 11155111;
const hash = `0x${'a'.repeat(64)}` as const;
const withdrawal: PreparedTx = {
  op: 'withdraw', chainId, to: target, data: '0x', value: '0x1', summary: 'Withdraw test funds', fields: {},
};

function setup(t: TestContext, initiallyConfirmed: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'abx-creator-recovery-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const calls = {prepared: [] as string[], submitted: [] as string[], signed: 0, status: 0, quotes: 0};
  const account: CreatorAccount = {
    accountId: 'account', emailVerified: true,
    wallet: {address: wallet, provider: 'privy', providerAppId: 'fixture'},
    capabilities: {
      wallet: true, sponsorship: false, sponsoredChains: [], selfPayment: true, walletChains: [chainId],
    },
  };
  const publicClient = {
    chain: {id: chainId},
    getChainId: async () => chainId,
    getBalance: async () => 10n ** 18n,
    estimateGas: async () => 21_000n,
    estimateFeesPerGas: async () => {
      calls.quotes++;
      return {maxFeePerGas: 12n, maxPriorityFeePerGas: 2n};
    },
    waitForTransactionReceipt: async () => ({status: 'success', transactionHash: hash, blockNumber: 10n}),
  } as unknown as PublicClient;
  function operation(operationId: string, state: CreatorOperation['state']): CreatorOperation {
    return {
      operationId, state, chainId, walletId: 'wallet', paymentMode: 'self-paid',
      transactionHash: state === 'confirmed' ? hash : null,
      providerTransactionId: null, userOperationHash: null, errorCode: null, updatedAt: '2026-01-01T00:00:00Z',
    };
  }
  const context: Parameters<typeof sendCreatorOperation>[1] = {
    chainId, walletAddress: wallet, walletId: 'wallet', account, publicClient,
    recoveryCommand: 'abx auth operation', requireSponsorship: false,
    accountPath: join(dir, 'account.env'),
    api: {
      async prepare(input) {
        calls.prepared.push(input.operationId);
        const idempotencyKey = 'abx_' + createHash('sha256').update(`account:${input.operationId}`).digest('hex').slice(0, 60);
        const sponsored = input.paymentMode !== 'self-paid';
        return {
          operation: {...operation(input.operationId, 'prepared'), chainId: input.chainId, paymentMode: sponsored ? 'sponsored' : 'self-paid'},
          signingRequest: {
            idempotencyKey, walletId: 'wallet', requestExpiry: '100',
            body: {
              method: 'eth_sendTransaction', chain_type: 'ethereum', caip2: `eip155:${input.chainId}`,
              sponsor: sponsored, reference_id: idempotencyKey,
              params: {transaction: {
                from: wallet, chain_id: input.chainId, to: input.to, value: input.value, data: input.data,
                gas_limit: `0x${input.gasLimit.toString(16)}`,
                ...(!sponsored ? {max_fee_per_gas: input.maxFeePerGas, max_priority_fee_per_gas: input.maxPriorityFeePerGas} : {}),
              }},
            },
          },
        };
      },
      async submit(id) {
        calls.submitted.push(id);
        if (calls.submitted.length === 1) throw new Error('connection lost');
        return operation(id, 'confirmed');
      },
      async getOperation(id) {
        calls.status++;
        return operation(id, initiallyConfirmed ? 'confirmed' : 'prepared');
      },
    },
    authorization: {
      async sign() {
        calls.signed++;
        return {url: 'https://example.test', headers: {}};
      },
    },
  };
  return {context, calls};
}

test('lost submit response recovers the confirmed operation without preparing or signing a second transfer', async (t) => {
  const {context, calls} = setup(t, true);
  await assert.rejects(sendCreatorOperation(withdrawal, context, {recover: true}), (error) => {
    assert.ok(error instanceof CreatorOperationRecoveryError, String(error));
    assert.match(error.recovery.operationId, /^op_[a-f0-9]{32}$/);
    assert.equal(error.recovery.operationId, calls.submitted[0]);
    return true;
  });
  const receipt = await sendCreatorOperation(withdrawal, context, {recover: {operationId: calls.submitted[0]!}});
  assert.equal(receipt.txHash, hash);
  assert.equal(calls.signed, 1);
  assert.equal(calls.status, 1);
  assert.deepEqual(calls.prepared, calls.submitted);
  assert.equal(calls.prepared.length, 1);
  assert.equal(calls.quotes, 1);
});

test('a retry of a prepared operation keeps its original ID and fee fields', async (t) => {
  const {context, calls} = setup(t, false);
  await assert.rejects(sendCreatorOperation(withdrawal, context, {recover: true}), CreatorOperationRecoveryError);
  const receipt = await sendCreatorOperation(withdrawal, context, {recover: true});
  assert.equal(receipt.txHash, hash);
  assert.deepEqual(calls.prepared, calls.submitted);
  assert.equal(calls.submitted.length, 2);
  assert.equal(calls.submitted[0], calls.submitted[1]);
  assert.equal(calls.quotes, 1);
});

test('a higher quote aborts before preparing, signing, or submitting a withdrawal', async (t) => {
  const {context, calls} = setup(t, true);
  await assert.rejects(sendCreatorOperation(withdrawal, context, {
    recover: true, feeCeiling: {gasLimit: 30_000n, maxFeePerGas: '0xa', maxPriorityFeePerGas: '0x2'},
  }), /fee ceiling rose.*Nothing was signed/);
  assert.equal(calls.prepared.length, 0);
  assert.equal(calls.signed, 0);
  assert.equal(calls.submitted.length, 0);
});

test('a sponsorship-only command cannot sign a saved self-paid operation', async (t) => {
  const {context, calls} = setup(t, false);
  const sponsoredCall = {...withdrawal, value: '0x0'} as const;
  creatorOperationJournal(wallet, sponsoredCall, context.accountPath).remember({
    operationId: `op_${'3'.repeat(32)}`, paymentMode: 'self-paid', gasLimit: 30_000,
    maxFeePerGas: '0xc', maxPriorityFeePerGas: '0x2',
  });
  await assert.rejects(sendCreatorOperation(sponsoredCall, {...context, requireSponsorship: true}, {recover: true}),
    /saved operation uses self-payment.*Nothing was signed/);
  assert.equal(calls.prepared.length, 0);
  assert.equal(calls.signed, 0);
  assert.equal(calls.submitted.length, 0);
});

test('a recovery-only request cannot start or adopt another transfer if its saved operation is gone', async (t) => {
  const {context, calls} = setup(t, true);
  const operationId = `op_${'4'.repeat(32)}`;
  const isOriginalRecovery = (error: unknown) =>
    error instanceof CreatorOperationRecoveryError && error.recovery.operationId === operationId;
  await assert.rejects(sendCreatorOperation(withdrawal, context, {recover: {operationId}}), isOriginalRecovery);
  creatorOperationJournal(wallet, withdrawal, context.accountPath).remember({
    operationId: `op_${'5'.repeat(32)}`, paymentMode: 'self-paid', gasLimit: 30_000,
    maxFeePerGas: '0xc', maxPriorityFeePerGas: '0x2',
  });
  await assert.rejects(sendCreatorOperation(withdrawal, context, {recover: {operationId}}), isOriginalRecovery);
  assert.deepEqual(calls, {prepared: [], submitted: [], signed: 0, status: 0, quotes: 0});
});

test('the recovery journal claims one operation per intent and cannot delete a later claim', (t) => {
  const {context} = setup(t, true);
  const journal = creatorOperationJournal(wallet, withdrawal, context.accountPath);
  const first = {operationId: `op_${'1'.repeat(32)}`, paymentMode: 'sponsored', gasLimit: 30_000} as const;
  const later = {...first, operationId: `op_${'2'.repeat(32)}`};
  assert.deepEqual(journal.remember(first), first);
  assert.deepEqual(journal.remember(later), first);
  journal.forget(first.operationId);
  assert.deepEqual(journal.remember(later), later);
  journal.forget(first.operationId);
  assert.deepEqual(journal.read(), later);
});


function setupSponsored(t: TestContext, network: number, estimate: bigint) {
  const {context, calls} = setup(t, true);
  context.chainId = network;
  context.requireSponsorship = true;
  Object.assign(context.publicClient, {chain: {id: network}, estimateGas: async () => estimate});
  context.account.capabilities = {
    wallet: true, sponsorship: true, sponsoredChains: [network], selfPayment: false,
  };
  const tx: PreparedTx = {...withdrawal, op: 'store-content', value: '0x0', chainId: network};
  return {context, calls, tx};
}

function failedOperation(operationId: string, errorCode: string): CreatorOperation {
  return {
    operationId, state: 'failed', chainId: 84_532, walletId: 'wallet', paymentMode: 'sponsored',
    transactionHash: null, providerTransactionId: null, userOperationHash: null, errorCode,
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

test('a proven no-broadcast permits a new reviewed operation with a new ID', async (t) => {
  const {context, calls, tx} = setupSponsored(t, 84_532, 100_000n);
  context.api.submit = async (id) => failedOperation(id, 'provider_transaction_not_broadcast');
  for (const candidate of [tx, {...tx, data: '0x1234' as const}]) {
    await assert.rejects(sendCreatorOperation(candidate, context, {recover: true}), (error) => {
      assert.ok(error instanceof CreatorOperationRecoveryError, String(error));
      assert.equal(error.recovery.nextAction, 'review_and_retry');
      return true;
    });
  }
  assert.equal(calls.signed, 2);
  assert.notEqual(calls.prepared[0], calls.prepared[1]);
});

test('changing calldata cannot bypass a pending wallet operation', async (t) => {
  const {context, calls, tx} = setupSponsored(t, 84_532, 100_000n);
  context.api.submit = async (id) => failedOperation(id, 'provider_transaction_failed');
  context.api.getOperation = async (id) => failedOperation(id, 'provider_transaction_failed');
  const expectHold = (error: unknown) => {
    assert.ok(error instanceof CreatorOperationRecoveryError, String(error));
    assert.equal(error.recovery.nextAction, 'check_status');
    assert.equal(error.recovery.operationId, calls.prepared[0]);
    return true;
  };
  await assert.rejects(sendCreatorOperation(tx, context, {recover: true}), expectHold);
  await assert.rejects(sendCreatorOperation({...tx, data: '0x1234'}, context, {recover: true}), expectHold);
  assert.equal(calls.prepared.length, 1);
  assert.equal(calls.signed, 1);
});

test('a legacy journal on the same wallet and chain blocks a regrouped call', async (t) => {
  const {context, calls, tx} = setupSponsored(t, 84_532, 100_000n);
  const legacyIntent = createHash('sha256').update(JSON.stringify([
    wallet, tx.chainId, tx.to, '0', tx.data,
  ])).digest('hex');
  const legacySlot = join(dirname(context.accountPath!), 'pending-creator-operations', legacyIntent);
  const oldId = `op_${'f'.repeat(32)}`;
  mkdirSync(legacySlot, {recursive: true});
  writeFileSync(join(legacySlot, oldId), JSON.stringify({operationId: oldId, gasLimit: 125_000, paymentMode: 'sponsored'}));
  context.api.getOperation = async (id) => ({...failedOperation(id, 'provider_submission_unknown'), state: 'unknown'});
  await assert.rejects(sendCreatorOperation({...tx, data: '0x1234'}, context, {recover: true}), (error) => {
    assert.ok(error instanceof CreatorOperationRecoveryError, String(error));
    assert.equal(error.recovery.operationId, oldId);
    assert.equal(error.recovery.nextAction, 'check_status');
    return true;
  });
  assert.equal(calls.prepared.length, 0);
  assert.equal(calls.signed, 0);
});

test('a changed-call receipt miss retains the earlier ID and hash', async (t) => {
  const {context, calls, tx} = setupSponsored(t, 84_532, 100_000n);
  const earlier = {operationId: `op_${'f'.repeat(32)}`, gasLimit: 125_000, paymentMode: 'sponsored'} as const;
  creatorOperationJournal(wallet, tx, context.accountPath).remember(earlier);
  context.api.getOperation = async (id) => ({...failedOperation(id, 'unused'), state: 'confirmed', transactionHash: hash});
  context.publicClient.waitForTransactionReceipt = async () => { throw new Error('fixture RPC miss'); };
  await assert.rejects(sendCreatorOperation({...tx, data: '0x1234'}, context, {recover: true}), (error) => {
    assert.ok(error instanceof CreatorOperationRecoveryError, String(error));
    assert.equal(error.recovery.operationId, earlier.operationId);
    assert.equal(error.recovery.transactionHash, hash);
    assert.equal(error.recovery.nextAction, 'verify_receipt');
    return true;
  });
  assert.equal(calls.prepared.length, 0);
  assert.equal(calls.signed, 0);
});

test('read-only status distinguishes confirmed without a hash from a documented revert', async () => {
  const id = 'op_status';
  const env = {ABX_SERVICES_API_KEY: 'fixture', ABX_CREATORS_API_URL: 'https://fixture.example'};
  const reverted = failedOperation(id, 'provider_transaction_execution_reverted');
  for (const [operation, nextAction] of [
    [{...reverted, state: 'confirmed', errorCode: null}, 'check_status'],
    [reverted, 'review_reverted'],
  ] as const) {
    const status = await sponsoredOperationStatus('base-sepolia', id, {
      env, fetchImpl: async () => Response.json({operation}),
    });
    assert.equal(status.nextAction, nextAction);
  }
});

for (const [network, estimate] of [
  [8_453, 12_400_000n],
  [84_532, 12_160_000n],
  [42_161, 12_400_000n],
  [421_614, 12_160_000n],
] as const) {
  test(`oversized sponsorship stops before preparing or signing on ${network}`, async (t) => {
    const {context, calls, tx} = setupSponsored(t, network, estimate);
    // Also cover provider-selected sponsorship when the caller does not require it.
    context.requireSponsorship = network !== 42_161;
    await assert.rejects(sendCreatorOperation(tx, context, {recover: true}), (error) => {
      assert.ok(error instanceof CreatorSponsorshipGasLimitError);
      assert.equal(error.gas, estimate * 125n / 100n);
      assert.equal(error.limit, 12_500_000n);
      return true;
    });
    assert.deepEqual(calls.prepared, []);
    assert.deepEqual(calls.submitted, []);
    assert.equal(calls.signed, 0);
    assert.equal(creatorOperationJournal(wallet, tx, context.accountPath).read(), undefined);
  });
}

test('a sponsored estimate at the budget reaches prepare with the padded limit intact', async (t) => {
  const {context, tx} = setupSponsored(t, 84_532, BigInt(SPONSORED_CALL_GAS_BUDGET));
  const stop = new Error('stop after inspecting prepare');
  context.api.prepare = async (input) => {
    assert.equal(input.gasLimit, 12_500_000);
    assert.equal(input.paymentMode, undefined);
    throw stop;
  };
  await assert.rejects(sendCreatorOperation(tx, context), (error) => error === stop);
});

test('an eligible but self-paid request on a sponsored chain retains its actual gas estimate', async (t) => {
  const {context, tx} = setupSponsored(t, 42_161, 12_400_000n);
  context.requireSponsorship = false;
  context.account.capabilities.selfPayment = true;
  context.account.capabilities.walletChains = [42_161];
  const stop = new Error('stop after inspecting prepare');
  context.api.prepare = async (input) => {
    assert.equal(input.paymentMode, 'self-paid');
    assert.equal(input.gasLimit, 15_500_000);
    throw stop;
  };
  await assert.rejects(sendCreatorOperation(tx, context), (error) => error === stop);
});
