# ABX for Hermes

ABX by Art Blocks keeps files, websites and records on-chain so they outlast their creators and their hosting bills, and lets an agent build programmable digital objects (editions, collectibles, game items, daily drops) on Base, Ethereum and other EVM networks.

This plugin adds one skill, `abx:abx`. It teaches Hermes to drive the `abx` command-line tool: plan, dry-run, deploy, mint, host, inspect and operate ABX projects, and answer "can ABX do this?" from the CLI's own live output.

## Install

1. Install Node 22.13 or newer.
2. Install the matching CLI: `npm install -g @artblocks/abx-cli@0.13.0`
3. `hermes plugins install abx`, then `hermes plugins enable abx`
4. Start a new session and ask: "Use ABX to check my setup on Base Sepolia."

The skill only shows up when the terminal toolset is available.

## Try

- "Can ABX keep a static website online without a host? Plan it on Base Sepolia."
- "Archive this folder with ABX FS and give me the permanent link."
- "Deploy a 10-edition generative project on Base Sepolia from ./sketch.js, dry run first."
- "Show me who owns my ABX project and which fields are still unlocked."

## What it does on your machine (disclosure)

- **Shell commands.** The skill tells the agent to run `abx` commands in your terminal. Writes (deploys, mints, transfers, locks) are irreversible on-chain actions. The skill asks for a dry run and your confirmation first, but those are instructions to the model, not a technical gate: keep Hermes approvals on for terminal commands.
- **Network calls.** The CLI talks to blockchain RPC endpoints, ABX Services (the hosted resolver, sponsored transactions) and the storage providers you configure.
- **Logins and keys.** The plugin reads none. The `abx` CLI keeps its own login in your user config after `abx auth login`, and it loads the nearest `.env` file it finds in the current folder or up to 7 parent folders. Keep wallet keys out of folders above your projects.
- **Real money.** On mainnet networks, actions spend real funds. ABX has not had an independent third-party audit. Start on a testnet.
- **No telemetry, no background processes, no self-updating.** Updates come only through `hermes plugins update abx`. The skill never runs `abx skill install`.

## Versions

The skill is co-versioned with `@artblocks/abx-cli`. This listing is 0.13.0. If `abx doctor` reports CLI/skill drift, update the CLI or the plugin so they match.

## License

MIT, same as https://github.com/ArtBlocks/abx
