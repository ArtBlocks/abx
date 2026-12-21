import type {DeployPlan} from './deploy-plan.js';
import {readCreatorAccountToken, SPONSORED_TX_GAS_LIMIT} from '@artblocks/abx-creator-wallet';
/**
 * The CLI's one risk gate for a write — the choke point every signing path (owner-op or deploy)
 * routes an already-prepared tx through, so `--dry-run` and `--confirm` behave IDENTICALLY no
 * matter which command reached them.
 *
 * Before this module existed, the same three-part shape (preview-and-stop under `--dry-run` →
 * optional interactive `--confirm` → pick a lane → sign) was hand-written THREE times: ownerops.ts's
 * `runWrite` (every owner-op), a near-identical `runMinterWrite` ("the minter path does not go
 * through runWrite, so it needs its OWN dry-run guard" — its own comment conceding the duplication),
 * and a third copy inline in main.ts's `deploy-code --resume` send path. Each could drift from the
 * others without anyone deciding it should — and the two owner-op copies HAD already drifted: only
 * one of them printed the `owner` line on a dry-run preview when the caller supplied one.
 *
 * `gatedSend` is the merge. Callers that had NO `--confirm` support (every owner-op) gain it for
 * free just by routing through here — there is no owner-op-specific reason they lacked it; it was
 * simply never wired.
 */
import {decodeErrorResult, formatUnits, zeroAddress, type PublicClient} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {prepareTransactionRequest} from 'viem/actions';
import {createInterface} from 'node:readline';
import {
  assertChainId,
  envSigningKey,
  formatTempoFeeCost,
  isTempoChainId,
  makePublicClient,
  pinGas,
  readTempoFeeTokenBalance,
  seriesCodeAbi,
  editionCodeAbi,
  tempoFeeCostInToken,
  tempoMaxFeeInToken,
  GasEstimateBelowFloorError,
  type Address,
  type PreparedTx,
  type TempoFeeTokenSource,
} from '@artblocks/abx-sdk';
import {abxCodeLibAbi, abxParamsLibAbi} from '@artblocks/abx-sdk/abi';
import {signTx, type Lane, type SignResult, type TxProvider} from './signer.js';
import {isDryRun, type Flags} from './flags.js';
import {ABX_CAPABILITIES} from './capabilities.js';
import {ANSI as C, ansiBold as bold, ansiDim as dim} from './ansi.js';

/** Resolve the signing lane from flags: `--unsigned` (cold) · `--sign` (wallet) · `--sponsor`
 *  (ABX creator wallet) · default hot. The one place every write makes this decision. */
export function laneFromFlags(flags: Flags): Lane {
  // Two lane flags at once is always a mistake, and silently picking one is how a caller ends up in a
  // lane they did not choose — an agent writing `--send --sign` from two different help lines gets a
  // browser wallet page when it meant the env key, and reads the wait as a hang. Refuse instead: the
  // precedence order below is an implementation detail, not an interface.
  const normalized = flags.embedded !== undefined ? {...flags, sponsor: flags.embedded} : flags;
  const named = (['send', 'sign', 'sponsor', 'unsigned'] as const).filter((k) => normalized[k] !== undefined);
  if (named.length > 1) {
    const labels = named.map((lane) => (lane === 'sponsor' ? '--embedded' : `--${lane}`));
    throw new Error(
      `pick ONE signing lane, not ${named.length}: ${labels.join(' and ')}. ` +
        `--send signs with the hot/env key (the default, so it can also be omitted) · --sign opens a ` +
        `wallet page · --embedded (alias --sponsor) uses your ABX creator wallet · --unsigned prints the transaction for you to sign elsewhere.`,
    );
  }
  // PRESENCE, not truthiness. A bare `--sign` parses to `'true'`, but `--sign=` parses to `''`, which
  // is falsy — so a truthiness test sent that caller down the hot-key lane after they explicitly named
  // the wallet one. That is the one direction that matters: asking for a browser approval and getting
  // an unattended key signature instead. Naming a lane selects it, full stop.
  if (flags['require-sponsorship'] !== undefined) {
    if (flags['require-sponsorship'] !== 'true') throw new Error('--require-sponsorship takes no value.');
    if (!named.includes('sponsor')) throw new Error('--require-sponsorship requires --embedded or --sponsor.');
  }
  if (named.includes('unsigned')) return 'unsigned';
  if (named.includes('sign')) return 'sign';
  if (named.includes('sponsor')) return 'sponsor';
  return 'send';
}

/**
 * Refuse a real deploy on the HOT lane when there is no key to sign with — before the command has
 * spent anything.
 *
 * The signing lanes are checked at *signing* time, which is the end of a deploy. Everything that
 * makes a deploy possible happens first, and some of it is neither free nor reversible: `--backend
 * arweave|ipfs|cloud` UPLOADS the creator's art before any transaction is prepared. So a deploy run
 * with no key, and no `--dry-run` to say "preview only", would mint an Arweave identity, publish the
 * art, and only THEN discover it could never have deployed. Under Turbo's free tier the upload
 * *succeeds*, so the art is published permanently — an irreversible side effect from a run that was
 * always going to fail.
 *
 * `--dry-run` guards every signing choke point (`isDryRun`, `gatedSend`); this is the same idea one
 * step earlier, and the rule it enforces is the sibling of that one: **a spend or a publish never
 * precedes the check that this run can be signed at all.** Only the hot lane is checked — `--sign`
 * (browser wallet) and `--unsigned` (offline signer) deliberately have no local key, and a preview
 * spends nothing.
 */
export function assertLaneCanSign(flags: Flags): void {
  if (isDryRun(flags)) return; // a preview neither signs nor spends
  if (laneFromFlags(flags) !== 'send') return; // wallet/cold lanes have no local key BY DESIGN
  if (envSigningKey()) return;
  throw new Error(
    'no signing key, so this run could not be sent — stopping before it uploads or spends anything. ' +
      'Pick a lane: --sign --for 0x.. (you approve in your own wallet, no key here) · --unsigned (print the tx ' +
      'for an offline signer) · --sponsor (eligible ABX creator wallet; run `abx auth login` first) · ' +
      'or set ABX_DEPLOYER_PK in .env for the unattended hot lane. ' +
      'To preview without any of them, add --dry-run --for 0x...',
  );
}

/**
 * Opt-in pre-send confirmation gate (`--confirm`). OFF by default → scripted use is untouched. Even
 * when opted in, it never blocks automation: `--yes` or a non-TTY stdin proceeds silently. Only an
 * interactive `--confirm` prints the summary and waits for a y/N. Aborts on anything but yes.
 */
export async function confirmSend(summary: string, flags: Flags): Promise<void> {
  if (flags.confirm === undefined) return; // not opted in
  if (flags.yes !== undefined || !process.stdin.isTTY) return; // don't stall scripts/CI
  const rl = createInterface({input: process.stdin, output: process.stdout});
  const answer = await new Promise<string>((resolve) => rl.question(`\n  ${summary}\n  Proceed? [y/N] `, resolve));
  rl.close();
  if (!/^y(es)?$/i.test(answer.trim())) throw new Error('aborted at --confirm (nothing sent).');
}

async function resolveProvider(provider: TxProvider, signer: Address): Promise<PreparedTx> {
  return typeof provider === 'function' ? await provider(signer) : provider;
}

function printDryRunPreview(prepared: PreparedTx, expectedSigner?: Address): void {
  console.log(`\n  ${bold('◆ ' + prepared.summary)}  ${dim('(dry run — nothing sent)')}`);
  for (const [k, v] of Object.entries(prepared.fields)) console.log(`    ${dim(k.padEnd(12))} ${v}`);
  console.log(`    ${dim('to'.padEnd(12))} ${prepared.to ?? dim('(contract deploy)')}`);
  if (expectedSigner) console.log(`    ${dim('signer'.padEnd(12))} ${expectedSigner}`);
}

export interface DryRunSimulation {
  /** Three honest states, never collapsed into one another: `would-succeed` is earned (state check
   *  passed AND the signer can afford it), `would-revert` is a proven failure (a state revert OR an
   *  insufficient-funds shortfall — see `reason`), and `unknown` means neither could be established —
   *  it is NOT a synonym for "probably fine" and must never be reported as `would-succeed`. */
  status: 'would-succeed' | 'would-revert' | 'unknown';
  reason?: string;
  /** The gas the REAL send would use, from the same {@link pinGas} `makeHotSender` calls at send
   *  time — never `transaction.gasFloor` (a proven MINIMUM used to detect an implausible estimate,
   *  not a prediction of what the send needs; see `pinGas`'s own doc in execute.ts). Present only
   *  when a real estimate was obtained. Decimal string — a `bigint` doesn't survive `JSON.stringify`. */
  estimatedGas?: string;
  /** `estimatedGas × current gas price`, plus the tx's own value if any — in wei, decimal string. */
  estimatedCostWei?: string;
  /** The signer's current balance, in wei, decimal string — present whenever a balance read was
   *  attempted, so the numbers behind an insufficient-funds verdict are visible even to a caller
   *  that only reads the JSON. */
  balanceWei?: string;
  /** Tempo only, replacing `estimatedCostWei`/`balanceWei`: Tempo has no native gas token, so the
   *  cost and balance are in the TIP-20 fee token's own base units (`decimals`), decimal strings.
   *  `estimatedCost` is at the current gas price; `maxFee` is the `gasLimit × maxFeePerGas` the
   *  protocol reserves before execution — the amount `balance` must cover. */
  feeToken?: {address: Address; decimals: number; estimatedCost: string; maxFee: string; balance: string};
}

/**
 * A revert's own name, when the payload carries one — `RoyaltyTooHigh()` instead of a raw hex dump
 * or "reverted for an unknown reason".
 *
 * Whether we get one is the NODE's choice, not ours: many public endpoints (measured:
 * `base-sepolia-rpc.publicnode.com` and `sepolia.base.org`) answer a failed `eth_call` with a bare
 * `execution reverted` and no data at all. So the no-data case says *that*, rather than implying we
 * looked at a reason and couldn't read it.
 */
/**
 * Every error an ABX token can revert with. The parameter and code-custody write paths run in
 * delegatecalled libraries, and their errors (`NotParamAuthorized`, `ScriptIsLocked`, …) are not in
 * the token ABIs, so decoding against a token ABI alone left them as raw selectors. The edition ABI
 * adds the edition-only errors (`EditionSupplyReached`, …).
 */
const REVERT_ERRORS_ABI = [...seriesCodeAbi, ...editionCodeAbi, ...abxParamsLibAbi, ...abxCodeLibAbi].filter(
  (f) => f.type === 'error',
);

export function revertReason(err: unknown): string {
  const data = (err as {data?: unknown; cause?: {data?: unknown}})?.data ?? (err as {cause?: {data?: unknown}})?.cause?.data;
  const hex = typeof data === 'string' ? data : (data as {data?: string} | undefined)?.data;
  if (typeof hex === 'string' && hex.length >= 10) {
    try {
      const decoded = decodeErrorResult({abi: REVERT_ERRORS_ABI, data: hex as `0x${string}`});
      return `${decoded.errorName}(${(decoded.args ?? []).join(', ')})`;
    } catch {
      /* not one of ours — fall through to the message */
    }
  }
  const short = (err as {shortMessage?: string})?.shortMessage ?? (err as Error)?.message ?? 'reverted';
  // viem's phrasing for "the node sent no revert data" reads like OUR failure to decode. Say what
  // actually happened, and what it almost always means.
  if (/unknown reason/i.test(short)) {
    return 'reverted (this RPC returns no revert data) — usually a precondition the contract enforces: a lock, a cap, or the wrong signer';
  }
  return short;
}

/**
 * Simulate the prepared transaction against current state, and say what would happen — honestly.
 *
 * This is what makes `--dry-run` an *answer* rather than an echo of its own input. It matters most
 * for a **multicall** — `attach`'s batched pairs, `deploy-code`'s setup — because a multicall is one
 * transaction, so simulating it exercises the whole sequence atomically against real state, with no
 * fork and no new surface.
 *
 * A dry run that reports `would-succeed` for a send whose real gas turned out to need 49% more than
 * this function used to check, then failed for real, is a preview asserting an outcome it never
 * established — the same class of bug fixed for `verify --remote --json` (see `cmdVerifyRemote`'s
 * fail-closed comment in commands/project.ts): a payload must not claim success it hasn't earned.
 * Two things had to be true before this could say "would succeed", and neither was checked:
 *   1. The call executes without reverting — the ORIGINAL check (an `eth_call`, now folded into
 *      {@link pinGas} below instead of a separate unconstrained call, so the preview shares the
 *      real send's own gas math, not a second copy of it that could quietly disagree).
 *   2. The signer can actually PAY for it. `estimateGas` succeeding proves the call is valid; it says
 *      nothing about whether the account sending it has the ETH to cover `gas × gasPrice (+ value)`.
 *      A preview that skips this is not "optimistic", it is wrong — the failure this fixes.
 *
 * Reports **unknown**, never a false green, whenever it cannot actually prove EITHER of those: no
 * signer to simulate as, a contract deploy, a target that does not exist yet, an unreachable node, or
 * a gas estimate that comes back below the transaction's provable floor even after retrying (the
 * exact same refusal a real send makes — see {@link GasEstimateBelowFloorError}). `unknown` is never
 * collapsed into `would-succeed` (an optimistic guess) or `would-revert` (a false alarm) — it says
 * plainly that the question could not be answered, and why.
 *
 * `clientOverride` exists for tests: production callers always omit it and get a real client built
 * from `chainKey`, exactly as before.
 */
async function simulateDryRun(
  prepared: PreparedTx,
  chainKey: string,
  expectedSigner?: Address,
  narrate = true,
  clientOverride?: PublicClient,
  sponsored = false,
): Promise<DryRunSimulation> {
  const label = 'simulation'.padEnd(12);
  const unknown = (why: string): DryRunSimulation => {
    if (narrate) console.log(`    ${dim(label)} ${dim(`unknown — ${why}`)}`);
    return {status: 'unknown', reason: why};
  };
  if (!expectedSigner || expectedSigner === zeroAddress) {
    return unknown(
      'no signer known to simulate as the caller — set a signing key, or use --sign; some commands ' +
        '(e.g. deploy, predict) also accept --for 0x..'
    );
  }
  // Everything below is best-effort: a dry run must work OFFLINE and against an unknown chain (the
  // preview is the product; the simulation is a bonus). So even constructing the client is guarded —
  // `resolveChain` throws on a chain key it doesn't know, and that must degrade to `unknown`, never
  // turn a preview into a failure.
  let client: PublicClient;
  try {
    client = clientOverride ?? makePublicClient({chainKey});
  } catch (err) {
    return unknown(`could not run the simulation (${revertReason(err)})`);
  }
  if (prepared.to) {
    try {
      const code = await client.getCode({address: prepared.to});
      if (!code || code === '0x') return unknown(`${prepared.to} has no code yet on this chain`);
    } catch (err) {
      return unknown(`could not run the simulation (${revertReason(err)})`);
    }
  }

  // Reuse the REAL send's own gas selection (`pinGas`, execute.ts — the exact function
  // `makeHotSender` calls at send time) instead of a second, separately-written `eth_call`. Two
  // benefits: (a) the preview can never independently drift from what the send would actually do,
  // and (b) a transaction whose real send would REFUSE (every estimate attempt below the provable
  // floor) is reported as such here too, rather than "succeeding" against an unconstrained call.
  let gas: bigint;
  try {
    gas = await pinGas(client, {
      from: expectedSigner,
      to: prepared.to,
      data: prepared.data,
      value: prepared.value,
      gasFloor: prepared.gasFloor,
    });
  } catch (err) {
    if (err instanceof GasEstimateBelowFloorError) {
      // Not a contract-logic revert and not a network hiccup — this is "cannot be determined safe",
      // the same refusal a real send makes. Reported as `unknown`, never folded into `would-revert`
      // (nothing was proven to revert) or `would-succeed` (nothing was proven safe either).
      return unknown(
        `the gas estimate (${err.estimate}) came back below the ${err.floor} this transaction provably needs, ` +
          `even after retrying — the same reason a real send would refuse rather than risk an under-funded ` +
          `transaction. Retry in a few seconds, or against a different RPC.`,
      );
    }
    const reason = revertReason(err);
    // A node that cannot answer is not a failing transaction — do not report one as the other.
    if (/fetch|network|timeout|ECONN|unknown chain/i.test(reason)) return unknown(`could not run the simulation (${reason})`);
    if (narrate) {
      console.log(`    ${dim(label)} ${C.orange}✗ would REVERT${C.reset} — ${reason}`);
      console.log(`    ${dim(''.padEnd(12))} ${dim('sending this now would burn gas and change nothing.')}`);
    }
    return {status: 'would-revert', reason};
  }

  // The call is provably executable at `gas`. A sponsored wallet is not the gas payer: price the
  // request for review, but leave provider-policy acceptance pending until the live send.
  if (sponsored) {
    try {
      const gasPrice = await client.getGasPrice();
      const value = prepared.value && prepared.value !== '0x0' ? BigInt(prepared.value) : 0n;
      const couldBeSponsored = value === 0n && ABX_CAPABILITIES.signingLanes.sponsor.sponsoredChainIds.some((chainId) => chainId === prepared.chainId);
      const reason = couldBeSponsored && gas > SPONSORED_TX_GAS_LIMIT
        ? `the padded estimate (${gas}) exceeds the ${SPONSORED_TX_GAS_LIMIT} sponsored gas limit. If this write uses sponsorship, split it into smaller transactions before sending`
        : 'the transaction executes in simulation; creator-wallet gas payment is selected and checked when it is sent';
      if (narrate) console.log(`    ${dim(label)} ${dim(`provider check pending — ${reason}`)}`);
      if (isTempoChainId(client.chain?.id)) {
        return {status: 'unknown', reason: `${reason} (≈${formatTempoFeeCost(gas, gasPrice)} in fees)`, estimatedGas: gas.toString()};
      }
      const cost = gas * gasPrice + value;
      return {status: 'unknown', reason, estimatedGas: gas.toString(), estimatedCostWei: cost.toString()};
    } catch (err) {
      return unknown(`the transaction executes in simulation, but its sponsored cost could not be priced (${revertReason(err)})`);
    }
  }

  // On every user-paid lane, what's left is whether the signer can actually PAY for it. This is the
  // check that was missing entirely: a preview that never compares cost against balance is asserting
  // an outcome it has not earned.
  const value = prepared.value && prepared.value !== '0x0' ? BigInt(prepared.value) : 0n;
  if (isTempoChainId(client.chain?.id)) {
    if (value > 0n) {
      const reason =
        'Tempo rejects native-value payments (CALLVALUE is always 0). Use a free mint or an ERC-20 sale.';
      if (narrate) {
        console.log(`    ${dim(label)} ${C.orange}✗ would FAIL${C.reset} — ${reason}`);
      }
      return {status: 'would-revert', reason};
    }
    let gasPrice: bigint;
    let maxFeePerGas: bigint;
    let feeToken: Address;
    let feeTokenSource: TempoFeeTokenSource;
    let balance: bigint;
    let decimals: number;
    try {
      // Tempo reserves `gasLimit × maxFeePerGas` before execution and picks the fallback fee token
      // against that ceiling, not the gas price. `makeHotSender` passes no fees, so the ceiling it
      // signs is whatever viem's own fill returns (`eth_fillTransaction` × its base-fee multiplier,
      // else `estimateFeesPerGas`).
      const [price, filled] = await Promise.all([
        client.getGasPrice(),
        prepareTransactionRequest(client, {
          account: expectedSigner,
          chain: client.chain,
          to: prepared.to ?? undefined,
          data: prepared.data,
          gas,
          parameters: ['fees'],
        }),
      ]);
      if (typeof filled.maxFeePerGas !== 'bigint' || filled.maxFeePerGas <= 0n) throw new Error('no maxFeePerGas was filled');
      gasPrice = price;
      maxFeePerGas = filled.maxFeePerGas;
      ({token: feeToken, source: feeTokenSource, balance, decimals} =
        await readTempoFeeTokenBalance(client, expectedSigner, undefined, gas * maxFeePerGas));
    } catch (err) {
      return unknown(`the call would succeed, but the Tempo fee-token cost could not be priced (${revertReason(err)})`);
    }
    const costUsd = formatTempoFeeCost(gas, gasPrice);
    const maxFeeUsd = formatTempoFeeCost(gas, maxFeePerGas);
    const costInToken = tempoFeeCostInToken(gas, gasPrice, decimals);
    const maxFeeInToken = tempoMaxFeeInToken(gas * maxFeePerGas, decimals);
    const priced = {
      estimatedGas: gas.toString(),
      feeToken: {
        address: feeToken,
        decimals,
        estimatedCost: costInToken.toString(),
        maxFee: maxFeeInToken.toString(),
        balance: balance.toString(),
      },
    };
    if (balance < maxFeeInToken) {
      const fallback =
        feeTokenSource === 'fallback'
          ? ' Fund pathUSD or OUSD: this signer has no fee-token preference, so Tempo charges OUSD when pathUSD cannot cover the whole maximum fee.'
          : feeTokenSource === 'preference'
            ? ` ${feeToken} is this signer's Tempo fee-token preference, which Tempo charges without falling back to pathUSD or OUSD: fund that token or change the preference.`
            : '';
      const reason =
        `insufficient fee-token funds — Tempo reserves up to ${maxFeeUsd} (gas limit × max fee per gas, fee token ${feeToken}) ` +
        `before this send executes, but ${expectedSigner} holds only ${balance.toString()} token units — short by ` +
        `${(maxFeeInToken - balance).toString()} units.${fallback}`;
      if (narrate) {
        console.log(`    ${dim(label)} ${C.orange}✗ would FAIL${C.reset} — ${reason}`);
        console.log(`    ${dim(''.padEnd(12))} ${dim('sending this now would run out of fee-token funds before it lands.')}`);
      }
      return {status: 'would-revert', reason, ...priced};
    }
    if (narrate) {
      console.log(
        `    ${dim(label)} ${C.green}✓${C.reset} would succeed ${dim(`(≈${gas} gas, ≈${costUsd}, up to ${maxFeeUsd} reserved — signer holds ${balance.toString()} units of ${feeToken})`)}`,
      );
    }
    return {status: 'would-succeed', ...priced};
  }

  let gasPrice: bigint;
  let balance: bigint;
  try {
    [gasPrice, balance] = await Promise.all([client.getGasPrice(), client.getBalance({address: expectedSigner})]);
  } catch (err) {
    // We proved the call itself would succeed; we just can't price it. Say so — do NOT fall back to
    // a bare "would succeed" that quietly drops the affordability question it was just asked.
    return unknown(`the call would succeed, but the cost to send it could not be priced (${revertReason(err)})`);
  }
  const cost = gas * gasPrice + value;
  const priced = {estimatedGas: gas.toString(), estimatedCostWei: cost.toString(), balanceWei: balance.toString()};

  const {symbol, decimals} = client.chain?.nativeCurrency ?? {symbol: 'ETH', decimals: 18};
  const native = (amount: bigint) => `${formatUnits(amount, decimals)} ${symbol}`;
  if (balance < cost) {
    const reason =
      `insufficient funds — this send needs ≈${native(cost)} (${gas} gas × ${native(gasPrice)}/gas` +
      `${value > 0n ? ` + ${native(value)} value` : ''}) but ${expectedSigner} has only ` +
      `${native(balance)} — short by ${native(cost - balance)}.`;
    if (narrate) {
      console.log(`    ${dim(label)} ${C.orange}✗ would FAIL${C.reset} — ${reason}`);
      console.log(`    ${dim(''.padEnd(12))} ${dim('sending this now would run out of funds before it lands.')}`);
    }
    return {status: 'would-revert', reason, ...priced};
  }
  if (narrate) {
    console.log(
      `    ${dim(label)} ${C.green}✓${C.reset} would succeed ${dim(`(≈${gas} gas, ≈${native(cost)} — signer holds ${native(balance)})`)}`,
    );
  }
  return {status: 'would-succeed', ...priced};
}

export function deployPaymentPolicy(lane: Lane, requireSponsorship?: boolean): DeployPlan['paymentPolicy'] {
  if (lane !== 'sponsor') return null;
  return requireSponsorship ? 'require-sponsorship' : 'prefer-self-payment';
}

export interface GatedSendOptions {
  chainKey: string;
  requireSponsorship?: boolean;
  /** An authenticated budget reading already obtained by the caller for this deploy preview. */
  sponsorshipBudget?: DeployPlan['sponsorshipBudget'];
  /** The address that must sign (onlyOwner / token holder) — shown to the human, guards the hot
   *  lane, and (when set) printed on the dry-run preview. */
  expectedSigner?: Address;
  /** Test-only seam: a pre-built client for the dry-run simulation, instead of one `simulateDryRun`
   *  would otherwise construct from `chainKey`. Every production caller omits this. */
  client?: PublicClient;
  /** Reuse the same dry-run result in a command's outer JSON envelope. Never runs on a send. */
  onSimulation?: (simulation: DryRunSimulation) => void;
  /** Receive the --json dry-run plan instead of printing it, so the caller can emit one document. */
  onPlan?: (plan: Record<string, unknown>) => void;
}

/** Resolve the signer a preview should simulate from the same source the hot send will use.
 * Explicit owner/buyer pinning always wins; wallet and cold lanes cannot be inferred locally. */
export function previewSigner(
  flags: Flags,
  explicit?: Address,
  signingKey: `0x${string}` | undefined = envSigningKey(),
): Address | undefined {
  if (explicit) return explicit;
  if (laneFromFlags(flags) !== 'send' || !signingKey) return undefined;
  try {
    return privateKeyToAccount(signingKey).address;
  } catch {
    return undefined;
  }
}

/**
 * The one send choke point for a SINGLE already-prepared write: `--dry-run` preview (nothing sent,
 * returns `null`) → optional `--confirm` prompt → lane selection → `signTx`. Every caller — an
 * owner-op's `runWrite`/`runMinterWrite`, or the deploy family's resumed-setup send — resolves to
 * this, so the two families can never again each carry their own (possibly diverging) idea of what
 * `--dry-run` or `--confirm` means. The historical bug class this forecloses structurally: a write
 * reaching the send lane under `--dry-run` because some caller re-derived the check by hand and
 * missed a branch.
 */
export async function gatedSend(provider: TxProvider, flags: Flags, opts: GatedSendOptions): Promise<SignResult | null> {
  const expectedSigner = previewSigner(flags, opts.expectedSigner);
  const lane = laneFromFlags(flags);
  if (isDryRun(flags)) {
    const prepared = await resolveProvider(provider, expectedSigner ?? zeroAddress);
    if (flags.json !== undefined) {
      const simulation = await simulateDryRun(prepared, opts.chainKey, expectedSigner, false, opts.client, lane === 'sponsor');
      opts.onSimulation?.(simulation);
      const plan = {
        dryRun: true,
        sent: false,
        lane,
        paymentPolicy: deployPaymentPolicy(lane, opts.requireSponsorship),
        ...(opts.sponsorshipBudget !== undefined ? {sponsorshipBudget: opts.sponsorshipBudget} : {}),
        expectedSigner: expectedSigner ?? null,
        transaction: prepared,
        // `transaction.gasFloor` (when present) is a PROVEN MINIMUM used to detect an implausible
        // gas estimate — not a prediction of total cost. `simulation.estimatedGas`/`estimatedCostWei`
        // are the real numbers, from the same gas selection the send itself uses; trust those.
        simulation,
        readiness: currentSigningReadiness(lane, expectedSigner, simulation, BigInt(prepared.value)),
        transactions: {count: 1, approvals: 1},
      };
      // A caller that owns stdout (one-document --json commands) takes the plan instead of printing it.
      if (opts.onPlan) opts.onPlan(plan);
      else console.log(JSON.stringify(plan, null, 2));
    } else {
      printDryRunPreview(prepared, expectedSigner);
      if (opts.requireSponsorship) console.log('    Who pays: sponsorship required for every transaction.');
      const simulation = await simulateDryRun(prepared, opts.chainKey, expectedSigner, true, opts.client, lane === 'sponsor');
      opts.onSimulation?.(simulation);
      const readiness = currentSigningReadiness(lane, expectedSigner, simulation, BigInt(prepared.value));
      console.log(`    signing lane: ${lane}; readiness: ${readiness.status}`);
      for (const reason of [...readiness.missing, ...readiness.unchecked]) console.log(`    - ${reason}`);
      console.log(dim(`\n  Re-run without --dry-run to send (lane: ${lane}).\n`));
    }
    return null;
  }
  await assertChainId(opts.chainKey); // verify the RPC really is the target chain before any irreversible write
  const preview = await resolveProvider(provider, expectedSigner ?? zeroAddress);
  await confirmSend(preview.summary, flags);
  return signTx(provider, {
    lane,
    chainKey: opts.chainKey,
    requireSponsorship: opts.requireSponsorship,
    expectedSigner,
    yes: !!flags.yes,
    port: flags.port ? Number(flags.port) : undefined,
    signUrlFile: flags['sign-url-file'],
  });
}

export interface SigningReadiness {
  ready: boolean;
  status: 'ready' | 'blocked' | 'unknown';
  missing: string[];
  unchecked: string[];
  valueCompatibleWithSponsorship: boolean | null;
}

/** Local prerequisites plus an already-computed simulation. No RPC, keychain access, grant
 * refresh, network discovery or transaction submission is permitted here. */
export function signingReadiness(lane: Lane, options: {
  key?: string; apiKey?: string; expectedSigner?: string | null;
  simulation?: DryRunSimulation; value?: bigint;
}): SigningReadiness {
  const missing: string[] = [];
  const unchecked: string[] = [];
  if (lane === 'send') {
    if (!options.key) missing.push('local signing key');
    else {
      try {
        const signer = privateKeyToAccount(options.key as `0x${string}`).address;
        if (options.expectedSigner && signer.toLowerCase() !== options.expectedSigner.toLowerCase()) missing.push('local key does not match the required signer');
      } catch {missing.push('valid local signing key');}
    }
  } else if (lane === 'sign') unchecked.push('browser wallet connection and explicit approval of each transaction');
  else if (lane === 'unsigned') unchecked.push('external signature and broadcast');
  else {
    if (!options.apiKey) missing.push('ABX_SERVICES_API_KEY; run abx auth login');
    unchecked.push('creator grant, account eligibility, payment mode and fee budget');
    if (options.value !== undefined && options.value > 0n) unchecked.push('transaction value requires creator self-payment; sponsorship pays zero-value transactions only');
  }
  if (options.simulation?.status === 'would-revert') missing.push(options.simulation.reason ?? 'transaction simulation would revert');
  else if (options.simulation?.status !== 'would-succeed') unchecked.push(options.simulation?.reason ?? 'transaction execution and balance including fees have not been verified');
  const status = missing.length ? 'blocked' : unchecked.length ? 'unknown' : 'ready';
  return {ready: status === 'ready', status, missing, unchecked,
    valueCompatibleWithSponsorship: options.value === undefined ? null : options.value === 0n};
}

export function currentSigningReadiness(lane: Lane, expectedSigner?: string | null, simulation?: DryRunSimulation, value?: bigint): SigningReadiness {
  let key: string | undefined;
  if (lane === 'send') {try {key = envSigningKey();} catch {key = 'invalid';}}
  return signingReadiness(lane, {key, apiKey: readCreatorAccountToken(), expectedSigner, simulation, value});
}
