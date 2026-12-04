/**
 * Per-chain gas schedule used to PLAN transactions before any `eth_estimateGas` runs: how many
 * content bytes fit in one transaction, which estimates a default RPC will answer, and whether a
 * pinned limit must be clamped. Every real send still prices itself with `eth_estimateGas`
 * (`pinGas`); these numbers only decide packing, refusals, and pre-send cost guidance.
 *
 * Three schedules exist because chains genuinely price state differently:
 *  - `legacy`: Ethereum's pre-Glamsterdam pricing (200 gas per code byte, 32k per CREATE), shared by
 *    the OP Stack and Arbitrum chains ABX supports.
 *  - `state-gas`: EIP-8037 (Glamsterdam). State creation is metered separately at 1,530 gas per
 *    state byte, and only execution gas is bound by EIP-7825's 2^24 cap. Measured on Sepolia: ~1,559
 *    gas per stored code byte, ~211k for an empty CREATE, ~111k for a new storage slot.
 *  - `tempo`: Tempo's TIP-20-fee chains (see `tempo-policy.ts`).
 */
import type {Address, Hex, PublicClient} from 'viem';
import {
  isTempoChainId,
  TEMPO_CHUNK_GAS_PER_BYTE,
  TEMPO_ESTIMATE_GAS_ALLOWANCE,
  TEMPO_PIN_GAS_CAP,
  TEMPO_TX_GAS_BUDGET,
} from './tempo-policy.js';

export type GasSchedule = 'legacy' | 'state-gas' | 'tempo';

export interface ChainGasPolicy {
  schedule: GasSchedule;
  /** Deliberate over-estimate of gas per content byte stored as an SSTORE2 data contract. */
  chunkGasPerByte: number;
  /** Fixed per-chunk overhead: the CREATE of the data contract plus call dispatch. */
  chunkBaseGas: number;
  /** Extra `writeContent` pays for the manifest contract it also creates. */
  manifestGas: number;
  /** Multiplier for flat, storage-bound estimates (setup legs, factory base cost). */
  storageScale: number;
  /** Per-byte code-deposit rate for pre-send cost guidance. Not the `gasFloor`: 200 stays a valid
   *  lower bound on every schedule. */
  codeDepositGasPerByte: number;
  /** Gas the planner packs into one transaction. Stays below `estimateGasAllowance` with headroom. */
  txGasBudget: number;
  /** Largest `eth_estimateGas` the chain's default RPCs reliably answer — the binding limit for a
   *  single indivisible write, not the block gas limit. */
  estimateGasAllowance: number;
  /** Hard ceiling on a pinned gas limit, when the chain enforces one below the block limit. */
  pinGasCap?: bigint;
}

export const LEGACY_GAS_POLICY: ChainGasPolicy = {
  schedule: 'legacy',
  chunkGasPerByte: 240,
  chunkBaseGas: 40_000,
  manifestGas: 60_000,
  storageScale: 1,
  codeDepositGasPerByte: 200,
  txGasBudget: 8_000_000,
  estimateGasAllowance: 16_777_216,
};

/** EIP-8037. The 50M allowance is geth's default `rpc.gascap`, measured on
 *  `ethereum-sepolia-rpc.publicnode.com`: most of its backends answer estimates above 50M with a
 *  bare "execution reverted". A 40M budget carries one 22KB chunk (~35M measured) per transaction. */
export const STATE_GAS_POLICY: ChainGasPolicy = {
  schedule: 'state-gas',
  chunkGasPerByte: 1_600,
  chunkBaseGas: 1_000_000,
  manifestGas: 1_000_000,
  storageScale: 5,
  codeDepositGasPerByte: 1_600,
  txGasBudget: 40_000_000,
  estimateGasAllowance: 50_000_000,
};

export const TEMPO_GAS_POLICY: ChainGasPolicy = {
  ...LEGACY_GAS_POLICY,
  schedule: 'tempo',
  chunkGasPerByte: TEMPO_CHUNK_GAS_PER_BYTE,
  txGasBudget: TEMPO_TX_GAS_BUDGET,
  estimateGasAllowance: TEMPO_ESTIMATE_GAS_ALLOWANCE,
  pinGasCap: TEMPO_PIN_GAS_CAP,
};

/** Chains known to run EIP-8037. Runtime detection cannot downgrade them. The independent
 *  `pnpm check:gas-schedules` probe still reports when a live chain disagrees with this list. */
export const STATE_GAS_CHAIN_IDS = new Set<number>([11_155_111]);

const POLICIES: Record<GasSchedule, ChainGasPolicy> = {
  legacy: LEGACY_GAS_POLICY,
  'state-gas': STATE_GAS_POLICY,
  tempo: TEMPO_GAS_POLICY,
};

/** Successful runtime upgrades and in-flight/completed probes for chains not yet on the list. */
const detectedStateGas = new Set<number>();
const detection = new Map<number, Promise<GasSchedule>>();

/** The schedule from the static lists alone, ignoring anything {@link detectGasSchedule} measured. */
export function staticGasSchedule(chainId?: number | null): GasSchedule {
  if (isTempoChainId(chainId)) return 'tempo';
  if (typeof chainId === 'number' && STATE_GAS_CHAIN_IDS.has(chainId)) return 'state-gas';
  return 'legacy';
}

export function gasPolicyForChain(chainId?: number | null): ChainGasPolicy {
  const known = staticGasSchedule(chainId);
  if (known !== 'legacy' || typeof chainId !== 'number') return POLICIES[known];
  return detectedStateGas.has(chainId) ? STATE_GAS_POLICY : LEGACY_GAS_POLICY;
}

/** Initcode deploying `n` bytes of `0x01` runtime code. */
const createProbe = (n: number): Hex => `0x61${n.toString(16).padStart(4, '0')}80600c6000396000f3${'01'.repeat(n)}`;
const PROBE_BYTES = 1_000;
/** Sender of every {@link probeGasSchedule} estimate — never a user's account, so a request log can
 *  tell the probe apart from estimation of a real transaction. */
export const GAS_SCHEDULE_PROBE_ACCOUNT: Address = '0x000000000000000000000000000000000000dEaD';
// Classify on the marginal gas per deposited code byte, not an absolute estimate: Arbitrum-stack
// chains add an L1 posting charge to every estimate (measured +130k on Robinhood Testnet). The
// repeated-byte payload compresses away, so that charge barely moves the slope. Measured ~218
// under legacy pricing on every supported chain, ~1,559 under EIP-8037. Anything outside these
// bands (a stub RPC, a novel schedule) is not classified.
const LEGACY_GAS_PER_BYTE = [150n, 400n] as const;
const STATE_GAS_PER_BYTE = [1_200n, 2_500n] as const;

/**
 * Measure which schedule a non-Tempo chain prices state with — two read-only `eth_estimateGas`
 * calls for contract creations of different sizes, never cached. Returns `undefined` when the RPC
 * fails, times out, or answers outside both known bands.
 */
export async function probeGasSchedule(
  client: PublicClient,
  opts: {timeoutMs?: number} = {},
): Promise<'legacy' | 'state-gas' | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), opts.timeoutMs ?? 5_000);
  });
  const estimate = async (n: number) => client.estimateGas({account: GAS_SCHEDULE_PROBE_ACCOUNT, data: createProbe(n)});
  try {
    const gas = await Promise.race([Promise.all([estimate(0), estimate(PROBE_BYTES)]).catch(() => undefined), timeout]);
    if (gas === undefined) return undefined;
    const perByte = (gas[1] - gas[0]) / BigInt(PROBE_BYTES);
    if (perByte >= LEGACY_GAS_PER_BYTE[0] && perByte < LEGACY_GAS_PER_BYTE[1]) return 'legacy';
    if (perByte >= STATE_GAS_PER_BYTE[0] && perByte < STATE_GAS_PER_BYTE[1]) return 'state-gas';
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Use the known schedule for Tempo and confirmed state-gas chains. Otherwise, try to discover an
 * upgrade once per chain per process. A legacy or inconclusive result leaves the default in place.
 */
export async function detectGasSchedule(
  client: PublicClient,
  opts: {chainId?: number; timeoutMs?: number} = {},
): Promise<GasSchedule> {
  const chainId = opts.chainId ?? client.chain?.id;
  const known = staticGasSchedule(chainId);
  if (chainId === undefined || known !== 'legacy') return known;
  const pending = detection.get(chainId);
  if (pending) return pending;
  const probe = probeGasSchedule(client, {timeoutMs: opts.timeoutMs}).then((measured) => {
    if (measured !== 'state-gas') return 'legacy' as const;
    detectedStateGas.add(chainId);
    return measured;
  });
  detection.set(chainId, probe);
  return probe;
}
