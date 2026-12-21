import {
  encodeFunctionData, isAddressEqual, keccak256, parseAbi, stringToHex, toFunctionSelector,
  zeroAddress, type Address, type Hex, type PublicClient,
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
const ROOT_KEY = 'abxfs.cid';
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
const factoryAbi = parseAbi(['function isOrg(address org) view returns (bool)']);
const projectAbi = parseAbi(['function tokenParam(uint256 tokenId, bytes32 key) view returns (bytes32 value, bool valueIsHash, bool isSet)']);

export interface AgentPublishingAccount {
  chainId: number;
  collection: Address;
  tokenId: bigint;
  owner: Address;
  account: Address;
  deployed: boolean;
}

export async function readAgentPublishingAccount(
  client: PublicClient, chainId: number, collection: Address, tokenId: bigint,
): Promise<AgentPublishingAccount> {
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
  return {
    op: grant ? 'agent-account-grant' : 'agent-account-revoke', chainId: target.chainId, to: target.account, value: '0x0',
    data: encodeFunctionData({abi: accountAbi, functionName: 'setPermissions', args: [[signer], [grant]]}),
    summary: grant ? 'Grant this key full execution and signing access to the dedicated account' : 'Revoke delegated account access',
    fields: {account: target.account, signer, permission: grant ? 'full account access' : 'revoked'},
  };
}

export async function readAgentPublicationRoot(client: PublicClient, org: Address, tokenId: bigint): Promise<Hex | null> {
  const [value, valueIsHash, isSet] = await client.readContract({address: org, abi: projectAbi,
    functionName: 'tokenParam', args: [tokenId, stringToHex(ROOT_KEY, {size: 32})]});
  if (isSet && valueIsHash) throw new Error('The project returned a hash instead of an ABX FS root.');
  return isSet ? value : null;
}

export async function prepareAgentPublication(
  client: PublicClient, target: AgentPublishingAccount, org: Address, projectId: bigint, root: Hex,
): Promise<PreparedTx> {
  const recognized = await Promise.all(ORG_FACTORIES.map(async (factory) => {
    const code = await client.getBytecode({address: factory});
    return !!code && code !== '0x' && client.readContract({address: factory, abi: factoryAbi, functionName: 'isOrg', args: [org]});
  }));
  if (!recognized.some(Boolean)) throw new Error('This collection is not registered with an ABX FS org factory on this chain.');
  const owner = await client.readContract({address: org, abi: nftAbi, functionName: 'ownerOf', args: [projectId]});
  if (!isAddressEqual(owner, target.account)) throw new Error('The ERC-6551 account must own this ABX FS project before it can publish.');
  const publish = prepareConfigureTokenParam({contract: org, tokenId: projectId, key: ROOT_KEY,
    value: root, display: root, chainId: target.chainId});
  return {
    ...publish, op: 'agent-publish', to: target.account,
    data: encodeFunctionData({abi: accountAbi, functionName: 'execute', args: [org, 0n, publish.data, 0]}),
    summary: 'Publish the stored ABX FS root through the ERC-6551 account',
    fields: {...publish.fields, account: target.account},
  };
}
