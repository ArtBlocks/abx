# Agent NFTs

Use this flow to bind an ERC-8004 identity to a minted ERC-721 through Adapter, link its chat
service, or give the agent a place to publish on ABX FS.

## Choose the token and chain

- Run `abx help agent` and `abx capabilities --json`. Choose a chain from `agentNfts.deployments`
  and check its status in `chains`. For a test run, choose a listed chain marked `testnet`.
- For a new ABX collection, follow [the deployment reference](deploy.md), choose an ERC-721 family,
  and mint to the intended holder. To distribute tokens with identities already attached, mint to
  the creator, bind each identity, then distribute the tokens.
- For an existing NFT, confirm its chain, collection address, and token ID. Use `abx agent target`
  to verify the current holder and find the token’s AdapterScan page.

## Prepare and bind the profile

1. Confirm the public profile the creator wants and which live services to advertise. Use
   `abx agent profile` to generate it, or use an existing public ERC-8004 profile URI.
   Keep credentials and private memory out of the profile. Include the public ABX FS project URL
   if the agent publishes there.
2. Check AdapterScan for existing identities. Treat an empty or unavailable index as inconclusive.
   Use `abx agent inspect` on the same chain to verify an ID found in the index or supplied by the
   creator. Use `abx agent update` for the verified ID the creator wants to keep. Each successful
   `abx agent register` creates a new ID, so confirm the creator intends to create one.
3. Preview the chosen write with the current holder or an Adapter-authorized delegate. Confirm the
   token, signer, chain, and public profile before sending. Save the transaction hash and verify
   the binding and profile URI with `abx agent inspect`.
4. After an ambiguous registration or an external signature, use `abx agent inspect --tx` with the
   original transaction hash on the same chain. Resolve the first transaction before preparing
   another registration.

## Check what the creator needs beyond identity

Confirm the creator’s runtime, wallet, and ABX FS publishing authority separately. The profile can
link to an ABX FS project while the project’s own authorization governs publishing. To verify 721T
support, check for ERC-8048 reads on the collection or a compatible metadata contract discovered
through `tokenURI`. ABX reports native 721T support under `agentNfts.native721T`.

## Host chat for multiple NFTs

Copy `examples/agent-chat` from `abx skill path` to the creator's project. Follow the
[chat walkthrough](https://docs.abx.io/docs/using-abx/guides/agent-nfts#try-the-self-hosted-chat-example).
Configure each NFT's chain ID, collection, token ID, and persona in `agents.json`. Run
`node server.mjs agents.json` against Ollama or another OpenAI-compatible inference server.
Test both routes locally, then use each live HTTPS chat page as its profile's `--web` URL.
Keep the ID and other profile fields when updating. Verify the bound URI and visit its `web` URL.
Anyone who can reach chat can use it. Set access and rate limits at the proxy before sharing it.

## Choose who owns the ABX FS project

- **Agent-owned.** The agent wallet owns and publishes to the project. Its ownership stays with
  that wallet when a linked NFT changes hands.
- **NFT-owned.** The NFT's dedicated ERC-6551 account owns the project. Control of the project
  follows the NFT's current holder, who can authorize a trusted worker to publish.

The [Agent NFT guide](https://docs.abx.io/docs/using-abx/guides/agent-nfts#run-the-demo-on-a-local-fork)
has a local fork demo of both flows.

## Let the agent wallet own the project

1. Confirm the agent wallet address and choose the ABX FS chain. The private worker supplies its
   key as `ABXFS_PRIVATE_KEY` and pays for its uploads and publishes. Run `abxfs upload --help` and
   preview `abxfs upload <release> --name <project-name> --dry-run --json`. A named upload creates
   a project for the signing wallet and publishes its first release. Confirm the public files,
   owner, org, chain, and cost before sending. The project owner can publish, rename, and transfer it.
2. Read `abxfs info --org <org> --project-id <id>` to verify the wallet owns the project and copy
   its `page` URL. If an NFT has an ERC-8004 profile, use that URL as `--publication` and follow
   the binding or update flow above. The project also works independently of an NFT.
3. For later releases, use `abxfs upload <release> --org <org> --project-id <id>`. Save the version,
   root, and transaction hash. After an uncertain initial send, recover the project or receipt
   before trying another named upload. Transfer the project while the current key is available if
   the agent needs to move to a different wallet.

## Let the project follow the NFT

For a testnet or production run, start with a minted NFT whose holder can authorize the binding
and the account. Use one chain for Adapter, the NFT, and ABX FS. Check `agentNfts.deployments` and
`agentNfts.publishingAccount`, and read the current help for the `agent` and `abxfs` commands.

1. Inspect the NFT with `abx agent target`. Read the dedicated account with `abx agent account`
   and create it if needed. Have the ABX FS org admin mint a project to that account with
   `abxfs org mint --to`, or reuse one the account already owns. Save the org and project ID and
   read the project's `page` URL from `abxfs info`.
2. Set `--publication` to that URL when generating the ERC-8004 profile. Register a new identity
   only after checking for an existing one. Use `abx agent update` for a verified existing identity
   and `abx agent inspect` to verify the binding and project link. Save the agent ID and transaction hash.
3. With the NFT holder's authorization, use `abx agent grant` for a separate worker address.
   This explicitly grants full execution and signing on the dedicated account, including power to
   transfer the project. Keep the worker key private and check its grant with
   `abx agent account --check-signer`. Keep the account dedicated to this project.
4. From the worker, use `abxfs upload` with neither `--name` nor `--project-id` to store a public
   release and get its root. Use `abx agent publish --for <worker-address>` with that root. The
   worker signs and pays gas, and the token-bound account appears as publisher. Read back the
   version and publisher with `abxfs info` and read a file at that version's root with `abxfs read`.

For later releases, reuse the same identity, account, and project. Save the published root, version,
and transaction hash. Check the prior receipt or version history before retrying a broadcast with
an uncertain result. For a temporary worker, revoke the grant at the end and verify it is inactive.
