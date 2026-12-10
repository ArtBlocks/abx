import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';
import type {Address, PublicClient} from '@artblocks/abx-sdk';
import {Chacha20Poly1305} from '@hpke/chacha20poly1305';
import {CipherSuite, DhkemP256HkdfSha256, HkdfSha256} from '@hpke/core';
import {generateP256KeyPair} from '@privy-io/node';
import {CreatorAgentAuthorization, CreatorAuthorizationError, restoreOrAuthorizeCreatorAgent} from '../src/index.js';
import {CreatorCredentialStoreAccessError, CreatorKeyringStore, type CreatorAuthorizationStore, type StoredCreatorAuthorization} from '../src/index.js';
import {
  assertPrivateEnvPath,
  creatorAccountPath,
  assertSponsorConfigured,
  assertSponsoredPreparedTx,
  confirmedSponsoredReceipt,
  creatorApiUrl,
  provisionCreatorWallet,
  sponsoredGasLimit,
  sponsoredPreviewAddress,
  sponsoredOperationStatus,
  sponsoredWalletAddress,
} from '../src/index.js';

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {status, headers: {'content-type': 'application/json'}});

const creatorWallet = {
  id: 'wallet_123',
  address: '0x1111111111111111111111111111111111111111',
  chain_type: 'ethereum',
};

async function encryptedSigner(key: string, publicKey: unknown, expiresAt: number) {
  const suite = new CipherSuite({kem: new DhkemP256HkdfSha256(), kdf: new HkdfSha256(), aead: new Chacha20Poly1305()});
  const recipientPublicKey = await globalThis.crypto.subtle.importKey(
    'spki',
    Buffer.from(String(publicKey), 'base64'),
    {name: 'ECDH', namedCurve: 'P-256'},
    true,
    [],
  );
  const sender = await suite.createSenderContext({recipientPublicKey});
  const ciphertext = await sender.seal(new TextEncoder().encode(key));
  return json({
    encrypted_authorization_key: {
      encryption_type: 'HPKE',
      encapsulated_key: Buffer.from(sender.enc).toString('base64'),
      ciphertext: Buffer.from(ciphertext).toString('base64'),
    },
    expires_at: expiresAt,
    wallets: [creatorWallet],
  });
}

class MemoryAuthorizationStore implements CreatorAuthorizationStore {
  value: StoredCreatorAuthorization | null = null;
  saves = 0;
  clears = 0;
  async load() {
    return this.value ? {...this.value} : null;
  }
  async save(tokens: StoredCreatorAuthorization) {
    this.value = {...tokens};
    this.saves += 1;
  }
  async clear() {
    this.value = null;
    this.clears += 1;
  }
}

test('creator agent starts a device grant without sending credentials', async () => {
  let request: RequestInit | undefined;
  const auth = new CreatorAgentAuthorization({
    appId: 'app_test',
    fetchImpl: (async (url, init) => {
      assert.equal(url, 'https://auth.privy.io/api/oauth/v2/device_authorization');
      request = init;
      return json({
        device_code: 'device_123',
        user_code: 'ABCD-EFGH',
        verification_uri: 'https://auth.privy.io/activate',
        verification_uri_complete: 'https://auth.privy.io/activate?code=ABCD-EFGH',
        expires_in: 600,
        interval: 5,
      });
    }) as typeof fetch,
  });
  const device = await auth.start();
  assert.equal(device.userCode, 'ABCD-EFGH');
  assert.equal(device.verificationUriComplete, 'https://auth.privy.io/activate?code=ABCD-EFGH');
  assert.equal((request?.headers as Record<string, string>).authorization, undefined);
  assert.equal((request?.headers as Record<string, string>)['privy-app-id'], 'app_test');
  auth.dispose();
});

test('creator agent refuses an unsafe verification URL', async () => {
  const auth = new CreatorAgentAuthorization({
    appId: 'app_test',
    fetchImpl: (async () =>
      json({
        device_code: 'device_123',
        user_code: 'ABCD-EFGH',
        verification_uri: 'http://attacker.example/activate',
        expires_in: 600,
      })) as typeof fetch,
  });
  await assert.rejects(() => auth.start(), (error: unknown) => {
    assert.ok(error instanceof CreatorAuthorizationError);
    assert.equal(error.code, 'invalid_verification_url');
    return true;
  });
});

test('creator agent validates the public app id before any request', () => {
  assert.throws(() => new CreatorAgentAuthorization({appId: 'bad app id'}), /invalid_app_id/);
});

test('creator grants persist after approval, rotate through Privy, and resume without another device code', async () => {
  let now = 1_000_000;
  const store = new MemoryAuthorizationStore();
  const pair = await generateP256KeyPair();
  const firstHandlers = [
    () =>
      json({
        device_code: 'device_123',
        user_code: 'ABCD-EFGH',
        verification_uri: 'https://services.abx.io/authorize',
        expires_in: 600,
        interval: 0.001,
      }),
    () =>
      json({
        access_token: 'access_first',
        refresh_token: 'refresh_first',
        token_type: 'Bearer',
        expires_in: 900,
      }),
    (body: Record<string, unknown>) => encryptedSigner(pair.privateKey, body.recipient_public_key, now + 120_000),
  ];
  const first = new CreatorAgentAuthorization({
    appId: 'app_test',
    now: () => now,
    store,
    fetchImpl: (async (_url, init) => {
      const handler = firstHandlers.shift();
      assert.ok(handler, 'unexpected first-session request');
      return handler(JSON.parse(String(init?.body)));
    }) as typeof fetch,
  });
  await first.start();
  assert.deepEqual(await first.wait(), [
    {id: creatorWallet.id, address: creatorWallet.address, chainType: creatorWallet.chain_type},
  ]);
  assert.equal(store.value, null, 'wallet identity must be checked before a credential is retained');
  await first.remember();
  assert.equal(store.value?.refreshToken, 'refresh_first');
  first.dispose();

  now += 900_000;
  const requests: Record<string, unknown>[] = [];
  const resumed = new CreatorAgentAuthorization({
    appId: 'app_test',
    now: () => now,
    store,
    fetchImpl: (async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      requests.push(body);
      if (body.grant_type === 'refresh_token') {
        assert.equal(body.refresh_token, 'refresh_first');
        return json({
          access_token: 'access_rotated',
          refresh_token: 'refresh_rotated',
          token_type: 'Bearer',
          expires_in: 900,
        });
      }
      return encryptedSigner(pair.privateKey, body.recipient_public_key, now + 120_000);
    }) as typeof fetch,
  });
  assert.deepEqual(await resumed.restore(), [
    {id: creatorWallet.id, address: creatorWallet.address, chainType: creatorWallet.chain_type},
  ]);
  assert.equal(store.value?.refreshToken, 'refresh_rotated');
  assert.equal(requests.some((request) => 'device_code' in request), false);
  resumed.dispose();
});

test('a transient refresh failure keeps the durable grant for a later attempt', async () => {
  const store = new MemoryAuthorizationStore();
  store.value = {accessToken: 'expired_access', refreshToken: 'refresh_retry', expiresAt: 1};
  const auth = new CreatorAgentAuthorization({
    appId: 'app_test',
    now: () => 1_000_000,
    store,
    fetchImpl: (async () => {
      throw new Error('temporary network failure');
    }) as typeof fetch,
  });
  await assert.rejects(() => auth.restore(), /request_failed/);
  assert.equal(store.value?.refreshToken, 'refresh_retry');
  assert.equal(store.clears, 0);
});

test('native credential records round-trip without exposing a plaintext fallback', async () => {
  let value: string | undefined;
  const entry = {
    async getPassword() {
      return value;
    },
    async setPassword(next: string) {
      value = next;
    },
    async deleteCredential() {
      const present = value !== undefined;
      value = undefined;
      return present;
    },
  };
  const store = new CreatorKeyringStore('app_test', creatorWallet.address, entry);
  const tokens = {accessToken: 'access', refreshToken: 'refresh', expiresAt: 123_456};
  await store.save(tokens);
  assert.deepEqual(await store.load(), tokens);
  await store.clear();
  assert.equal(await store.load(), null);
});

for (const missing of [null, undefined]) {
  test(`an absent native credential (${String(missing)}) does not delete or rewrite the store`, async () => {
    const events: string[] = [];
    const store = new CreatorKeyringStore('app_test', creatorWallet.address, {
      async getPassword() { events.push('read'); return missing; },
      async setPassword() { events.push('write'); },
      async deleteCredential() { events.push('delete'); return false; },
    });
    assert.equal(await store.load(), null);
    assert.deepEqual(events, ['read']);
  });
}

test('denied credential reads stop before another device grant, retry, write, or deletion', async () => {
  const events: string[] = [];
  const store = new CreatorKeyringStore('app_test', creatorWallet.address, {
    async getPassword() {
      events.push('read');
      throw new Error('private native error detail');
    },
    async setPassword() { events.push('write'); },
    async deleteCredential() { events.push('delete'); return true; },
  });
  const authorization = {
    async restore() { await store.load(); return []; },
    async start() { events.push('start'); return {userCode: 'test', verificationUri: 'https://example.test'}; },
    async wait() { events.push('wait'); return []; },
  };
  await assert.rejects(
    restoreOrAuthorizeCreatorAgent(authorization, {
      checkingStore: () => events.push('context'),
      device: () => events.push('show-device'),
    }),
    (error: unknown) => {
      assert.ok(error instanceof CreatorCredentialStoreAccessError);
      assert.match(error.message, /stopped before signing or starting another agent grant/);
      assert.equal(error.message.includes('private native error detail'), false);
      return true;
    },
  );
  assert.deepEqual(events, ['context', 'read']);
});

test('a reusable grant does not start another device authorization', async () => {
  const wallets = [{id: creatorWallet.id, address: creatorWallet.address, chainType: 'ethereum'}];
  const events: string[] = [];
  const result = await restoreOrAuthorizeCreatorAgent({
    async restore() { events.push('read'); return wallets; },
    async start() { throw new Error('must not start'); },
    async wait() { throw new Error('must not wait'); },
  }, {
    checkingStore: () => events.push('context'),
    device: () => { throw new Error('must not show device flow'); },
  });
  assert.deepEqual(result, {wallets, newlyApproved: false});
  assert.deepEqual(events, ['context', 'read']);
});

test('an absent grant starts exactly one device flow after credential-store context', async () => {
  const events: string[] = [];
  const wallets = [{id: creatorWallet.id, address: creatorWallet.address, chainType: 'ethereum'}];
  const result = await restoreOrAuthorizeCreatorAgent({
    async restore() { events.push('read'); return null; },
    async start() { events.push('start'); return {userCode: 'test', verificationUri: 'https://example.test'}; },
    async wait() { events.push('wait'); return wallets; },
  }, {
    checkingStore: () => events.push('context'),
    device: () => events.push('show-device'),
  });
  assert.deepEqual(result, {wallets, newlyApproved: true});
  assert.deepEqual(events, ['context', 'read', 'start', 'show-device', 'wait']);
});

test('sponsor preflight permits Base and Arbitrum networks behind the live account gate and requires the API key', () => {
  const before = process.env.ABX_SERVICES_API_KEY;
  const eligible = ['base', 'base-sepolia', 'arbitrum', 'arbitrum-sepolia', 'ethereum', 'sepolia', 'robinhood', 'robinhood-testnet'];
  try {
    delete process.env.ABX_SERVICES_API_KEY;
    for (const chain of eligible) {
      assert.throws(() => assertSponsorConfigured(chain), /^Error: Creator-wallet signing needs an ABX account credential.*ABX_SERVICES_API_KEY/);
    }
    process.env.ABX_SERVICES_API_KEY = 'abx_test_key';
    for (const chain of eligible) {
      assert.doesNotThrow(() => assertSponsorConfigured(chain));
    }
  } finally {
    if (before === undefined) delete process.env.ABX_SERVICES_API_KEY;
    else process.env.ABX_SERVICES_API_KEY = before;
  }
});

test('sponsored transactions preserve large network gas estimates without an ABX policy cap', () => {
  assert.equal(sponsoredGasLimit(4_933_890n), 4_933_890);
  assert.equal(sponsoredGasLimit(30_000_000n), 30_000_000);
  assert.throws(() => sponsoredGasLimit(BigInt(Number.MAX_SAFE_INTEGER) + 1n), /cannot be represented safely/);
});

test('confirmed sponsored receipt announces durable ids before a local RPC failure', async () => {
  const hash = `0x${'12'.repeat(32)}` as const;
  const lines: string[] = [];
  const client = {
    waitForTransactionReceipt: async () => {
      throw new Error('rate limited');
    },
  } as unknown as PublicClient;
  const operation = {
    operationId: 'op_receipt123',
    chainId: 84532,
    walletId: 'wallet_123',
    state: 'confirmed' as const,
    providerTransactionId: 'provider_123',
    transactionHash: hash,
    userOperationHash: null,
    errorCode: null,
    updatedAt: new Date(0).toISOString(),
  };
  await assert.rejects(
    () => confirmedSponsoredReceipt(client, operation, 'test-op', (line) => lines.push(line)),
    (error: Error) => {
      assert.match(error.message, new RegExp(hash));
      assert.match(error.message, /Do not retry/);
      assert.match(error.message, /abx auth operation op_receipt123/);
      return true;
    },
  );
  assert.match(lines.join('\n'), /op_receipt123/);
  assert.match(lines.join('\n'), new RegExp(hash));
});

test('sponsored operation status is account-scoped and read-only', async () => {
  const requests: Array<{url: string; method: string}> = [];
  const operation = {
    operationId: 'op_status123',
    chainId: 84532,
    walletId: 'wallet_123',
    state: 'confirmed',
    providerTransactionId: 'provider_123',
    transactionHash: `0x${'34'.repeat(32)}`,
    userOperationHash: null,
    errorCode: null,
    updatedAt: new Date(0).toISOString(),
  };
  const result = await sponsoredOperationStatus('base-sepolia', 'op_status123', {
    env: {ABX_SERVICES_API_KEY: 'abx_test_key', ABX_CREATORS_API_URL: 'https://api.example'},
    fetchImpl: (async (input, init) => {
      requests.push({url: String(input), method: init?.method ?? 'GET'});
      return json({operation});
    }) as typeof fetch,
  });
  assert.equal(result.transactionHash, operation.transactionHash);
  assert.deepEqual(requests, [{url: 'https://api.example/v1/operations/op_status123', method: 'GET'}]);
});

test('sponsored transaction boundary requires a target and still pins chain and zero value', () => {
  const creation = {
    op: 'deploy-contract', to: null, data: '0x60006000f3', value: '0x0', chainId: 84532,
    summary: 'Deploy exact initcode', fields: {},
  } as const;
  assert.throws(() => assertSponsoredPreparedTx(creation, 84532), /requires a call target/);
  assert.doesNotThrow(() => assertSponsoredPreparedTx({...creation, to: '0x4e59b44847b379578588920cA78FbF26c0B4956C'}, 84532));
  assert.throws(() => assertSponsoredPreparedTx({...creation, chainId: 8453}, 84532), /expected 84532/);
  assert.throws(() => assertSponsoredPreparedTx({...creation, value: '0x1'}, 84532), /never covers/);
});

test('the explicit creator API override is a bounded development escape hatch', async () => {
  assert.equal(
    await creatorApiUrl(84532, {ABX_SERVICES_API_KEY: 'test', ABX_CREATORS_API_URL: 'https://api.example///'}),
    'https://api.example',
  );
  await assert.rejects(
    () => creatorApiUrl(84532, {ABX_SERVICES_API_KEY: 'test', ABX_CREATORS_API_URL: 'http://api.example'}),
    /must be HTTPS/,
  );
  await assert.rejects(
    () => creatorApiUrl(84532, {ABX_SERVICES_API_KEY: 'test', ABX_CREATORS_API_URL: 'https://api.example?token=secret'}),
    /must be HTTPS/,
  );
});

test('sponsored preview resolves the same account wallet on Base and Arbitrum with read-only requests', async () => {
  const address = '0xadCaecC6539F91646293ea058A9f398dCC2271A6' as Address;
  const requests: Array<{url: string; method: string}> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    requests.push({url: String(input), method: init?.method ?? 'GET'});
    return json({
      accountId: 'acct_test',
      emailVerified: true,
      wallet: {address, provider: 'privy', providerAppId: 'app_test'},
      capabilities: {wallet: true, sponsorship: true, sponsoredChains: [8453, 84532, 42161, 421614]},
    });
  };

  for (const chain of ['base', 'base-sepolia', 'arbitrum', 'arbitrum-sepolia']) {
    assert.equal(
      await sponsoredPreviewAddress(chain, {
        env: {ABX_SERVICES_API_KEY: 'abx_test_key', ABX_CREATORS_API_URL: 'https://api.example'},
        fetchImpl,
      }),
      address,
    );
  }
  assert.deepEqual(requests, Array.from({length: 4}, () => ({url: 'https://api.example/v1/account', method: 'GET'})));
});

test('sponsored preview refuses to provision missing account state', async () => {
  const requests: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    requests.push(String(input));
    return json({
      accountId: 'acct_test',
      emailVerified: true,
      wallet: null,
      capabilities: {wallet: false, sponsorship: true, sponsoredChains: [8453]},
    });
  };

  await assert.rejects(
    () =>
      sponsoredPreviewAddress('base', {
        env: {ABX_SERVICES_API_KEY: 'abx_test_key', ABX_CREATORS_API_URL: 'https://api.example'},
        fetchImpl,
      }),
    /has not provisioned one yet/,
  );
  assert.deepEqual(requests, ['https://api.example/v1/account']);
});

test('a real sponsored plan provisions the stable wallet once, then resolves it', async () => {
  const address = '0xadCaecC6539F91646293ea058A9f398dCC2271A6' as Address;
  const requests: Array<{url: string; method: string}> = [];
  let provisioned = false;
  const fetchImpl: typeof fetch = async (input, init) => {
    const method = init?.method ?? 'GET';
    requests.push({url: String(input), method});
    if (String(input).endsWith('/v1/wallet')) {
      provisioned = true;
      return json({address, provider: 'privy', providerAppId: 'app_test', created: true}, 201);
    }
    return json({
      accountId: 'acct_test',
      emailVerified: true,
      wallet: provisioned ? {address, provider: 'privy', providerAppId: 'app_test'} : null,
      capabilities: {wallet: provisioned, sponsorship: true, sponsoredChains: [84532]},
    });
  };
  assert.equal(
    await sponsoredWalletAddress('base-sepolia', {
      env: {ABX_SERVICES_API_KEY: 'abx_test_key', ABX_CREATORS_API_URL: 'https://api.example'},
      fetchImpl,
      provision: true,
    }),
    address,
  );
  assert.deepEqual(requests, [
    {url: 'https://api.example/v1/account', method: 'GET'},
    {url: 'https://api.example/v1/wallet', method: 'POST'},
    {url: 'https://api.example/v1/account', method: 'GET'},
  ]);
});

test('creator wallet setup provisions directly through the advertised API', async () => {
  const address = '0xadCaecC6539F91646293ea058A9f398dCC2271A6' as Address;
  const requests: Array<{url: string; method: string; authorization: string | null}> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    requests.push({
      url: String(input),
      method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'),
    });
    return json({address, provider: 'privy', providerAppId: 'app_test', created: true}, 201);
  };

  assert.deepEqual(
    await provisionCreatorWallet({
      env: {ABX_SERVICES_API_KEY: 'abx_test_key', ABX_CREATORS_API_URL: 'https://api.example'},
      fetchImpl,
    }),
    {address, created: true},
  );
  assert.deepEqual(requests, [
    {url: 'https://api.example/v1/wallet', method: 'POST', authorization: 'Bearer abx_test_key'},
  ]);
});

test('sponsored preview enforces live per-chain entitlement', async () => {
  const fetchImpl: typeof fetch = async () =>
    json({
      accountId: 'acct_test',
      emailVerified: true,
      wallet: {
        address: '0xadCaecC6539F91646293ea058A9f398dCC2271A6',
        provider: 'privy',
        providerAppId: 'app_test',
      },
      capabilities: {wallet: true, sponsorship: true, sponsoredChains: [84532]},
    });

  for (const chain of ['base', 'arbitrum', 'arbitrum-sepolia']) {
    await assert.rejects(
      () =>
        sponsoredPreviewAddress(chain, {
          env: {ABX_SERVICES_API_KEY: 'abx_test_key', ABX_CREATORS_API_URL: 'https://api.example'},
          fetchImpl,
        }),
      /not enabled for/,
    );
  }
});


test('user account setup protects credentials in a Git-managed config directory', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'abx-dotfiles-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  execFileSync('git', ['init', '--quiet'], {cwd: home});

  const path = creatorAccountPath(true, join(home, '.config'));
  const directory = dirname(path);
  const ignored = join(directory, '.gitignore');
  assert.doesNotThrow(() => assertPrivateEnvPath(path));
  execFileSync('git', ['check-ignore', '--quiet', '--', '.creator-account.env.123.example.tmp'], {cwd: directory});

  writeFileSync(ignored, '/other-rule\n');
  creatorAccountPath(true, join(home, '.config'));
  assert.equal(readFileSync(ignored, 'utf8'), '/other-rule\n');
  assert.throws(() => assertPrivateEnvPath(path), /not Git-ignored/);

  writeFileSync(path, 'test-fixture', {mode: 0o600});
  execFileSync('git', ['add', '--force', '--', basename(path)], {cwd: directory});
  creatorAccountPath(true, join(home, '.config'));
  assert.throws(() => assertPrivateEnvPath(path), /tracked creator-account\.env/);
});
