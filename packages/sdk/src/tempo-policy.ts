/**
 * Tempo-specific client policy — gated strictly on chain IDs 42431 (Moderato) and 4217 (mainnet).
 *
 * Tempo has no native gas token: fees are paid in TIP-20 stablecoins (FeeManager user token, else
 * pathUSD). Measured limits also need a 30M pinGas cap and denser chunk packing than other EVMs.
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

/** Default fee token when FeeManager has no per-user preference (`Addresses.pathUsd`). */
export const TEMPO_PATH_USD = '0x20c0000000000000000000000000000000000000' as Address;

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
 * Resolve the TIP-20 fee token for `account`: FeeManager `userTokens`, else pathUSD.
 * Any read failure falls back to pathUSD so a transient FeeManager miss cannot block a send.
 */
export async function resolveTempoFeeToken(client: PublicClient, account: Address): Promise<Address> {
  try {
    const token = await client.readContract({
      address: TEMPO_FEE_MANAGER,
      abi: FEE_MANAGER_USER_TOKEN_ABI,
      functionName: 'userTokens',
      args: [account],
    });
    if (token && token !== zeroAddress) return token;
  } catch {
    /* fall through to pathUSD */
  }
  return TEMPO_PATH_USD;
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

/** TIP-20 `balanceOf` for the resolved fee token. */
export async function readTempoFeeTokenBalance(
  client: PublicClient,
  account: Address,
  feeToken?: Address,
): Promise<{token: Address; balance: bigint; decimals: number}> {
  const token = feeToken ?? (await resolveTempoFeeToken(client, account));
  const [balance, decimals] = await Promise.all([
    client.readContract({address: token, abi: erc20Abi, functionName: 'balanceOf', args: [account]}),
    client.readContract({address: token, abi: erc20Abi, functionName: 'decimals'}).catch(() => 6),
  ]);
  return {token, balance, decimals: Number(decimals)};
}

/**
 * Native-currency sales (zero payment token with a positive price) are impossible on Tempo —
 * CALLVALUE is always 0. Free mints (price 0) and ERC-20 sales remain allowed.
 */
export function isTempoNativeSale(paymentToken: Address, price: bigint): boolean {
  return price > 0n && /^0x0{40}$/i.test(paymentToken);
}
