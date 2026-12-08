import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CREATOR_GRANTS_URL} from '@artblocks/abx-creator-wallet';
import {cmdAuth, AUTH_HELP} from '../src/commands/auth.js';

test('auth access prints the shared grants URL and browser action, read-only', async () => {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => void lines.push(args.join(' '));
  try {
    await cmdAuth(['access'], {});
  } finally {
    console.log = original;
  }
  const out = lines.join('\n');
  assert.equal(CREATOR_GRANTS_URL, 'https://services.abx.io/authorize');
  assert.match(out, /https:\/\/services\.abx\.io\/authorize/);
  assert.match(out, /Sign in to review or revoke creator-wallet grants/);
  assert.match(out, /remain valid for up to 15 minutes/);
  assert.match(out, /abx auth keys/);
  assert.match(AUTH_HELP, /revoke the current API key/);
  assert.match(AUTH_HELP, /Revoke creator-wallet grants separately in the browser\. Find the URL with abx auth access\./);
  await assert.rejects(cmdAuth(['access', 'extra'], {}), /usage: abx auth access/);
});
