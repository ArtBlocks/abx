# ABX

ABX is an open protocol and toolkit for programmable digital objects on the blockchain, including digital editions, static sites, and timestamped records.

An ABX project can be artwork, a shared resource, a record, or a financial or community mechanism:
anything whose data, state, permissions, and behavior matter as much as how it looks. ABX objects can
also act: a mint, transfer, or setting change can launch a token, trade, or call any other contract.
The X is for anything; see [what you can build](https://docs.abx.io/docs/using-abx/what-you-can-build).

ABX is built for coding agents. Describe what you want to make, and the ABX skill teaches your agent
to plan, deploy, host, and operate it with the `abx` CLI, showing each plan and waiting for your
approval before anything is written onchain. The CLI and SDK work without an agent too.

Under the hood, ABX projects are standard ERC-721 and ERC-1155 contracts, so they work with existing
wallets, marketplaces, and indexers. ABX adds what those standards leave out: content stored onchain
or offchain, metadata computed by Solidity renderers or locked in place, typed parameters that can
change after mint, hooks that run contract actions, shared sale contracts, and an event log that
anyone can replay to rebuild a project.

This monorepo contains the Solidity contracts, TypeScript SDK, command-line interface, reference
services, agent skill, and public documentation.

ABX is adding EVM networks. See the current
[network table](https://docs.abx.io/docs/reference/deployments) before deploying.

## Quickstart

Give this prompt to your coding agent:

> Read https://docs.abx.io/docs/using-abx/quickstart, install the ABX skill, and help me launch ⟨describe your project⟩.

Or install the CLI directly:

```bash
npm install -g @artblocks/abx-cli
abx doctor
```

The complete user guide, protocol reference, deployment addresses, and API documentation are at
[docs.abx.io](https://docs.abx.io).

## Repository

| Path | Contents |
| --- | --- |
| [`contracts/`](contracts) | Foundry project: token implementations, factories, renderers, minters, scripts, and tests |
| [`packages/sdk/`](packages/sdk) | Provider-neutral TypeScript SDK |
| [`packages/cli/`](packages/cli) | `abx` CLI and the bundled end-user agent skill |
| [`packages/indexer/`](packages/indexer) | Event-based reference indexer |
| [`packages/token-api/`](packages/token-api) | Reference metadata and control-plane service |
| [`packages/storage/`](packages/storage) | Filesystem, S3-compatible, and IPFS storage adapters, plus the Arweave backend's config/identity logic |
| [`packages/storage-arweave/`](packages/storage-arweave) | Optional ArDrive Turbo uploader for Arweave |
| [`packages/effects/`](packages/effects) | Reference rendering/effects runner |
| [`site/`](site) | Source for the public documentation site |
| [`contributor/`](contributor) | Contributor-only distribution tests and cold-agent regression suite |
| [`fixtures/`](fixtures) | Shared media and code inputs for CLI and cold-agent regression tests |

The public docs site is the authoritative prose reference. Contract behavior is ultimately defined by
the deployed bytecode and source; package behavior is defined by source and tests. The repository does
not maintain a second set of narrative specifications.

## Development

Requirements:

- Node.js 22.13 or newer
- pnpm 10 (pinned by `packageManager`)
- Foundry 1.4.3 for contract development

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm test

cd contracts
forge soldeer install
forge test
```

Run the working-tree CLI with `pnpm abx …`; a bare `abx` may resolve to a globally installed
release. See [CONTRIBUTING.md](CONTRIBUTING.md) before changing contracts, generated ABIs,
documentation, or published packages.

## Packages and releases

The `@artblocks/abx-*` packages are published independently to npm. Changesets describe user-visible
package changes, and GitHub Actions creates version PRs and publishes through npm trusted publishing.
Package changelogs begin with the public source release.

## Security

See [Third-party audits](site/content/docs/reference/audits/index.mdx) for a summary of reports,
their scope and quality, and the maintainer response.

Do not report vulnerabilities or credentials in a public issue. See [SECURITY.md](SECURITY.md) for the
private reporting path and supported-version policy.

## License

Original TypeScript packages, documentation, tooling, and code fixtures are MIT licensed. Four
OpenMoji media fixtures are CC BY-SA 4.0. Solidity contracts are LGPL-3.0-only unless a file's SPDX
header says otherwise. See
[LICENSES.md](LICENSES.md) for the exact scope and third-party notice guidance.
