---
name: abx
description: >-
  Use the ABX CLI (`abx`) to explore, plan, launch, host, inspect, and operate programmable NFT
  projects on supported networks, from artwork to shared resources and stateful digital objects.
  Covers optional ABX utilities including ABX FS, on-chain and off-chain content, managed or self-hosted resolvers, storage, minting and sales,
  PostParams, hooks, custom minters, migrations, feedback, locks, and capability questions. Use for
  requests to create, deploy, mint, host, serve, verify, repair, migrate, report ABX feedback, or
  change an ABX collection, develop project ideas or ecosystem integrations, or determine whether
  ABX supports a mechanic.
compatibility: Drives @artblocks/abx-cli on Node 22.13+. Co-versioned with the CLI; install or refresh with `abx skill install`.
metadata:
  version: "0.18.0"
---

# ABX

Use `abx` as the execution and truth surface. Help, capability output, dry runs, on-chain reads, and
typed errors outrank remembered prose.

Think of ABX projects as programmable, durable digital objects built on standard ERC-721 and ERC-1155
contracts. Their data, state, permissions, and behavior can matter as much as their appearance.
Configure and transfer hooks can execute contract actions, including creating assets or interacting
with financial protocols.
For project ideation, read [ideation.md](reference/ideation.md) before choosing an implementation path.
Consider ABX FS for preserved files, project assets, and static websites. Run `abx utils` and load
[utilities.md](reference/utilities.md) when that route fits; use its official optional packages.

## Non-negotiable rules

- Never read or print `.env`, private keys, RPC URLs, provider tokens, storage credentials, wallet
  session URLs, or Arweave JWK contents. Use `abx doctor`, `abx remote`, and `abx storage show` to
  inspect configuration safely.
- Treat any advertised authenticated creator RPC as private CLI infrastructure. Never publish its
  endpoint or API key, put either in browser code, or use it for a project website. Public apps need
  their own Alchemy, QuickNode, Infura, or equivalent account; misuse may suspend the API key/account.
- Use `pnpm abx …` inside the ABX source repository. Use `abx …` in a creator project or installed
  environment. Run `abx version` if provenance is uncertain.
- Treat an available CLI update as an action item. Recommend upgrading before further planning or
  preparing a write: current ABX releases retain support for canonical projects created by earlier
  releases, and updating local tooling does not change deployed contracts. Never upgrade silently.
  After an upgrade, run the scope-appropriate `abx skill install`, restart the agent, and rerun
  `abx doctor` plus any help or dry run used for the plan. If the creator defers, state that the
  installed version remains behind and use only that version's live help and capabilities.
- Read the full `chains` array from `abx capabilities --json` before choosing a network. Never
  operate on a `disabled` chain. Call out `experimental` or `beta` status and its risks before a
  transaction. Select with `ABX_CHAIN=<chain>`; there is deliberately no `--chain` flag.
- On a production `beta` network, say that real funds and irreversible state are at risk; ABX has
  not had an independent third-party audit; bugs, misconfiguration, and
  nondeterministic agent behavior may cause permanent loss. Link to https://github.com/ArtBlocks/abx,
  prove the same flow on the paired testnet, and summarize the network, signer, transaction group,
  value, and irreversible choices before asking to send. An environment key may still sign deliberate
  automation; do not impose a browser-wallet requirement the creator did not choose.
- Run `abx help <command>` immediately before composing a non-trivial command. Do not recover flag
  syntax from this skill.
- Never infer that a capability is absent because a flag is absent. Run `abx capabilities --json`,
  identify a native lane or extension seam, and read [capabilities.md](reference/capabilities.md).
- Never hand-roll transactions, nonces, retry loops, resolver URLs, or contract-type detection when
  the CLI exposes the operation. One EOA must have one serialized write sequence.
- Never send, mint, transfer, lower a cap, change authority, or apply a lock until the human confirms
  the exact action. Locks, ownership transfers, and several deploy choices are irreversible.
- **Never lock a token or collection URI to a domain the creator does not own.** The base URI remains
  updatable only until it is locked. Do not point at a managed remote and then lock that provider's
  domain. If the provider supports custom domains, route a creator-controlled domain to it, verify
  the production path, and lock only that domain. ABX Services does not currently support
  custom-domain routing, so never lock an `abx.io` URI.
- Never submit feedback, project data, logs, or agent/session context to ABX or a remote provider
  until the human reviews the preview and approves that specific report. Redact credentials and
  unrelated personal or project information. `abx feedback` previews by default; `--yes` sends.
- Never fold `abx submit-app` into deployment. Listing is a separate, optional post-deploy action.

## Use the lifecycle

For implementation and operations, follow this state machine instead of accumulating retries:

1. **Discover** — identify the working directory, CLI provenance/version, active chain, artifacts,
   existing contract addresses, configured remote, and signer preference. Run `abx doctor` for a
   deployment or unfamiliar environment. Surface and recommend any available CLI update before
   planning a deployment or write; do not bury the notice in setup output. If the creator has not
   chosen a signer, inspect the live remote and prefer `--embedded` when the active chain and command
   are advertised as eligible; otherwise choose the appropriate bring-your-own lane. Never silently
   replace an explicit signer choice.
2. **Classify surfaces** — decide collection shape, runtime, required public surfaces, custody,
   resolution, authority, mutability, and mint/sale timing. Use the model below.
   For ecosystem integrations, load [ecosystem.md](reference/ecosystem.md); choose inputs that fit
   the object's behavior and explain ongoing dependencies before choosing third-party tools.
3. **Inspect** — run `abx capabilities --json`; for code run `abx inspect` and `abx preview`. For an
   existing collection run `abx state`, `abx tokens`, `abx tokenuri`, and `abx verify` as relevant.
4. **Plan** — use the selected deploy command with `--dry-run --json`. Read its normalized shape,
   addresses, surface warnings, transaction count, storage activity, and irreversible choices back
   to the creator. A dry run may perform read-only network probes; it must not send or store. Select
   the signer before this dry run; changing lanes can change the owner, salt, and predicted address,
   so rerun the preview after any signer change.
5. **Confirm** — confirm name, symbol, token standard, code-capable/static type, burnability,
   ERC-721C/ERC-1155C enrollment, edition arithmetic, royalty ceiling, signer, costs, public URLs,
   initial mint, and every requested lock.
6. **Execute** — let the CLI sign and serialize the operation. Do not start a second write process
   with the same EOA. Honor structured lifecycle states and terminal errors.
7. **Verify** — verify the contract and each promised surface from its canonical path. Use on-chain
   reads for self-resolving metadata and `abx verify`/remote status for hosted surfaces. Mint token 0
   before expecting token-specific renders.
8. **Operate** — configure sales, publish renders, migrate, refresh marketplaces, transfer authority,
   or lock only after verification. Record the contract address, chain, deploy block, custody,
   resolution, owner powers, and remaining mutable surfaces.

When diagnosing, identify the current state and choose one next transition. Read
[diagnose.md](reference/diagnose.md); do not build a ladder of speculative retries.

## Model the project by independent dimensions

Keep these concepts separate. Most bad ABX plans collapse two of them into “hosting.”

| Dimension | Decide |
|---|---|
| **Collection shape** | one work; N unique works; one or N ids with limited/open copies |
| **Runtime** | static media; JavaScript program; build directory; Solidity field renderer |
| **Public surfaces** | metadata, image, animation, traits, attachments, PostParams |
| **Custody** | on-chain bytes, Arweave, IPFS, cloud, or local development storage |
| **Resolution** | on-chain renderer, hosted resolver, or on-chain JSON pointing at external media |
| **Rendering** | no derived render, one-shot stills, continuous effects, or Solidity-computed fields |
| **Authority** | owner, token holder, delegated address, minter, hook, transfer validator |
| **Mutability** | editable values/pointers, governed values, and the locks applied after verification |

Use precise language:

- **On-chain bytes** describes custody. **Self-resolving** describes resolution.
- **Chain-complete** means the requested document has no off-chain dependency. It does not promise
  immutability or that every third-party RPC can execute a large read.
- **Locked** names a particular stored value or pointer. It does not prove that code behind a proxy
  is immutable or that every output input is frozen.
- Marketplace refresh re-fetches a projection; it does not mutate canonical state.

## Launch or awaken an Agent NFT

For “create an Agent NFT collection” or “make my existing NFT an agent,” read
[Agent NFTs](https://docs.abx.io/docs/using-abx/guides/agent-nfts) and run
`abx help agent` plus `abx capabilities --json`. Use the Agent NFT deployment list to pick the
chain. Sepolia is the supported test path for this integration.

1. For a new collection, plan a normal ABX ERC-721 deploy and mint to the intended holder. For an
   existing token, get the chain, collection address and token ID. `abx agent target` resolves the
   current holder and shows where to check for an existing Adapter identity.
2. Create the public ERC-8004 profile with `abx agent profile`. Ask what the agent actually runs
   and which public endpoints to expose. Link an ABX FS project for public releases when useful.
3. Preview `abx agent register` with the intended signer and obtain approval before signing.
   Register only when creating a new identity. Use `abx agent update` when the holder wants to
   edit a known identity. Keep the receipt and verify with `abx agent inspect`. Recover from the
   transaction hash before retrying a registration.
4. Treat identity, wallet, runtime, metadata and ABX FS publish authority as separate. The current
   workflow binds ERC-8004 via Adapter. ERC-721T relies on an ERC-8048 getter or a compatible
   metadata contract. ABX PostParams alone do not expose that interface.

## Choose the native deployment family

Run `abx capabilities --json` for the current matrix, then load [deploy.md](reference/deploy.md).

| Intent | Command | Default contract shape |
|---|---|---|
| One static work | `abx deploy` | ERC-721 1/1 |
| Folder of distinct static works | `abx deploy-series` | ERC-721 Series |
| Program or state-derived work | `abx deploy-code` | ERC-721 SeriesCode |
| One program, each token carries its own data | `deploy-code --script` + `<key>:Bytes:Creator` | SeriesCode + payload param |
| Copies of any family | add `--copies <n|open>` | corresponding ERC-1155 edition |

Important boundaries:

- `deploy-code --copies` supports `--script`, `--code-dir`, dependencies, Solidity image/attributes
  renderers, `--image-base` (a deterministic per-id off-chain still, mutually exclusive with
  `--image-renderer`), and `--resume` (a per-id mint diff — pass the same content flags plus
  `--mint-amount` if the original deploy premint ids).
- `--onchain-image` works for static 721s and editions in hot, wallet, or sponsored lanes. It cannot
  be prepared as one cold `--unsigned` bundle because staged transactions depend on prior receipts.
  It stores SVG, PNG, JPEG, GIF, WebP, and AVIF files, declaring each raster's type in
  `abx_image_type`. See `reference/deploy.md` for repairing a raster that serves as SVG.
- Deploy tested custom hooks/renderers from exact compiled initcode with `abx deploy-contract`.
  ABX sends the bytes; it does not compile, link, audit, or infer constructor types. Test on the
  paired testnet and source-verify before wiring a production address. Under `--embedded`, the
  keyless CREATE2 proxy is the constructor caller, so pass ownership explicitly instead of relying
  on `msg.sender` in the constructor.
- A code project may need no public host when its image/traits are computed by Solidity renderers.
  A JavaScript program still needs a deliberate marketplace-image plan even when its animation is
  chain-complete.
- Content size is not a fixed refusal. The CLI measures write cost and the active RPC's read reach.
  State the measured reach; never generalize it to every marketplace endpoint.

## Treat public surfaces as an acceptance test

Before deploying, write down the promised value for each applicable row:

| Surface | Verify with |
|---|---|
| Contract identity and owner powers | `abx state <addr>` and the deploy readout |
| Token metadata | `abx tokenuri <addr> --token <id>` |
| Collection metadata | `abx contracturi <addr>` |
| Token browser URL | `abx view-url <addr> --token <id> --remote <name> --json` |
| Collector mint page | `abx mint-page <addr> --static` — build, upload `out/`, check before unpause |
| Nonblocking service login | `abx auth login --no-wait --no-open --json`, then `abx auth login --resume --no-wait --json` in the same private project directory |
| Image | decoded metadata plus a successful fetch or on-chain field provenance |
| Animation/live view | the decoded `animation_url`, loaded with a real minted token |
| Marketplace traits | decoded `attributes`, not merely console output from the program |
| Parameters and values | `abx state` for schemas; `abx tokens --json` for token values |
| Attached artifacts | `abx artifacts <addr> --token <id>` (entries + current/stale effect rows); attachments are not enumerable in bare on-chain metadata |
| Byte integrity | `abx verify <addr>` |
| Hosted lifecycle | `abx status --remote <name> --watch` or provider status |

Do not call a launch complete because the transaction mined. Complete it when every promised surface
has the expected provenance and is retrievable through the path collectors will use.

## Confirm irreversible and shared-state choices

Before any real deploy, say these choices explicitly when relevant:

- The contract family and ERC-721 versus ERC-1155 edition shape cannot be changed later.
- Hooks and PostParams require a code-capable contract. A static image contract cannot gain them.
- `--burnable` and creator-token enrollment are deploy-time choices.
- A royalty cap only moves downward.
- Edition arithmetic is **number of ids × copies per id**. For one work with 100 copies, use one id;
  do not accidentally create the code default's multiple-id space.
- An ERC-721 Series cap is lifetime minted ids: burning never reopens a slot. An ERC-1155 edition's
  per-id cap is live supply: when burnable, a burned copy may be minted again.
- PostParams on an edition are stored per id, not per physical copy. A holder-authorized value is
  shared by all holders of that id, and the last valid writer wins.
- Metadata, URI, script, dependency, hook, schema/value, and authority locks are distinct. Verify
  first and lock last.

## Use capability classification, not optimism or refusal

When assessing implementation feasibility, classify an unusual request as exactly one of:

1. **Native** — a documented CLI lane performs it.
2. **Extension** — a custom minter, configure/transfer/augment hook, field renderer, or seed source
   performs it while the token remains a canonical factory clone.
3. **Utility** — an official optional package performs it; inspect `abx utils` and
   [utilities.md](reference/utilities.md) for its own version, network, and signer requirements.
4. **Unsupported or foreclosed** — the capability contract lists it, or the existing collection's
   irreversible type/flags already exclude it.
5. **Unknown** — no route has been proven. Inspect code/help/contracts and report uncertainty; do not
   turn absence from a no-list into a promise.

Custom Solidity is built and tested outside `abx`; `abx scaffold-renderer` supplies a Foundry
starting point, and `abx deploy-contract` can send its exact compiled initcode through any signing
lane. Read [capabilities.md](reference/capabilities.md) before designing a custom mechanic.

## Load only the reference needed

- Environment, installation, signer lanes, and safe setup → [setup.md](reference/setup.md)
- Static projects, editions, placement, costs, and deploy confirmation → [deploy.md](reference/deploy.md)
- Programs, renderers, thumbnails, traits, PostParams, seeds, and dependencies → [code.md](reference/code.md)
- First-party hosted services, OAuth device login, and core/provider feedback → [services.md](reference/services.md)
- The reference self-hosted toolkit is for collections controlled by one trusted operator, not unrelated tenants. Explain its network, preview, signing, and storage limits in the hosting reference.
- Generic remotes, self-hosted resolvers/effects, storage, lifecycle, and migration → [hosting.md](reference/hosting.md)
- Existing-project reads, mint/sales, fields, transfers, authority, and locks → [operate.md](reference/operate.md)
- Collector sign-in, email login through a creator-owned Privy app, and wallet funding → [collector-wallets.md](reference/collector-wallets.md)
- Failure classification, resume, RPC/storage/rendering faults, and retry discipline → [diagnose.md](reference/diagnose.md)
- Optional utilities, ABX FS files/websites, native reads, and preservation → [utilities.md](reference/utilities.md)
- Capability questions, extension seams, mechanics, and hard boundaries → [capabilities.md](reference/capabilities.md)
- ERC-721C/ERC-1155C enrollment and validator operations → [creator-token.md](reference/creator-token.md)
- Ecosystem ideation, official third-party tools, chain coverage, and setup footprint → [ecosystem.md](reference/ecosystem.md)

Read every reference applicable to the requested workflow before sending a real transaction. Do not
load unrelated references merely because they exist.
