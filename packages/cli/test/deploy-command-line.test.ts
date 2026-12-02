// Every deploy dry run prints a "reproduce this exact preview" line. The authorship flags are
// written on-chain as collection fields, so the line has to carry them with their values intact.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cmdDeploy, deployCodeCommandLine, deployCommandLine, deploySeriesCommandLine} from '../src/commands/deploy.js';
import {AUTHORSHIP_DEPLOY_FIELDS} from '../src/ownerops.js';
import {parseFlags} from '../src/flags.js';
import {laneFromFlags} from '../src/riskgate.js';

const SALT = '0x' + '11'.repeat(32);
test('demo refuses a dry-run flag before entering its live walkthrough', async () => {
  await assert.rejects(cmdDeploy({'dry-run': 'true'}, true), /use `abx deploy --dry-run/);
});
// Spaces, an apostrophe and a `$` so the values only survive if the line is quoted correctly.
const authorship: Record<string, string> = {
  creator: "Jo O'Neil",
  'display-notes': 'notes with $HOME and spaces',
  'creator-links': 'https://a.example https://b.example',
  license: 'CC0',
  'banner-image': 'https://example.com/banner.png',
  'featured-image': 'https://example.com/featured.png',
};

// Split the printed line the way a POSIX shell would, so the test checks what a user who pastes it gets.
function shellWords(line: string): string[] {
  const r = spawnSync('sh', ['-c', `printf '%s\\0' ${line.replace(/^abx /, '')}`], {encoding: 'utf8'});
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split('\0').slice(0, -1);
}

for (const [name, build] of [
  ['deploy', deployCommandLine],
  ['deploy-series', deploySeriesCommandLine],
  ['deploy-code', deployCodeCommandLine],
] as const) {
  test(`${name}: the reproduce line keeps every authorship flag and value`, () => {
    const line = build({name: 'N', symbol: 'S', ...authorship}, SALT);
    const words = shellWords(line);
    for (const [flag] of AUTHORSHIP_DEPLOY_FIELDS) {
      const at = words.indexOf(`--${flag}`);
      assert.notEqual(at, -1, `--${flag} missing from: ${line}`);
      assert.equal(words.lastIndexOf(`--${flag}`), at, `--${flag} repeated in: ${line}`);
      assert.equal(words[at + 1], authorship[flag], `--${flag} value in: ${line}`);
    }
  });

  test(`${name}: unset authorship flags are not emitted`, () => {
    const line = build({name: 'N', symbol: 'S'}, SALT);
    for (const [flag] of AUTHORSHIP_DEPLOY_FIELDS) assert.ok(!line.includes(`--${flag}`), line);
  });
}

for (const [name, build] of [
  ['deploy', deployCommandLine],
  ['deploy-series', deploySeriesCommandLine],
  ['deploy-code', deployCodeCommandLine],
] as const) {
  test(`${name}: a creator-wallet (sponsor) preview reproduces in the same lane`, () => {
    for (const lane of ['embedded', 'sponsor']) {
      const flags = parseFlags(['--name', 'N', '--symbol', 'S', `--${lane}`]);
      assert.equal(laneFromFlags(flags), 'sponsor');
      const line = build(flags, SALT);
      assert.ok(shellWords(line).includes('--embedded'), `--embedded missing from: ${line}`);
      assert.equal(laneFromFlags(parseFlags(shellWords(line).slice(1))), 'sponsor', line);
    }
  });

  test(`${name}: other lanes do not gain --embedded`, () => {
    for (const lane of [[], ['--sign'], ['--unsigned']]) {
      const line = build(parseFlags(['--name', 'N', ...lane]), SALT);
      assert.ok(!line.includes('--embedded'), line);
    }
  });
}
