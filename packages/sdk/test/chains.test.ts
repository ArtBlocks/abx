import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_CHAIN_KEYS,
  chainById,
  DEFAULT_CHAIN_KEY,
  KNOWN_CHAIN_KEYS,
  redactRpcUrl,
  redactRpcUrlsInText,
  resolveChain,
  resolveRpcUrls,
} from '../src/chains.js';
import {CHAIN_SUPPORT, chainSupportByKey, isChainSelectable} from '../src/chain-support.js';

test('chain registry separates recognized networks from selectable networks', () => {
  assert.equal(DEFAULT_CHAIN_KEY, 'base-sepolia');
  assert.deepEqual(ALL_CHAIN_KEYS, [
    'base-sepolia',
    'sepolia',
    'robinhood-testnet',
    'arbitrum-sepolia',
    'base',
    'robinhood',
    'ethereum',
    'arbitrum',
    'tempo-moderato',
    'tempo',
    'monad-testnet',
    'monad',
  ]);
  assert.deepEqual(KNOWN_CHAIN_KEYS, [
    'base-sepolia',
    'sepolia',
    'robinhood-testnet',
    'arbitrum-sepolia',
    'base',
    'robinhood',
    'ethereum',
    'arbitrum',
    'tempo-moderato',
    'tempo',
    'monad-testnet',
    'monad',
  ]);
  assert.equal(CHAIN_SUPPORT.filter(isChainSelectable).length, 12);
  assert.equal(chainSupportByKey('tempo-moderato')?.supportLevel, 'experimental');
  assert.equal(chainSupportByKey('tempo')?.supportLevel, 'beta');
  assert.equal(chainSupportByKey('tempo-moderato')?.contractStatus, 'deployed');
  assert.equal(chainSupportByKey('tempo')?.contractStatus, 'deployed');
  assert.equal(chainSupportByKey('tempo-moderato')?.pairedChain, 'tempo');
  assert.equal(chainSupportByKey('tempo')?.pairedChain, 'tempo-moderato');
  assert.equal(chainSupportByKey('robinhood-testnet')?.contractStatus, 'deployed');
  assert.equal(chainSupportByKey('robinhood-testnet')?.supportLevel, 'experimental');
  assert.equal(chainSupportByKey('arbitrum-sepolia')?.contractStatus, 'deployed');
  assert.equal(chainSupportByKey('arbitrum-sepolia')?.supportLevel, 'supported');
  assert.equal(chainSupportByKey('base')?.contractStatus, 'deployed');
  assert.equal(chainSupportByKey('base')?.supportLevel, 'supported');
  assert.equal(chainSupportByKey('robinhood')?.contractStatus, 'deployed');
  assert.equal(chainSupportByKey('robinhood')?.supportLevel, 'beta');
  assert.equal(chainSupportByKey('ethereum')?.contractStatus, 'deployed');
  assert.equal(chainSupportByKey('ethereum')?.supportLevel, 'supported');
  assert.equal(chainSupportByKey('arbitrum')?.contractStatus, 'deployed');
  assert.equal(chainSupportByKey('arbitrum')?.supportLevel, 'supported');
});

test('registry ids agree with viem chain metadata, including disabled production networks', () => {
  for (const support of CHAIN_SUPPORT) {
    assert.equal(resolveChain(support.key).id, support.chainId);
    assert.equal(chainById(support.chainId)?.id, support.chainId);
  }
});

test('Robinhood Chain Testnet has a keyless default RPC ready for qualification', () => {
  assert.deepEqual(resolveRpcUrls('robinhood-testnet'), [
    'https://rpc.testnet.chain.robinhood.com',
    'https://robinhood-sepolia-rpc.publicnode.com',
  ]);
});

test('Arbitrum networks have keyless default RPCs', () => {
  assert.deepEqual(resolveRpcUrls('arbitrum-sepolia'), [
    'https://sepolia-rollup.arbitrum.io/rpc',
    'https://arbitrum-sepolia-rpc.publicnode.com',
  ]);
  assert.deepEqual(resolveRpcUrls('arbitrum'), [
    'https://arb1.arbitrum.io/rpc',
    'https://arbitrum-one-rpc.publicnode.com',
  ]);
});

test('Ethereum has independent keyless default RPCs', () => {
  assert.deepEqual(resolveRpcUrls('ethereum'), [
    'https://ethereum-rpc.publicnode.com',
    'https://eth.drpc.org',
  ]);
});

test('Base has keyless default RPCs', () => {
  assert.deepEqual(resolveRpcUrls('base'), ['https://mainnet.base.org', 'https://base-rpc.publicnode.com']);
});

test('Robinhood Chain has a keyless default RPC for beta access', () => {
  assert.deepEqual(resolveRpcUrls('robinhood'), [
    'https://rpc.mainnet.chain.robinhood.com',
    'https://robinhood-rpc.publicnode.com',
  ]);
});

test('Monad Testnet is experimental and Monad mainnet is a production beta', () => {
  const testnet = chainSupportByKey('monad-testnet')!;
  const mainnet = chainSupportByKey('monad')!;
  assert.equal(testnet.pairedChain, mainnet.key);
  assert.equal(mainnet.pairedChain, testnet.key);
  assert.equal(testnet.contractStatus, 'deployed');
  assert.equal(testnet.supportLevel, 'experimental');
  assert.equal(mainnet.contractStatus, 'deployed');
  assert.equal(mainnet.supportLevel, 'beta');
  assert.equal(isChainSelectable(testnet), true);
  assert.equal(isChainSelectable(mainnet), true);
  assert.equal(resolveChain(mainnet.key).nativeCurrency.symbol, 'MON');
  assert.deepEqual(resolveRpcUrls(mainnet.key), ['https://rpc.monad.xyz']);
  assert.equal(resolveChain(testnet.key).nativeCurrency.symbol, 'MON');
  assert.deepEqual(resolveRpcUrls(testnet.key), ['https://testnet-rpc.monad.xyz']);
});

test('Tempo networks have keyless default RPCs and are both selectable', () => {
  assert.deepEqual(resolveRpcUrls('tempo-moderato'), ['https://rpc.moderato.tempo.xyz']);
  assert.deepEqual(resolveRpcUrls('tempo'), ['https://rpc.tempo.xyz']);
  assert.equal(isChainSelectable(chainSupportByKey('tempo-moderato')!), true);
  assert.equal(isChainSelectable(chainSupportByKey('tempo')!), true);
});

test('Tempo networks expose the genesis Multicall3 to viem', () => {
  for (const key of ['tempo-moderato', 'tempo']) {
    assert.deepEqual(resolveChain(key).contracts?.multicall3, {
      address: '0xcA11bde05977b3631167028862bE2a173976CA11',
      blockCreated: 0,
    });
  }
});

test('redactRpcUrlsInText removes credential-bearing configured endpoints from upstream errors', () => {
  const rpc = 'https://rpc.example/v2/super-secret-api-key?tenant=private';
  const input = `HTTP request failed at ${rpc}\nURL: ${rpc}`;
  const output = redactRpcUrlsInText(input, [rpc]);
  assert.equal(output.includes(rpc), false);
  assert.equal(output.includes('super-secret-api-key'), false);
  assert.equal(output, `HTTP request failed at ${redactRpcUrl(rpc)}\nURL: ${redactRpcUrl(rpc)}`);
});

test('redactRpcUrlsInText handles overlapping endpoints longest-first', () => {
  const base = 'https://rpc.example/v2';
  const keyed = `${base}/secret-key`;
  const output = redactRpcUrlsInText(`failed ${keyed}`, [base, keyed]);
  assert.equal(output.includes('secret-key'), false);
});
