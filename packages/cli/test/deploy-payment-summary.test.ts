import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {CreatorAccount} from '@artblocks/abx-sdk';
import {deployPaymentSummary} from '../src/deploy-sponsorship.js';

const account = (capabilities: Partial<CreatorAccount['capabilities']>) =>
  ({capabilities: {wallet: true, sponsorship: false, sponsoredChains: [], ...capabilities}}) as CreatorAccount;

test('sponsored-only account: no self-payment is implied', () => {
  const text = deployPaymentSummary(8453, account({sponsorship: true, sponsoredChains: [8453]}));
  assert.match(text, /eligible zero-value transactions use sponsorship/);
  assert.match(text, /on this network/);
});

test('self-payment-capable account: names self-payment and the submission quote', () => {
  const both = deployPaymentSummary(8453, account({
    sponsorship: true, sponsoredChains: [8453], selfPayment: true, walletChains: [8453],
  }));
  assert.match(both, /creator wallet may pay fees/);
  assert.match(both, /zero-value transactions can use sponsorship/);
  assert.match(both, /chosen at submission from the fee quote/);
  const selfOnly = deployPaymentSummary(1, account({selfPayment: true, walletChains: [1]}));
  assert.match(selfOnly, /creator wallet pays fees/);
  assert.match(selfOnly, /checks funds at submission/);
  // self-payment enabled elsewhere does not leak onto this network
  assert.match(deployPaymentSummary(1, account({selfPayment: true, walletChains: [8453]})), /neither/);
});
