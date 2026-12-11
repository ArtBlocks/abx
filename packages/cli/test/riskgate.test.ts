/**
 * The shared risk gate is the one choke point `runWrite`/`runMinterWrite`
 * (ownerops.ts) and the deploy family's resumed-setup send (main.ts) all route through now, instead
 * of each hand-rolling its own copy of "preview under --dry-run → optional --confirm → pick a lane
 * → sign". See riskgate.ts's module doc for the duplication this replaced.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {parseEther, zeroAddress, type Address, type Hex, type PublicClient} from 'viem';
import type {PreparedTx} from '@artblocks/abx-sdk';
import {confirmSend, gatedSend, laneFromFlags, previewSigner} from '../src/riskgate.js';
import {parseFlags, type Flags} from '../src/flags.js';

const SRC_DIR = resolve(import.meta.dirname, '../src');

/** Every `.ts` file directly under `src/`, plus `src/commands/*.ts` (`readdirSync` alone would
 *  silently stop covering the command bodies in the subdirectory).
 *  Returns paths relative to `SRC_DIR` (e.g. `flags.ts`, `commands/deploy.ts`) so callers' existing
 *  `file === 'x.ts'` exclusions keep working unchanged. */
function allSourceFiles(): string[] {
  const top = readdirSync(SRC_DIR).filter((f) => f.endsWith('.ts'));
  const cmds = readdirSync(resolve(SRC_DIR, 'commands'))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `commands/${f}`);
  return [...top, ...cmds];
}

// ── laneFromFlags: the one place --sign/--unsigned/default-send is decided ───

test('laneFromFlags: both creator-wallet spellings select the lane; conflicts name --embedded', () => {
  for (const flag of ['--embedded', '--sponsor']) {
    assert.equal(laneFromFlags(parseFlags([flag])), 'sponsor');
    assert.throws(
      () => laneFromFlags(parseFlags(['--sign', flag])),
      /pick ONE signing lane, not 2: --sign and --embedded\./,
    );
  }
});

test('laneFromFlags: default send; named wallet, sponsor, and cold lanes', () => {
  assert.equal(laneFromFlags({}), 'send');
  assert.equal(laneFromFlags({sign: 'true'}), 'sign');
  assert.equal(laneFromFlags({sponsor: 'true'}), 'sponsor');
  assert.equal(laneFromFlags({unsigned: 'true'}), 'unsigned');
  // `--sign --unsigned` used to resolve by precedence (unsigned won). It is refused now — see the
  // lane-flag tests at the bottom of this file for why a silent pick is the wrong answer.
  assert.throws(() => laneFromFlags({sign: 'true', unsigned: 'true'}), /pick ONE signing lane/);
});

test('previewSigner: hot lane derives the env-key account; explicit and non-hot lanes stay pinned', () => {
  const key = '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' as const;
  const derived = previewSigner({} as Flags, undefined, key);
  assert.match(derived ?? '', /^0x[0-9a-fA-F]{40}$/);
  const explicit = '0x0248A8d137bdAd8ed91D5Bf9eddcDC09d095b13C' as Address;
  assert.equal(previewSigner({} as Flags, explicit, key), explicit);
  assert.equal(previewSigner({sign: 'true'} as Flags, undefined, key), undefined);
  assert.equal(previewSigner({sponsor: 'true'} as Flags, undefined, key), undefined);
  assert.equal(previewSigner({unsigned: 'true'} as Flags, undefined, key), undefined);
  assert.equal(previewSigner({} as Flags, undefined, '0x1234'), undefined);
});

// ── confirmSend: every path that must NEVER stall a script or hang a test ────

test('confirmSend: not opted in (no --confirm) resolves immediately, no prompt', async () => {
  await confirmSend('would do the thing', {});
});

test('confirmSend: --confirm + --yes proceeds silently (never blocks an agent that already said yes)', async () => {
  await confirmSend('would do the thing', {confirm: 'true', yes: 'true'});
});

test('confirmSend: --confirm on non-TTY stdin (every test runner, every script/CI) proceeds silently', async () => {
  // The realistic non-interactive case: this test process's stdin is not a TTY, exactly like a
  // script or an agent driving the CLI — confirmSend must never wait on input that will never come.
  assert.ok(!process.stdin.isTTY, 'sanity: this test process must not be attached to a TTY');
  await confirmSend('would do the thing', {confirm: 'true'});
});

// ── gatedSend: the dry-run short-circuit must precede ANY chain access ───────

function preparedTx(overrides: Partial<PreparedTx> = {}): PreparedTx {
  return {
    op: 'test.op',
    to: '0x000000000000000000000000000000000000dEaD' as Address,
    data: '0x' as `0x${string}`,
    value: '0x0',
    chainId: 11155111,
    summary: 'Do the test thing',
    fields: {foo: 'bar'},
    ...overrides,
  };
}

test('gatedSend: --dry-run returns null without ever resolving a chain/signer (no network, no key)', async () => {
  // chainKey is deliberately garbage (not a real/known chain) and there's no signing key anywhere —
  // if the dry-run branch touched the network or the signer, this would throw. It must not.
  const result = await gatedSend(preparedTx(), {'dry-run': 'true'} as Flags, {chainKey: 'not-a-real-chain'});
  assert.equal(result, null);
});

test('gatedSend: --dry-run with a builder provider calls it with the expectedSigner (or the zero address), not a live signer', async () => {
  const priorKey = process.env.ABX_DEPLOYER_PK;
  delete process.env.ABX_DEPLOYER_PK;
  let seenSigner: Address | undefined;
  const provider = (signer: Address) => {
    seenSigner = signer;
    return preparedTx();
  };
  try {
    await gatedSend(provider, {'dry-run': 'true'} as Flags, {chainKey: 'not-a-real-chain'});
    assert.equal(seenSigner, zeroAddress); // no explicit signer or hot key → the preview falls back to zero

    await gatedSend(provider, {'dry-run': 'true'} as Flags, {chainKey: 'not-a-real-chain', expectedSigner: '0x0248A8d137bdAd8ed91D5Bf9eddcDC09d095b13C' as Address});
    assert.equal(seenSigner, '0x0248A8d137bdAd8ed91D5Bf9eddcDC09d095b13C');
  } finally {
    if (priorKey === undefined) delete process.env.ABX_DEPLOYER_PK;
    else process.env.ABX_DEPLOYER_PK = priorKey;
  }
});

// ── regression: zero ad-hoc `flags['dry-run']` reads outside flags.ts ────────
// isDryRun(flags) is the ONE place that truthiness is decided (flags.ts). Every write command used
// to (or, for the minter path and the deploy-code resume send, still could have) hand-rolled its own
// `!!flags['dry-run']` — a fresh one could always drift. Lint the source directly: nothing outside
// flags.ts's own definition may read the raw flag.
test('no cli/src module reads the raw `dry-run` flag directly — every read goes through isDryRun()', () => {
  const rawPattern = /flags\[['"]dry-run['"]\]/;
  for (const file of allSourceFiles()) {
    if (file === 'flags.ts') continue;
    const src = readFileSync(resolve(SRC_DIR, file), 'utf8');
    assert.doesNotMatch(src, rawPattern, `${file} reads flags['dry-run'] directly — use isDryRun(flags) from flags.ts instead`);
  }
});

// ── regression: the local indexer is memoized, not reconstructed per call site ─
test('no cli/src module outside config.ts constructs `new SelfHostIndexer(...)` — every site uses localIndexer()', () => {
  const rawPattern = /new SelfHostIndexer\(/;
  for (const file of allSourceFiles()) {
    if (file === 'config.ts') continue;
    const src = readFileSync(resolve(SRC_DIR, file), 'utf8');
    assert.doesNotMatch(src, rawPattern, `${file} constructs its own SelfHostIndexer — use localIndexer() from config.ts instead`);
  }
});

// ── a verdict field may not be OPTIMISTIC by default ──────────────────────────
//
// Three separate defects in one sweep, all the same shape: the tool asserted an outcome it had not
// established.
//   · `verify --remote --json` printed `"ok": true` while exiting 1 on a project the resolver had
//     never heard of — the payload is emitted early and printed in its FINAL state, so a throwing
//     path left the optimistic initializer standing.
//   · `replace-script --dry-run` reported `status: 'would-succeed'` for a send that then failed for
//     insufficient funds, because the verdict never considered whether the signer could pay.
//   · `lock-field --token 0` previewed success for a write that would freeze the wrong (empty)
//     scope, leaving the value the creator can see unfrozen — on a PERMANENT operation.
//
// `ok` is documented as the field CI gates on, so an un-earned `true` is the one answer these
// surfaces must never give: "could not determine" is not "fine". Detecting "is this object later
// emitted?" statically is unreliable, so this is a TRIPWIRE with an explicit allowlist instead: a
// NEW optimistic success literal fails the test until someone justifies it here. That forces the
// decision at review time, which is the step all three bugs skipped. Same shape as the accepted
// advisories in scripts/check-production-audit.mjs.
const EARNED_SUCCESS_LITERALS: Record<string, string> = {
  // Written only after the handler has actually done the work it is acknowledging.
  'signer.ts': 'HTTP acks returned at the END of a successful browser-sign handler',
  'remote.ts': 'returned after a successful remote fetch, describing what came back',
  // The verdict TYPE lives here, and the one construction site is reached only after simulation
  // AND (since the sweep) a balance check. Guarded by its own tests, not by optimism.
  'riskgate.ts': 'the would-succeed verdict type + its post-simulation construction site',
  // Carries the explanatory comment for the fail-closed initializer, not a literal verdict.
  'commands/project.ts': 'prose comment documenting why the initializer is fail-closed',
};

test('no NEW optimistic success verdict appears in cli/src without a justification', () => {
  const optimistic = /ok:\s*true|['"]would-succeed['"]/;
  const offenders: string[] = [];
  for (const file of allSourceFiles()) {
    const src = readFileSync(resolve(SRC_DIR, file), 'utf8');
    if (!optimistic.test(src)) continue;
    if (!(file in EARNED_SUCCESS_LITERALS)) offenders.push(file);
  }
  assert.deepEqual(
    offenders,
    [],
    `these files assert success by DEFAULT: ${offenders.join(', ')}.\n` +
      `A verdict must be earned, not initialized — a path that throws before the checks run would\n` +
      `otherwise leave a confident "ok"/"would-succeed" standing (see verify --remote --json, which\n` +
      `printed ok:true while exiting 1). Make the default fail-closed and set the verdict where the\n` +
      `evidence exists; if this site genuinely earns it, add it to EARNED_SUCCESS_LITERALS with why.`,
  );
});

// ── the lane flags the help advertises are the lane flags the parser accepts ──────────────────
//
// `--send` is the default lane and was documented by name in 25 help strings
// (alongside `--sign`, `--sponsor`, and `--unsigned`) while being the only one of
// the four that the deploy allowlist rejected. Typing what the help showed produced
// `unrecognized flag(s): --send` — the stray-flag guard, whose entire purpose is catching flags that
// would otherwise be silently ignored, firing on the tool's own documentation. Found by using the CLI
// as a cold reader of its own `--help`, which is the only way this class shows up.

test('laneFromFlags: --send is the hot/env lane, and bare is the same lane', () => {
  assert.equal(laneFromFlags({send: 'true'} as Flags), 'send');
  assert.equal(laneFromFlags({} as Flags), 'send');
  assert.equal(laneFromFlags({sign: 'true'} as Flags), 'sign');
  assert.equal(laneFromFlags({sponsor: 'true'} as Flags), 'sponsor');
  assert.equal(laneFromFlags({unsigned: 'true'} as Flags), 'unsigned');
});

test('laneFromFlags: a lane named with an EMPTY value still selects that lane', () => {
  // `--sign=` parses to `''`. Resolving lanes by truthiness sent that caller to the hot/env key —
  // they asked for a browser approval and would have got an unattended signature from the env key
  // instead, which is the only direction of this bug that costs anything. Presence selects.
  assert.equal(laneFromFlags({sign: ''} as Flags), 'sign');
  assert.equal(laneFromFlags({sponsor: ''} as Flags), 'sponsor');
  assert.equal(laneFromFlags({unsigned: ''} as Flags), 'unsigned');
  assert.equal(laneFromFlags({send: ''} as Flags), 'send');
});

test('laneFromFlags: two lane flags is refused, not silently resolved by precedence', () => {
  // The precedence order is an implementation detail. An agent assembling flags from two help lines
  // gets `--send --sign`, and silently picking the wallet page means a browser wait it reads as a
    // hang — so the refusal names all four lanes and what each does.
  for (const flags of [{send: '', sign: ''}, {send: '', sponsor: ''}, {sponsor: '', unsigned: ''}, {sign: '', unsigned: ''}, {send: '', sign: '', sponsor: '', unsigned: ''}]) {
    assert.throws(() => laneFromFlags(flags as Flags), /pick ONE signing lane/);
  }
});

test('every deploy family allowlist accepts the four lane flags its help documents', async () => {
  const {
    DEPLOY_FLAGS,
    DEPLOY_EDITION_FLAGS,
    DEPLOY_SERIES_FLAGS,
    DEPLOY_SERIES_EDITION_FLAGS,
    DEPLOY_CODE_FLAGS,
    DEPLOY_CODE_EDITION_FLAGS,
  } = await import('../src/commands/deploy.js');
  for (const [name, set] of [
    ['DEPLOY_FLAGS', DEPLOY_FLAGS],
    ['DEPLOY_EDITION_FLAGS', DEPLOY_EDITION_FLAGS],
    ['DEPLOY_SERIES_FLAGS', DEPLOY_SERIES_FLAGS],
    ['DEPLOY_SERIES_EDITION_FLAGS', DEPLOY_SERIES_EDITION_FLAGS],
    ['DEPLOY_CODE_FLAGS', DEPLOY_CODE_FLAGS],
    ['DEPLOY_CODE_EDITION_FLAGS', DEPLOY_CODE_EDITION_FLAGS],
  ] as Array<[string, Set<string>]>) {
    for (const lane of ['send', 'sign', 'sponsor', 'unsigned']) {
      assert.ok(set.has(lane), `${name} rejects --${lane}, which its own help advertises`);
    }
  }
});

// ── the dry-run simulation must never turn a preview into a failure ──────────
// `--dry-run` gained an eth_call simulation. It is a BONUS on top of the preview, so every way it can
// fail — an unknown chain, no network, no signer, a target with no code — must degrade to a printed
// "unknown", never an throw. The test above already covers the unknown-chain case implicitly (it
// would throw inside makePublicClient); this states the invariant on purpose so a future refactor
// that moves the client construction out of the guard fails here.
test('gatedSend: --dry-run still succeeds offline, against an unknown chain, WITH a signer set', async () => {
  const result = await gatedSend(preparedTx(), {'dry-run': 'true'} as Flags, {
    chainKey: 'not-a-real-chain',
    expectedSigner: '0x0248A8d137bdAd8ed91D5Bf9eddcDC09d095b13C' as Address,
  });
  assert.equal(result, null); // previewed and stopped — the simulation could not run, and that is fine
});

test('gatedSend: --dry-run --json emits the prepared transaction and simulation as data', async () => {
  const lines: string[] = [];
  const prior = console.log;
  console.log = (...args: unknown[]) => lines.push(args.map(String).join(' '));
  try {
    await gatedSend(preparedTx(), {'dry-run': 'true', json: 'true'} as Flags, {
      chainKey: 'not-a-real-chain',
      expectedSigner: '0x0248A8d137bdAd8ed91D5Bf9eddcDC09d095b13C' as Address,
    });
  } finally {
    console.log = prior;
  }
  assert.equal(lines.length, 1);
  const payload = JSON.parse(lines[0]!);
  assert.equal(payload.dryRun, true);
  assert.equal(payload.sent, false);
  assert.equal(payload.transaction.op, 'test.op');
  assert.equal(payload.transaction.fields.foo, 'bar');
  assert.equal(payload.simulation.status, 'unknown');
});

// ── simulateDryRun's affordability check: the honest three-state answer ──────
//
// A funded on-chain sweep hit a dry run that reported `"status": "would-succeed"` for a send whose
// real gas need was 49% above what the preview ever looked at — because the preview never checked
// whether the signer could PAY, only whether the call's logic would revert. These exercise the fix
// against a fake client (no network, no live RPC) that stands in for `pinGas`'s own gas selection —
// the exact function the real send uses — so "would-succeed" here means what a real send would do.

const SIGNER = '0x0248A8d137bdAd8ed91D5Bf9eddcDC09d095b13C' as Address;

/** A minimal fake satisfying every client method `simulateDryRun` calls (`getCode`, `estimateGas` via
 *  `pinGas`, `getGasPrice`, `getBalance`). Defaults describe an ordinary, affordable, already-deployed
 *  target; each test overrides only what it's exercising. */
function fakeClient(overrides: {
  getCode?: PublicClient['getCode'];
  estimateGas?: PublicClient['estimateGas'];
  getGasPrice?: PublicClient['getGasPrice'];
  getBalance?: PublicClient['getBalance'];
}): PublicClient {
  return {
    getCode: async () => '0x6080604052' as Hex,
    estimateGas: async () => 100_000n,
    getGasPrice: async () => 1_000_000_000n, // 1 gwei
    getBalance: async () => parseEther('10'),
    ...overrides,
  } as unknown as PublicClient;
}

async function dryRunSimulation(tx: PreparedTx, client: PublicClient): Promise<Record<string, unknown>> {
  const lines: string[] = [];
  const prior = console.log;
  console.log = (...args: unknown[]) => lines.push(args.map(String).join(' '));
  try {
    await gatedSend(tx, {'dry-run': 'true', json: 'true'} as Flags, {chainKey: 'sepolia', expectedSigner: SIGNER, client});
  } finally {
    console.log = prior;
  }
  return JSON.parse(lines[0]!).simulation;
}

async function sponsoredDryRunSimulation(tx: PreparedTx, client: PublicClient): Promise<Record<string, unknown>> {
  const lines: string[] = [];
  const prior = console.log;
  console.log = (...args: unknown[]) => lines.push(args.map(String).join(' '));
  try {
    await gatedSend(tx, {'dry-run': 'true', sponsor: 'true', json: 'true'} as Flags, {
      chainKey: 'base-sepolia',
      expectedSigner: SIGNER,
      client,
    });
  } finally {
    console.log = prior;
  }
  return JSON.parse(lines[0]!).simulation;
}

test('dry run: sufficient balance → would-succeed, carrying the REAL gas/cost (not gasFloor) so the send it previews can be trusted', async () => {
  const simulation = await dryRunSimulation(preparedTx(), fakeClient({}));
  assert.equal(simulation.status, 'would-succeed');
  // pinGas trusts a plausible estimate plus 25% headroom — the exact number `makeHotSender` would
  // send with, not a re-derived guess.
  assert.equal(simulation.estimatedGas, String((100_000n * 125n) / 100n));
  assert.ok(BigInt(simulation.balanceWei as string) >= BigInt(simulation.estimatedCostWei as string));
});

test('dry run: insufficient balance → would-revert, naming "insufficient funds" with the real numbers, never would-succeed', async () => {
  const simulation = await dryRunSimulation(preparedTx(), fakeClient({getBalance: async () => 1n}));
  assert.equal(simulation.status, 'would-revert');
  assert.match(simulation.reason as string, /insufficient funds/i);
  assert.match(simulation.reason as string, /short by/i);
  assert.equal(simulation.balanceWei, '1');
  assert.ok(BigInt(simulation.estimatedCostWei as string) > 1n);
});

const PATH_USD = '0x20c0000000000000000000000000000000000000';
const OUSD = '0x20c0000000000000000000006a37da5c996874be';

/** A Tempo fake. `fillTransaction` stands in for the node fill viem's `prepareTransactionRequest`
 *  uses for the fee ceiling the hot send signs; `balances` is keyed by lower-case token address;
 *  `preference` is the signer's FeeManager fee token. */
function fakeTempoClient(
  balances: Record<string, bigint>,
  opts: {chainId?: number; maxFeePerGas?: bigint; preference?: string; onFill?: (request: {gas?: bigint}) => void} = {},
): PublicClient {
  return {
    ...fakeClient({}),
    chain: {id: opts.chainId ?? 42_431},
    fillTransaction: async (request: {gas?: bigint}) => {
      opts.onFill?.(request);
      return {transaction: {maxFeePerGas: opts.maxFeePerGas ?? 2_400_000_000n, maxPriorityFeePerGas: 0n}};
    },
    readContract: async ({address, functionName}: {address: string; functionName: string}) =>
      functionName === 'userTokens' ? (opts.preference ?? zeroAddress)
        : functionName === 'balanceOf' ? (balances[address.toLowerCase()] ?? 0n)
          : 6,
  } as unknown as PublicClient;
}

test('dry run: Tempo reports TIP-20 fee-token units under feeToken, never as native wei', async () => {
  const tempoClient = (tokenBalance: bigint) => fakeTempoClient({[PATH_USD]: tokenBalance});
  // 125_000 gas × 1 gwei = 1.25e14 (1e18-scaled USD) = 125 units of a 6-decimal token; the signed
  // 2.4 gwei ceiling reserves 300.
  const ok = await dryRunSimulation(preparedTx(), tempoClient(1_000_000n));
  assert.equal(ok.status, 'would-succeed');
  assert.equal(ok.estimatedCostWei, undefined);
  assert.equal(ok.balanceWei, undefined);
  assert.deepEqual(ok.feeToken, {
    address: PATH_USD,
    decimals: 6,
    estimatedCost: '125',
    maxFee: '300',
    balance: '1000000',
  });

  const short = await dryRunSimulation(preparedTx(), tempoClient(1n));
  assert.equal(short.status, 'would-revert');
  assert.match(short.reason as string, /insufficient fee-token funds/);
  assert.equal(short.estimatedCostWei, undefined);
  assert.deepEqual(short.feeToken, {...(ok.feeToken as object), balance: '1'});

  const sponsored = await sponsoredDryRunSimulation(preparedTx(), tempoClient(0n));
  assert.equal(sponsored.status, 'unknown');
  assert.equal(sponsored.estimatedCostWei, undefined);
  assert.match(sponsored.reason as string, /USD in fees/);
});

test('dry run: a Tempo signer holding only OUSD is priced in OUSD, the token the protocol falls back to', async () => {
  const client = (ousdBalance: bigint) => fakeTempoClient({[OUSD]: ousdBalance}, {chainId: 4_217});
  const ok = await dryRunSimulation(preparedTx(), client(1_000_000n));
  assert.equal(ok.status, 'would-succeed');
  assert.deepEqual(ok.feeToken, {address: OUSD, decimals: 6, estimatedCost: '125', maxFee: '300', balance: '1000000'});

  const empty = await dryRunSimulation(preparedTx(), client(0n));
  assert.equal(empty.status, 'would-revert');
  assert.equal((empty.feeToken as {address: string}).address, PATH_USD);
  assert.match(empty.reason as string, /Fund pathUSD or OUSD/);
});

test('dry run: a short pathUSD fee-token preference is reported as the token to fund, never with an OUSD fallback', async () => {
  // The preference is charged as-is: holding OUSD does not help, so the dry run must not say it would.
  const simulation = await dryRunSimulation(
    preparedTx(),
    fakeTempoClient({[PATH_USD]: 200n, [OUSD]: 1_000_000n}, {chainId: 4_217, preference: PATH_USD}),
  );
  assert.equal(simulation.status, 'would-revert');
  assert.deepEqual(simulation.feeToken, {address: PATH_USD, decimals: 6, estimatedCost: '125', maxFee: '300', balance: '200'});
  assert.doesNotMatch(simulation.reason as string, /Fund pathUSD or OUSD/);
  assert.match(simulation.reason as string, /fee-token preference, which Tempo charges without falling back to pathUSD or OUSD/);
});

test('dry run: Tempo selects and checks the fee token against the signed max fee, not the gas price', async () => {
  // 200 pathUSD units cover 125_000 gas × the 1 gwei gas price (125) but not the 2.4 gwei ceiling
  // the send signs (300), so the protocol skips pathUSD.
  let filledGas: bigint | undefined;
  const withOusd = await dryRunSimulation(
    preparedTx(),
    fakeTempoClient({[PATH_USD]: 200n, [OUSD]: 1_000_000n}, {chainId: 4_217, onFill: (r) => (filledGas = r.gas)}),
  );
  assert.equal(filledGas, 125_000n, 'the fee ceiling is filled for the same pinned gas limit the send uses');
  assert.equal(withOusd.status, 'would-succeed');
  assert.equal((withOusd.feeToken as {address: string}).address, OUSD);

  const pathUsdOnly = await dryRunSimulation(preparedTx(), fakeTempoClient({[PATH_USD]: 200n}, {chainId: 4_217}));
  assert.equal(pathUsdOnly.status, 'would-revert');
  assert.deepEqual(pathUsdOnly.feeToken, {address: PATH_USD, decimals: 6, estimatedCost: '125', maxFee: '300', balance: '200'});
  assert.match(pathUsdOnly.reason as string, /reserves up to 0\.0003 USD/);
  assert.match(pathUsdOnly.reason as string, /short by 100 units/);
});

test('dry run: sponsored direct CREATE estimates exact initcode without treating the zero-balance creator wallet as the gas payer', async () => {
  let sawTarget: Address | undefined = SIGNER;
  const simulation = await sponsoredDryRunSimulation(
    preparedTx({to: null, data: '0x60006000f3'}),
    fakeClient({
      estimateGas: async (request) => {
        sawTarget = request.to;
        return 140_000n;
      },
      getBalance: async () => 0n,
    }),
  );
  assert.equal(sawTarget, undefined);
  assert.equal(simulation.status, 'unknown');
  assert.match(simulation.reason as string, /creator-wallet gas payment/i);
  assert.equal(simulation.estimatedGas, String((140_000n * 125n) / 100n));
  assert.equal(simulation.balanceWei, undefined);
});

test('dry run: explains when a padded estimate is too large for sponsorship', async () => {
  const simulation = await sponsoredDryRunSimulation(
    preparedTx({chainId: 84_532}),
    fakeClient({estimateGas: async () => 12_400_000n}),
  );
  assert.equal(simulation.status, 'unknown');
  assert.equal(simulation.estimatedGas, '15500000');
  assert.match(simulation.reason as string, /15500000.*12500000.*split it into smaller transactions/);
});

test('dry run: an estimate that never clears the transaction\'s own provable floor is "unknown", never collapsed into would-succeed or would-revert', async () => {
  // A non-zero gasFloor with an estimate that stays under it forever is exactly the refusal a real
  // send makes (GasEstimateBelowFloorError, execute.ts's pinGas) — this proves the preview reports
  // the SAME "cannot be determined safe" rather than guessing either way.
  const tx = preparedTx({gasFloor: `0x${(1_000_000).toString(16)}` as Hex});
  const simulation = await dryRunSimulation(tx, fakeClient({estimateGas: async () => 10n}));
  assert.equal(simulation.status, 'unknown');
  assert.match(simulation.reason as string, /below the/i);
  assert.equal(simulation.estimatedGas, undefined);
  assert.equal(simulation.estimatedCostWei, undefined);
});
