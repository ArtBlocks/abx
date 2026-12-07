# ABX on the Hermes Marketplace: listing draft

Status: draft, not submitted. Dec 6, 2026.

## How listing works (read at the source, Dec 6)

- The Marketplace page is generated from the Hermes plugin catalog. There is no separate listing form. One file, `plugin-catalog/<name>.yaml`, goes into `NousResearch/hermes-agent` by pull request. A maintainer reviews the pinned commit and merges it. Source: https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/catalog-submission
- The entry pins an exact 40-character commit in a public repo. The README at that commit becomes the Marketplace page.
- A skill-only listing ships as a "portable Agent Plugins v1" package: `plugin.json` plus `skills/<name>/SKILL.md`. No Python. Nous's own Blender plugin is built this way.
- Rule 5: the submitter must be the repo owner or a major contributor. So it has to come from `ArtBlocks/abx`, not a personal copy. (Jordan has push access to that repo; checked with `gh`.)
- Licensing: none required beyond a license field. ABX is MIT.
- CI runs `hermes plugins validate` on the pinned commit. Run locally Dec 6 (Hermes v0.21.5): passed, one warning: `skill:abx: metadata must map string keys to string values`. The nested `metadata.hermes` block causes it; flatten or drop it before the PR.
- An earlier draft from the Dec 5 brief sits in `~/vault/8-Scratch/2026-12-05-abx-followups/hermes-listing/` (built from CLI 0.12.2, has a PR-description.md). This one supersedes it: rebuilt from 0.13.0.

## The brief vs the source

- **No "blockchain" category exists.** The catalog schema allows desktop, memory, platform, web, tools, voice, automation, models, general. The draft uses `tools`.
- **Rule 20 (no coin or token promotion)** declines plugins built around one coin, token or NFT collection. ABX is a general tool, so it should pass. But the description leads with durable files and objects, not NFTs, so a reviewer doesn't skim it as an NFT plugin.
- `tier: community`. `verified` is for "the company that makes what the plugin integrates", which fits Art Blocks, but only Nous can grant it. Ask in the PR.

## Skill changes needed (all small, see skill-changes.diff)

Base: the skill shipped in `@artblocks/abx-cli@0.13.0` (npm latest; this Mac has 0.12.2).

1. Removed the "refresh with `abx skill install`, restart the agent" instructions. In Hermes that command writes copies for other agents, and the catalog bans self-updating code (rule 3). Replaced with `hermes plugins update abx`, run by the person, not the agent.
2. Removed the `.claude/skills` path and the `AGENTS.md`/`CLAUDE.md` mention, made them agent-neutral.
3. Added Hermes frontmatter: `metadata.hermes.requires_toolsets: [terminal]` (hide the skill when there's no shell), tags, category.

Nothing else in the skill is Claude-specific. The frontmatter (name, description, compatibility, metadata) already follows the Agent Skills format Hermes reads.

Open risk: `abx doctor` checks CLI/skill drift by looking for installed copies. It may warn inside Hermes because the skill lives in the plugin folder. Needs one real run to know.

## Listing copy

- **Name:** ABX (catalog key `abx`)
- **Pitch:** Keep files, websites and records on-chain so they outlast their hosting, and build programmable digital objects, from your agent.
- **Description:** see `package/README.md` (it becomes the Marketplace page) and the `description` in `plugin-catalog/abx.yaml`.
- **Category:** tools
- **Install:**
  1. Node 22.13+
  2. `npm install -g @artblocks/abx-cli@0.13.0`
  3. `hermes plugins install abx` then `hermes plugins enable abx`
  4. New session: "Use ABX to check my setup on Base Sepolia."
- **Example prompts:**
  - "Can ABX keep a static website online without a host? Plan it on Base Sepolia."
  - "Archive this folder with ABX FS and give me the permanent link."
  - "Deploy a 10-edition generative project on Base Sepolia from ./sketch.js, dry run first."
  - "Show me who owns my ABX project and which fields are still unlocked."

## Files here

- `package/` goes into `ArtBlocks/abx` at `integrations/hermes/abx/` (my guess at a path): `plugin.json`, `README.md`, `LICENSE`, `skills/abx/`
- `plugin-catalog/abx.yaml` is the one file for the Hermes PR. The `sha` stays a placeholder until the package is merged in ArtBlocks/abx.
- `skill-changes.diff` shows the edits against the 0.13.0 skill.

## Upkeep cost

Every CLI release needs a new copy of the skill in `integrations/hermes/abx/skills/abx` plus a new Hermes PR that bumps the pin, and a maintainer re-reviews each bump. Without a release script that copies and patches the skill, the Hermes copy will drift behind.
