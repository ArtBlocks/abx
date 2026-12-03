/**
 * Fails when a live chain prices state differently from the SDK's static gas-schedule list
 * (`STATE_GAS_CHAIN_IDS` in packages/sdk/src/gas-policy.ts) — e.g. the day Ethereum mainnet
 * activates Glamsterdam. Read-only: one `eth_estimateGas` per chain, no key, nothing sent.
 */
import {ALL_CHAIN_KEYS, makePublicClient, probeGasSchedule, resolveChain, staticGasSchedule} from '../packages/sdk/src/index.js';

let drifted = 0;
for (const chainKey of ALL_CHAIN_KEYS) {
  const {id} = resolveChain(chainKey);
  const expected = staticGasSchedule(id);
  if (expected === 'tempo') continue;
  const measured = await probeGasSchedule(makePublicClient({chainKey}), {timeoutMs: 15_000});
  if (!measured) {
    console.log(`?  ${chainKey} (${id}): could not measure; expected ${expected}`);
  } else if (measured !== expected) {
    drifted++;
    console.log(`✗  ${chainKey} (${id}): measured ${measured}, static list says ${expected}`);
  } else {
    console.log(`✓  ${chainKey} (${id}): ${measured}`);
  }
}

if (drifted) {
  console.error(`\n${drifted} chain(s) changed gas schedule. Update STATE_GAS_CHAIN_IDS in packages/sdk/src/gas-policy.ts.`);
  process.exit(1);
}
