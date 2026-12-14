import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import type {Address, Hex, PreparedTx} from '@artblocks/abx-sdk';
import {creatorAccountPath} from './device-login.js';

export interface CreatorOperationRecovery {
  operationId: string;
  recoveryCommand: string;
  transactionHash?: Hex;
  nextAction?: 'check_status' | 'review_and_retry' | 'review_reverted' | 'verify_receipt';
}

export class CreatorOperationRecoveryError extends Error {
  constructor(message: string, readonly recovery: CreatorOperationRecovery, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CreatorOperationRecoveryError';
  }
}

export interface CreatorFeeCeiling {
  gasLimit: bigint;
  maxFeePerGas: Hex;
  maxPriorityFeePerGas: Hex;
}

export type CreatorOperationTerms = {operationId: string; gasLimit: number} & (
  | {paymentMode: 'sponsored'}
  | {paymentMode: 'self-paid'; maxFeePerGas: Hex; maxPriorityFeePerGas: Hex}
);

const operationPattern = /^op_[a-f0-9]{32}$/;

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

/** Keep one in-flight creator write per wallet and chain. A digest of the exact
 * call binds recovery to the original intent, including its bundle layout. */
export function creatorOperationJournal(
  wallet: Address, tx: PreparedTx, accountPath = creatorAccountPath(), recoveryCommand = 'abx auth operation',
) {
  const intent = createHash('sha256').update(JSON.stringify([
    wallet.toLowerCase(), tx.chainId, tx.to?.toLowerCase(), BigInt(tx.value).toString(), tx.data.toLowerCase(),
  ])).digest('hex');
  const root = join(dirname(accountPath), 'pending-creator-operations');
  const walletScope = createHash('sha256').update(JSON.stringify([wallet.toLowerCase(), tx.chainId])).digest('hex');
  const slot = join(root, `wallet-${walletScope}`);
  const legacySlot = join(root, intent);

  function readSlot(path: string): CreatorOperationTerms | undefined {
    let files: string[];
    try {
      files = readdirSync(path);
    } catch (error) {
      if (missing(error)) return;
      throw error;
    }
    if (files.length === 0) return;
    const [id] = files;
    if (files.length !== 1 || !id || !operationPattern.test(id)) throw new Error('Invalid creator-wallet recovery record.');
    let contents: string;
    try {
      contents = readFileSync(join(path, id), 'utf8');
    } catch (error) {
      if (missing(error)) return; // Another invocation resolved this exact operation.
      throw error;
    }
    const {intent: savedIntent, ...terms}: CreatorOperationTerms & {intent?: string} = JSON.parse(contents);
    if (terms.operationId !== id || !Number.isSafeInteger(terms.gasLimit) || terms.gasLimit < 1 ||
      (terms.paymentMode !== 'sponsored' && terms.paymentMode !== 'self-paid') ||
      (terms.paymentMode === 'self-paid' &&
        (!/^0x[0-9a-f]+$/i.test(terms.maxFeePerGas) || !/^0x[0-9a-f]+$/i.test(terms.maxPriorityFeePerGas)))) {
      throw new Error('Invalid creator-wallet recovery record.');
    }
    if (path === slot && savedIntent !== intent) {
      throw new CreatorOperationRecoveryError(
        `This wallet has an unfinished write on this chain. Check "${recoveryCommand} ${id}" and reconcile the original reviewed action first.`,
        {operationId: id, recoveryCommand, nextAction: 'check_status'},
      );
    }
    return terms;
  }

  function read(): CreatorOperationTerms | undefined {
    return readSlot(slot) ?? readSlot(legacySlot);
  }

  function remember(terms: CreatorOperationTerms): CreatorOperationTerms {
    mkdirSync(root, {recursive: true, mode: 0o700});
    const staging = mkdtempSync(join(root, '.pending-'));
    const file = join(staging, terms.operationId);
    try {
      writeFileSync(file, JSON.stringify({...terms, intent}), {mode: 0o600, flag: 'wx'});
      try {
        // Atomically publish a complete, nonempty directory. POSIX rename refuses to overwrite
        // an existing nonempty slot, so simultaneous callers converge on the same operation.
        renameSync(staging, slot);
        return terms;
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
        const current = read();
        if (current) return current;
        throw new Error('The creator-wallet recovery record changed. Check the operation status before retrying.');
      }
    } finally {
      try { unlinkSync(file); } catch (error) { if (!missing(error)) throw error; }
      try { rmdirSync(staging); } catch (error) { if (!missing(error)) throw error; }
    }
  }

  function forgetSlot(path: string, operationId: string): void {
    // Another caller's later claim has a different operation ID.
    try { unlinkSync(join(path, operationId)); } catch (error) { if (!missing(error)) throw error; }
    try {
      rmdirSync(path);
    } catch (error) {
      if (!missing(error) && (error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error;
    }
  }

  function forget(operationId: string): void {
    forgetSlot(slot, operationId);
    forgetSlot(legacySlot, operationId);
  }

  function otherLegacyOperations(): {operationId: string; forget: () => void}[] {
    let entries;
    try {
      entries = readdirSync(root, {withFileTypes: true});
    } catch (error) {
      if (missing(error)) return [];
      throw error;
    }
    return entries.flatMap((entry) => {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name) || entry.name === intent) return [];
      const path = join(root, entry.name);
      const terms = readSlot(path);
      if (!terms) return [];
      return [{operationId: terms.operationId, forget: () => forgetSlot(path, terms.operationId)}];
    });
  }

  return {read, remember, forget, otherLegacyOperations};
}

export function pendingCreatorOperationId(wallet: Address, tx: PreparedTx, recoveryCommand?: string): string | undefined {
  try {
    return creatorOperationJournal(wallet, tx, undefined, recoveryCommand).read()?.operationId;
  } catch (error) {
    // This is an exact-intent probe. The shared send path reconciles a different
    // wallet write and returns its durable recovery details when necessary.
    if (!(error instanceof CreatorOperationRecoveryError)) throw error;
    return undefined;
  }
}

export function assertCreatorFeeCeiling(terms: CreatorOperationTerms, ceiling?: CreatorFeeCeiling): void {
  if (!ceiling) return;
  if (terms.paymentMode !== 'self-paid' ||
    BigInt(terms.gasLimit) > ceiling.gasLimit ||
    BigInt(terms.maxFeePerGas) > BigInt(ceiling.maxFeePerGas) ||
    BigInt(terms.maxPriorityFeePerGas) > BigInt(ceiling.maxPriorityFeePerGas)) {
    throw new Error('The withdrawal fee ceiling rose after the initial quote. Review a new preview before approving it again. Nothing was signed.');
  }
}
