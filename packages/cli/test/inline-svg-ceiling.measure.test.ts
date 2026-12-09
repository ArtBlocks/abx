// Chain-gated measurement: how large an inline (bare --onchain-uri) 1/1 SVG can still pass
// `eth_estimateGas`, and whether `inlineSvgFitsEstimate` is conservative against it.
//
// SKIPPED unless ABX_MEASURE_RPC_URL points at a Base Sepolia (or Base) RPC or a fork of one
// (e.g. `anvil --fork-url …`), with the canonical factory + on-chain renderer deployed. Nothing here
// is asserted against a hard-coded byte count: the ceiling is whatever the chain says it is.
//
//   ABX_MEASURE_RPC_URL=http://127.0.0.1:8545 ABX_MEASURE_CHAIN=base-sepolia \
//     node --import tsx --test test/inline-svg-ceiling.measure.test.ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {MEASURED_ESTIMATE_GAS_ALLOWANCE} from '@artblocks/abx-sdk';
import {INLINE_FIELD_GAS_PER_BYTE, inlineSvgFitsEstimate} from '../src/commands/deploy.js';

const RPC = process.env.ABX_MEASURE_RPC_URL?.trim();
const CHAIN = process.env.ABX_MEASURE_CHAIN?.trim() || 'base-sepolia';
const MAIN = resolve(import.meta.dirname, '../src/main.ts');
const FOR = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SIZES_KB = [8, 16, 20, 22, 24, 28, 32];

function svgOf(bytes: number): string {
  const head = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><!--';
  const tail = '--><rect width="4" height="4"/></svg>';
  return head + 'x'.repeat(bytes - head.length - tail.length) + tail;
}

/** The dry run's `eth_estimateGas` of an inline 1/1 deploy carrying `bytes` of SVG; null when the estimate fails. */
function estimateInline(bytes: number): Promise<bigint | null> {
  const file = resolve(mkdtempSync(resolve(tmpdir(), 'abx-inline-ceiling-')), 'art.svg');
  writeFileSync(file, svgOf(bytes));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ABX_CHAIN: CHAIN, ABX_DEPLOYER_PK: '', ABX_NO_UPDATE_CHECK: '1',
    [`ABX_RPC_URLS_${CHAIN.toUpperCase().replace(/-/g, '_')}`]: RPC!,
  };
  return new Promise((done, fail) => {
    execFile(
      process.execPath,
      ['--import', 'tsx', MAIN, 'deploy', '--for', FOR, '--name', 'Ceiling', '--symbol', 'CEIL', '--onchain-uri', '--image', file, '--no-mint', '--dry-run', '--json'],
      {env, timeout: 120_000, maxBuffer: 64 * 1024 * 1024},
      (err, stdout, stderr) => {
        if (err) return fail(new Error(`dry run failed at ${bytes} B: ${stderr}`));
        const fees = JSON.parse(stdout).plan.estimate.feeBreakdown;
        // gasApprox is null when eth_estimateGas refused (over the allowance); 'rpc' = a real estimate.
        const gas = JSON.parse(stdout).plan.estimate.gasApprox;
        done(gas !== null && fees?.executionGasSource === 'rpc' ? BigInt(gas) : null);
      },
    );
  });
}

test('inline SVG ceiling: find the largest that estimates, and check the model is conservative', {skip: !RPC && 'set ABX_MEASURE_RPC_URL (Base Sepolia/anvil fork) to measure'}, async () => {
  const rows: Array<{bytes: number; gas: bigint | null; modelAllows: boolean}> = [];
  // The fixed cost is read off the smallest size (inline gas minus its per-byte part) and stands in for
  // the staged deploy's own estimate, which carries a small manifest field instead of the SVG.
  const smallest = SIZES_KB[0]! * 1024;
  const smallestGas = await estimateInline(smallest);
  assert.ok(smallestGas !== null, 'the smallest size must estimate, or this RPC/factory setup is not usable');
  const fixedGas = smallestGas - BigInt(smallest * INLINE_FIELD_GAS_PER_BYTE);

  for (const kb of SIZES_KB) {
    const bytes = kb * 1024;
    const gas = await estimateInline(bytes);
    rows.push({bytes, gas, modelAllows: inlineSvgFitsEstimate(bytes, fixedGas)});
  }
  console.table(rows.map((r) => ({
    bytes: r.bytes,
    estimateGas: r.gas === null ? 'REFUSED' : r.gas.toString(),
    gasPerByte: r.gas === null ? '' : Number((r.gas - fixedGas) / BigInt(r.bytes)),
    modelAllows: r.modelAllows,
  })));
  const passing = rows.filter((r) => r.gas !== null);
  console.log(`fixed cost ~${fixedGas}; largest passing size in this table: ${passing.at(-1)?.bytes ?? 'none'} B; allowance ${MEASURED_ESTIMATE_GAS_ALLOWANCE}`);

  // Conservative: every size the model allows must really estimate, and under the allowance with margin.
  for (const r of rows.filter((x) => x.modelAllows)) {
    assert.ok(r.gas !== null, `model allowed ${r.bytes} B but eth_estimateGas refused it`);
    assert.ok(r.gas <= BigInt(MEASURED_ESTIMATE_GAS_ALLOWANCE), `${r.bytes} B estimated over the allowance`);
  }
});
