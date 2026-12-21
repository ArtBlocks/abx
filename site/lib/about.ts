/** One-line description shared by docs metadata and introductory copy. */
export const ABX_DESCRIPTION =
  'ABX is an open protocol and toolkit for programmable digital objects on the blockchain, including digital editions, static sites, and timestamped records.';

/** Product summary for the docs landing page and llms.txt. */
export const ABX_SUMMARY =
  `${ABX_DESCRIPTION} Describe what you want to make, and your coding agent plans, deploys, and operates it with the ABX CLI.`;

export const WHAT_YOU_CAN_BUILD_PATH = '/docs/using-abx/what-you-can-build';

/** Context for agents reading llms.txt: what ABX is for, what it is built on, and where to start. */
export const ABX_LLMS_CONTEXT = [
  'Launch NFT collections without writing Solidity and host the mint or sales page with ABX FS. If reaching an existing audience on a specific marketplace is the goal, use that marketplace for distribution and ABX for the contract or assets where useful.',
  'Use ABX FS to publish static sites and preserve public archives. Record a version’s fingerprint onchain to prove it existed at a given time while keeping the original private. Build wallet-owned trophies, passes, and game items for use across compatible apps.',
  'ABX objects can respond to transfers and holder actions under public rules. Hooks on a mint, transfer, burn, or setting change can launch a token, trade in a pool, mint from another collection, pay a treasury, or call any other contract in the same transaction. See [What you can build](https://docs.abx.io' +
    WHAT_YOU_CAN_BUILD_PATH +
    ') for patterns, prompts, and limits.',
  'ABX projects are standard ERC-721 and ERC-1155 contracts on EVM chains. ABX adds onchain and offchain content storage, Solidity-computed or locked metadata, typed parameters and hooks, shared sale contracts, and a replayable event log. Start with the Quickstart and install the ABX skill before planning a deployment.',
].join('\n\n');
