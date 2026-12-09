import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {test} from 'node:test';
import {promisify} from 'node:util';
import {GAS_SCHEDULE_PROBE_ACCOUNT, seriesCodeAbi, seriesCodeFactoryAbi} from '@artblocks/abx-sdk';
import {decodeFunctionData, encodeAbiParameters, parseAbi, parseTransaction, toFunctionSelector, type Hex} from 'viem';

const run = promisify(execFile);
const main = resolve(import.meta.dirname, '../src/main.ts');
const signer = '0x0000000000000000000000000000000000000011';
const clone = '0x0000000000000000000000000000000000000022';
const oracleAbi = parseAbi(['function getL1Fee(bytes) view returns (uint256)']);
const word = (value: bigint) => encodeAbiParameters([{type: 'uint256'}], [value]);

for (const [chain, chainId] of [['base', 8453], ['base-sepolia', 84532]] as const) {
  test(`${chain} dry-run quotes each prepared transaction and preserves an unavailable fee`, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'abx-deploy-base-fees-'));
    const script = join(dir, 'sketch.js');
    await writeFile(script, 'document.body.textContent = "An ABX fee estimate fixture";');
    const l1Requests: Hex[] = [];
    const methods: string[] = [];
    let failL1 = false;
    let accountReads = 0;
    let walletProvisions = 0;
    let hasWallet = true;
    let sponsorEligible = true;
    const checkedAt = new Date().toISOString();
    const balances = [
      {chainIds: [8453, 42161], remainingMicros: 1_250_001},
      {chainIds: [84532, 421614], remainingMicros: 0},
    ];
    const wallet = {address: signer, provider: 'privy', providerAppId: 'test'};
    const server = createServer(async (req, res) => {
      if (req.url === '/v1/wallet' && req.method === 'POST') {
        walletProvisions++;
        hasWallet = true;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({...wallet, created: true}));
        return;
      }
      if (req.url === '/v1/account' && req.method === 'GET') {
        accountReads++;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({
          accountId: 'creator', emailVerified: true,
          wallet: hasWallet ? wallet : null,
          capabilities: {wallet: hasWallet, sponsorship: sponsorEligible, sponsoredChains: [8453, 84532], sponsorshipBudget: true, selfPayment: true, walletChains: [8453]},
          sponsorshipBudget: {checkedAt, balances},
        }));
        return;
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      const {id, method, params} = JSON.parse(body);
      if (method === 'eth_estimateGas' && params[0].from?.toLowerCase() === GAS_SCHEDULE_PROBE_ACCOUNT.toLowerCase()) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({jsonrpc: '2.0', id, result: '0x493e0'}));
        return;
      }
      methods.push(method);
      let result: Hex | undefined;
      if (method === 'eth_chainId') result = `0x${chainId.toString(16)}`;
      if (method === 'eth_getCode') result = '0x01';
      if (method === 'eth_getBalance') result = '0x0';
      if (method === 'eth_gasPrice') result = '0x2';
      if (method === 'eth_estimateGas') result = '0x493e0'; // 300,000
      if (method === 'eth_call') {
        const calldata = (params[0].data ?? params[0].input ?? '0x') as Hex;
        const selector = calldata.slice(0, 10);
        if (selector === toFunctionSelector('predictDeterministicAddress(bytes32)')) {
          result = encodeAbiParameters([{type: 'address'}], [clone]);
        }
        if (selector === toFunctionSelector('getOperatorFee(uint256)')) result = word(7n);
        if (selector === toFunctionSelector('getL1Fee(bytes)')) {
          l1Requests.push(decodeFunctionData({abi: oracleAbi, data: calldata}).args[0]);
          if (!failL1) result = word(BigInt(l1Requests.length) * 100n);
        }
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({jsonrpc: '2.0', id, ...(result === undefined
        ? {error: {code: -32601, message: 'Unavailable'}}
        : {result})}));
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    t.after(async () => {
      await new Promise<void>((done) => server.close(() => done()));
      await rm(dir, {recursive: true, force: true});
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const env = {
      ...process.env,
      ABX_CHAIN: chain, ABX_DEPLOYER_PK: '', ABX_NO_UPDATE_CHECK: '1', ABX_DATA_DIR: dir,
      ABX_SERVICES_API_KEY: 'fixture', ABX_CREATORS_API_URL: `http://127.0.0.1:${address.port}`,
      [chain === 'base' ? 'ABX_RPC_URLS_BASE' : 'ABX_RPC_URLS_BASE_SEPOLIA']: `http://127.0.0.1:${address.port}`,
    };
    const preview = async (args: string[], ...lanes: string[]) => {
      const {stdout, stderr} = await run(process.execPath, ['--import', 'tsx', main, ...args,
        '--for', signer, '--name', 'Fee test', '--symbol', 'FEE', '--public-base-url', 'https://example.test',
        ...(lanes.length ? lanes : ['--unsigned']), '--dry-run', '--json'], {env, timeout: 30_000});
      const output = JSON.parse(stdout);
      assert.equal(output.sent, false);
      return {estimate: output.plan.estimate, budget: output.plan.sponsorshipBudget, plan: output.plan, stderr};
    };
    const {estimate} = await preview(['deploy-code', '--script', script, '--no-mint']);
    const [deploy, setup] = l1Requests.map((input) => parseTransaction(input as `0x02${string}`));
    assert.equal(l1Requests.length, 2);
    assert.equal(deploy.chainId, chainId);
    assert.equal(decodeFunctionData({abi: seriesCodeFactoryAbi, data: deploy.data!}).functionName, 'deployDeterministic');
    assert.equal(setup.to, clone);
    assert.equal(decodeFunctionData({abi: seriesCodeAbi, data: setup.data!}).functionName, 'multicall');
    const fees = estimate.feeBreakdown;
    assert.equal(fees.executionGasSource, 'heuristic'); // the setup transaction runs only after deployment
    assert.equal(fees.executionFeeWei, (BigInt(estimate.gasApprox) * 2n).toString());
    assert.equal(fees.l1DataFeeWei, '300');
    assert.equal(fees.operatorFeeWei, '14');
    assert.equal(fees.totalWei, (BigInt(fees.executionFeeWei) + 314n).toString());
    assert.equal(estimate.quote.status, 'available');

    failL1 = true;
    const partial = await preview(['deploy']);
    assert.equal(partial.estimate.feeBreakdown.executionGasSource, 'rpc');
    assert.equal(partial.estimate.feeBreakdown.executionFeeWei, '600000');
    assert.equal(partial.estimate.feeBreakdown.operatorFeeWei, '7');
    assert.equal(partial.estimate.feeBreakdown.l1DataFeeWei, null);
    assert.equal(partial.estimate.feeBreakdown.totalWei, null);
    assert.equal(partial.estimate.quote.status, 'partial');
    assert.equal(partial.estimate.quote.reason, 'rpc-failure');
    assert.match(partial.stderr, /L1 data fee: unavailable/);

    const image = join(dir, 'image.svg');
    await writeFile(image, '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
    const quotesBeforeStaging = l1Requests.length;
    const estimatesBeforeStaging = methods.filter((method) => method === 'eth_estimateGas').length;
    assert.equal(estimatesBeforeStaging, 2);
    const staged = await preview(['deploy', '--image', image, '--onchain-image'], '--sign');
    assert.match(staged.estimate.feeBreakdown.unavailableReason, /staging transaction/);
    assert.equal(staged.estimate.quote.reason, 'missing-prerequisite');
    assert.equal(staged.estimate.feeBreakdown.totalWei, null);
    assert.equal(l1Requests.length, quotesBeforeStaging);
    // The artwork hint takes one SVG-free execution estimate without attempting an L1
    // data quote for a staged transaction whose final calldata is still unknown.
    assert.equal(methods.filter((method) => method === 'eth_estimateGas').length, estimatesBeforeStaging + 1);
    assert.ok(staged.plan.warnings.some((warning: string) => warning.includes('one-transaction alternative')));
    assert.equal(accountReads, 0, 'external signing lanes never look up a creator account');
    const embedded = await preview(['deploy'], '--embedded');
    const remainingMicros = chain === 'base' ? 1_250_001 : 0;
    assert.deepEqual(embedded.budget, {remainingMicros, checkedAt});
    assert.ok(embedded.stderr.includes(chain === 'base' ? '$1.250001' : '$0.00'));
    assert.ok(embedded.stderr.includes(checkedAt));
    assert.match(embedded.stderr, chain === 'base'
      ? /Who pays: your creator wallet may pay fees/
      : /Who pays: eligible zero-value transactions use sponsorship/);
    assert.equal(accountReads, 1, 'wallet and balance come from the same read-only request');
    assert.equal(embedded.plan.paymentPolicy, 'prefer-self-payment');
    assert.equal(embedded.estimate.quote.reason, 'deferred-provider-pricing');
    if (chain === 'base') {
      const series = join(dir, 'series');
      await mkdir(series);
      await writeFile(join(series, '1.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
      for (const [args, family] of [
        [['deploy', '--image', image, '--onchain-image'], '1of1'],
        [['deploy', '--image', image, '--onchain-image', '--copies', '3'], '1of1-edition'],
        [['deploy-series', '--dir', series, '--onchain-image'], 'series'],
        [['deploy-series', '--dir', series, '--onchain-image', '--copies', '3'], 'series-edition'],
        [['deploy-code', '--script', script], 'code'],
        [['deploy-code', '--script', script, '--copies', '3'], 'code-edition'],
      ] as const) {
        const required = await preview([...args], '--embedded', '--require-sponsorship');
        assert.equal(required.plan.family, family);
        assert.equal(required.plan.paymentPolicy, 'require-sponsorship');
        assert.match(required.stderr, /Who pays: sponsorship required for every transaction/);
        assert.match(required.stderr, /--embedded --require-sponsorship/);
        assert.ok(required.plan.transactions.approvals > 1);
      }
      await assert.rejects(preview(['deploy'], '--sign', '--require-sponsorship'), /requires --embedded or --sponsor/);
      const alias = await preview(['deploy'], '--sponsor', '--require-sponsorship');
      assert.equal(alias.plan.paymentPolicy, 'require-sponsorship');
      await assert.rejects(
        run(process.execPath, ['--import', 'tsx', main, 'utils', '--require-sponsorship'], {env, timeout: 30_000}),
        /supported by deploy, deploy-series, and deploy-code/,
      );
      const liveDeploy = (...args: string[]) => run(process.execPath, ['--import', 'tsx', main, 'deploy',
        '--name', 'Fee test', '--symbol', 'FEE', '--image', image, '--onchain-image',
        '--embedded', '--require-sponsorship', '--yes', ...args], {env, timeout: 30_000});
      const rpcReadsBeforeSend = methods.length;
      hasWallet = false;
      await assert.rejects(preview(['deploy'], '--embedded', '--require-sponsorship'), /has not provisioned one yet/);
      assert.equal(walletProvisions, 0, 'a dry run only reads the account');

      sponsorEligible = false;
      const accountReadsBeforeSend = accountReads;
      await assert.rejects(liveDeploy(), /Required ABX sponsorship is not available/);
      assert.equal(accountReads, accountReadsBeforeSend + 1, 'a real send preflights the creator account');
      assert.equal(walletProvisions, 0, 'an ineligible account stops before wallet provisioning');

      sponsorEligible = true;
      await assert.rejects(liveDeploy('--for', clone), /does not match this account's ABX creator wallet/);
      assert.equal(walletProvisions, 1, 'an eligible live deploy provisions the wallet before checking its address');
      assert.equal(methods.length, rpcReadsBeforeSend, 'each refusal stops before deploy RPCs');
    } else {
      await assert.rejects(preview(['deploy'], '--embedded', '--require-sponsorship'), /has no remaining budget/);
    }
    assert.ok(methods.every((method) => !method.startsWith('eth_send')));
  });
}
