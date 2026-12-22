import {keccak256, stringToHex, type Address} from 'viem';
import type {ProjectPublishingPolicyBatch} from '@artblocks/abx-sdk';

type BatchValue = string | number | null | BatchValue[] | {[key: string]: BatchValue};

// Safe Tx Builder's v1.0 format hashes its own serialization, including sorted object keys
// and omitting the batch name from the checksum so users can rename it.
// https://github.com/safe-global/safe-wallet-monorepo/blob/tx-builder-v2.1.0/apps/tx-builder/src/lib/checksum.ts
function serializeForSafe(value: BatchValue): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(serializeForSafe).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + JSON.stringify(keys) + keys.map((key) => serializeForSafe(value[key]) + ',').join('') + '}';
}

export function safeTransactionBuilderBatch(args: {
  chainId: number; safe: Address; name: string; description: string;
  transactions: ProjectPublishingPolicyBatch['transactions'];
}) {
  const batch = {
    version: '1.0', chainId: String(args.chainId), createdAt: Date.now(),
    meta: {name: args.name, description: args.description, createdFromSafeAddress: args.safe, createdFromOwnerAddress: ''},
    transactions: args.transactions.map((transaction) => ({...transaction, contractMethod: null, contractInputsValues: null})),
  };
  const checksum = keccak256(stringToHex(serializeForSafe({...batch, meta: {...batch.meta, name: null}})));
  return {...batch, meta: {...batch.meta, checksum}};
}
