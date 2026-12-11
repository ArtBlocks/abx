import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {formatEther, formatGwei, formatUnits, type Address, type Hex, type PublicClient, type Chain, type Transport} from 'viem';
import {estimateL1Fee, estimateOperatorFee} from 'viem/op-stack';
import {
  formatTempoFeeCost,
  isTempoChainId,
  readTempoFeeTokenBalance,
  tempoFeeCostInToken,
  type CreatorAccount,
  type CreatorPreparedOperation,
  type PreparedTx,
} from '@artblocks/abx-sdk';

/** Tempo's TIP-20 fee token. When present, `requiredBalance` is in this token's base units, not wei. */
export type CreatorFeeToken = {address: Address; decimals: number};

export type CreatorPayment =
  | {mode: 'sponsored'; requiredBalance: bigint; feeToken?: CreatorFeeToken}
  | {mode: 'self-paid'; requiredBalance: bigint; feeToken?: CreatorFeeToken; maxFeePerGas: Hex; maxPriorityFeePerGas: Hex};

const quantity = (value: bigint): Hex => `0x${value.toString(16)}`;

export function assertCreatorSponsorship(account: CreatorAccount, chainId: number): void {
  if (!account.capabilities.sponsorship || !account.capabilities.sponsoredChains.includes(chainId)) {
    throw new Error('Required ABX sponsorship is not available for this account and network. Nothing was signed.');
  }
}

function assertRequiredSponsorship(account: CreatorAccount, tx: PreparedTx): void {
  if (BigInt(tx.value) !== 0n) {
    throw new Error('Required ABX sponsorship only supports zero-value transactions. Nothing was signed.');
  }
  assertCreatorSponsorship(account, tx.chainId);
}

function creatorPaymentOptions(account: CreatorAccount, tx: PreparedTx) {
  const eligible =
    BigInt(tx.value) === 0n && account.capabilities.sponsorship && account.capabilities.sponsoredChains.includes(tx.chainId);
  const canSelfPay = account.capabilities.selfPayment && account.capabilities.walletChains?.includes(tx.chainId);
  if (!canSelfPay && !eligible) {
    throw new Error('The provider does not enable creator-wallet self-payment on this network.');
  }
  return {eligible, canSelfPay};
}

/** Check provider eligibility before funding advice or gas estimation that may require native value. */
export async function preflightCreatorPayment(
  client: PublicClient,
  account: CreatorAccount,
  tx: PreparedTx,
  requireSponsorship = false,
): Promise<void> {
  if (requireSponsorship) return assertRequiredSponsorship(account, tx);
  creatorPaymentOptions(account, tx);
  const value = BigInt(tx.value);
  if (isTempoChainId(tx.chainId)) {
    if (value > 0n) {
      throw new Error(
        'Tempo rejects native-value payments (CALLVALUE is always 0). Use a free mint or an ERC-20 sale. Nothing was signed.',
      );
    }
    return;
  }
  if (value > 0n && (await client.getBalance({address: account.wallet!.address, blockTag: 'pending'})) <= value) {
    throw new Error(
      'Fund the creator wallet on this network with the transaction value plus network fees. Nothing was signed.',
    );
  }
}

/** Resolve payment once, before preparing/signing an operation. Never switch it after submission. */
export async function quoteCreatorPayment(
  client: PublicClient,
  account: CreatorAccount,
  tx: PreparedTx & {to: Address},
  gas: bigint,
  additionalFee?: () => Promise<bigint>,
  requireSponsorship = false,
): Promise<CreatorPayment> {
  if (requireSponsorship) {
    assertRequiredSponsorship(account, tx);
    return {mode: 'sponsored', requiredBalance: 0n};
  }
  const value = BigInt(tx.value);
  const {eligible, canSelfPay} = creatorPaymentOptions(account, tx);
  if (!canSelfPay) {
    return {mode: 'sponsored', requiredBalance: 0n};
  }
  if (client.chain?.id !== tx.chainId) throw new Error('Creator-wallet fee quote has the wrong chain.');
  const nativeClient = client as PublicClient<Transport, Chain>;
  const wallet = account.wallet!.address;
  if (isTempoChainId(tx.chainId)) {
    if (value > 0n) {
      throw new Error(
        'Tempo rejects native-value payments (CALLVALUE is always 0). Use a free mint or an ERC-20 sale. Nothing was signed.',
      );
    }
    const fees = await nativeClient.estimateFeesPerGas({type: 'eip1559'});
    if (fees.maxFeePerGas <= 0n || fees.maxPriorityFeePerGas < 0n || fees.maxPriorityFeePerGas > fees.maxFeePerGas) {
      throw new Error('Could not obtain valid creator-wallet fee ceilings. Nothing was signed.');
    }
    const {balance, decimals, token} = await readTempoFeeTokenBalance(client, wallet, undefined, gas * fees.maxFeePerGas);
    const requiredBalance = tempoFeeCostInToken(gas, fees.maxFeePerGas, decimals);
    const feeToken = {address: token, decimals};
    if (balance >= requiredBalance) {
      return {
        mode: 'self-paid',
        requiredBalance,
        feeToken,
        maxFeePerGas: quantity(fees.maxFeePerGas),
        maxPriorityFeePerGas: quantity(fees.maxPriorityFeePerGas),
      };
    }
    if (eligible) return {mode: 'sponsored', requiredBalance, feeToken};
    throw new Error(
      `Creator wallet needs at least ${formatTempoFeeCost(gas, fees.maxFeePerGas)} in fee token ${token}; it holds ${balance.toString()} token units. Fund this same wallet on the selected network. Nothing was signed.`,
    );
  }
  const balance = await client.getBalance({address: wallet, blockTag: 'pending'});
  if (balance === 0n && eligible) return {mode: 'sponsored', requiredBalance: 0n};
  const fees = await nativeClient.estimateFeesPerGas({type: 'eip1559'});
  if (fees.maxFeePerGas <= 0n || fees.maxPriorityFeePerGas < 0n || fees.maxPriorityFeePerGas > fees.maxFeePerGas) {
    throw new Error('Could not obtain valid creator-wallet fee ceilings. Nothing was signed.');
  }
  // Arbitrum's execution gas estimate includes the L1 component. Base charges L1/operator
  // fees separately; reserve twice their estimate rather than treating execution gas as total cost.
  let extra = 0n;
  if (additionalFee) extra = await additionalFee();
  else if ([8453, 84532].includes(tx.chainId)) {
    const request = {account: wallet, to: tx.to, data: tx.data, value, gas};
    const [l1, operator] = await Promise.all([
      estimateL1Fee(nativeClient, request),
      estimateOperatorFee(nativeClient, request),
    ]);
    extra = l1 + operator;
  }
  const requiredBalance = value + gas * fees.maxFeePerGas + extra * 2n;
  if (balance >= requiredBalance) {
    return {
      mode: 'self-paid',
      requiredBalance,
      maxFeePerGas: quantity(fees.maxFeePerGas),
      maxPriorityFeePerGas: quantity(fees.maxPriorityFeePerGas),
    };
  }
  if (eligible) return {mode: 'sponsored', requiredBalance};
  throw new Error(
    `Creator wallet needs at least ${formatEther(requiredBalance)} ETH on this network for value plus fees; it holds ${formatEther(balance)} ETH. Fund this same wallet on the selected network. Nothing was signed.`,
  );
}

export function describeCreatorPayment(payment: CreatorPayment): string {
  if (payment.mode === 'sponsored') return '  ABX pays eligible gas.';
  if (payment.feeToken) {
    const {address, decimals} = payment.feeToken;
    return `  Creator wallet pays fees in fee token ${address} (funds required ≈${formatUnits(payment.requiredBalance, decimals)} tokens).`;
  }
  return `  Creator wallet pays value and gas (funds required ≈${formatEther(payment.requiredBalance)} ETH; execution fee capped at ${formatGwei(BigInt(payment.maxFeePerGas))} gwei/gas, rollup fees estimated).`;
}

/** The backend may relay a locally approved intent, but cannot choose what the CLI signs. */
export function assertCreatorSigningRequest(
  prepared: CreatorPreparedOperation,
  input: {
    accountId: string;
    operationId: string;
    walletId: string;
    wallet: Address;
    tx: PreparedTx & {to: Address};
    gasLimit: number;
    payment: {mode: 'sponsored'} | {mode: 'self-paid'; maxFeePerGas: Hex; maxPriorityFeePerGas: Hex};
  },
): void {
  const {tx, payment} = input;
  const reference = `abx_${createHash('sha256').update(`${input.accountId}:${input.operationId}`).digest('hex').slice(0, 60)}`;
  const transaction = {
    from: input.wallet.toLowerCase(),
    chain_id: tx.chainId,
    value: tx.value.toLowerCase(),
    data: tx.data.toLowerCase(),
    gas_limit: quantity(BigInt(input.gasLimit)),
    to: tx.to.toLowerCase(),
    ...(payment.mode === 'self-paid'
      ? {max_fee_per_gas: payment.maxFeePerGas, max_priority_fee_per_gas: payment.maxPriorityFeePerGas}
      : {}),
  };
  const expected = {
    method: 'eth_sendTransaction',
    chain_type: 'ethereum',
    caip2: `eip155:${tx.chainId}`,
    sponsor: payment.mode === 'sponsored',
    reference_id: reference,
    params: {transaction},
  };
  if (
    prepared.operation.state !== 'prepared' ||
    prepared.operation.operationId !== input.operationId ||
    prepared.operation.chainId !== tx.chainId ||
    prepared.operation.walletId !== input.walletId ||
    (prepared.operation.paymentMode ?? 'sponsored') !== payment.mode ||
    prepared.signingRequest.walletId !== input.walletId ||
    prepared.signingRequest.idempotencyKey !== reference ||
    !isDeepStrictEqual(prepared.signingRequest.body, expected)
  ) {
    throw new Error(
      'Creator-wallet signing payload does not match the locally prepared transaction. Nothing was signed.',
    );
  }
}
