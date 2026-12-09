import assert from 'node:assert/strict';
import test from 'node:test';
import type {CreatorAccount, PreparedTx, PublicClient} from '@artblocks/abx-sdk';
import {CreatorOperationRecoveryError, quoteCreatorPayment} from '@artblocks/abx-creator-wallet';
import {cmdAuth, parseWithdrawRequest, walletWithdraw, type WithdrawDeps} from '../src/commands/auth.js';
import type {SignOptions} from '../src/signer.js';

const wallet = '0x1111111111111111111111111111111111111111' as const;
const dest = '0x2222222222222222222222222222222222222222' as const;
const SEPOLIA = 11_155_111;
const ETH = 10n ** 18n;

const account = (capabilities: Partial<CreatorAccount['capabilities']> = {}): CreatorAccount => ({
  accountId: 'account',
  emailVerified: true,
  wallet: {address: wallet, provider: 'privy', providerAppId: 'app'},
  capabilities: {wallet: true, selfPayment: true, walletChains: [1, SEPOLIA], sponsorship: true, sponsoredChains: [8453], ...capabilities},
});

const client = (balance: bigint, chainId = SEPOLIA) =>
  ({
    chain: {id: chainId},
    getBalance: async () => balance,
    estimateGas: async () => 21_000n,
    estimateFeesPerGas: async () => ({maxFeePerGas: 10n, maxPriorityFeePerGas: 2n}),
  }) as unknown as PublicClient;

/** Fake service, RPC, and signing lane that record what the command asked for. */
function fakeDeps(opts: {account?: CreatorAccount; balance?: bigint; chainId?: number} = {}) {
  const calls = {accountReads: 0, clients: 0, sends: [] as Array<{tx: PreparedTx; opts: SignOptions}>};
  const deps: WithdrawDeps = {
    readAccount: async () => {
      calls.accountReads++;
      return opts.account ?? account();
    },
    publicClient: () => {
      calls.clients++;
      return client(opts.balance ?? 2n * ETH, opts.chainId);
    },
    sign: async (tx, signOpts) => {
      calls.sends.push({tx, opts: signOpts});
      return {txHash: `0x${'ab'.repeat(32)}`, prepared: tx, blockNumber: 7n, contractAddress: null};
    },
  };
  return {deps, calls};
}

/** Run with console.log captured: under --json the payload is the only thing on the captured log. */
async function quiet<T>(body: () => Promise<T>): Promise<{result: T; out: string[]}> {
  const out: string[] = [];
  const log = console.log;
  const write = process.stderr.write;
  console.log = (...args: unknown[]) => void out.push(args.map(String).join(' '));
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    return {result: await body(), out};
  } finally {
    console.log = log;
    process.stderr.write = write;
  }
}

test('withdraw sends exactly {to, value, data 0x} through the creator-wallet lane, paid by the wallet', async () => {
  const {deps, calls} = fakeDeps();
  const {out} = await quiet(() => walletWithdraw({to: dest, amount: '0.5', json: 'true'}, 'sepolia', deps));
  assert.equal(calls.sends.length, 1);
  const [{tx, opts}] = calls.sends;
  assert.deepEqual({chainId: tx.chainId, to: tx.to, value: tx.value, data: tx.data}, {
    chainId: SEPOLIA,
    to: dest,
    value: `0x${(ETH / 2n).toString(16)}`,
    data: '0x',
  });
  assert.equal(tx.gasFloor, undefined);
  assert.deepEqual(opts, {
    lane: 'sponsor', chainKey: 'sepolia', expectedSigner: wallet, yes: false,
    creatorSend: {recover: true, feeCeiling: {gasLimit: 26_250n, maxFeePerGas: '0xa', maxPriorityFeePerGas: '0x2'}},
  });
  // The lane quotes this exact tx; a transfer carrying ETH can only be self-paid, never sponsored.
  const payment = await quoteCreatorPayment(client(2n * ETH), account(), tx as PreparedTx & {to: `0x${string}`}, 26_250n);
  assert.equal(payment.mode, 'self-paid');
  const payload = JSON.parse(out.join('\n'));
  assert.equal(payload.sent, true);
  assert.equal(payload.value, (ETH / 2n).toString());
  assert.equal(payload.txHash, `0x${'ab'.repeat(32)}`);
});

test('withdraw exposes the operation ID when recovering an uncertain send with an empty balance', async () => {
  const {deps, calls} = fakeDeps({balance: 0n});
  const recovery = {operationId: 'op_pending', recoveryCommand: 'abx auth operation'};
  deps.pendingOperationId = () => recovery.operationId;
  deps.sign = async (_tx, options) => {
    assert.deepEqual(options.creatorSend, {recover: {operationId: recovery.operationId}});
    throw new CreatorOperationRecoveryError('submission uncertain', recovery);
  };
  const {out} = await quiet(async () => {
    await assert.rejects(walletWithdraw({to: dest, amount: '0.5', json: 'true'}, 'sepolia', deps), /submission uncertain/);
  });
  assert.equal(calls.clients, 0);
  assert.equal(JSON.parse(out.join('\n')).sent, null);
  assert.deepEqual(JSON.parse(out.join('\n')).recovery, recovery);
});

test('withdraw refuses without self-payment before any balance read, grant, or signature', async () => {
  for (const capabilities of [
    {selfPayment: false},
    {walletChains: [1]}, // self-payment exists, but not on this network
    {selfPayment: false, sponsorship: true, sponsoredChains: [SEPOLIA]}, // sponsorship never pays ETH transfers
  ]) {
    const {deps, calls} = fakeDeps({account: account(capabilities)});
    await assert.rejects(
      quiet(() => walletWithdraw({to: dest, amount: '0.1'}, 'sepolia', deps)),
      /must enable creator-wallet self-payment on Sepolia/,
    );
    assert.equal(calls.clients, 0);
    assert.equal(calls.sends.length, 0);
  }
});

test('withdraw --dry-run quotes payer, funds required, and fee cap without sending', async () => {
  const {deps, calls} = fakeDeps();
  const {out} = await quiet(() => walletWithdraw({to: dest, amount: '0.5', 'dry-run': 'true', json: 'true'}, 'sepolia', deps));
  assert.equal(calls.sends.length, 0);
  const payload = JSON.parse(out.join('\n'));
  assert.equal(payload.dryRun, true);
  assert.equal(payload.sent, false);
  assert.equal(payload.from, wallet);
  assert.equal(payload.to, dest);
  // gas = 21000 estimate × 1.25 buffer; funds = value + gas × maxFeePerGas.
  assert.equal(payload.gas, '26250');
  assert.deepEqual(payload.payment, {
    mode: 'self-paid',
    requiredBalance: (ETH / 2n + 26_250n * 10n).toString(),
    maxFeePerGas: '0xa',
    maxPriorityFeePerGas: '0x2',
  });

  const human = await quiet(() => walletWithdraw({to: dest, amount: '0.5', 'dry-run': 'true'}, 'sepolia', fakeDeps().deps));
  const text = human.out.join('\n');
  assert.match(text, /payer\s+creator wallet \(self-paid\)/);
  // 0.5 ETH + 26250 gas × 10 wei; fee cap 10 wei = 0.00000001 gwei.
  assert.match(text, /funds required ≈0\.5000000000002625 ETH; execution fee capped at 0\.00000001 gwei\/gas/);
  assert.match(text, /nothing was signed or sent/);
});

test('withdraw checks value plus fees before requesting signing access', async () => {
  const {deps, calls} = fakeDeps({balance: ETH / 2n + 1n});
  await assert.rejects(
    quiet(() => walletWithdraw({to: dest, amount: '0.5'}, 'sepolia', deps)),
    /for value plus fees/,
  );
  assert.equal(calls.sends.length, 0);
});

test('withdraw refuses a balance that does not exceed the amount, before quoting or signing', async () => {
  const {deps, calls} = fakeDeps({balance: ETH / 2n});
  await assert.rejects(quiet(() => walletWithdraw({to: dest, amount: '0.5'}, 'sepolia', deps)), /Fund the creator wallet/);
  assert.equal(calls.sends.length, 0);
});

test('withdraw rejects bad --to, zero/negative/malformed --amount, and the wallet itself', async () => {
  const bad: Array<[Record<string, string>, RegExp]> = [
    [{amount: '1'}, /--to <address> is required/],
    [{to: '0x1234', amount: '1'}, /not a valid address/],
    [{to: 'vitalik.eth', amount: '1'}, /not a valid address/],
    // Mixed case with a wrong EIP-55 checksum (the valid form is 0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed).
    [{to: '0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed', amount: '1'}, /not a valid address/],
    [{to: '0x0000000000000000000000000000000000000000', amount: '1'}, /must be a nonzero address/],
    [{to: dest}, /--amount <eth> is required/],
    [{to: dest, amount: '0'}, /greater than zero/],
    [{to: dest, amount: '0.000'}, /greater than zero/],
    [{to: dest, amount: '-1'}, /not a positive ETH amount/],
    [{to: dest, amount: '1e18'}, /not a positive ETH amount/],
    [{to: dest, amount: 'all'}, /not a positive ETH amount/],
    [{to: dest, amount: '0.0000000000000000001'}, /more than 18 decimal places/],
  ];
  for (const [flags, error] of bad) {
    assert.throws(() => parseWithdrawRequest(flags, 'sepolia'), error, JSON.stringify(flags));
    const {deps, calls} = fakeDeps();
    await assert.rejects(quiet(() => walletWithdraw(flags, 'sepolia', deps)), error);
    assert.equal(calls.accountReads, 0);
  }
  // A lowercase address and a correctly checksummed one are both accepted and sent checksummed.
  assert.equal(parseWithdrawRequest({to: '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed', amount: '.5'}, 'sepolia').to, '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed');
  assert.equal(parseWithdrawRequest({to: dest, amount: '1.000000000000000001'}, 'sepolia').value, ETH + 1n);

  const {deps, calls} = fakeDeps();
  await assert.rejects(
    quiet(() => walletWithdraw({to: wallet.toUpperCase().replace('0X', '0x'), amount: '1'}, 'sepolia', deps)),
    /is the creator wallet itself/,
  );
  assert.equal(calls.sends.length, 0);
});

test('withdraw refuses lane flags and other stray flags instead of ignoring them', async () => {
  const {deps, calls} = fakeDeps();
  await assert.rejects(quiet(() => walletWithdraw({to: dest, amount: '1', send: 'true'}, 'sepolia', deps)), /unrecognized flag\(s\): --send/);
  await assert.rejects(quiet(() => walletWithdraw({to: dest, amount: '1', all: 'true'}, 'sepolia', deps)), /unrecognized flag\(s\): --all/);
  assert.equal(calls.accountReads, 0);
});

test('withdraw on a production network needs --yes; a dry run does not', async () => {
  const {deps, calls} = fakeDeps({chainId: 1});
  await assert.rejects(quiet(() => walletWithdraw({to: dest, amount: '0.1'}, 'ethereum', deps)), /Refusing to withdraw on 'ethereum' without --yes/);
  assert.equal(calls.accountReads, 0);
  assert.equal(calls.sends.length, 0);
  await quiet(() => walletWithdraw({to: dest, amount: '0.1', 'dry-run': 'true'}, 'ethereum', deps));
  assert.equal(calls.sends.length, 0);
  await quiet(() => walletWithdraw({to: dest, amount: '0.1', yes: 'true'}, 'ethereum', deps));
  assert.equal(calls.sends.length, 1);
  assert.equal(calls.sends[0].opts.yes, true);
  assert.equal(calls.sends[0].tx.chainId, 1);
});

test('withdraw on Tempo surfaces the native-value refusal before reading the account', async () => {
  const {deps, calls} = fakeDeps();
  await assert.rejects(quiet(() => walletWithdraw({to: dest, amount: '1', yes: 'true'}, 'tempo', deps)), /Tempo rejects native-value payments.*Nothing was signed/);
  assert.equal(calls.accountReads, 0);
});

test('`abx auth wallet` without a subcommand still provisions; remote names and withdraw both parse', async () => {
  const saved = {key: process.env.ABX_SERVICES_API_KEY, url: process.env.ABX_CREATORS_API_URL, fetch: globalThis.fetch};
  process.env.ABX_SERVICES_API_KEY = 'test-key';
  process.env.ABX_CREATORS_API_URL = 'https://creators.example';
  const requests: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    requests.push(`${init?.method ?? 'GET'} ${String(input)}`);
    return new Response(JSON.stringify({address: wallet, provider: 'privy', providerAppId: 'app', created: false}), {
      status: 200,
      headers: {'content-type': 'application/json'},
    });
  }) as typeof fetch;
  try {
    for (const [args, flags] of [[['wallet'], {}], [['wallet', 'abx'], {}], [['wallet'], {remote: 'abx'}]] as const) {
      const {out} = await quiet(() => cmdAuth([...args], {...flags}));
      assert.match(out.join('\n'), new RegExp(`reusing creator wallet ${wallet}`));
    }
    assert.deepEqual(requests, Array(3).fill('POST https://creators.example/v1/wallet'));
    // `withdraw` is a subcommand, not a remote name: it reaches withdraw's own validation.
    await assert.rejects(cmdAuth(['wallet', 'withdraw'], {}), /--to <address> is required/);
    await assert.rejects(cmdAuth(['wallet', 'withdraw', 'abx'], {amount: '1'}), /--to <address> is required/);
    await assert.rejects(cmdAuth(['wallet', 'withdraw', 'abx', 'extra'], {}), /usage: abx auth wallet withdraw/);
    // Withdraw flags on the bare command are refused rather than ignored while the wallet is shown.
    await assert.rejects(cmdAuth(['wallet'], {to: dest, amount: '1'}), /--to, --amount belong to `abx auth wallet withdraw`/);
    for (const flag of ['dry-run', 'json', 'yes']) {
      await assert.rejects(cmdAuth(['wallet'], {[flag]: 'true'}), /belong to `abx auth wallet withdraw`/);
    }
    assert.equal(requests.length, 3);
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.ABX_SERVICES_API_KEY;
    else process.env.ABX_SERVICES_API_KEY = saved.key;
    if (saved.url === undefined) delete process.env.ABX_CREATORS_API_URL;
    else process.env.ABX_CREATORS_API_URL = saved.url;
  }
});
