# Agent NFTs

Use this flow to bind an ERC-8004 agent identity to a minted ERC-721 through Adapter.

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

## Give a worker publish-only access

When the creator wants a worker to publish to one ABX FS project while keeping ownership control,
look for `agentNfts.publishOnly` in `abx capabilities --json`. The project must be held by the
creator-controlled Safe. Read `abx help agent grant-publish`, `abx help agent publish-scoped`, and
`abx help agent revoke-publish` before generating calls. Keep the NFT identity and project custody
explicit. An ERC-8004 profile can link to a Safe-owned project.

1. Confirm the Safe, chain, org, project ID, and separate worker address. Use a worker with no
   other grants on the Safe or project. Use `abxfs info` to confirm the Safe owns the project.
2. Export `agent grant-publish` as a Safe Transaction Builder batch. The Safe owners review and
   execute it as a batch. The worker has a role limited to publishing roots to that project.
3. Store the release via `abxfs upload` without `--name` or `--project-id`. The private worker signs
   `agent publish-scoped --for <worker>` with the stored root. Verify the version and Safe publisher
   with `abxfs info`. Name the org, project, and policy nonce in the worker’s configuration.
4. Use `agent revoke-publish` to export the Safe batch that disables the module. A replacement grant
   needs a new `--policy-nonce` shared with the worker. Review the old policy before transferring the
   project or the NFT.

See the [publish-only walkthrough](https://docs.abx.io/docs/using-abx/guides/agent-nfts#grant-publish-only-access-to-one-project).

## Check what the creator needs beyond identity

Confirm the creator’s runtime, wallet, and ABX FS publishing authority separately. The profile can
link to an ABX FS project while the project’s own authorization governs publishing. To verify 721T
support, check for ERC-8048 reads on the collection or a compatible metadata contract discovered
through `tokenURI`. ABX reports native 721T support under `agentNfts.native721T`.

For autonomous publishing, check `agentNfts.publishingAccount` and read the help for
`agent account`, `agent grant`, and `agent publish`. The account and ABX FS project must be on the
NFT's chain, with the account holding the project. A grant gives the agent key full account
execution and signing, including the ability to transfer the project. Use the dedicated account
only for this role and obtain approval before granting. Upload content with the ABX FS CLI, then
publish the stored root with the authorized key. Keep the key in the private publishing worker.

See the [public Agent NFT guide](https://docs.abx.io/docs/using-abx/guides/agent-nfts) for the
creator walkthrough and standards background.
