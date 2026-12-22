import {
  encodeFunctionData, isAddressEqual, keccak256, parseAbi, parseEventLogs, stringToHex, toFunctionSelector,
  zeroAddress, zeroHash, type Address, type Hex, type PublicClient,
} from 'viem';
import {prepareConfigureTokenParam, type PreparedTx} from './ops.js';

// The published ERC-6551 registry and Tokenbound v0.3.1 AccountV3. The dedicated salt
// gives the publishing account an address separate from the token's general wallet.
// https://docs.tokenbound.org/contracts/deployments
const REGISTRY = '0x000000006551c19487814612e58FE06813775758';
const IMPLEMENTATION = '0x41C8f39463A868d3A88af00cd0fe7102F30E44eC';
const REGISTRY_HASH = '0xda1d5b06e579f9e42e59b00fbc22939896ecb38dc8830d40de0a2508fecd6735';
const IMPLEMENTATION_HASH = '0xdf5eeb80b53e48dfd667fff5264976de4004fdd27eef4f6b954d182109f0f85b';
export const AGENT_PUBLISHING_SALT = stringToHex('abxfs-agent-publisher-v1', {size: 32});
const SIGNER_MAGIC = toFunctionSelector('isValidSigner(address,bytes)');
export const ABXFS_ROOT_KEY = 'abxfs.cid';
// Current and original ABX FS org factories authenticate the same project publishing ABI.
const ORG_FACTORIES: readonly Address[] = [
  '0xb057b5b6641717EB85E9D8b3Ba23988E0A6d147A',
  '0xC5aBF9fBd94659cdfc173AF30c6052700Fa62798',
];

const registryAbi = parseAbi([
  'function account(address implementation, bytes32 salt, uint256 chainId, address tokenContract, uint256 tokenId) view returns (address)',
  'function createAccount(address implementation, bytes32 salt, uint256 chainId, address tokenContract, uint256 tokenId) returns (address)',
]);
const accountAbi = parseAbi([
  'function token() view returns (uint256 chainId, address tokenContract, uint256 tokenId)',
  'function isValidSigner(address signer, bytes context) view returns (bytes4)',
  'function setPermissions(address[] callers, bool[] permissions)',
  'function execute(address to, uint256 value, bytes data, uint8 operation) payable returns (bytes)',
]);
const nftAbi = parseAbi([
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
  'function ownerOf(uint256 tokenId) view returns (address)',
]);
const factoryAbi = parseAbi([
  'function isOrg(address org) view returns (bool)',
  'function hook() view returns (address)',
]);
const projectAbi = parseAbi(['function tokenParam(uint256 tokenId, bytes32 key) view returns (bytes32 value, bool valueIsHash, bool isSet)']);
const publishEventAbi = parseAbi([
  'event ProjectVersionPublished(address indexed token, uint256 indexed tokenId, uint256 version, bytes32 indexed cid, uint8 kind, address publisher)',
]);

export interface AgentPublishingAccount {
  chainId: number;
  collection: Address;
  tokenId: bigint;
  owner: Address;
  account: Address;
  deployed: boolean;
}

async function assertPublishingChain(client: PublicClient, chainId: number): Promise<void> {
  const actual = await client.getChainId();
  if (actual !== chainId) throw new Error(`Publishing account requires chain ${chainId}; the RPC reports chain ${actual}.`);
}

function requireDeployedAccount(target: AgentPublishingAccount): void {
  if (!target.deployed) throw new Error('Create the ERC-6551 publishing account before granting access or publishing.');
}

export async function readAgentPublishingAccount(
  client: PublicClient, chainId: number, collection: Address, tokenId: bigint,
): Promise<AgentPublishingAccount> {
  await assertPublishingChain(client, chainId);
  const [registryCode, implementationCode, supported] = await Promise.all([
    client.getBytecode({address: REGISTRY}),
    client.getBytecode({address: IMPLEMENTATION}),
    client.readContract({address: collection, abi: nftAbi, functionName: 'supportsInterface', args: ['0x80ac58cd']}),
  ]);
  if (!registryCode || !implementationCode || keccak256(registryCode) !== REGISTRY_HASH ||
      keccak256(implementationCode) !== IMPLEMENTATION_HASH) {
    throw new Error('The expected ERC-6551 registry and Tokenbound v0.3.1 implementation could not be verified on this chain.');
  }
  if (!supported) throw new Error('Use a minted ERC-721 for the publishing account.');
  const [account, owner] = await Promise.all([
    client.readContract({address: REGISTRY, abi: registryAbi, functionName: 'account',
      args: [IMPLEMENTATION, AGENT_PUBLISHING_SALT, BigInt(chainId), collection, tokenId]}),
    client.readContract({address: collection, abi: nftAbi, functionName: 'ownerOf', args: [tokenId]}),
  ]);
  if (isAddressEqual(owner, zeroAddress)) throw new Error('The ERC-721 has no current holder.');
  const code = await client.getBytecode({address: account});
  const deployed = !!code && code !== '0x';
  if (deployed) {
    const [boundChain, boundCollection, boundId] = await client.readContract({address: account, abi: accountAbi, functionName: 'token'});
    if (boundChain !== BigInt(chainId) || !isAddressEqual(boundCollection, collection) || boundId !== tokenId) {
      throw new Error('The deployed account returned an unexpected ERC-721 binding.');
    }
  }
  return {chainId, collection, tokenId, owner, account, deployed};
}

export function prepareCreateAgentPublishingAccount(target: AgentPublishingAccount): PreparedTx {
  return {
    op: 'agent-account-create', chainId: target.chainId, to: REGISTRY, value: '0x0',
    data: encodeFunctionData({abi: registryAbi, functionName: 'createAccount',
      args: [IMPLEMENTATION, AGENT_PUBLISHING_SALT, BigInt(target.chainId), target.collection, target.tokenId]}),
    summary: 'Create the ERC-721’s dedicated ERC-6551 publishing account',
    fields: {account: target.account, collection: target.collection, tokenId: String(target.tokenId), salt: AGENT_PUBLISHING_SALT},
  };
}

export async function readAgentPublishingSigner(client: PublicClient, account: Address, signer: Address): Promise<boolean> {
  return (await client.readContract({address: account, abi: accountAbi, functionName: 'isValidSigner',
    args: [signer, '0x']})) === SIGNER_MAGIC;
}

export function prepareAgentPublishingPermission(target: AgentPublishingAccount, signer: Address, grant: boolean): PreparedTx {
  requireDeployedAccount(target);
  return {
    op: grant ? 'agent-account-grant' : 'agent-account-revoke', chainId: target.chainId, to: target.account, value: '0x0',
    data: encodeFunctionData({abi: accountAbi, functionName: 'setPermissions', args: [[signer], [grant]]}),
    summary: grant ? 'Grant this key full execution and signing access to the dedicated account' : 'Revoke delegated account access',
    fields: {account: target.account, signer, permission: grant ? 'full account access' : 'revoked'},
  };
}

export async function readAgentPublicationRoot(client: PublicClient, org: Address, tokenId: bigint): Promise<Hex | null> {
  const [value, valueIsHash, isSet] = await client.readContract({address: org, abi: projectAbi,
    functionName: 'tokenParam', args: [tokenId, stringToHex(ABXFS_ROOT_KEY, {size: 32})]});
  if (isSet && valueIsHash) throw new Error('The project returned a hash instead of an ABX FS root.');
  return isSet ? value : null;
}

async function findOrgFactory(client: PublicClient, org: Address): Promise<Address> {
  const recognized = await Promise.all(ORG_FACTORIES.map(async (factory) => {
    const code = await client.getBytecode({address: factory});
    if (code && code !== '0x' && await client.readContract({address: factory, abi: factoryAbi, functionName: 'isOrg', args: [org]})) {
      return factory;
    }
  }));
  const factory = recognized.find((address) => address !== undefined);
  if (!factory) throw new Error('This collection is not registered with an ABX FS org factory on this chain.');
  return factory;
}

export async function prepareAgentPublication(
  client: PublicClient, target: AgentPublishingAccount, org: Address, projectId: bigint, root: Hex,
): Promise<PreparedTx> {
  requireDeployedAccount(target);
  const publish = await prepareAbxfsRootWrite(client, {chainId: target.chainId, org, projectId, publisher: target.account, root});
  return {
    ...publish, op: 'agent-publish', to: target.account,
    data: encodeFunctionData({abi: accountAbi, functionName: 'execute', args: [org, 0n, publish.data, 0]}),
    summary: 'Publish the stored ABX FS root through the ERC-6551 account',
    fields: {...publish.fields, account: target.account},
  };
}

export async function assertAbxfsProjectOwner(client: PublicClient, args: {
  chainId: number; org: Address; projectId: bigint; publisher: Address;
}): Promise<void> {
  await assertPublishingChain(client, args.chainId);
  await findOrgFactory(client, args.org);
  const owner = await client.readContract({address: args.org, abi: nftAbi, functionName: 'ownerOf', args: [args.projectId]});
  if (!isAddressEqual(owner, args.publisher)) throw new Error('The publishing account must own this ABX FS project.');
}

export async function prepareAbxfsRootWrite(client: PublicClient, args: {
  chainId: number; org: Address; projectId: bigint; publisher: Address; root: Hex;
}): Promise<PreparedTx> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(args.root) || args.root === zeroHash) throw new Error('Use a nonzero 32-byte ABX FS root.');
  await assertAbxfsProjectOwner(client, args);
  return prepareConfigureTokenParam({contract: args.org, tokenId: args.projectId, key: ABXFS_ROOT_KEY,
    value: args.root, display: args.root, chainId: args.chainId});
}

/** Recover the published version from its receipt even if another release has moved the project head. */
export async function readAgentPublicationFromTransaction(client: PublicClient, args: {
  chainId: number; org: Address; projectId: bigint; root: Hex; account: Address; txHash: Hex;
}): Promise<bigint> {
  await assertPublishingChain(client, args.chainId);
  const factory = await findOrgFactory(client, args.org);
  const [hook, receipt] = await Promise.all([
    client.readContract({address: factory, abi: factoryAbi, functionName: 'hook'}),
    client.getTransactionReceipt({hash: args.txHash}),
  ]);
  if (receipt.status !== 'success') throw new Error('The ABX FS publication reverted: ' + args.txHash);
  const events = parseEventLogs({
    abi: publishEventAbi, eventName: 'ProjectVersionPublished',
    logs: receipt.logs.filter((log) => isAddressEqual(hook, log.address)),
  }).filter(({args: event}) => isAddressEqual(event.token, args.org) && event.tokenId === args.projectId &&
    event.cid.toLowerCase() === args.root.toLowerCase() && isAddressEqual(event.publisher, args.account));
  if (events.length !== 1) {
    throw new Error('Expected one matching ABX FS publication in ' + args.txHash + '. Check the receipt before retrying.');
  }
  return events[0].args.version;
}
