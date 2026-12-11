/**
 * Tempo-specific client policy — gated strictly on chain IDs 42431 (Moderato) and 4217 (mainnet).
 *
 * Tempo has no native gas token: fees are paid in TIP-20 stablecoins (FeeManager user token, else
 * the protocol fallback: pathUSD, then OUSD). Measured limits also need a 30M pinGas cap and denser
 * chunk packing than other EVMs.
 * Every helper here is a no-op / default outside those IDs so other chains stay unchanged.
 *
 * Addresses and the FeeManager `userTokens` view are inlined (rather than importing `viem/tempo`)
 * so the SDK browser bundle does not pull Tempo's Node-only gateway deps.
 */
import {erc20Abi, formatEther, zeroAddress, type Address, type PublicClient} from 'viem';

/** Moderato testnet + Tempo mainnet. */
export const TEMPO_CHAIN_IDS = new Set<number>([42_431, 4_217]);

export const TEMPO_PIN_GAS_CAP = 30_000_000n;

/** Chunk packing: denser than the default 240 gas/byte so a 22KB chunk still fits under Tempo's cap. */
export const TEMPO_CHUNK_GAS_PER_BYTE = 1_000;
export const TEMPO_TX_GAS_BUDGET = 24_000_000;
export const TEMPO_ESTIMATE_GAS_ALLOWANCE = 30_000_000;

/** Tempo FeeManager precompile — `userTokens(address) → address`. */
export const TEMPO_FEE_MANAGER = '0xfeec000000000000000000000000000000000000' as Address;

/** First protocol fallback fee token when FeeManager has no per-user preference (`Addresses.pathUsd`). */
export const TEMPO_PATH_USD = '0x20c0000000000000000000000000000000000000' as Address;

/** Open USD, Tempo's recommended stablecoin; the second protocol fallback fee token since T13. */
export const TEMPO_OUSD = '0x20c0000000000000000000006a37da5c996874be' as Address;

/**
 * TIP-1115's ordered fallback (active on Moderato and mainnet since T13): a transaction with no
 * explicit, stored, or inferred fee token pays in the first of these whose balance covers the whole
 * maximum fee. Balances are never combined.
 */
export const TEMPO_FALLBACK_FEE_TOKENS: readonly Address[] = [TEMPO_PATH_USD, TEMPO_OUSD];

const FEE_MANAGER_USER_TOKEN_ABI = [
  {
    type: 'function',
    name: 'userTokens',
    stateMutability: 'view',
    inputs: [{name: 'account', type: 'address'}],
    outputs: [{name: 'token', type: 'address'}],
  },
] as const;

export function isTempoChainId(chainId: number | undefined | null): boolean {
  return typeof chainId === 'number' && TEMPO_CHAIN_IDS.has(chainId);
}

/**
 * How a Tempo fee token was chosen. Only `fallback` lets Tempo charge another token: a transaction
 * with an explicit or stored (`preference`) fee token pays in that token or fails. `unknown` means
 * the FeeManager preference could not be read and pathUSD was assumed.
 */
export type TempoFeeTokenSource = 'explicit' | 'preference' | 'fallback' | 'unknown';

async function selectTempoFeeToken(
  client: PublicClient,
  account: Address,
  maxFee?: bigint,
): Promise<{token: Address; source: TempoFeeTokenSource}> {
  try {
    const token = await client.readContract({
      address: TEMPO_FEE_MANAGER,
      abi: FEE_MANAGER_USER_TOKEN_ABI,
      functionName: 'userTokens',
      args: [account],
    });
    if (token && token !== zeroAddress) return {token, source: 'preference'};
  } catch {
    return {token: TEMPO_PATH_USD, source: 'unknown'};
  }
  try {
    for (const token of TEMPO_FALLBACK_FEE_TOKENS) {
      const [balance, decimals] = await Promise.all([
        client.readContract({address: token, abi: erc20Abi, functionName: 'balanceOf', args: [account]}),
        client.readContract({address: token, abi: erc20Abi, functionName: 'decimals'}).catch(() => 6),
      ]);
      const required = maxFee === undefined ? 1n : tempoMaxFeeInToken(maxFee, Number(decimals));
      if (balance >= required) return {token, source: 'fallback'};
    }
  } catch {
    /* fall through to pathUSD */
  }
  return {token: TEMPO_PATH_USD, source: 'fallback'};
}

/**
 * Resolve the TIP-20 token Tempo charges `account` for a transaction that names no fee token:
 * its FeeManager `userTokens` preference, else the first {@link TEMPO_FALLBACK_FEE_TOKENS} entry whose
 * balance covers `maxFee` (1e18-scaled USD, `gasLimit × maxFeePerGas`). Without `maxFee`, the first
 * fallback token holding any balance. When no fallback token qualifies, or a read fails, pathUSD —
 * the token a shortfall is reported against.
 */
export async function resolveTempoFeeToken(client: PublicClient, account: Address, maxFee?: bigint): Promise<Address> {
  return (await selectTempoFeeToken(client, account, maxFee)).token;
}

/** TIP-1115's maximum fee in a fee token's base units: `ceil(gasLimit × maxFeePerGas / 10^(18 − decimals))`. */
export function tempoMaxFeeInToken(maxFee: bigint, decimals: number): bigint {
  if (decimals >= 18) return maxFee * 10n ** BigInt(decimals - 18);
  const scale = 10n ** BigInt(18 - decimals);
  return (maxFee + scale - 1n) / scale;
}

/** Display cost as `gas × gasPrice / 1e18` USD (Tempo's fee pricing convention). */
export function formatTempoFeeCost(gas: bigint, gasPrice: bigint): string {
  return `${formatEther(gas * gasPrice)} USD`;
}

/** Convert a 1e18-USD fee quote into the fee token's on-chain units (TIP-20 decimals). */
export function tempoFeeCostInToken(gas: bigint, gasPrice: bigint, tokenDecimals: number): bigint {
  const cost1e18 = gas * gasPrice;
  if (tokenDecimals === 18) return cost1e18;
  if (tokenDecimals < 18) return cost1e18 / 10n ** BigInt(18 - tokenDecimals);
  return cost1e18 * 10n ** BigInt(tokenDecimals - 18);
}

/**
 * TIP-20 `balanceOf` for `feeToken`, or for the token {@link resolveTempoFeeToken} selects for `maxFee`,
 * with how that token was chosen.
 */
export async function readTempoFeeTokenBalance(
  client: PublicClient,
  account: Address,
  feeToken?: Address,
  maxFee?: bigint,
): Promise<{token: Address; source: TempoFeeTokenSource; balance: bigint; decimals: number}> {
  const {token, source} = feeToken
    ? {token: feeToken, source: 'explicit' as const}
    : await selectTempoFeeToken(client, account, maxFee);
  const [balance, decimals] = await Promise.all([
    client.readContract({address: token, abi: erc20Abi, functionName: 'balanceOf', args: [account]}),
    client.readContract({address: token, abi: erc20Abi, functionName: 'decimals'}).catch(() => 6),
  ]);
  return {token, source, balance, decimals: Number(decimals)};
}

/**
 * Native-currency sales (zero payment token with a positive price) are impossible on Tempo —
 * CALLVALUE is always 0. Free mints (price 0) and ERC-20 sales remain allowed.
 */
export function isTempoNativeSale(paymentToken: Address, price: bigint): boolean {
  return price > 0n && /^0x0{40}$/i.test(paymentToken);
}
