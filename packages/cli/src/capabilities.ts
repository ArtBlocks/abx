import {AGENT_NFT_DEPLOYMENTS, CHAIN_SUPPORT, DEFAULT_CHAIN_KEY, KNOWN_CHAIN_KEYS} from '@artblocks/abx-sdk';
import type {Flags} from './flags.js';
import {ABX_UTILITIES} from './utilities.js';

/**
 * The machine-readable ABX capability contract.
 *
 * Keep this deliberately smaller than command help: it records product boundaries and the
 * supported combinations agents routinely get wrong. Command-specific syntax still belongs to
 * `abx help <command>`, while deploy planning belongs to `<deploy-command> --dry-run --json`.
 * Human help, the shipped skill, and tests consume this object instead of maintaining competing
 * matrices in prose.
 */
export const ABX_CAPABILITIES = {
  schemaVersion: 6,
  utilities: ABX_UTILITIES,
  defaultChain: DEFAULT_CHAIN_KEY,
  chains: CHAIN_SUPPORT,
  /** Compatibility field for consumers that only need selectable chain keys. */
  supportedChains: [...KNOWN_CHAIN_KEYS],
  signingLanes: {
    send: {flag: '--send', summary: 'local environment key pays gas', supportLevel: 'supported'},
    sign: {flag: '--sign', summary: 'connected browser wallet pays gas', supportLevel: 'supported'},
    sponsor: {
      flag: '--embedded',
      aliases: ['--sponsor'],
      summary: 'account-bound creator wallet; self-pays when funded, otherwise eligible gas is sponsored',
      supportLevel: 'supported',
      chainIds: CHAIN_SUPPORT.filter((chain) => chain.supportLevel !== 'disabled').map((chain) => chain.chainId),
      sponsoredChainIds: [8_453, 84_532, 42_161, 421_614],
      paymentPolicy: 'prefer-self-payment',
      limits: ['wallet covers value plus fees when self-paid', 'zero native value when sponsored', 'network and provider gas policy'],
    },
    unsigned: {flag: '--unsigned', summary: 'print for an external signer', supportLevel: 'supported'},
  },
  agentNfts: {
    command: 'abx agent',
    operations: ['profile', 'target', 'register', 'update', 'inspect'],
    deployments: AGENT_NFT_DEPLOYMENTS.filter(({chain}) => KNOWN_CHAIN_KEYS.includes(chain)),
    standard: 'minted ERC-721',
    identity: 'ERC-8004 via ERC-8217 Adapter',
    native721T: false,
    publishingAccount: {
      standard: 'ERC-6551',
      implementation: 'Tokenbound v0.3.1',
      operations: ['account', 'grant', 'revoke', 'publish'],
      delegatePermission: 'full account execution and signing',
      sameChain: true,
    },
    publishOnly: {
      account: 'Safe 1.4.1',
      policy: 'Zodiac Roles 2.1.1',
      operations: ['grant-publish', 'revoke-publish', 'publish-scoped'],
      scope: 'publish stored roots to one Safe-owned ABX FS project',
      sameChain: true,
    },
  },
  deploymentCommands: {
    deploy: {
      artifact: 'one static work',
      unique: {
        contract: 'OneOfOneImage (ERC-721)',
        inputs: ['--image'],
      },
      edition: {
        contract: 'OneOfOneEdition (ERC-1155)',
        selector: '--copies <n|open>',
        summary: 'one work × copies; supports on-chain bytes, on-chain JSON with external media, or a resolver',
        supported: ['--onchain-image (hot, wallet, or sponsored signing)', '--onchain-uri', '--backend', '--public-base-url'],
        unsupported: ['--onchain-image with --unsigned'],
      },
    },
    deploySeries: {
      artifact: 'a folder of distinct static works',
      unique: {
        contract: 'SeriesImage (ERC-721)',
        inputs: ['--dir'],
      },
      edition: {
        contract: 'EditionImage (ERC-1155)',
        selector: '--copies <n|open>',
        summary: 'N folder items × copies per id; supports on-chain bytes, on-chain JSON with external media, or a resolver',
        supported: ['--onchain-image (hot, wallet, or sponsored signing)', '--onchain-uri', '--backend', '--public-base-url'],
        unsupported: ['--onchain-image with --unsigned'],
      },
    },
    deployCode: {
      artifact: 'a program or field renderer whose output depends on token state',
      unique: {
        contract: 'SeriesCode (ERC-721)',
        inputs: ['--script', '--code-dir', '--image-renderer', '--attributes-renderer'],
      },
      edition: {
        contract: 'EditionCode (ERC-1155)',
        selector: '--copies <n|open>',
        summary: 'N generated ids × copies per id; supports scripts, directory builds, dependencies, deterministic per-id off-chain stills, and Solidity image/trait renderers',
        supported: ['--script', '--code-dir', '--dep', '--dep-registry', '--image-renderer', '--attributes-renderer', '--image-base', '--onchain-uri', '--public-base-url'],
        // `--resume` isn't listed in `supported`/`unsupported` at all (neither lane lists it — it's a
        // REPAIR verb against an EXISTING contract, not a deploy-time flag): `abx deploy-code --resume
        // <address>` now diffs an EditionCode target's per-id mint shortfall exactly as it always has
        // for a 721 SeriesCode target (see resume.ts's `planEditionResume`).
        unsupported: ['--no-delegation'],
      },
    },
  },
  customContractDeployment: {
    command: 'abx deploy-contract',
    input: 'exact EVM creation bytecode or a Foundry artifact plus already ABI-encoded constructor arguments',
    signingLanes: ['--send', '--sign', '--sponsor', '--unsigned'],
    boundaries: ['ABX does not compile, link, audit, or infer constructor types', 'embedded deployments use the keyless CREATE2 proxy'],
  },
  extensionRoutes: [
    {
      route: 'custom minter',
      command: 'abx set-minter',
      availableOn: 'Series and editions',
      useFor: ['auctions', 'allowlists', 'raffles', 'free claims', 'ERC-20 pricing'],
    },
    {
      route: 'configure hook',
      command: 'abx deploy-contract, then abx set-param-hooks --configure',
      availableOn: 'SeriesCode and EditionCode',
      useFor: ['validated writes', 'monotonic values', 'structured collector input'],
    },
    {
      route: 'transfer hook',
      command: 'abx deploy-contract, then abx set-param-hooks --transfer',
      availableOn: 'SeriesCode and EditionCode',
      useFor: ['transfer restrictions', 'soulbinding', 'vesting', 'redemption', 'escrow'],
    },
    {
      route: 'augment hook',
      command: 'abx deploy-contract, then abx set-param-hooks --augment',
      availableOn: 'SeriesCode and EditionCode',
      useFor: ['live derived data', 'oracle-fed state', 'read-time metadata'],
    },
    {
      route: 'field renderer',
      command: 'abx deploy-contract, then abx deploy-code --image-renderer/--attributes-renderer',
      availableOn: 'SeriesCode and EditionCode',
      useFor: ['on-chain SVG images', 'on-chain computed traits'],
    },
    {
      route: 'replace an unlocked script',
      command: 'abx replace-script',
      availableOn: 'SeriesCode and EditionCode, before `abx lock-script`',
      useFor: ['shipping a fix to a live generative program', 'iterating pre-lock without a full redeploy'],
    },
  ],
  deployTimeChoices: [
    'contract shape and token standard (--copies)',
    'code-capable versus static contract type',
    'burnability (--burnable)',
    'ERC-721C/ERC-1155C enrollment (--721c)',
  ],
  unsupportedToday: [
    'chains whose support level is disabled',
    'unsupported chains',
    'secondary-market listings or an order book',
    'compiling, linking, or auditing custom Solidity through abx',
    'retrofitting a deploy-time choice on an existing collection',
  ],
  interpretation: {
    native: 'A documented command/flag combination performs the request directly.',
    extension: 'A canonical extension seam performs it while the token remains a factory clone.',
    utility: 'An optional official utility package performs it; inspect its installed capabilities and deployment registry.',
    unsupported: 'The request is listed under unsupportedToday or is blocked by an irreversible choice already made.',
    unknown: 'Do not infer support from absence. Inspect command help, contract type, and this contract; report uncertainty if no route is proven.',
  },
} as const;

export function cmdCapabilities(flags: Flags): void {
  if (flags.json !== undefined) {
    console.log(JSON.stringify(ABX_CAPABILITIES, null, 2));
    return;
  }

  console.log(`ABX capability contract v${ABX_CAPABILITIES.schemaVersion}\n`);
  console.log(`Default chain: ${ABX_CAPABILITIES.defaultChain}`);
  console.log('Networks:');
  for (const chain of ABX_CAPABILITIES.chains) {
    console.log(
      `  ${chain.key} (${chain.chainId}): ${chain.environment} · ${chain.supportLevel} · contracts ${chain.contractStatus}`,
    );
  }
  console.log('Signing lanes:');
  for (const lane of Object.values(ABX_CAPABILITIES.signingLanes)) {
    console.log(`  ${lane.flag}: ${lane.summary} · ${lane.supportLevel}`);
  }
  console.log('Native deployment lanes:');
  for (const [name, lane] of Object.entries(ABX_CAPABILITIES.deploymentCommands)) {
    console.log(`  ${name}: ${lane.artifact}`);
    console.log(`    unique  ${lane.unique.contract} — ${lane.unique.inputs.join(' | ')}`);
    console.log(`    edition ${lane.edition.contract} — ${lane.edition.summary}`);
    if (lane.edition.unsupported.length) console.log(`    limits  ${lane.edition.unsupported.join(' · ')}`);
  }
  console.log(`  deploy-contract: ${ABX_CAPABILITIES.customContractDeployment.input}`);

  console.log('\nCanonical extension routes:');
  for (const seam of ABX_CAPABILITIES.extensionRoutes) {
    console.log(`  ${seam.route}: ${seam.availableOn} — ${seam.useFor.join(', ')}`);
  }

  console.log('\nOptional utilities (abx utils):');
  for (const utility of ABX_CAPABILITIES.utilities) console.log(`  ${utility.id}: ${utility.summary}`);

  console.log('\nUnsupported today:');
  for (const item of ABX_CAPABILITIES.unsupportedToday) console.log(`  - ${item}`);

  console.log('\nUse `abx capabilities --json` for the stable machine-readable form,');
  console.log('`abx help <command>` for current flags, and `<deploy-command> --dry-run --json` for a concrete plan.');
}
