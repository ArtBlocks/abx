import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import type {Address, Hex, PreparedTx} from '@artblocks/abx-sdk';
import {creatorAccountPath} from './device-login.js';

export interface CreatorOperationRecovery {
  operationId: string;
  recoveryCommand: string;
  transactionHash?: Hex;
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

/** The private journal contains only an operation identifier and the public transaction's fee terms.
 * The intent includes the wallet, network and exact call, so changes in gas prices do not create a
 * second operation when the same instruction is retried. */
export function creatorOperationJournal(wallet: Address, tx: PreparedTx, accountPath = creatorAccountPath()) {
  const intent = createHash('sha256').update(JSON.stringify([
    wallet.toLowerCase(), tx.chainId, tx.to?.toLowerCase(), BigInt(tx.value).toString(), tx.data.toLowerCase(),
  ])).digest('hex');
  const root = join(dirname(accountPath), 'pending-creator-operations');
  const slot = join(root, intent);

  function read(): CreatorOperationTerms | undefined {
    let files: string[];
    try {
      files = readdirSync(slot);
    } catch (error) {
      if (missing(error)) return;
      throw error;
    }
    if (files.length === 0) return;
    const [id] = files;
    if (files.length !== 1 || !id || !operationPattern.test(id)) throw new Error('Invalid creator-wallet recovery record.');
    let contents: string;
    try {
      contents = readFileSync(join(slot, id), 'utf8');
    } catch (error) {
      if (missing(error)) return; // Another invocation resolved this exact operation.
      throw error;
    }
    const terms: CreatorOperationTerms = JSON.parse(contents);
    if (terms.operationId !== id || !Number.isSafeInteger(terms.gasLimit) || terms.gasLimit < 1 ||
      (terms.paymentMode !== 'sponsored' && terms.paymentMode !== 'self-paid') ||
      (terms.paymentMode === 'self-paid' &&
        (!/^0x[0-9a-f]+$/i.test(terms.maxFeePerGas) || !/^0x[0-9a-f]+$/i.test(terms.maxPriorityFeePerGas)))) {
      throw new Error('Invalid creator-wallet recovery record.');
    }
    return terms;
  }

  function remember(terms: CreatorOperationTerms): CreatorOperationTerms {
    mkdirSync(root, {recursive: true, mode: 0o700});
    const staging = mkdtempSync(join(root, '.pending-'));
    const file = join(staging, terms.operationId);
    try {
      writeFileSync(file, JSON.stringify(terms), {mode: 0o600, flag: 'wx'});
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

  function forget(operationId: string): void {
    // Delete only the entry for this operation. Another caller's later claim has a different ID.
    try { unlinkSync(join(slot, operationId)); } catch (error) { if (!missing(error)) throw error; }
    try {
      rmdirSync(slot);
    } catch (error) {
      if (!missing(error) && (error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error;
    }
  }

  return {read, remember, forget};
}

export function pendingCreatorOperationId(wallet: Address, tx: PreparedTx): string | undefined {
  return creatorOperationJournal(wallet, tx).read()?.operationId;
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
