/**
 * Canonical, shared ABX infrastructure — shipped as constants, keyed by EIP-155 chainId.
 *
 * The clone **factories** (trust anchors) and the stateless singletons (renderer, chunk store,
 * minter, seed source) are deployed as public goods and recorded here, so the toolkit resolves
 * them with zero local state — no per-user cache, no `config.json`. This is what lets the CLI be
 * stateless about which infrastructure to use.
 *
 * DETERMINISTIC ADDRESSES: everything except the generator is deployed through the keyless CREATE2
 * proxy (`0x4e59b44847b379578588920cA78FbF26c0B4956C`) with canonical salts (see
 * `contracts/script/AbxSalts.sol`), so a given contract has the **same address on every chain** —
 * that's why `CANONICAL` below is a single record, spread into each chain. Adding a chain deploys
 * the same salts + initcode → the same addresses (computable before the first tx). The one
 * exception is the **generator**: its constructor bakes chain-specific immutables (per-chain
 * runtime-asset pointers + dependency registry), so it's recorded per chain.
 *
 * Precedence for every address is **explicit override → env → this manifest**:
 *   - override: a `--factory` / `--renderer` / `--chunk-store` flag (advanced / one-off)
 *   - env: `ABX_FACTORY` / `ABX_RENDERER` / `ABX_CHUNK_STORE` (a chain you run that isn't
 *     shipped yet, or a private deployment — the operator declares it, the tool never writes it)
 *   - manifest: the canonical address below
 *
 * DEPLOYMENT SCOPE: canonical infrastructure is live on Base Sepolia (the default, chainId 84532),
 * Sepolia (11155111), Robinhood Chain Testnet (46630), Arbitrum Sepolia (421614), Base (8453),
 * Robinhood Chain (4663), Ethereum (1), and Arbitrum (42161).
 * `chain-support.json` separately records whether each deployment is selectable; an address here
 * does not by itself enable a network. Absence here always means no canonical deployment.
 *
 * Changing a contract → redeploy → repoint here: see contracts/README.md#changing-a-contract.
 */
import type {Address} from 'viem';
import {readEnv} from './util.js';

export {
  ANCHOR_GENERATIONS,
  currentAnchorGeneration,
  findAnchorGenerationByCoreVersion,
  findAnchorGenerationByFactory,
  findAnchorGenerationForProject,
  findAnchorGenerationById,
  summarizeAnchorGeneration,
  supportsGenerationOperation,
} from './contract-generations.js';
export type {
  AnchorGeneration,
  ContractGenerationSummary,
  GenerationLifecycle,
  GenerationOperation,
  GenerationSupport,
} from './contract-generations.js';

export interface ChainDeployment {
  factory?: Address; // OneOfOneImageFactory (1/1 trust anchor)
  seriesFactory?: Address; // SeriesImageFactory (multi-token trust anchor)
  seriesCodeFactory?: Address; // SeriesCodeFactory (code-project trust anchor)
  renderer?: Address;
  chunkStore?: Address;
  fixedPriceMinter?: Address; // AbxFixedPriceMinter (shared ownerless sale singleton)
  seedSource?: Address; // AbxSeedSource (canonical pseudorandom mint-time randomizer)
  generator?: Address; // AbxGenerator (canonical on-chain generator — the animation_url field renderer)
  // ERC-1155 editions — deployed and canonical on all shipped chains.
  oneOfOneEditionFactory?: Address; // OneOfOneEditionFactory (1/1-edition trust anchor)
  editionFactory?: Address; // EditionImageFactory (multi-work edition trust anchor)
  editionCodeFactory?: Address; // EditionCodeFactory (code-project edition trust anchor)
  fixedPriceMinter1155?: Address; // AbxFixedPriceMinter1155 (shared ownerless edition sale singleton)
  // The delegatecalled write-path libraries. Recorded because a token implementation is only
  // meaningful together with the libraries it links: `abx verify` and the deploy lane check the
  // linked addresses against these, so a factory bound to an un-manifested copy is detectable
  // rather than silent.
  metadataLib?: Address; // AbxMetadataLib — the on-chain metadata field store (ALL SIX token types)
  paramsLib?: Address; // AbxParamsLib — params + configurable-params write paths
  codeLib?: Address; // AbxCodeLib — script + dependencies write paths (code projects)
  editionLib?: Address; // AbxEditionLib — the shared ERC-1155 body (all three edition types)
}

/**
 * The cross-chain-identical set — CREATE2 (keyless proxy + `AbxSalts`), so these addresses are the
 * SAME on every chain. Factory addresses list their EIP-1167 implementation; the implementations are
 * identical cross-chain too (a factory does exactly one CREATE at nonce 1 from its own — identical —
 * address). The renderer is **spec v13** — the version `isCurrentRenderer` gates on, and the reason a
 * behind-spec renderer is treated as stale rather than merely older: each bump changed what the
 * document actually contains (v5 escaped the provenance note, v6 changed rendered output for hostile
 * input, v7 renamed the `artist` collection field to `creator`, v8 retired the `abx_params` block and
 * narrowed provenance to the route a field took rather than a claim about its destination, v9 stopped
 * duplicating a computed image into `artifacts`, which changes what the document contains, v10 added
 * four reserved keys neither plane emitted, v11 moved `ipfs`/`arweave` out of the fallback set —
 * a v10 renderer serves the placeholder SVG for chain state a v11 renderer resolves — and v12 wraps
 * stored image bytes with the declared `abx_image_type` instead of always labelling them SVG). v13 is
 * the exception that proves the rule: it renders every document byte-identically to v12 and moved
 * only because it builds them for a fraction of the gas, so a v12 renderer is stale on cost, not on
 * content (see `isCurrentRenderer`).
 *
 * THE GAS GENERATION (renderer spec v13 + the matching generator, one generator per chain below):
 * same ABI and byte-identical output to the generation they replace, built for a fraction of the gas
 * — the contracts' `test/RendererParity.t.sol` runs the deployed bytecode beside them. Each generator
 * is constructed with the SAME arguments as the one it replaces (the recorded SSTORE2 asset pointers,
 * the chain's default registry, the default gateways), which is what keeps its documents identical
 * (abx.js is inlined into every one) and makes its address recomputable:
 * `forge script script/DeployAbxGenerator.s.sol --sig 'predictAll()'`. Collections deployed earlier
 * keep the singletons they point at until their owner opts in (`abx set-renderer`, `abx set-field
 * … --field animation_url`); see the migration note in `site/content/docs/protocol/metadata.mdx`.
 *
 * The delegatecalled write-path libraries are CREATE2-deterministic and identical everywhere too —
 * that is a property of CREATE2, not a lucky accident, and linking a library does not cost the
 * linking factory its own deterministic address (see `create2.ts`'s write-path-library note, which
 * explains what IS a real trap here). They are deployed EXPLICITLY at `AbxSalts.METADATA_LIB` /
 * `.PARAMS_LIB` / `.CODE_LIB` / `.EDITION_LIB` (`abx.lib.metadata.v1` / `abx.lib.params.v1` /
 * `abx.lib.code.v1` / `abx.lib.edition.v1`) by
 * `DeployLibraries.s.sol` and by the SDK's own bootstrap — not by forge's automatic linking, which
 * routes through the same proxy but at its own salt of zero. So every library address below is
 * recomputable from (proxy, salt, creation bytecode) alone: `predictMetadataLib()` /
 * `predictParamsLib()` / `predictCodeLib()` / `predictEditionLib()`.
 *
 * NO SUPERSEDED ADDRESS IS EVER LIVE STATE IN THIS FILE, deliberately — and the rule is narrower and
 * more useful than "no old addresses anywhere", which is what it used to say while the entries below
 * carried `replaces 0x…` notes. The hazard was never provenance; it is a stale address sitting where
 * something might *bind* it, because several superseded contracts still have code on chain and a
 * factory bound to an un-manifested library is the exact failure this file exists to prevent. So:
 *
 *   · The live record ({@link CANONICAL} + the per-chain blocks) holds only what is current. A
 *     superseded address may appear beside it as a `replaces 0x…` note, which is prose, and in the
 *     contract-generation registry, which holds only the six FACTORY anchors — never a library,
 *     renderer, minter or seed source, the entries where a wrong bind would do damage.
 *   · {@link ANCHOR_GENERATIONS} is **provenance, never trust.** It answers "was this deployed by an
 *     ABX factory, and which generation" — it must never widen an allowlist or feed
 *     `verifyCanonical`.
 *
 */
const CANONICAL = {
  // Superseded addresses stay out of the live manifest. Two properties hold for every entry:
  //   1. Identical on every shipped chain — CREATE2 through the keyless proxy at the canonical
  //      salts in `AbxSalts.sol` / `ABX_SALT`. Only `generator` differs per chain (its constructor
  //      bakes chain-specific immutables), which is why it lives in the per-chain blocks below.
  //   2. Recomputable from this build alone — `predictFactory()`, `predictRenderer()`,
  //      `predictSeriesCodeFactory()` and friends reproduce every one of them, and the write-path
  //      libraries are now deployed EXPLICITLY by `DeployLibraries.s.sol` at named salts rather
  //      than by forge's automatic linking at salt zero.
  //
  // Implementations are noted inline because a factory's implementation is the code a clone runs;
  // `abxVersion()` reads 3 on all six, and `specVersion()` reads 13 on the renderer.
  factory: '0x2ff8828a9150401225bB217CAA8b9b5e666a1c97', // impl 0x71D8aeB80Ee9baeAa56Eadc4D4956B1A11E2a0e1
  seriesFactory: '0x83222f791cA243FEb0c1Fef93a8732eCe3001b4b', // impl 0x2a548E83E106c6DdA42076042755ca1E2F15aDCe
  seriesCodeFactory: '0xEAB8a19fEada0DDba2FDE324715eBbB6234B5616', // impl 0x785CD3F74e86E4495c178B5FFCD047c57e699270
  oneOfOneEditionFactory: '0x4e9dFcC70dCC02FA5bad113Bc2CF0A2218358B1E', // impl 0x60aB775BfE06C063aEA7095BdB2Bf2d8E66F152B
  editionFactory: '0xCC29eD68f26693dc9Aa5f090B21F37985206cc19', // impl 0x656794e3608e179088155499f4c25baAF9f19a59
  editionCodeFactory: '0x86f9CFe597ab145452f4A66ac102291d54e8EB46', // impl 0x752533e77F5f6EF87b72B51eb453B631Eb0FbafA

  renderer: '0x7606176Df48b2ba2F8FBA8a4b17D13778bc13252', // spec v13 (replaces 0xBfa4181cd005b2CA64f8F124456c9fb6111a3A27, spec v12 — byte-identical output)
  chunkStore: '0x1Ca63a4ADEeF5e722ADA25b892BA40E3b2bcB905',
  seedSource: '0xD01d4eDc17F8b4493A43A5e70DCD9813FB1b9A0A',
  fixedPriceMinter: '0xfb5C61274a3A7dA83CcDD88DdEC914438244E2c9',
  fixedPriceMinter1155: '0x2af9f0c477c34a23cBeC646a3b6BC0cA4Df5d37f',

  // The delegatecalled write-path libraries. Every one of the six token implementations links
  // `AbxMetadataLib` — the on-chain metadata field store is external as of this generation, which is
  // what bought the two code types their EIP-170 headroom (and is why the two ERC-721 image
  // factories, which linked NOTHING before, link one now). On top of that: `AbxParamsLib` +
  // `AbxCodeLib` for the two code types, `AbxEditionLib` for all three ERC-1155 types (and
  // `AbxEditionLib` itself links `AbxParamsLib`, which is why it is deployed after it).
  // Recomputable via `predictMetadataLib()` / `predictParamsLib()` / `predictCodeLib()` /
  // `predictEditionLib()`.
  metadataLib: '0x404B48AA9784FCC042B317c64bE917390Ec4b55F',
  paramsLib: '0x7200fAb33E5CbDAAb00d0b5ED3b27174F11bCf90',
  codeLib: '0xD6b9cbC480D172B7Ba3f475f73bB197Dd20B047C',
  editionLib: '0x277FE8B9302FC8d015EE5DE7c98E669F8cC19E2c',
} as const satisfies Omit<ChainDeployment, 'generator'>;

export const DEPLOYMENTS: Record<number, ChainDeployment> = {
  // Sepolia (testnet). Generator wired to Art Blocks' Sepolia DependencyRegistryV0
  // (0x5Fcc415BCFb164C5F826B5305274749BeB684e9b); SSTORE2 asset pointers
  // abxJsPointer 0x16998723deD1AedB8987745db52E782d2AF62f7e,
  // gunzipScriptPointer 0xEAEc86c34E02684c23236f53f9C95FEBE68DD6B0.
  11155111: {
    ...CANONICAL,
    generator: '0x798742a6ce7f6B290DBFdf37C7056C3625c06445', // replaces 0x7fcf8118D400FF004fF0772a37c24196D9aA7b17 (same constructor arguments, byte-identical output)
  },
  // Base Sepolia (testnet). No Art Blocks DependencyRegistry on this chain, so the generator is
  // deployed with defaultDependencyRegistry = address(0) — collections point at their own. SSTORE2
  // asset pointers: abxJsPointer 0x8E13Dc62B2668253337366806449a23a021Bd1A6,
  // gunzipScriptPointer 0x5DF349Dc68561a5E61e04f55BF4669a930dE8b92. Recorded here because they are
  // the ONLY way to re-run `DeployAbxGenerator` idempotently — without them the script writes fresh
  // pointers, which moves the generator's CREATE2 address and quietly deploys a second one.
  84532: {
    ...CANONICAL,
    generator: '0x851760f7703756EF542Cfd0Ab58563b7dF14fE36', // replaces 0x05823faC69865F8A6c15c69D1Cb8F10Db87014e2 (same constructor arguments, byte-identical output)
  },
  // Robinhood Chain Testnet (experimental). Contracts were deployed and source-verified from this
  // release on 2026-09-16. No canonical dependency registry exists, so the generator fallback is
  // address(0). SSTORE2 asset pointers:
  // abxJsPointer 0xbeD5a9dec0c94fF39F7874df979eBdC3Adab568D,
  // gunzipScriptPointer 0x686CE62bdE8FE4Fc3de70c8fC65b574A05a23D52.
  46630: {
    ...CANONICAL,
    generator: '0xB48Fa1D60F4eEf44a978f45a2E99e910F5A5A94F', // replaces 0x4F74De4835B51414a4DA83527589aEDc41A26FaE (same constructor arguments, byte-identical output)
  },
  // Arbitrum Sepolia (experimental). Canonical infrastructure was reconciled and the current
  // renderer deployed from this release on 2026-09-30. All 22 canonical contracts have exact-match
  // Sourcify records. No canonical dependency registry exists, so the generator fallback is
  // address(0). SSTORE2 asset pointers:
  // abxJsPointer 0x3B5DE3BC8952a4ee2c6c8a593f5185e134942696,
  // gunzipScriptPointer 0xfD621D47b26c6674d446d63B883539090e316918.
  421614: {
    ...CANONICAL,
    generator: '0x7Da64E61527A9c4847ef54e6440E4b1ac9605385', // replaces 0x53818B5d272E24BE03358350fbe67FBEe59cE239 (same constructor arguments, byte-identical output)
  },
  // Base (production beta). Contracts are deployed and source-verified. Base has no configured Art
  // Blocks DependencyRegistry. SSTORE2 asset pointers:
  // abxJsPointer 0xbeD5a9dec0c94fF39F7874df979eBdC3Adab568D,
  // gunzipScriptPointer 0x686CE62bdE8FE4Fc3de70c8fC65b574A05a23D52.
  8453: {
    ...CANONICAL,
    generator: '0xB48Fa1D60F4eEf44a978f45a2E99e910F5A5A94F', // replaces 0x4F74De4835B51414a4DA83527589aEDc41A26FaE (same constructor arguments, byte-identical output)
  },
  // Robinhood Chain (production beta). Contracts were deployed from this release on
  // 2026-09-17 and have exact-match source records on Sourcify. Beta enablement followed paired-testnet
  // qualification and managed-service validation; low-value production acceptance follows under the
  // beta warning. No canonical dependency registry exists, so the generator fallback is address(0).
  // SSTORE2 asset pointers:
  // abxJsPointer 0xbeD5a9dec0c94fF39F7874df979eBdC3Adab568D,
  // gunzipScriptPointer 0x686CE62bdE8FE4Fc3de70c8fC65b574A05a23D52.
  4663: {
    ...CANONICAL,
    generator: '0xB48Fa1D60F4eEf44a978f45a2E99e910F5A5A94F', // replaces 0x4F74De4835B51414a4DA83527589aEDc41A26FaE (same constructor arguments, byte-identical output)
  },
  // Ethereum (production beta). Canonical infrastructure was deployed from this release on
  // 2026-10-02 after qualification on Sepolia. The generator uses Art Blocks'
  // DependencyRegistryV0 at 0x37861f95882ACDba2cCD84F5bFc4598e2ECDDdAF. The deployer's
  // nonce-zero canonical sequence produced these SSTORE2 asset pointers:
  // abxJsPointer 0xbeD5a9dec0c94fF39F7874df979eBdC3Adab568D,
  // gunzipScriptPointer 0x686CE62bdE8FE4Fc3de70c8fC65b574A05a23D52.
  1: {
    ...CANONICAL,
    generator: '0x16D5E379A22C4481BeD30e5d0e650c5944DF4dF9', // replaces 0xE55e694e2Ef7d15D2e59d1778b911F27AAAB99f9 (same constructor arguments, byte-identical output)
  },
  // Arbitrum (production beta). Canonical infrastructure was deployed from this release on
  // 2026-09-30 after qualification on Arbitrum Sepolia. No canonical dependency registry exists,
  // so the generator fallback is address(0). The deployer's nonce-zero asset writes reproduce the
  // paired testnet's SSTORE2 pointers and generator address:
  // abxJsPointer 0x3B5DE3BC8952a4ee2c6c8a593f5185e134942696,
  // gunzipScriptPointer 0xfD621D47b26c6674d446d63B883539090e316918.
  42161: {
    ...CANONICAL,
    generator: '0x7Da64E61527A9c4847ef54e6440E4b1ac9605385', // replaces 0x53818B5d272E24BE03358350fbe67FBEe59cE239 (same constructor arguments, byte-identical output)
  },
};

/** The canonical deployment record a *new* deploy on this chain should use (empty if the chain
 *  isn't shipped yet). Not "what this already-deployed collection points at" — reconstruct that
 *  collection, then read `state.tokenURIRenderer` and `generatorFor(state)`. Later releases can
 *  move the canonical singletons without changing addresses already stored by a collection. */
export function getDeployment(chainId: number): ChainDeployment {
  return DEPLOYMENTS[chainId] ?? {};
}

// override → env → manifest. Returns undefined when none of the three has a value.
function pick(override: string | undefined, env: string | undefined, manifest: Address | undefined): Address | undefined {
  return (override ?? env ?? manifest) as Address | undefined;
}

export function resolveFactory(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_FACTORY'), getDeployment(chainId).factory);
}

export function resolveSeriesFactory(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_SERIES_FACTORY'), getDeployment(chainId).seriesFactory);
}

export function resolveRenderer(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_RENDERER'), getDeployment(chainId).renderer);
}

export function resolveChunkStore(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_CHUNK_STORE'), getDeployment(chainId).chunkStore);
}

export function resolveFixedPriceMinter(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_FIXED_PRICE_MINTER'), getDeployment(chainId).fixedPriceMinter);
}

export function resolveSeriesCodeFactory(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_SERIES_CODE_FACTORY'), getDeployment(chainId).seriesCodeFactory);
}

export function resolveSeedSource(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_SEED_SOURCE'), getDeployment(chainId).seedSource);
}

// ERC-1155 editions — same override → env → manifest precedence as every resolver above.

export function resolveOneOfOneEditionFactory(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_ONE_OF_ONE_EDITION_FACTORY'), getDeployment(chainId).oneOfOneEditionFactory);
}

export function resolveEditionFactory(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_EDITION_FACTORY'), getDeployment(chainId).editionFactory);
}

export function resolveEditionCodeFactory(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_EDITION_CODE_FACTORY'), getDeployment(chainId).editionCodeFactory);
}

export function resolveFixedPriceMinter1155(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_FIXED_PRICE_MINTER_1155'), getDeployment(chainId).fixedPriceMinter1155);
}

export function resolveGenerator(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_GENERATOR'), getDeployment(chainId).generator);
}

/**
 * Is `generator` the chain's CURRENT canonical generator — the per-collection pointer check
 * `abx verify` runs for the singleton `generatorFor(state)` resolves (see site/content/docs).
 *
 * Binary by construction, on purpose: it answers current / not-current and nothing finer. A
 * mismatch can mean either "pinned to a prior canonical generation" or "a fully custom field
 * renderer", and this file's own docstring is explicit that no superseded generator address is
 * EVER kept as live state here — so there is nothing recorded to tell those two apart against.
 * Building that historical registry is deliberately out of scope (the factory-generation
 * ladder already has one, {@link ANCHOR_GENERATIONS}; the generator deliberately does not).
 *
 * `null` ⇒ this chain has no canonical generator recorded at all (unshipped) — a different fact
 * from "doesn't match the canonical one", so a caller must not collapse the two into `false`.
 */
export function isCurrentGenerator(chainId: number, generator: Address, override?: string): boolean | null {
  const canonical = resolveGenerator(chainId, override);
  if (!canonical) return null;
  return generator.toLowerCase() === canonical.toLowerCase();
}

/**
 * The known `name@version` resolution roots per chain — Art Blocks' DependencyRegistryV0
 * (site/content/docs/protocol/code-projects.mdx). ABX points at it and speaks its READ interface;
 * we never deploy our own. The pointer a collection stores is soft and non-validating, so
 * a chain with no entry simply deploys without one (the resolver falls back to its built-in
 * CDN map) — never a blocker.
 */
export const AB_DEPENDENCY_REGISTRY: Record<number, Address> = {
  1: '0x37861f95882ACDba2cCD84F5bFc4598e2ECDDdAF', // mainnet
  11155111: '0x5Fcc415BCFb164C5F826B5305274749BeB684e9b', // Sepolia
};

export function resolveDependencyRegistry(chainId: number, override?: string): Address | undefined {
  return pick(override, readEnv('ABX_DEPENDENCY_REGISTRY'), AB_DEPENDENCY_REGISTRY[chainId]);
}
