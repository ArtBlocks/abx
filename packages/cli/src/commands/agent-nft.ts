import {readFileSync} from 'node:fs';
import {getAddress, isAddress, isAddressEqual, maxUint256, zeroAddress, zeroHash, type Address, type Hex} from 'viem';
import {
  agentNftDeployment,
  assertChainId,
  makePublicClient,
  parseDataUri,
  prepareAgentPublication,
  prepareAgentPublishingPermission,
  prepareCreateAgentPublishingAccount,
  prepareProjectPublishingGrant,
  prepareProjectPublishingRevocation,
  prepareRegisterBoundAgent,
  prepareScopedProjectPublication,
  prepareUpdateBoundAgent,
  readAgentNftTarget,
  readAgentPublicationFromTransaction,
  readAgentPublicationRoot,
  readAgentPublishingAccount,
  readAgentPublishingSigner,
  readBoundAgent,
  readBoundAgentFromTransaction,
  type PreparedTx,
} from '@artblocks/abx-sdk';
import {ABX_CAPABILITIES} from '../capabilities.js';
import {CHAIN, chainId} from '../config.js';
import {allowlistFor} from '../flag-allowlists.js';
import {isDryRun, positionalArgs, refuseStrayFlags, type Flags} from '../flags.js';
import {jsonSafe, withJson} from '../jsonout.js';
import {info, ok} from '../output.js';
import {gatedSend, laneFromFlags, previewSigner} from '../riskgate.js';
import {safeTransactionBuilderBatch} from '../safe-batch.js';

const PROFILE_INPUT = '(--profile <json-file> | --uri <public-uri>)';
const SIGNING = '[--dry-run] [--for <holder-or-delegate>] [--sign | --embedded | --unsigned | --send] [--json]';
const PROFILE_URI_HELP = '  --profile embeds public JSON in the agent URI. --uri points to a separately published profile.';

export const AGENT_HELP_TOPICS = {
  'agent profile': [
    'abx agent profile --name <name> --description <text> --image <uri>',
    '  [--web <url>] [--mcp <url>] [--a2a <url>] [--publication <url>] [--agent-id <id>]',
    '  Print a public ERC-8004 JSON profile. Redirect stdout to save it; nothing is uploaded.',
  ].join('\n'),
  'agent target': [
    'abx agent target <collection> <token-id> [--json]',
    '  Resolve a minted ERC-721 owner and its AdapterScan identity page. Check for an existing agent first.',
  ].join('\n'),
  'agent register': [
    'abx agent register <collection> <token-id> ' + PROFILE_INPUT,
    '  ' + SIGNING,
    '  Register a new identity for a minted ERC-721. Each confirmed registration creates a new ID.',
    PROFILE_URI_HELP,
  ].join('\n'),
  'agent update': [
    'abx agent update <agent-id> ' + PROFILE_INPUT,
    '  ' + SIGNING,
    '  Change the public profile URI of a known Adapter-bound agent.',
    PROFILE_URI_HELP,
  ].join('\n'),
  'agent inspect': [
    'abx agent inspect (<agent-id> | --tx <registration-tx-hash>) [--json]',
    '  Verify the registry binding and recover an assigned ID from a registration receipt.',
  ].join('\n'),
  'agent account': [
    'abx agent account <collection> <token-id> [--check-signer <address>] [--json]',
    'abx agent account <collection> <token-id> --create ' + SIGNING,
    '  Inspect or create a dedicated ERC-6551 publishing account on the token’s chain.',
  ].join('\n'),
  'agent grant': [
    'abx agent grant <collection> <token-id> <agent-key-address> [--allow-full-account-access] ' + SIGNING,
    '  Grant full execution and signing access to the dedicated account. Use a separate agent key.',
  ].join('\n'),
  'agent revoke': [
    'abx agent revoke <collection> <token-id> <agent-key-address> ' + SIGNING,
    '  Revoke the current holder’s grant to an agent key.',
  ].join('\n'),
  'agent publish': [
    'abx agent publish <collection> <token-id> <org> <project-id> <root> ' + SIGNING,
    '  Use the account to publish a stored ABX FS root. Name the agent key with --for.',
  ].join('\n'),
  'agent grant-publish': [
    'abx agent grant-publish <safe> <org> <project-id> <worker> [--policy-nonce <n>] [--json]',
    '  Print a Safe Transaction Builder batch that lets this key publish to the one Safe-owned ABX FS project.',
  ].join('\n'),
  'agent revoke-publish': [
    'abx agent revoke-publish <safe> <org> <project-id> <worker> [--policy-nonce <n>] [--json]',
    '  Print a Safe Transaction Builder batch that disables this dedicated publish-only module.',
  ].join('\n'),
  'agent publish-scoped': [
    'abx agent publish-scoped <safe> <org> <project-id> <root> [--policy-nonce <n>] --for <worker>',
    '  [--dry-run] [--send | --sign | --unsigned] [--json]',
    '  Publish a stored ABX FS root as the worker with the Safe’s publish-only role.',
  ].join('\n'),
};

const adapterNetworks = ABX_CAPABILITIES.chains
  .filter(({key}) => ABX_CAPABILITIES.agentNfts.deployments.some(({chain}) => chain === key))
  .map(({name, key, environment}) => `  ${name}: ABX_CHAIN=${key} (${environment})`);

export const AGENT_HELP = [
  ...Object.values(AGENT_HELP_TOPICS),
  ['Adapter networks:', ...adapterNetworks].join('\n'),
].join('\n\n');

const PROFILE_TYPE = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1';

function required(value: string | undefined, label: string): string {
  if (!value?.trim() || value === 'true') throw new Error(label + ' is required.');
  return value.trim();
}

function decimal(value: string | undefined, label: string): bigint {
  const raw = required(value, label);
  if (!/^\d+$/.test(raw)) throw new Error(label + ' must be a decimal uint256.');
  const id = BigInt(raw);
  if (id > maxUint256) throw new Error(label + ' exceeds uint256.');
  return id;
}

function address(value: string | undefined, label: string): Address {
  const raw = required(value, label);
  if (!isAddress(raw) || isAddressEqual(raw, zeroAddress)) throw new Error(label + ' must be a nonzero address.');
  return getAddress(raw);
}

function publicUri(value: string, label: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(label + ' must be an absolute public URI.');
  }
  if (!['https:', 'ipfs:', 'ar:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw new Error(label + ' must use https://, ipfs://, or ar:// without embedded credentials.');
  }
  return value;
}

function registrationProfile(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an ERC-8004 profile object.');
  const profile = value as Record<string, unknown>;
  if (profile.type !== PROFILE_TYPE) throw new Error('Profile type must be ' + PROFILE_TYPE + '.');
  for (const field of ['name', 'description', 'image']) {
    if (typeof profile[field] !== 'string' || !profile[field].trim()) throw new Error('Missing profile field: ' + field);
  }
  if (!Array.isArray(profile.services) || !profile.services.every((service: unknown) => {
    if (!service || typeof service !== 'object') return false;
    const {name, endpoint} = service as Record<string, unknown>;
    return typeof name === 'string' && !!name.trim() && typeof endpoint === 'string' && !!endpoint.trim();
  })) throw new Error('Profile services must be an array of named endpoints.');
  return profile;
}

function profileURI(flags: Flags): string {
  if ((flags.uri !== undefined) === (flags.profile !== undefined)) throw new Error('Pass exactly one of --profile or --uri.');
  if (flags.profile !== undefined) {
    const profile = registrationProfile(JSON.parse(readFileSync(required(flags.profile, '--profile'), 'utf8')));
    return 'data:application/json;base64,' + Buffer.from(JSON.stringify(profile), 'utf8').toString('base64');
  }
  const uri = required(flags.uri, '--uri');
  if (uri.startsWith('data:')) {
    const data = parseDataUri(uri);
    if (!data || data.mime !== 'application/json') throw new Error('--uri must carry an ERC-8004 JSON profile.');
    registrationProfile(JSON.parse(data.base64 ? Buffer.from(data.body, 'base64').toString('utf8') : decodeURIComponent(data.body)));
    return uri;
  }
  return publicUri(uri, '--uri');
}

function emitProfile(flags: Flags): void {
  const services = ([
    ['web', 'web'], ['mcp', 'MCP'], ['a2a', 'A2A'], ['publication', 'ABXFS'],
  ] as const).flatMap(([flag, name]) => flags[flag] === undefined ? [] : [{
    name, endpoint: publicUri(required(flags[flag], '--' + flag), '--' + flag),
  }]);
  const registrations = [];
  if (flags['agent-id'] !== undefined) {
    const {registry, chainId: id} = agentNftDeployment(chainId());
    const agentId = decimal(flags['agent-id'], '--agent-id');
    // Use the full decimal string for large IDs so profile generation never loses token-id bits.
    registrations.push({agentId: agentId <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(agentId) : agentId.toString(),
      agentRegistry: 'eip155:' + id + ':' + registry});
  }
  console.log(JSON.stringify({
    type: PROFILE_TYPE,
    name: required(flags.name, '--name'),
    description: required(flags.description, '--description'),
    image: publicUri(required(flags.image, '--image'), '--image'),
    services,
    x402Support: false,
    active: true,
    registrations,
    supportedTrust: [],
  }, null, 2));
}

function hash(value: string | undefined, label = '--tx'): Hex {
  const raw = required(value, label);
  if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) throw new Error(label + ' must be a 32-byte hexadecimal value.');
  return raw as Hex;
}

const scanUrl = (bindingHash: Hex) => 'https://www.adapterscan.com/identity/' + bindingHash;

async function sendAgentWrite(
  prepared: PreparedTx,
  owner: Address,
  flags: Flags,
  client: ReturnType<typeof makePublicClient>,
  onPlan: (plan: Record<string, unknown>) => void,
) {
  const signer = flags.for === undefined ? owner : address(flags.for, '--for');
  const lane = laneFromFlags(flags);
  if (!isDryRun(flags) && lane === 'send') {
    const actual = previewSigner(flags);
    if (actual && !isAddressEqual(actual, signer)) {
      throw new Error('The local key does not match the intended signer ' + signer + '. Choose --sign or name an authorized delegate with --for.');
    }
  }
  if (!isDryRun(flags)) {
    // Quotes and unsigned exports should exercise the deployed authorization checks.
    await client.call({account: signer, to: prepared.to!, data: prepared.data});
  }
  return gatedSend(prepared, flags, {chainKey: CHAIN, expectedSigner: signer, onPlan});
}

export async function cmdAgent(rest: string[], flags: Flags): Promise<void> {
  const [sub, ...args] = positionalArgs(rest);
  const allowed = allowlistFor('agent', sub);
  if (!allowed || !sub) throw new Error(AGENT_HELP);
  refuseStrayFlags(flags, allowed, 'agent ' + sub);
  if (sub === 'account' || sub === 'grant' || sub === 'revoke' || sub === 'publish') {
    return cmdAgentPublishing(sub, args, flags);
  }
  if (sub === 'grant-publish' || sub === 'revoke-publish' || sub === 'publish-scoped') {
    return cmdScopedProjectPublishing(sub, args, flags);
  }
  if (sub === 'profile') {
    if (args.length) throw new Error(AGENT_HELP);
    return emitProfile(flags);
  }
  const id = chainId();
  agentNftDeployment(id);
  if ((sub === 'target' || sub === 'register') && args.length !== 2) throw new Error(AGENT_HELP);
  if (sub === 'update' && args.length !== 1) throw new Error(AGENT_HELP);
  if (sub === 'inspect' && args.length !== (flags.tx === undefined ? 1 : 0)) throw new Error(AGENT_HELP);
  const target = sub === 'target' || sub === 'register'
    ? {collection: address(args[0], 'Collection'), tokenId: decimal(args[1], 'Token ID')}
    : undefined;
  const txHash = sub === 'inspect' && flags.tx !== undefined ? hash(flags.tx) : undefined;
  const agentId = target || txHash ? undefined : decimal(args[0], 'Agent ID');
  const agentUri = sub === 'register' || sub === 'update' ? profileURI(flags) : undefined;
  await assertChainId(CHAIN);
  const client = makePublicClient({chainKey: CHAIN});

  await withJson(flags, async (emit) => {
    const nft = target ? await readAgentNftTarget(client, id, target) : undefined;
    const context = {command: 'agent ' + sub, chain: CHAIN, chainId: id};
    if (sub === 'target' && nft) {
      info('Current holder ' + nft.owner + ' · check existing identities at ' + scanUrl(nft.bindingHash));
      return jsonSafe({...context, ...nft, adapterScanUrl: scanUrl(nft.bindingHash)});
    }
    if (sub === 'inspect') {
      const identity = txHash ? await readBoundAgentFromTransaction(client, id, txHash) : await readBoundAgent(client, id, agentId!);
      info('Agent #' + identity.agentId + ' → ' + identity.collection + ' #' + identity.tokenId);
      info('Profile ' + identity.agentUri);
      info(scanUrl(identity.bindingHash));
      return jsonSafe({...context, ...identity, adapterScanUrl: scanUrl(identity.bindingHash), verified: true});
    }

    const existing = nft ? undefined : await readBoundAgent(client, id, agentId!);
    const owner = nft?.owner ?? existing?.owner;
    if (!owner) throw new Error('Could not verify an owner for the bound NFT.');
    const prepared = nft
      ? prepareRegisterBoundAgent({...nft, agentUri: agentUri!})
      : prepareUpdateBoundAgent({chainId: id, agentId: agentId!, agentUri: agentUri!});
    const bindingHash = (nft ?? existing)!.bindingHash;
    const preview = jsonSafe({...context, ...(nft ?? existing), adapterScanUrl: scanUrl(bindingHash)});
    if (nft) info('Registration creates a new ERC-8004 ID. Check existing identities first: ' + preview.adapterScanUrl);
    if (existing?.agentUri === agentUri) {
      info('The requested profile URI is already set.');
      return {...preview, dryRun: isDryRun(flags), sent: false, unchanged: true};
    }
    const result = await sendAgentWrite(prepared, owner, flags, client, (plan) => emit({...preview, ...plan}));
    if (!result) return isDryRun(flags) ? undefined : preview;

    // A later read failure must preserve the hash for an operator to recover the binding without registering again.
    emit({...preview, txHash: result.txHash, sent: true, verified: false});
    const verified = nft
      ? await readBoundAgentFromTransaction(client, id, result.txHash)
      : await readBoundAgent(client, id, agentId!);
    if (verified.agentUri !== agentUri || !isAddressEqual(verified.collection, (nft ?? existing)!.collection) ||
      verified.tokenId !== (nft ?? existing)!.tokenId) {
      throw new Error('Transaction confirmed but the binding or URI readback was unexpected. Inspect the identity before retrying.');
    }
    ok('Verified ERC-8004 agent #' + verified.agentId + ' · ' + scanUrl(verified.bindingHash));
    return jsonSafe({...context, ...verified, txHash: result.txHash, sent: true, verified: true, adapterScanUrl: scanUrl(verified.bindingHash)});
  });
}

async function cmdScopedProjectPublishing(sub: 'grant-publish' | 'revoke-publish' | 'publish-scoped', args: string[], flags: Flags): Promise<void> {
  if (args.length !== 4) throw new Error(AGENT_HELP_TOPICS[`agent ${sub}`]);
  const publish = sub === 'publish-scoped';
  const scope = {
    chainId: chainId(), safe: address(args[0], 'Safe'), org: address(args[1], 'ABX FS org'),
    projectId: decimal(args[2], 'ABX FS project ID'), worker: address(publish ? flags.for : args[3], publish ? '--for' : 'Worker address'),
    policyNonce: flags['policy-nonce'] === undefined ? 0n : decimal(flags['policy-nonce'], '--policy-nonce'),
  };
  await assertChainId(CHAIN);
  const client = makePublicClient({chainKey: CHAIN});

  if (!publish) {
    const grant = sub === 'grant-publish';
    const {module, transactions} = await (grant ? prepareProjectPublishingGrant : prepareProjectPublishingRevocation)(client, scope);
    if (!transactions.length) throw new Error('This publish-only module is already disabled or was never enabled.');
    const batch = safeTransactionBuilderBatch({
      chainId: scope.chainId, safe: scope.safe, transactions,
      name: grant ? 'Grant ABX FS publish-only permission' : 'Revoke ABX FS publish-only permission',
      description: `${scope.org} #${scope.projectId} · worker ${scope.worker} · policy nonce ${scope.policyNonce} · module ${module}`,
    });
    console.log(JSON.stringify(batch, null, 2));
    return;
  }

  const root = hash(args[3], 'ABX FS root');
  await withJson(flags, async (emit) => {
    const prepared = await prepareScopedProjectPublication(client, scope, root);
    const preview = {...scope, root, module: prepared.to};
    return sendProjectPublication(prepared, preview, scope.safe, scope.worker, flags, client, emit);
  });
}

async function cmdAgentPublishing(sub: 'account' | 'grant' | 'revoke' | 'publish', args: string[], flags: Flags): Promise<void> {
  const expectedArgs = sub === 'account' ? 2 : sub === 'publish' ? 5 : 3;
  if (args.length !== expectedArgs) throw new Error(AGENT_HELP_TOPICS[`agent ${sub}`]);
  const collection = address(args[0], 'Collection');
  const tokenId = decimal(args[1], 'Token ID');
  const id = chainId();
  const create = sub === 'account' && flags.create === 'true';
  if (sub === 'grant' && !isDryRun(flags) && flags['allow-full-account-access'] !== 'true') {
    throw new Error('Granting a key includes execution and signing for the entire account. Pass --allow-full-account-access to approve it.');
  }
  const delegate = sub === 'grant' || sub === 'revoke' ? address(args[2], 'Agent key address') : undefined;
  const checkSigner = flags['check-signer'] === undefined ? undefined : address(flags['check-signer'], '--check-signer');
  const org = sub === 'publish' ? address(args[2], 'ABX FS org') : undefined;
  const projectId = sub === 'publish' ? decimal(args[3], 'ABX FS project ID') : undefined;
  const root = sub === 'publish' ? hash(args[4], 'ABX FS root') : undefined;
  const signer = flags.for === undefined ? undefined : address(flags.for, '--for');
  if (sub === 'publish' && !signer) throw new Error('Pass --for <agent-key-address> to select the publishing signer.');
  if (root === zeroHash) throw new Error('Use a nonzero root returned by ABX FS upload.');
  await assertChainId(CHAIN);
  const client = makePublicClient({chainKey: CHAIN});
  const readAccount = () => readAgentPublishingAccount(client, id, collection, tokenId);

  await withJson(flags, async (emit) => {
    const target = await readAccount();
    const context = {command: 'agent ' + sub, chain: CHAIN, ...target};
    if (sub === 'account') {
      info(`${target.account} (${target.deployed ? 'deployed' : 'predicted'}) · ERC-721 holder ${target.owner}`);
      const report = async (state = target) => ({...context, ...state,
        ...(checkSigner ? {signer: checkSigner, authorized: state.deployed && await readAgentPublishingSigner(client, state.account, checkSigner)} : {}),
      });
      if (!create || target.deployed) return jsonSafe(await report());
      const prepared = prepareCreateAgentPublishingAccount(target);
      const result = await sendAgentWrite(prepared, target.owner, flags, client, (plan) => emit(jsonSafe({...context, ...plan})));
      if (!result) return isDryRun(flags) ? undefined : jsonSafe(context);
      emit(jsonSafe({...context, sent: true, txHash: result.txHash}));
      const created = await readAccount();
      if (!created.deployed) throw new Error('The account is still missing after the transaction. Check the receipt.');
      ok(`Verified account ${created.account}`);
      return jsonSafe({...await report(created), sent: true, txHash: result.txHash});
    }
    if (!target.deployed) throw new Error('Create the dedicated account with abx agent account --create first.');

    if (delegate) {
      const authorizer = signer ?? target.owner;
      if (isAddressEqual(delegate, target.owner) || isAddressEqual(delegate, authorizer)) {
        throw new Error('Use an agent key distinct from the NFT holder and authorizer.');
      }
      const grant = sub === 'grant';
      const authorized = await readAgentPublishingSigner(client, target.account, delegate);
      const preview = {...context, delegate, authorized};
      if (authorized === grant) {
        info(`Account authorization is already ${grant ? 'granted' : 'revoked'} for ${delegate}.`);
        return jsonSafe({...preview, sent: false, unchanged: true});
      }
      const prepared = prepareAgentPublishingPermission(target, delegate, grant);
      const result = await sendAgentWrite(prepared, authorizer, flags, client, (plan) => emit(jsonSafe({...preview, ...plan})));
      if (!result) return isDryRun(flags) ? undefined : jsonSafe(preview);
      emit(jsonSafe({...preview, sent: true, txHash: result.txHash}));
      const confirmed = await readAgentPublishingSigner(client, target.account, delegate);
      if (confirmed !== grant) throw new Error('Account authorization readback differed from the request. Check the receipt and current holder.');
      ok(`Verified account authorization ${grant ? 'granted' : 'revoked'} for ${delegate}`);
      return jsonSafe({...preview, authorized: confirmed, sent: true, txHash: result.txHash});
    }

    if (!org || projectId === undefined || !root || !signer) throw new Error(AGENT_HELP_TOPICS['agent publish']);
    if (!(await readAgentPublishingSigner(client, target.account, signer))) {
      throw new Error('The requested signer has no access to the ERC-6551 publishing account.');
    }
    const prepared = await prepareAgentPublication(client, target, org, projectId, root);
    const preview = {...context, org, projectId, root, signer};
    return sendProjectPublication(prepared, preview, target.account, signer, flags, client, emit);
  });
}

async function sendProjectPublication(
  prepared: PreparedTx, preview: {chainId: number; org: Address; projectId: bigint; root: Hex} & Record<string, unknown>,
  publisher: Address, signer: Address, flags: Flags, client: ReturnType<typeof makePublicClient>,
  emit: (value: Record<string, unknown>) => void,
) {
  const {chainId, org, projectId, root} = preview;
  if (await readAgentPublicationRoot(client, org, projectId) === root.toLowerCase()) {
    info('This root is already the project head.');
    return jsonSafe({...preview, verified: true, sent: false, unchanged: true});
  }
  const result = await sendAgentWrite(prepared, signer, flags, client, (plan) => emit(jsonSafe({...preview, ...plan})));
  if (!result) return isDryRun(flags) ? undefined : jsonSafe(preview);
  emit(jsonSafe({...preview, verified: false, sent: true, txHash: result.txHash}));
  const version = await readAgentPublicationFromTransaction(client, {chainId, org, projectId, root, account: publisher, txHash: result.txHash});
  ok(`Verified ABX FS project #${projectId} version ${version} · ${root}`);
  return jsonSafe({...preview, version, verified: true, sent: true, txHash: result.txHash});
}
