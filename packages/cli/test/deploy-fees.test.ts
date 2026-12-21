import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {PublicClient} from '@artblocks/abx-sdk';
import {deployFeeLines, estimateDeployFees} from '../src/deploy-fees.js';

const client = (getGasPrice: () => Promise<bigint>): PublicClient => ({getGasPrice}) as unknown as PublicClient;

for (const chainId of [42_431, 4_217]) {
  test(`deploy fee preview for Tempo ${chainId} reports USD with no ETH estimate`, async () => {
    const estimate = await estimateDeployFees(client(async () => 1_000_000_000_000n), {
      chainId, account: null, roughGas: 100_000n,
    });
    const {quote, ...legacy} = estimate;
    assert.equal(quote?.status, 'available');
    assert.deepEqual(legacy, {ethApprox: null, gasApprox: '100000', usdApprox: '0.1'});
    assert.match(deployFeeLines(estimate).join('\n'), /0\.1 USD.*TIP-20/);
    assert.doesNotMatch(deployFeeLines(estimate).join('\n'), /\bETH\b/);
  });
}

test('an unavailable Tempo gas price does not appear as a zero-cost estimate', async () => {
  const estimate = await estimateDeployFees(client(async () => { throw new Error('RPC unavailable'); }), {
    chainId: 42_431, account: null, roughGas: 100_000n,
  });
  const {quote, ...legacy} = estimate;
  assert.deepEqual(legacy, {ethApprox: null, gasApprox: '100000', usdApprox: null});
  assert.equal(quote?.reason, 'rpc-failure');
  assert.match(deployFeeLines(estimate).join('\n'), /Fee estimate unavailable.*RPC/);
});

test('a prepared Moderato image deployment quotes RPC gas and distinguishes wallet pricing', async () => {
  const account = '0x1111111111111111111111111111111111111111';
  const mock = {
    getGasPrice: async () => 1_000_000_000_000n,
    estimateGas: async ({account: signer, data}: {account: string; data: string}) => {
      assert.equal(signer, account);
      assert.equal(data, '0x1234');
      return 123_000n;
    },
  } as unknown as PublicClient;
  const estimate = await estimateDeployFees(mock, {
    chainId: 42_431, account,
    transactions: [{chainId: 42_431, op: 'deploy', to: account, data: '0x1234', value: '0x0', summary: 'Test', fields: {}}],
  });
  const {quote, ...legacy} = estimate;
  assert.deepEqual(legacy, {ethApprox: null, gasApprox: '123000', usdApprox: '0.123'});
  assert.equal(quote?.status, 'available');
  assert.match(deployFeeLines(estimate).join('\n'), /wallet may quote a different gas price or priority fee/);
});

test('legacy non-Base deploy fee previews retain their ETH fields and display', async () => {
  const estimate = await estimateDeployFees(client(async () => 1_000_000_000_000n), {
    chainId: 1, account: null, roughGas: 100_000n,
  });
  const {quote, ...legacy} = estimate;
  assert.deepEqual(legacy, {ethApprox: '0.10000', gasApprox: '100000'});
  assert.equal(quote?.status, 'available');
  assert.match(deployFeeLines(estimate).join('\n'), /0\.10000 ETH/);
});

test('Monad Testnet estimates use MON and preserve the meaning of ethApprox', async () => {
  const estimate = await estimateDeployFees(client(async () => 100_000_000_000n), {
    chainId: 10_143, account: null, roughGas: 200_000n,
  });
  assert.equal(estimate.ethApprox, null);
  assert.deepEqual(estimate.nativeFee, {symbol: 'MON', amount: '0.02'});
  assert.match(deployFeeLines(estimate).join('\n'), /~0\.02 MON/);
});
