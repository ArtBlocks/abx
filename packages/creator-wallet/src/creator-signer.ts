import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {
  AbxServiceClient,
  assertChainId,
  CREATOR_WALLET_INTERFACE,
  CreatorApiClient,
  CreatorApiError,
  CreatorSponsorshipBudgetError,
  makePublicClient,
  pinGas,
  resolveChain,
  chainSupportByKey,
  isChainSelectable,
  resolveServiceInterfaceEndpoint,
  sleep,
  TxRevertedError,
  waitForCodeAt,
  waitForTransactionReceiptResilient,
  type Address,
  type CreatorAccount,
  type CreatorOperation,
  type Hex,
  type PreparedTx,
  type PublicClient,
} from '@artblocks/abx-sdk';
import {type TransactionReceipt} from 'viem';
import {CreatorAgentAuthorization, restoreOrAuthorizeCreatorAgent} from './creator-agent.js';
import {CreatorKeyringStore} from './creator-keyring.js';
import {assertCreatorSponsorship, quoteCreatorPayment, assertCreatorSigningRequest, preflightCreatorPayment, describeCreatorPayment} from './creator-payment.js';
import {ABX_SERVICES_URL} from './service.js';
import {readCreatorAccountToken} from './device-login.js';
import {
  assertCreatorFeeCeiling, creatorOperationJournal, CreatorOperationRecoveryError,
  type CreatorFeeCeiling, type CreatorOperationRecovery, type CreatorOperationTerms,
} from './creator-recovery.js';

export const CREATOR_GRANTS_URL = 'https://services.abx.io/authorize';

// A 10M contract estimate becomes 12.5M after pinGas adds 25%. Reserve the
// other 1.9M against the working 14.4M bundler ceiling for UserOperation overhead.
export const SPONSORED_CALL_GAS_BUDGET = 10_000_000;
export const SPONSORED_TX_GAS_LIMIT = BigInt(SPONSORED_CALL_GAS_BUDGET) * 125n / 100n;

/** A fresh sponsored request exceeded our margin before prepare, signing, or submission. */
export class CreatorSponsorshipGasLimitError extends Error {
  readonly limit = SPONSORED_TX_GAS_LIMIT;

  constructor(readonly gas: bigint) {
    super(`The padded gas estimate (${gas}) exceeds the ${SPONSORED_TX_GAS_LIMIT} sponsored gas limit. Split the work into smaller transactions and retry. Nothing was signed.`);
    this.name = 'CreatorSponsorshipGasLimitError';
  }
}

/** Preserve the exact RPC estimate across the JSON service boundary. This is a serialization
 * guard, not a sponsorship-policy ceiling; real EVM transaction limits are many orders of
 * magnitude below Number.MAX_SAFE_INTEGER. */
export function sponsoredGasLimit(gas: bigint): number {
  const limit = Number(gas);
  if (!Number.isSafeInteger(limit) || limit <= 0) {
    throw new Error(`Sponsored transaction gas estimate ${gas} cannot be represented safely.`);
  }
  return limit;
}

/** Synchronous preflight for commands that may upload content before opening the signing lane. */
export function assertSponsorConfigured(chainKey: string): void {
  assertSponsorConfiguredWithEnv(chainKey, process.env);
}

function assertSponsorConfiguredWithEnv(chainKey: string, env: NodeJS.ProcessEnv): void {
  const support = chainSupportByKey(chainKey);
  if (!support || !isChainSelectable(support)) {
    throw new Error(
      'The creator-wallet lane requires a selectable ABX network and live wallet eligibility.',
    );
  }
  if (!readCreatorAccountToken(env)) {
    throw new Error('Creator-wallet signing needs an ABX account credential. Sign in with the CLI or set ABX_SERVICES_API_KEY.');
  }
}

/**
 * Resolve the existing account-bound creator wallet for a sponsored preview without provisioning
 * a wallet or opening an authorization grant. A dry run must use the signer that the real send
 * will use; silently falling back to a local env key changes the CREATE2 salt, owner, royalty
 * receiver, and mint recipient shown in the preview.
 */
export async function sponsoredPreviewAddress(
  chainKey: string,
  options: {env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch} = {},
): Promise<Address> {
  return (await sponsoredPreviewAccount(chainKey, options)).wallet.address;
}

type WalletOptions = {env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; provision?: boolean; requireSponsorshipBudget?: boolean; requireSponsorship?: boolean};
type BoundCreatorAccount = CreatorAccount & {wallet: NonNullable<CreatorAccount['wallet']>};

/** Read the validated signer and its account-scoped allowances together. Never provisions a wallet. */
export function sponsoredPreviewAccount(
  chainKey: string, options: Pick<WalletOptions, 'env' | 'fetchImpl' | 'requireSponsorship'> = {},
): Promise<BoundCreatorAccount> {
  return sponsoredWalletAccount(chainKey, {...options, provision: false});
}

/** A real send can provision the wallet. Existing address-only callers need no account details. */
export async function sponsoredWalletAddress(chainKey: string, options: WalletOptions = {}): Promise<Address> {
  return (await sponsoredWalletAccount(chainKey, options)).wallet.address;
}

/** Resolve the account, optionally provisioning an eligible wallet for a real command. */
export async function sponsoredWalletAccount(chainKey: string, options: WalletOptions = {}): Promise<BoundCreatorAccount> {
  const env = options.env ?? process.env;
  const chain = resolveChain(chainKey);
  assertSponsorConfiguredWithEnv(chainKey, env);
  const apiKey = readCreatorAccountToken(env)!;
  const api = new CreatorApiClient({
    baseUrl: await creatorApiUrl(chain.id, env),
    token: apiKey,
    fetchImpl: options.fetchImpl,
  });
  let account = await api.account();
  if (!account.wallet && options.provision) {
    if (options.requireSponsorship) assertCreatorSponsorship(account, chain.id);
    await api.provisionWallet();
    account = await api.account();
  }
  if (!account.wallet || !account.capabilities.wallet) {
    throw new Error(
      options.provision
        ? 'ABX Services did not return the creator wallet after provisioning.'
        : 'Sponsored dry run needs an existing ABX creator wallet, but this account has not provisioned one yet. ' +
          'Run `abx auth wallet` once, then rerun; the preview will not create external state.',
    );
  }
  if (options.requireSponsorship) assertCreatorSponsorship(account, chain.id);
  if (!(account.capabilities.selfPayment && account.capabilities.walletChains?.includes(chain.id)) &&
      !(account.capabilities.sponsorship && account.capabilities.sponsoredChains.includes(chain.id))) {
    throw new Error(`ABX creator-wallet payment is not enabled for ${chain.name} on this account.`);
  }
  if (options.requireSponsorshipBudget) assertBudgetedSponsorship(account, chain.id);
  return {...account, wallet: account.wallet};
}

export interface SponsoredReceipt {
  txHash: Hex;
  receipt: TransactionReceipt;
  paymentMode?: 'sponsored' | 'self-paid';
}

export interface CreatorSendOptions {
  /** Reconcile the same transaction intent, or restrict this attempt to a known operation ID. */
  recover?: boolean | {operationId: string};
  /** Live execution fee limits accepted by the caller's preflight. */
  feeCeiling?: CreatorFeeCeiling;
}

export interface SponsoredSession {
  address: Address;
  send(tx: PreparedTx, options?: CreatorSendOptions): Promise<SponsoredReceipt>;
  close(): void;
}

function recoveryAction(operation: CreatorOperation): NonNullable<CreatorOperationRecovery['nextAction']> {
  if (operation.state === 'confirmed' && operation.transactionHash) return 'verify_receipt';
  if (operation.state === 'failed' && operation.errorCode === 'provider_transaction_execution_reverted') return 'review_reverted';
  if (operation.state === 'failed' && operation.errorCode === 'provider_transaction_not_broadcast') return 'review_and_retry';
  return 'check_status';
}

/** Read the durable provider-side state of one account-scoped sponsored operation. This is the
 * recovery path for an RPC that disappears after submission: status reads never submit or replay. */
export async function sponsoredOperationStatus(
  chainKey: string,
  operationId: string,
  options: {env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch} = {},
) {
  const env = options.env ?? process.env;
  assertSponsorConfiguredWithEnv(chainKey, env);
  if (!/^op_[a-zA-Z0-9]+$/.test(operationId)) throw new Error('Invalid sponsored operation id.');
  const chain = resolveChain(chainKey);
  const operation = await new CreatorApiClient({
    baseUrl: await creatorApiUrl(chain.id, env, false),
    token: readCreatorAccountToken(env)!,
    fetchImpl: options.fetchImpl,
  }).getOperation(operationId);
  if (operation.operationId !== operationId) throw new Error('Creator-wallet status returned a different operation.');
  return {...operation, nextAction: recoveryAction(operation)};
}

/** A provider-confirmed operation is monotonic: a local RPC miss cannot turn it back into a failed
 * submission. Announce the durable identifiers before reading the receipt, then give a read-only
 * recovery command instead of an error that might invite a duplicate transaction. */
export async function confirmedSponsoredReceipt(
  publicClient: PublicClient,
  operation: CreatorOperation & {transactionHash: Hex},
  op: string,
  line: (message: string) => void = console.log,
  recoveryCommand = 'abx auth operation',
): Promise<SponsoredReceipt> {
  const label = operation.paymentMode === 'self-paid' ? 'Self-paid' : 'Sponsored';
  line(`  ${label} operation ${operation.operationId} confirmed by ABX Services.`);
  line(`  Transaction: ${operation.transactionHash}`);
  let receipt: TransactionReceipt;
  try {
    receipt = await waitForTransactionReceiptResilient(publicClient, {hash: operation.transactionHash});
  } catch (cause) {
    throw new Error(
      `${label} operation ${operation.operationId} was submitted as ${operation.transactionHash}, but the configured RPCs ` +
        `could not read its receipt. Do not retry it. Run \`${recoveryCommand} ${operation.operationId}\` or check the transaction in a block explorer.`,
      {cause},
    );
  }
  if (receipt.status !== 'success') throw new TxRevertedError(op, operation.transactionHash);
  return {txHash: operation.transactionHash, receipt, ...(operation.paymentMode ? {paymentMode: operation.paymentMode} : {})};
}

/** Pure boundary check shared by every sponsored operation. Privy's sponsored relay requires a
 * call target, so custom-contract deployments must already be expressed as a call to the keyless
 * CREATE2 proxy before they reach this boundary. */
export function assertCreatorPreparedTx(
  tx: PreparedTx,
  chainId: number,
): asserts tx is PreparedTx & {to: Address} {
  if (tx.chainId !== chainId) {
    throw new Error(`Refusing sponsored transaction for chain ${tx.chainId}; expected ${chainId}.`);
  }
  if (tx.to === null) {
    throw new Error(
      'ABX sponsorship requires a call target; use `abx deploy-contract --sponsor` to route exact initcode through CREATE2.',
    );
  }
}

/** Compatibility check for callers specifically preparing an ABX-paid transaction. */
export function assertSponsoredPreparedTx(tx: PreparedTx, chainId: number): asserts tx is PreparedTx & {to: Address} {
  if (BigInt(tx.value) !== 0n) throw new Error('ABX sponsorship never covers a transaction that transfers ETH.');
  assertCreatorPreparedTx(tx, chainId);
}

function checkedCreatorApiUrl(raw: string): string {
  const parsed = new URL(raw);
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]';
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:'))
  ) {
    throw new Error(
      'ABX_CREATORS_API_URL must be HTTPS (or localhost HTTP for development) without credentials, a query, or a fragment.',
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

/** Resolve the first-party wallet API from its public remote catalog. The env override is an
 * explicit local/staging escape hatch; production callers discover the interface from the
 * services catalog and do not need to know a deployment hostname. */
export async function creatorApiUrl(chainId: number, env: NodeJS.ProcessEnv = process.env, requireChain = true): Promise<string> {
  if (env.ABX_SERVICES_API_KEY && env.ABX_CREATORS_API_URL) return checkedCreatorApiUrl(env.ABX_CREATORS_API_URL);
  const descriptor = await new AbxServiceClient({baseUrl: ABX_SERVICES_URL, timeoutMs: 10_000}).descriptor();
  const endpoint = resolveServiceInterfaceEndpoint(ABX_SERVICES_URL, descriptor, CREATOR_WALLET_INTERFACE);
  if (!endpoint) {
    throw new Error('The ABX remote does not advertise an account-bound creator-wallet service. Use --send, --sign, or --unsigned.');
  }
  if (requireChain && !endpoint.chains.includes(chainId)) {
    throw new Error(`The ABX creator-wallet service does not support chain ${chainId}. Use --send, --sign, or --unsigned.`);
  }
  return endpoint.baseUrl;
}

/** Provision or reuse the stable first-party creator wallet without entering a sponsorship lane. */
export async function provisionCreatorWallet(
  options: {env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch} = {},
): Promise<{address: Address; created: boolean}> {
  const env = options.env ?? process.env;
  const apiKey = readCreatorAccountToken(env);
  if (!apiKey) throw new Error('Creator wallet setup needs ABX_SERVICES_API_KEY. Sign in with the CLI first.');
  const baseUrl = env.ABX_SERVICES_API_KEY && env.ABX_CREATORS_API_URL
    ? checkedCreatorApiUrl(env.ABX_CREATORS_API_URL)
    : await (async () => {
        const descriptor = await new AbxServiceClient({baseUrl: ABX_SERVICES_URL, timeoutMs: 10_000}).descriptor();
        const endpoint = resolveServiceInterfaceEndpoint(ABX_SERVICES_URL, descriptor, CREATOR_WALLET_INTERFACE);
        if (!endpoint) throw new Error('ABX Services does not advertise a creator-wallet service.');
        return endpoint.baseUrl;
      })();
  const wallet = await new CreatorApiClient({baseUrl, token: apiKey, fetchImpl: options.fetchImpl}).provisionWallet();
  return {address: wallet.address, created: wallet.created};
}

function assertBudgetedSponsorship(account: CreatorAccount, chainId: number): void {
  if (!account.capabilities.sponsorshipBudget || !account.capabilities.sponsorship ||
      !account.capabilities.sponsoredChains.includes(chainId)) {
    throw new Error('Budgeted ABX sponsorship is not available for this account and network.');
  }
}

function openBrowser(url: string): void {
  if (process.env.CI) return;
  try {
    const command =
      process.platform === 'darwin'
        ? {file: 'open', args: [url]}
        : process.platform === 'win32'
          ? {file: 'rundll32', args: ['url.dll,FileProtocolHandler', url]}
          : {file: 'xdg-open', args: [url]};
    const child = spawn(command.file, command.args, {detached: true, stdio: 'ignore'});
    child.on('error', () => {});
    child.unref();
  } catch {
    // The complete URL and code are always printed below.
  }
}

/**
 * Open a creator authorization session. Privy's rotating grant is retained in the user's native OS
 * credential store and reused across CLI invocations. The decrypted request-signing key remains
 * memory-only and every exact transaction is still prepared, signed, and reconciled independently.
 */
export async function openSponsoredSession(
  chainKey: string,
  options: {
    env?: NodeJS.ProcessEnv;
    recoveryCommand?: string;
    requireSponsorshipBudget?: boolean;
    requireSponsorship?: boolean;
  } = {},
): Promise<SponsoredSession> {
  const env = options.env ?? process.env;
  const chain = resolveChain(chainKey);
  assertSponsorConfiguredWithEnv(chainKey, env);
  await assertChainId(chainKey);
  const apiKey = readCreatorAccountToken(env);
  if (!apiKey) throw new Error('ABX Services API key disappeared after sponsorship preflight.');

  const api = new CreatorApiClient({baseUrl: await creatorApiUrl(chain.id, env), token: apiKey});
  const wallet = await api.provisionWallet();
  const account = await api.account();
  if (options.requireSponsorshipBudget) {
    assertBudgetedSponsorship(account, chain.id);
  }
  const requireSponsorship = options.requireSponsorship || options.requireSponsorshipBudget;
  if (requireSponsorship) assertCreatorSponsorship(account, chain.id);
  if (!account.wallet || !account.capabilities.wallet || account.wallet.address.toLowerCase() !== wallet.address.toLowerCase()) {
    throw new Error('ABX Creators returned inconsistent wallet binding. Nothing was signed.');
  }
  if (!(account.capabilities.selfPayment && account.capabilities.walletChains?.includes(chain.id)) &&
      !(account.capabilities.sponsorship && account.capabilities.sponsoredChains.includes(chain.id))) {
    throw new Error(`ABX creator-wallet payment is not enabled for ${chain.name} on this account.`);
  }

  let persistenceWarningShown = false;
  const persistenceWarning = () => {
    if (persistenceWarningShown) return;
    persistenceWarningShown = true;
    console.warn('Could not use the OS credential store. This authorization works for the current command only.');
  };
  const store = new CreatorKeyringStore(wallet.providerAppId, wallet.address);
  const authorization = new CreatorAgentAuthorization({
    appId: wallet.providerAppId,
    store,
    onPersistenceError: persistenceWarning,
  });
  try {
    const {wallets, newlyApproved} = await restoreOrAuthorizeCreatorAgent(authorization, {
      checkingStore: () => {
        console.log(`  Checking the saved ABX creator-wallet authorization for ${wallet.address} in your OS credential store.`);
        if (process.platform === 'darwin') {
          console.log('  macOS may ask whether Node can access it. This is saved-authorization access; your Mac password stays with macOS.');
        }
      },
      device: (device) => {
        const verificationUrl = device.verificationUriComplete ?? device.verificationUri;
        console.log(`\n  Authorize this agent to use your ABX creator wallet:`);
        console.log(`  ${verificationUrl}`);
        console.log(`  Code: ${device.userCode}\n`);
        console.log('  Waiting for human approval. Open the URL above if no browser appears; Ctrl-C stops this authorization attempt.');
        openBrowser(verificationUrl);
      },
    });
    const authorized = wallets.find(
      (candidate) => candidate.chainType === 'ethereum' && candidate.address.toLowerCase() === wallet.address.toLowerCase(),
    );
    if (!authorized) throw new Error(`Privy authorized a different wallet; expected ${wallet.address}.`);
    if (newlyApproved) {
      try {
        await authorization.remember();
        console.log(`  Agent access saved in your OS credential store. Manage or revoke it at ${CREATOR_GRANTS_URL}.\n`);
      } catch {
        persistenceWarning();
      }
    }

    const publicClient = makePublicClient({chainKey});
    let closed = false;
    return {
      address: wallet.address,
      async send(tx, sendOptions): Promise<SponsoredReceipt> {
        if (closed) throw new Error('The creator authorization session is closed.');
        return sendCreatorOperation(tx, {
          chainId: chain.id, walletAddress: wallet.address, walletId: authorized.id,
          api, authorization, account, publicClient, requireSponsorship,
          recoveryCommand: options.recoveryCommand ?? 'abx auth operation',
        }, {recover: true, ...sendOptions});
      },
      close() {
        closed = true;
        authorization.dispose();
      },
    };
  } catch (error) {
    authorization.dispose();
    throw error;
  }
}


interface CreatorOperationContext {
  chainId: number;
  walletAddress: Address;
  walletId: string;
  api: Pick<CreatorApiClient, 'prepare' | 'submit' | 'getOperation'>;
  authorization: Pick<CreatorAgentAuthorization, 'sign'>;
  account: CreatorAccount;
  publicClient: PublicClient;
  requireSponsorship?: boolean;
  recoveryCommand: string;
  accountPath?: string;
}

/** @internal Transaction lifecycle used by a bound, authorized creator-wallet session. */
export async function sendCreatorOperation(
  request: PreparedTx,
  context: CreatorOperationContext,
  sendOptions: CreatorSendOptions = {},
): Promise<SponsoredReceipt> {
  const {chainId, walletAddress, walletId, api, authorization, account, publicClient, requireSponsorship, recoveryCommand} = context;
  assertCreatorPreparedTx(request, chainId);
  const tx = request;
  const journal = sendOptions.recover ? creatorOperationJournal(walletAddress, tx, context.accountPath, recoveryCommand) : undefined;
  type OperationReader = () => Promise<CreatorOperation>;

  function recoveryError(operationId: string, cause: unknown, transactionHash?: Hex) {
    return new CreatorOperationRecoveryError(
      `Check creator-wallet operation ${operationId} with \`${recoveryCommand} ${operationId}\` before starting a new operation.`,
      {operationId, recoveryCommand, nextAction: 'check_status', ...(transactionHash ? {transactionHash} : {})},
      {cause},
    );
  }

  function receiptRecoveryError(operationId: string, transactionHash: Hex, cause: unknown) {
    return new CreatorOperationRecoveryError(
      `Check the receipt for creator-wallet operation ${operationId} with "${recoveryCommand} ${operationId}" before starting another operation.`,
      {operationId, recoveryCommand, transactionHash, nextAction: 'verify_receipt'},
      {cause},
    );
  }

  function checkedOperation(operation: CreatorOperation, id: string): CreatorOperation {
    if (operation.operationId !== id || operation.chainId !== chainId || operation.walletId !== walletId) {
      throw new Error('The creator-wallet operation does not match the reviewed wallet and network.');
    }
    return operation;
  }

  async function finish(operationId: string, initial: OperationReader): Promise<SponsoredReceipt> {
    let operation: CreatorOperation | undefined;
    try {
      operation = checkedOperation(await initial(), operationId);
      const deadline = Date.now() + 180_000;
      let statusDelay = 1_500;
      while (['prepared', 'submitting', 'pending', 'unknown'].includes(operation.state)) {
        if (Date.now() >= deadline) {
          throw recoveryError(operationId, new Error('The submission outcome is still unknown.'), operation.transactionHash ?? undefined);
        }
        await sleep(Math.min(statusDelay, deadline - Date.now()));
        operation = checkedOperation(await api.getOperation(operationId), operationId);
        statusDelay = Math.min(statusDelay * 2, 12_000);
      }
    } catch (cause) {
      if (!journal || cause instanceof CreatorSponsorshipBudgetError || cause instanceof CreatorOperationRecoveryError) throw cause;
      throw recoveryError(operationId, cause, operation?.transactionHash ?? undefined);
    }
    if (operation.state === 'failed') {
      const nextAction = recoveryAction(operation);
      if (nextAction === 'review_reverted') {
        journal?.forget(operationId);
        throw new CreatorOperationRecoveryError(
          `Creator-wallet operation ${operationId} reverted on-chain. Check its status and effects before reviewing a corrected attempt.`,
          {operationId, recoveryCommand, ...(operation.transactionHash ? {transactionHash: operation.transactionHash} : {}), nextAction},
        );
      }
      if (nextAction === 'review_and_retry') {
        journal?.forget(operationId);
        throw new CreatorOperationRecoveryError(
          `Creator-wallet operation ${operationId} was rejected before broadcast. Review the cause and the remaining steps before starting a new attempt. A new attempt uses a new operation ID.`,
          {operationId, recoveryCommand, nextAction: 'review_and_retry'},
        );
      }
      // Older services reported some unresolved replacements and provider
      // errors as failed. Only a proven no-broadcast permits starting over.
      throw recoveryError(operationId, new Error(operation.errorCode ?? 'Creator-wallet operation failed.'), operation.transactionHash ?? undefined);
    }
    if (operation.state !== 'confirmed' || !operation.transactionHash) {
      throw recoveryError(operationId, new Error('The service did not provide a confirmed transaction.'));
    }
    let result: SponsoredReceipt;
    try {
      result = await confirmedSponsoredReceipt(
        publicClient, {...operation, transactionHash: operation.transactionHash}, tx.op, console.log, recoveryCommand,
      );
    } catch (cause) {
      if (cause instanceof TxRevertedError) {
        journal?.forget(operationId);
        throw cause;
      }
      if (!journal) throw cause;
      throw receiptRecoveryError(operationId, operation.transactionHash, cause);
    }
    journal?.forget(operationId);
    return result;
  }

  async function prepare(terms: CreatorOperationTerms) {
    if (requireSponsorship && terms.paymentMode !== 'sponsored') {
      throw new Error('The saved operation uses self-payment. This command requires sponsorship. Nothing was signed.');
    }
    assertCreatorFeeCeiling(terms, sendOptions.feeCeiling);
    const prepared = await api.prepare({
      operationId: terms.operationId, gasLimit: terms.gasLimit,
      chainId, to: tx.to, value: tx.value, data: tx.data,
      ...(terms.paymentMode === 'self-paid' ? {
        paymentMode: terms.paymentMode, maxFeePerGas: terms.maxFeePerGas, maxPriorityFeePerGas: terms.maxPriorityFeePerGas,
      } : {}),
    });
    checkedOperation(prepared.operation, terms.operationId);
    return prepared;
  }

  async function submit(terms: CreatorOperationTerms, prepared: Awaited<ReturnType<typeof prepare>>) {
    if (prepared.operation.state !== 'prepared') {
      return finish(terms.operationId, async () => prepared.operation);
    }
    const payment = terms.paymentMode === 'self-paid'
      ? {mode: terms.paymentMode, maxFeePerGas: terms.maxFeePerGas, maxPriorityFeePerGas: terms.maxPriorityFeePerGas}
      : {mode: terms.paymentMode};
    assertCreatorSigningRequest(prepared, {
      accountId: account.accountId, operationId: terms.operationId, walletId,
      wallet: walletAddress, tx, gasLimit: terms.gasLimit, payment,
    });
    const signed = await authorization.sign({
      walletId: prepared.signingRequest.walletId,
      body: prepared.signingRequest.body,
      idempotencyKey: prepared.signingRequest.idempotencyKey,
      requestExpiry: prepared.signingRequest.requestExpiry,
    });
    return finish(terms.operationId, () => api.submit(terms.operationId, {
      requestExpiry: prepared.signingRequest.requestExpiry, data: tx.data, signed,
    }));
  }

  async function recover(terms: CreatorOperationTerms) {
    let previous: CreatorOperation;
    try {
      previous = checkedOperation(await api.getOperation(terms.operationId), terms.operationId);
    } catch (cause) {
      throw recoveryError(terms.operationId, cause);
    }
    if (previous.state !== 'prepared') return finish(terms.operationId, async () => previous);
    // A prepared operation can be retried with the original signed fields. The provider
    // claims the same ID atomically, including if an earlier submit is still in flight.
    return submit(terms, await prepare(terms));
  }

  async function reconcileDifferentWrite(operation: CreatorOperation, forget: () => void): Promise<never> {
    const {operationId, transactionHash} = operation;
    const nextAction = recoveryAction(operation);
    if (nextAction === 'check_status') throw recoveryError(operationId, new Error('The earlier outcome is still unresolved.'), transactionHash ?? undefined);
    if (nextAction === 'verify_receipt' && transactionHash) {
      // A content planner may have skipped a bundle that confirmed during an interruption.
      try {
        await confirmedSponsoredReceipt(
          publicClient, {...operation, transactionHash}, 'previous creator-wallet write', console.log, recoveryCommand,
        );
      } catch (error) {
        if (!(error instanceof TxRevertedError)) throw receiptRecoveryError(operationId, transactionHash, error);
      }
    }
    forget();
    throw new CreatorOperationRecoveryError(
      `Previous creator-wallet operation ${operationId} was reconciled. Check its status and review the remaining steps before sending a different call.`,
      {operationId, recoveryCommand, nextAction, ...(transactionHash ? {transactionHash} : {})},
    );
  }

  let previous: CreatorOperationTerms | undefined;
  if (journal) {
    try {
      previous = journal.read();
    } catch (cause) {
      if (!(cause instanceof CreatorOperationRecoveryError)) throw cause;
      const {operationId} = cause.recovery;
      let operation: CreatorOperation;
      try {
        operation = checkedOperation(await api.getOperation(operationId), operationId);
      } catch {
        throw cause;
      }
      return reconcileDifferentWrite(operation, () => journal.forget(operationId));
    }
    if (!previous) {
      // Older journals were keyed by exact calldata without wallet or chain metadata.
      // Qualify those entries by the account-scoped status before allowing a changed call.
      for (const {operationId, forget} of journal.otherLegacyOperations()) {
        let operation: CreatorOperation;
        try {
          operation = await api.getOperation(operationId);
        } catch (cause) {
          if (cause instanceof CreatorApiError && cause.status === 404 && cause.code === 'operation_not_found') continue;
          throw recoveryError(operationId, cause);
        }
        if (operation.walletId !== walletId || operation.chainId !== chainId) continue;
        return reconcileDifferentWrite(checkedOperation(operation, operationId), forget);
      }
    }
  }
  if (typeof sendOptions.recover === 'object' && previous?.operationId !== sendOptions.recover.operationId) {
    throw recoveryError(sendOptions.recover.operationId, new Error('The saved operation changed before recovery.'));
  }
  if (previous) return recover(previous);
  await preflightCreatorPayment(publicClient, account, tx, requireSponsorship);
  if (tx.gasFloor && tx.to) await waitForCodeAt(publicClient, tx.to);
  const gas = await pinGas(publicClient, {
    from: walletAddress, to: tx.to, data: tx.data, value: tx.value, gasFloor: tx.gasFloor,
  });
  const payment = await quoteCreatorPayment(publicClient, account, tx, gas, undefined, requireSponsorship);
  if (payment.mode === 'sponsored' && gas > SPONSORED_TX_GAS_LIMIT) {
    throw new CreatorSponsorshipGasLimitError(gas);
  }
  const common = {operationId: `op_${randomUUID().replaceAll('-', '')}`, gasLimit: sponsoredGasLimit(gas)};
  const terms: CreatorOperationTerms = payment.mode === 'self-paid'
    ? {...common, paymentMode: payment.mode, maxFeePerGas: payment.maxFeePerGas, maxPriorityFeePerGas: payment.maxPriorityFeePerGas}
    : {...common, paymentMode: payment.mode};
  const prepared = await prepare(terms);
  const retained = journal?.remember(terms) ?? terms;
  if (retained.operationId !== terms.operationId) return recover(retained);
  console.log(describeCreatorPayment(payment));
  return submit(terms, prepared);
}
