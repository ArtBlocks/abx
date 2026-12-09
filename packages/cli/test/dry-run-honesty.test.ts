// Dry-run answers must not mislead: an over-limit image is refused up front (nothing planned), the
// "inline it instead" hint is bounded by the real gas estimate (withheld without one), and the tokenURI read-cost
// warning reaches `--json` consumers via plan.warnings.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname, resolve} from 'node:path';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {INLINE_FIELD_GAS_PER_BYTE, inlineSvgFitsEstimate} from '../src/commands/deploy.js';
import {MEASURED_ESTIMATE_GAS_ALLOWANCE} from '@artblocks/abx-sdk';
import {computeContentPlan, guardOnChainSize, previewImageStaging, __setRpcGasCapForTest} from '../src/ownerops.js';

const MAIN = resolve(dirname(fileURLToPath(import.meta.url)), '../src/main.ts');
const RPC_FIXTURE = resolve(import.meta.dirname, 'fixtures/mock-rpc-fetch.mjs');
const FOR = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
// eslint-disable-next-line no-control-regex
const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, '');

function run(args: string[], overrides: NodeJS.ProcessEnv = {}): Promise<{code: number; stdout: string; stderr: string}> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ABX_CHAIN: 'sepolia',
    ABX_DEPLOYER_PK: '',
    ABX_RPC_URLS_SEPOLIA: 'http://rpc.mock.invalid',
    ABX_NO_UPDATE_CHECK: '1',
    ...overrides,
  };
  delete env.ABX_PUBLIC_BASE_URL;
  return new Promise((res) => {
    execFile(process.execPath, ['--import', 'tsx', '--import', RPC_FIXTURE, MAIN, ...args], {env, timeout: 90_000, maxBuffer: 64 * 1024 * 1024}, (err, stdout, stderr) => {
      const code = err && typeof (err as {code?: number}).code === 'number' ? (err as {code: number}).code : err ? 1 : 0;
      res({code, stdout: stdout.trim(), stderr: stripAnsi(stderr)});
    });
  });
}

/** An SVG of exactly `bytes` bytes (padded inside a comment so it stays valid). */
function svgOf(bytes: number): string {
  const head = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><!--';
  const tail = '--><rect width="4" height="4"/></svg>';
  return head + 'x'.repeat(bytes - head.length - tail.length) + tail;
}

function tmpFile(name: string, data: string | Buffer): string {
  const p = resolve(mkdtempSync(resolve(tmpdir(), 'abx-dry-honest-')), name);
  writeFileSync(p, data);
  return p;
}

// The spawned CLI tests use a local RPC fixture.
test('computeContentPlan refuses a 10 MB image before any plan exists', () => {
  assert.throws(() => computeContentPlan(Buffer.alloc(10_000_000, 1), 'none'), /chunk limit[\s\S]*--compress gzip/);
  assert.throws(() => computeContentPlan(Buffer.alloc(10_000_000, 1), 'fastlz'), /chunk limit/, 'fastlz is no way out');
  assert.doesNotThrow(() => computeContentPlan(Buffer.alloc(8_000_000, 1), 'none'));
});

test('--compress gzip is a real way out: 10 MB of compressible bytes plans', () => {
  assert.doesNotThrow(() => computeContentPlan(Buffer.alloc(10_000_000, 1), 'gzip'));
});

test('inlineSvgFitsEstimate: no estimate, no hint', () => {
  assert.equal(inlineSvgFitsEstimate(10_000, null), false);
  assert.equal(inlineSvgFitsEstimate(0, null), false);
});

test('inlineSvgFitsEstimate: 10 KB with a ~1.5M staged estimate yes, 100 KB no', () => {
  assert.equal(inlineSvgFitsEstimate(10_000, 1_500_000n), true);
  assert.equal(inlineSvgFitsEstimate(100_000, 1_500_000n), false);
});

test('inlineSvgFitsEstimate: exactly 90% of the allowance is accepted, one byte over is refused', () => {
  const ninetyPercent = (BigInt(MEASURED_ESTIMATE_GAS_ALLOWANCE) * 9n) / 10n; // 15,099,494 (floor of 15,099,494.4)
  const bytes = 1_000;
  const staged = ninetyPercent - BigInt(bytes * INLINE_FIELD_GAS_PER_BYTE);
  assert.equal(inlineSvgFitsEstimate(bytes, staged), true, 'exactly at 90%');
  assert.equal(inlineSvgFitsEstimate(bytes + 1, staged), false, 'one byte over');
  assert.equal(inlineSvgFitsEstimate(bytes, staged + 1n), false, 'one gas over');
});

test('inlineSvgFitsEstimate: the per-byte model is the 715 gas/byte storage + calldata + log cost', () => {
  assert.equal(INLINE_FIELD_GAS_PER_BYTE, 715);
});

test('the inline bound uses the target chain’s storage pricing and estimate allowance', () => {
  assert.equal(inlineSvgFitsEstimate(15_000, 1_500_000n, 8453), true);
  assert.equal(inlineSvgFitsEstimate(15_000, 1_500_000n, 11_155_111), false);
});

test('guardOnChainSize and previewImageStaging route the read-cost warning to the sink, not stdout', async () => {
  __setRpcGasCapForTest({gasCap: null, label: null});
  const out: string[] = [];
  const realLog = console.log;
  const printed: string[] = [];
  console.log = (...a: unknown[]) => void printed.push(a.join(' '));
  try {
    assert.equal(await guardOnChainSize(500_000, 'big.svg', undefined, (line) => out.push(line)), true);
    await previewImageStaging(tmpFile('big.svg', svgOf(500_000)), 'none', (l) => out.push(l));
  } finally {
    console.log = realLog;
    __setRpcGasCapForTest(undefined);
  }
  assert.deepEqual(printed, [], 'nothing leaked to stdout');
  assert.ok(out.length >= 4 && out.every((l) => typeof l === 'string'));
  assert.match(stripAnsi(out.join('\n')), /reading tokenURI in ONE call costs/);
});

const deployArgs = (image: string, ...extra: string[]) =>
  ['deploy', '--for', FOR, '--name', 'X', '--symbol', 'XX', '--onchain-image', '--image', image, '--no-mint', ...extra];

test('a staged SVG preview only suggests an inline transaction when the RPC estimated the deploy', async () => {
  const svg = svgOf(1_000);
  const image = tmpFile('image.svg', svg);
  const args = deployArgs(image, '--dry-run', '--json');
  for (const unavailable of [false, true]) {
    const {code, stdout, stderr} = await run(args, {
      ABX_TEST_ESTIMATE_GAS_UNAVAILABLE: unavailable ? '1' : '',
      ABX_TEST_ESTIMATE_FORBIDDEN_HEX: Buffer.from(svg).toString('hex'),
    });
    assert.equal(code, 0, stderr);
    const payload = JSON.parse(stdout);
    assert.equal(payload.sent, false);
    assert.equal(payload.plan.estimate.quote.reason, 'missing-prerequisite');
    assert.match(stderr, /Fee estimate unavailable.*staging transaction/);
    assert.deepEqual(payload.plan.transactions.legs, ['onchain-image-staging', 'deploy']);
    const hints = payload.plan.warnings.filter((line: string) => line.includes('one-transaction alternative'));
    assert.equal(hints.length, unavailable ? 0 : 1);
    if (unavailable) {
      assert.doesNotMatch(stderr, /one-transaction alternative/);
    } else {
      assert.match(stderr, /one-transaction alternative:[^\n]*--onchain-uri[^\n]*--onchain-image/);
      assert.match(hints[0], /Estimated inline gas/);
      assert.doesNotMatch(hints[0], /\x1b/);
    }
  }
});

test('a 10 MB image is refused before anything is planned, in a dry run', async () => {
  const {code, stdout, stderr} = await run(deployArgs(tmpFile('big.svg', svgOf(10_000_000)), '--dry-run', '--json'));
  assert.notEqual(code, 0, stderr);
  assert.match(stderr + stdout, /chunk limit/);
  assert.match(stderr + stdout, /--compress gzip/);
  assert.doesNotMatch(stderr + stdout, /fastlz/i);
  assert.doesNotMatch(stdout, /"transactions"|"legs"/, 'no plan was emitted');
});

test('--json: a 500 KB on-chain image carries the tokenURI read-cost warning in plan.warnings', async () => {
  const {code, stdout, stderr} = await run(deployArgs(tmpFile('half-mb.svg', svgOf(500_000)), '--dry-run', '--json'));
  assert.equal(code, 0, stderr);
  const plan = JSON.parse(stdout).plan;
  assert.ok(
    plan.warnings.some((w: string) => /reading tokenURI in ONE call costs/.test(w)),
    `warnings: ${JSON.stringify(plan.warnings)}`,
  );
});

test('a real deploy rejects an impossible manifest before opening signing or bootstrapping the factory', async () => {
  const {code, stdout, stderr} = await run(deployArgs(tmpFile('big.svg', svgOf(10_000_000)), '--sign', '--confirm', '--json'));
  assert.notEqual(code, 0, stderr);
  assert.match(stderr, /382-chunk limit/);
  assert.doesNotMatch(stdout + stderr, /Trust anchor|About to stage|open (?:your )?wallet/i);
});
