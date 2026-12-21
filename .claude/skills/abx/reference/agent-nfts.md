# Agent NFTs

Use this flow to bind an ERC-8004 agent identity to a minted ERC-721 through Adapter and give its
agent a place to publish on ABX FS.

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

## Bind an existing NFT and publish with an agent key

For a demo, use the local Ethereum fork walkthrough in the [Agent NFT guide](https://docs.abx.io/docs/using-abx/guides/agent-nfts#run-the-demo-on-a-local-fork).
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
