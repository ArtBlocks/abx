import assert from 'node:assert/strict';
import test from 'node:test';
import type {Address, PublicClient} from '@artblocks/abx-sdk';
import {warnUnfunded} from '../src/commands/deploy.js';

test('sponsored deploys skip the native-balance and faucet preflight', async () => {
  let balanceReads = 0;
  const publicClient = {
    getBalance: async () => {
      balanceReads += 1;
      return 1n;
    },
  } as unknown as PublicClient;
  const wallet = '0x0000000000000000000000000000000000000001' as Address;

  await warnUnfunded(publicClient, wallet, 'sponsor');
  assert.equal(balanceReads, 0, 'the service-funded lane must not inspect or require wallet gas');

  await warnUnfunded(publicClient, wallet, 'send');
  assert.equal(balanceReads, 1, 'self-funded lanes still retain the native-balance preflight');
});

test('an empty Tempo fee-token preference is named as the token to fund, without an OUSD fallback', async () => {
  const pathUsd = '0x20c0000000000000000000000000000000000000';
  const tempoClient = (preference: string) =>
    ({
      chain: {id: 4_217},
      readContract: async ({functionName}: {functionName: string}) =>
        functionName === 'userTokens' ? preference : functionName === 'decimals' ? 6 : 0n,
    }) as unknown as PublicClient;
  const wallet = '0x0000000000000000000000000000000000000001' as Address;
  const warned = async (client: PublicClient) => {
    const lines: string[] = [];
    const prior = console.log;
    console.log = (...args: unknown[]) => lines.push(args.join(' '));
    try {
      await warnUnfunded(client, wallet, 'send');
    } finally {
      console.log = prior;
    }
    return lines.join('\n');
  };

  const preferred = await warned(tempoClient(pathUsd));
  assert.match(preferred, /fund that token \(its fee-token preference; Tempo does not fall back to pathUSD or OUSD\)/);
  assert.doesNotMatch(preferred, /fund pathUSD or OUSD/);

  assert.match(await warned(tempoClient('0x0000000000000000000000000000000000000000')), /fund pathUSD or OUSD, then sign/);
});
