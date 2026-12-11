// `ABX_CHAIN` set in a `.env` must actually select the chain.
//
// It didn't. `config.ts` derives `CHAIN` as a module-level const, so it evaluated while the import
// graph loaded — before `main()` called `loadDotEnv()`. Every other setting escaped this by being
// read lazily inside a function (`storageOptions()`, the signing key at send time), by which point
// `.env` was loaded. `ABX_CHAIN` was the one eager read, and the worst one to lose: the CLI
// announced `base-sepolia` and acted on it while the creator's `.env` said `sepolia`, with no error.
//
// A cold sandbox agent found it: asked for Sepolia, wrote it in `.env`, got a Base Sepolia preview
// and correctly called it "a serious trust problem for a tool whose pitch is 'here's exactly what
// would be deployed'". On a funded send it is a wrong-chain deploy with real artifacts at an address
// nobody meant — the same consequence that made the swallowed `--chain` flag worth fixing.
//
// The fixture dir lives INSIDE the repo on purpose: `loadDotEnv` returns at the first `.env` it finds
// walking up, so a nearer one wins over the repo's — and staying inside the tree keeps `tsx` and the
// workspace packages resolvable, which they are not from `/tmp`.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';

const CLI_SRC = resolve(import.meta.dirname, '../src');
const REPO = resolve(import.meta.dirname, '../../..');

/** A throwaway dir inside the repo holding just a `.env`, so it is the nearest one found. */
function withDotEnv<T>(contents: string, fn: (dir: string) => T): T {
  const dir = resolve(REPO, `.abx-test-dotenv-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, {recursive: true});
  writeFileSync(resolve(dir, '.env'), contents);
  try {
    return fn(dir);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

test('CHAIN comes from a .env ABX_CHAIN, not just an exported one', () => {
  const chain = withDotEnv('ABX_CHAIN=sepolia\n', (dir) =>
    execFileSync(
      'node',
      ['--import', 'tsx', '-e', `import(${JSON.stringify(`${CLI_SRC}/config.ts`)}).then((m) => console.log(m.CHAIN))`],
      // ABX_CHAIN deliberately stripped from the environment: the ONLY source is the `.env`.
      {cwd: dir, encoding: 'utf8', env: {...process.env, ABX_CHAIN: undefined} as NodeJS.ProcessEnv, timeout: 60_000},
    ).trim(),
  );
  assert.equal(chain, 'sepolia', 'a .env ABX_CHAIN must win over the shipped default');
});

test('the shipped default still applies when no .env sets a chain', () => {
  const chain = withDotEnv('ABX_STORAGE_BACKEND=fs\n', (dir) =>
    execFileSync(
      'node',
      ['--import', 'tsx', '-e', `import(${JSON.stringify(`${CLI_SRC}/config.ts`)}).then((m) => console.log(m.CHAIN))`],
      {cwd: dir, encoding: 'utf8', env: {...process.env, ABX_CHAIN: undefined} as NodeJS.ProcessEnv, timeout: 60_000},
    ).trim(),
  );
  assert.equal(chain, 'base-sepolia', 'no ABX_CHAIN anywhere ⇒ the shipped default');
});

test('an unknown chain in .env is REFUSED, not silently ignored', () => {
  // The same ordering bug hid this guard too: `assertKnownChainEnv()` runs at main.ts module scope
  // and read `process.env.ABX_CHAIN`, so a `.env` typo read as "unset" and the CLI quietly proceeded
  // on the default. Loading `.env` before `config.ts` derives CHAIN fixes both, because config.ts is
  // imported before main.ts's own module body runs.
  const out = withDotEnv('ABX_CHAIN=mainnet\n', (dir) => {
    try {
      execFileSync('node', ['--import', 'tsx', `${CLI_SRC}/main.ts`, 'doctor'], {
        cwd: dir,
        encoding: 'utf8',
        env: {...process.env, ABX_CHAIN: undefined, ABX_NO_UPDATE_CHECK: '1'} as NodeJS.ProcessEnv,
        timeout: 60_000,
      });
      return '';
    } catch (e) {
      const err = e as {stdout?: string; stderr?: string};
      return (err.stdout ?? '') + (err.stderr ?? '');
    }
  });
  assert.match(out, /is not a recognized chain/);
  assert.match(out, /Selectable production networks: Base \(base, supported\), Robinhood Chain \(robinhood, beta\), Ethereum \(ethereum, supported\), Arbitrum \(arbitrum, supported\)/);
});

test('Base is supported without a qualification warning', () => {
  const result = withDotEnv('ABX_CHAIN=base\n', (dir) =>
    spawnSync('node', ['--import', 'tsx', `${CLI_SRC}/main.ts`, 'capabilities', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      env: {...process.env, ABX_CHAIN: undefined, ABX_NO_UPDATE_CHECK: '1'} as NodeJS.ProcessEnv,
      timeout: 60_000,
    }),
  );
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /experimental \(chain|production beta \(chain/);
  const capabilities = JSON.parse(result.stdout) as {chains: Array<{key: string; supportLevel: string}>};
  assert.equal(capabilities.chains.find((chain) => chain.key === 'base')?.supportLevel, 'supported');
});

test('Robinhood Chain is selectable but every substantive invocation prints the production-beta warning', () => {
  const result = withDotEnv('ABX_CHAIN=robinhood\n', (dir) =>
    spawnSync('node', ['--import', 'tsx', `${CLI_SRC}/main.ts`, 'capabilities', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      env: {...process.env, ABX_CHAIN: undefined, ABX_NO_UPDATE_CHECK: '1'} as NodeJS.ProcessEnv,
      timeout: 60_000,
    }),
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Robinhood Chain production beta \(chain 4663\)/);
  assert.match(result.stderr, /Real funds and irreversible state are at risk/);
  assert.match(result.stderr, /Prove the flow on robinhood-testnet/);
  const capabilities = JSON.parse(result.stdout) as {chains: Array<{key: string; supportLevel: string}>};
  assert.equal(capabilities.chains.find((chain) => chain.key === 'robinhood')?.supportLevel, 'beta');
});

test('Robinhood Chain Testnet is selectable but every substantive invocation prints the experimental warning', () => {
  const result = withDotEnv('ABX_CHAIN=robinhood-testnet\n', (dir) =>
    spawnSync('node', ['--import', 'tsx', `${CLI_SRC}/main.ts`, 'capabilities', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      env: {...process.env, ABX_CHAIN: undefined, ABX_NO_UPDATE_CHECK: '1'} as NodeJS.ProcessEnv,
      timeout: 60_000,
    }),
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Robinhood Chain Testnet experimental \(chain 46630\)/);
  assert.match(result.stderr, /testnet integration is under qualification/);
  const capabilities = JSON.parse(result.stdout) as {chains: Array<{key: string; supportLevel: string}>};
  assert.equal(capabilities.chains.find((chain) => chain.key === 'robinhood-testnet')?.supportLevel, 'experimental');
});

test('Moderato is experimental and Tempo mainnet is production beta, both warning about TIP-20 fees', () => {
  const run = (chain: string) => withDotEnv(`ABX_CHAIN=${chain}\n`, (dir) =>
    spawnSync('node', ['--import', 'tsx', `${CLI_SRC}/main.ts`, 'capabilities', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      env: {...process.env, ABX_CHAIN: undefined, ABX_NO_UPDATE_CHECK: '1'} as NodeJS.ProcessEnv,
      timeout: 60_000,
    }),
  );
  const testnet = run('tempo-moderato');
  assert.equal(testnet.status, 0, testnet.stderr);
  assert.match(testnet.stderr, /Tempo Moderato experimental \(chain 42431\)/);
  assert.match(testnet.stderr, /test TIP-20 fees/);
  assert.doesNotMatch(testnet.stderr, /test ETH/);

  const mainnet = run('tempo');
  assert.equal(mainnet.status, 0, mainnet.stderr);
  assert.match(mainnet.stderr, /Tempo production beta \(chain 4217\)/);
  assert.match(mainnet.stderr, /Real funds and irreversible state are at risk/);
  assert.match(mainnet.stderr, /Prove the flow on tempo-moderato/);
  assert.match(mainnet.stderr, /TIP-20 fees and payments/);
  assert.doesNotMatch(mainnet.stderr, /test TIP-20|actions, value,/);
  const capabilities = JSON.parse(mainnet.stdout) as {chains: Array<{key: string; supportLevel: string}>};
  assert.equal(capabilities.chains.find((chain) => chain.key === 'tempo')?.supportLevel, 'beta');
});

test('Arbitrum Sepolia is supported without a qualification warning', () => {
  const result = withDotEnv('ABX_CHAIN=arbitrum-sepolia\n', (dir) =>
    spawnSync('node', ['--import', 'tsx', `${CLI_SRC}/main.ts`, 'capabilities', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      env: {...process.env, ABX_CHAIN: undefined, ABX_NO_UPDATE_CHECK: '1'} as NodeJS.ProcessEnv,
      timeout: 60_000,
    }),
  );
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /experimental \(chain|production beta \(chain/);
  const capabilities = JSON.parse(result.stdout) as {chains: Array<{key: string; supportLevel: string}>};
  assert.equal(capabilities.chains.find((chain) => chain.key === 'arbitrum-sepolia')?.supportLevel, 'supported');
});

test('Arbitrum is supported without a qualification warning', () => {
  const result = withDotEnv('ABX_CHAIN=arbitrum\n', (dir) =>
    spawnSync('node', ['--import', 'tsx', `${CLI_SRC}/main.ts`, 'capabilities', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      env: {...process.env, ABX_CHAIN: undefined, ABX_NO_UPDATE_CHECK: '1'} as NodeJS.ProcessEnv,
      timeout: 60_000,
    }),
  );
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /experimental \(chain|production beta \(chain/);
  const capabilities = JSON.parse(result.stdout) as {chains: Array<{key: string; supportLevel: string}>};
  assert.equal(capabilities.chains.find((chain) => chain.key === 'arbitrum')?.supportLevel, 'supported');
});

test('Ethereum is supported without a qualification warning', () => {
  const result = withDotEnv('ABX_CHAIN=ethereum\n', (dir) =>
    spawnSync('node', ['--import', 'tsx', `${CLI_SRC}/main.ts`, 'capabilities', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      env: {...process.env, ABX_CHAIN: undefined, ABX_NO_UPDATE_CHECK: '1'} as NodeJS.ProcessEnv,
      timeout: 60_000,
    }),
  );
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /experimental \(chain|production beta \(chain/);
  const capabilities = JSON.parse(result.stdout) as {chains: Array<{key: string; supportLevel: string}>};
  assert.equal(capabilities.chains.find((chain) => chain.key === 'ethereum')?.supportLevel, 'supported');
});
