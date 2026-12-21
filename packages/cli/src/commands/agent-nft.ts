import {readFileSync} from 'node:fs';
import {getAddress, isAddress, isAddressEqual, maxUint256, zeroAddress, type Address, type Hex} from 'viem';
import {
  agentNftDeployment,
  assertChainId,
  makePublicClient,
  parseDataUri,
  prepareRegisterBoundAgent,
  prepareUpdateBoundAgent,
  readAgentNftTarget,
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

function hash(value: string | undefined): Hex {
  const raw = required(value, '--tx');
  if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) throw new Error('--tx must be a 32-byte transaction hash.');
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
    // Quotes and unsigned exports should exercise the real holder/delegate checks in the Adapter.
    await client.call({account: signer, to: prepared.to!, data: prepared.data});
  }
  return gatedSend(prepared, flags, {chainKey: CHAIN, expectedSigner: signer, onPlan});
}

export async function cmdAgent(rest: string[], flags: Flags): Promise<void> {
  const [sub, ...args] = positionalArgs(rest);
  const allowed = allowlistFor('agent', sub);
  if (!allowed || !sub) throw new Error(AGENT_HELP);
  refuseStrayFlags(flags, allowed, 'agent ' + sub);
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
