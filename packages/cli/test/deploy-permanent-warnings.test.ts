/**
 * Permanent-choice warnings in deploy previews.
 *
 * Two choices are permanent and easy to make by omission: a royalty cap of 0 (the cap can only go
 * down, so royalties can never be enabled) and deploying without a transfer validator (one can't be
 * added after deploy). Every deploy lane's dry-run must say so, in the human readout AND in
 * `plan.warnings`; the defaults (10% cap) must not warn about royalties.
 *
 * The CLI runs below preload `fixtures/mock-rpc-fetch.mjs`, a `fetch` stub standing in for the RPC (no
 * network, no local port). It answers the chain id, code lookups and the factory's address
 * prediction, and REVERTS every other call — exactly how a real validator answers the probe's
 * unknown-selector call, so `--721c recommended` passes the probe as "ok".
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname, resolve} from 'node:path';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {zeroAddress} from 'viem';
import {permanentChoiceWarnings} from '../src/commands/deploy.js';

const MAIN = resolve(dirname(fileURLToPath(import.meta.url)), '../src/main.ts');
const FOR = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const VALIDATOR = '0x721C0078c424B7A4a3b3d7a2A5c1B4d3a1E1Ef00';
// An empty home keeps the run independent of any creator account or config on the machine.
const HOME = mkdtempSync(resolve(tmpdir(), 'abx-permanent-home-'));
const MOCK_RPC = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/mock-rpc-fetch.mjs');

const ROYALTY_WARNING = 'permanent: royalties can never be enabled on this collection (the cap can only go down)';
// eslint-disable-next-line no-control-regex
const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, '');

function run(args: string[], confirm = false): Promise<{code: number; stdout: string; stderr: string}> {
  const env: NodeJS.ProcessEnv = {...process.env, ABX_CHAIN: 'sepolia'};
  delete env.ABX_PUBLIC_BASE_URL;
  Object.assign(env, {HOME, XDG_CONFIG_HOME: resolve(HOME, '.config'), ABX_DEPLOYER_PK: '', ABX_NO_UPDATE_CHECK: '1', ABX_RPC_URLS_SEPOLIA: 'http://rpc.mock.invalid'});
  if (confirm) env.ABX_TEST_CONFIRM = '1';
  return new Promise((res) => {
    const child = execFile(process.execPath, ['--import', 'tsx', '--import', MOCK_RPC, MAIN, ...args], {env, timeout: 60_000}, (err, stdout, stderr) => {
      const code = err && typeof (err as {code?: number}).code === 'number' ? (err as {code: number}).code : err ? 1 : 0;
      res({code, stdout: stdout.trim(), stderr: stripAnsi(stderr)});
    });
    if (confirm) child.stdin?.end('n\n');
  });
}

function tmpSketch(): string {
  const dir = mkdtempSync(resolve(tmpdir(), 'abx-permanent-'));
  const p = resolve(dir, 'sketch.js');
  writeFileSync(p, 'function setup(){createCanvas(400,400);noLoop();}\nfunction draw(){background(0);}\n');
  return p;
}

function tmpSeries(): string {
  const dir = mkdtempSync(resolve(tmpdir(), 'abx-permanent-series-'));
  writeFileSync(resolve(dir, '0.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
  return dir;
}

test('permanentChoiceWarnings: only the two permanent choices warn, with the standard named', () => {
  assert.deepEqual(permanentChoiceWarnings({maxRoyaltyBps: 1000, transferValidator: VALIDATOR as `0x${string}`, standard: '721C'}), []);
  assert.deepEqual(permanentChoiceWarnings({maxRoyaltyBps: 0, transferValidator: VALIDATOR as `0x${string}`, standard: '721C'}), [ROYALTY_WARNING]);
  assert.deepEqual(permanentChoiceWarnings({maxRoyaltyBps: 1000, transferValidator: zeroAddress, standard: '721C'}), [
    "ERC-721C not enrolled — permanent: a transfer validator can't be added after deploy (pass --721c to enroll)",
  ]);
  assert.match(permanentChoiceWarnings({maxRoyaltyBps: 1000, transferValidator: zeroAddress, standard: '1155C'})[0]!, /^ERC-1155C not enrolled/);
  assert.equal(permanentChoiceWarnings({maxRoyaltyBps: 0n, transferValidator: zeroAddress, standard: '721C'}).length, 2);
});

const LANES: Array<{lane: string; args: () => string[]; standard: '721C' | '1155C'}> = [
  {lane: '1/1', args: () => ['deploy', '--for', FOR, '--name', 'X', '--symbol', 'XX', '--onchain-uri'], standard: '721C'},
  {lane: 'edition', args: () => ['deploy', '--copies', '3', '--for', FOR, '--name', 'X', '--symbol', 'XX', '--onchain-uri'], standard: '1155C'},
  {lane: 'series', args: () => ['deploy-series', '--dir', tmpSeries(), '--for', FOR, '--name', 'X', '--symbol', 'XX', '--onchain-uri'], standard: '721C'},
  {lane: 'code', args: () => ['deploy-code', '--script', tmpSketch(), '--for', FOR, '--name', 'X', '--symbol', 'XX', '--onchain-uri'], standard: '721C'},
];

for (const {lane, args, standard} of LANES) {
  test(`${lane} dry-run: --royalty-cap 0 warns in the readout and in plan.warnings`, async () => {
    const {code, stdout, stderr} = await run([...args(), '--royalty-cap', '0', '--royalty-bps', '0', '--dry-run', '--json']);
    assert.equal(code, 0, stderr);
    assert.ok(stderr.includes(ROYALTY_WARNING), `readout missing the royalty warning:\n${stderr}`);
    assert.ok(JSON.parse(stdout).plan.warnings.includes(ROYALTY_WARNING), 'plan.warnings missing the royalty warning');
  });

  test(`${lane} dry-run: the default cap emits no royalty warning, and no --721c emits the validator line`, async () => {
    const {code, stdout, stderr} = await run([...args(), '--dry-run', '--json']);
    assert.equal(code, 0, stderr);
    const validatorLine = `ERC-${standard} not enrolled — permanent: a transfer validator can't be added after deploy (pass --721c to enroll)`;
    assert.ok(!stderr.includes('royalties can never be enabled'), stderr);
    assert.ok(stderr.includes(validatorLine), `readout missing the validator line:\n${stderr}`);
    const warnings: string[] = JSON.parse(stdout).plan.warnings;
    assert.ok(warnings.includes(validatorLine), 'plan.warnings missing the validator line');
    assert.ok(!warnings.some((w) => w.includes('royalties can never be enabled')));
  });

  test(`${lane} dry-run: --721c recommended emits no validator warning`, async () => {
    const {code, stdout, stderr} = await run([...args(), '--721c', 'recommended', '--dry-run', '--json']);
    assert.equal(code, 0, stderr);
    assert.ok(!stderr.includes('not enrolled'), stderr);
    assert.ok(!JSON.parse(stdout).plan.warnings.some((w: string) => w.includes('not enrolled')));
  });
}

test('staged image confirmation shows permanent warnings before any staging or deploy', async () => {
  const file = resolve(tmpSeries(), '0.svg');
  const {code, stdout, stderr} = await run([
    'deploy', '--name', 'Example', '--symbol', 'EX', '--image', file, '--onchain-image',
    '--for', FOR, '--sign', '--royalty-cap', '0', '--royalty-bps', '0', '--confirm',
  ], true);
  assert.equal(code, 1, stderr);
  assert.match(stdout, /About to stage 1 image/);
  assert.ok(stdout.includes(ROYALTY_WARNING));
  assert.match(stdout, /ERC-721C not enrolled/);
  assert.match(stderr, /aborted at --confirm/);
});
