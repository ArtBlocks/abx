import {
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  parseAbi,
  parseEventLogs,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import type {PreparedTx} from './ops.js';

// Upstream proxy and registry addresses, cross-checked against OpenSea's Agent NFTs docs.
// https://github.com/unruggable-labs/adapter#deployments
const MAINNET_REGISTRY = '0x8004a169fb4a3325136eb29fa0ceb6d2e539a432' as const;
export const AGENT_NFT_DEPLOYMENTS = [
  {chainId: 1, chain: 'ethereum', adapter: '0xde152afb7db5373f34876e1499fbd893a82dd336', registry: MAINNET_REGISTRY},
  {chainId: 8453, chain: 'base', adapter: '0x270d25d2c59a8bca1b0f40ad95ff7806c0025c27', registry: MAINNET_REGISTRY},
  {chainId: 11155111, chain: 'sepolia', adapter: '0x7621630cb63a73a194f45a3e6801b8c6a7ec2f92', registry: '0x8004a818bfb912233c491871b3d84c89a494bd9e'},
  {chainId: 4663, chain: 'robinhood', adapter: '0x000000009d62675362a58911e3f32fecf46f5e18', registry: MAINNET_REGISTRY},
] as const satisfies readonly {chainId: number; chain: string; adapter: Address; registry: Address}[];

export type AgentNftDeployment = (typeof AGENT_NFT_DEPLOYMENTS)[number];

export function agentNftDeployment(chainId: number): AgentNftDeployment {
  const deployment = AGENT_NFT_DEPLOYMENTS.find((entry) => entry.chainId === chainId);
  if (!deployment) {
    const networks = AGENT_NFT_DEPLOYMENTS.map(({chain}) => chain).join(', ');
    throw new Error(`Adapter is unavailable on chain ${chainId}. Bundled Adapter deployments: ${networks}.`);
  }
  return deployment;
}

export const agentNftAdapterAbi = parseAbi([
  'struct Binding { uint8 standard; address boundAddress; uint256 tokenId; }',
  'function identityRegistry() view returns (address)',
  'function hashBinding(uint8 standard, address boundAddress, uint256 tokenId) view returns (bytes32)',
  'function bindingOf(uint256 agentId) view returns (Binding)',
  'function bindingHashOf(uint256 agentId) view returns (bytes32)',
  'function register(uint8 standard, address boundAddress, uint256 tokenId, string agentURI) returns (uint256 agentId)',
  'function setAgentURI(uint256 agentId, string newURI)',
  'event AgentBound(uint256 indexed agentId, uint8 indexed standard, address indexed boundAddress, uint256 tokenId, address registeredBy)',
]);

const nftAbi = parseAbi([
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
  'function ownerOf(uint256 tokenId) view returns (address)',
]);

const identityAbi = parseAbi([
  'function ownerOf(uint256 agentId) view returns (address)',
  'function tokenURI(uint256 agentId) view returns (string)',
  'function getAgentWallet(uint256 agentId) view returns (address)',
  'function getMetadata(uint256 agentId, string metadataKey) view returns (bytes)',
]);

const ERC721 = 0;

export interface AgentNftToken {
  collection: Address;
  tokenId: bigint;
}

export async function assertAgentNftAdapter(client: PublicClient, deployment: AgentNftDeployment): Promise<void> {
  const registry = await client.readContract({
    address: deployment.adapter, abi: agentNftAdapterAbi, functionName: 'identityRegistry',
  });
  if (!isAddressEqual(registry, deployment.registry)) {
    throw new Error('Adapter at ' + deployment.adapter + ' returned an unexpected ERC-8004 Identity Registry.');
  }
}

async function tokenOwner(client: PublicClient, token: AgentNftToken): Promise<Address> {
  const owner = await client.readContract({
    address: token.collection, abi: nftAbi, functionName: 'ownerOf', args: [token.tokenId],
  });
  if (isAddressEqual(owner, zeroAddress)) throw new Error('The target NFT has no current owner.');
  return owner;
}

/** Resolve the binding key for a minted ERC-721. Its AdapterScan page can index several registrations. */
export async function readAgentNftTarget(client: PublicClient, chainId: number, token: AgentNftToken) {
  const deployment = agentNftDeployment(chainId);
  await assertAgentNftAdapter(client, deployment);
  const supported = await client.readContract({
    address: token.collection, abi: nftAbi, functionName: 'supportsInterface', args: ['0x80ac58cd'],
  });
  if (!supported) throw new Error('The target does not advertise ERC-721. Use a minted ERC-721 token.');
  const [owner, bindingHash] = await Promise.all([
    tokenOwner(client, token),
    client.readContract({
      address: deployment.adapter, abi: agentNftAdapterAbi, functionName: 'hashBinding',
      args: [ERC721, token.collection, token.tokenId],
    }),
  ]);
  return {...deployment, ...token, owner, bindingHash};
}

export function prepareRegisterBoundAgent(args: AgentNftToken & {chainId: number; agentUri: string}): PreparedTx {
  const {adapter, registry} = agentNftDeployment(args.chainId);
  return {
    op: 'agent-register',
    to: adapter,
    data: encodeFunctionData({
      abi: agentNftAdapterAbi, functionName: 'register', args: [ERC721, args.collection, args.tokenId, args.agentUri],
    }),
    value: '0x0',
    chainId: args.chainId,
    summary: 'Register one new ERC-8004 identity bound to the minted ERC-721 through Adapter',
    fields: {collection: args.collection, tokenId: args.tokenId.toString(), registry, agentUri: args.agentUri},
  };
}

export function prepareUpdateBoundAgent(args: {chainId: number; agentId: bigint; agentUri: string}): PreparedTx {
  const {adapter, registry} = agentNftDeployment(args.chainId);
  return {
    op: 'agent-update',
    to: adapter,
    data: encodeFunctionData({abi: agentNftAdapterAbi, functionName: 'setAgentURI', args: [args.agentId, args.agentUri]}),
    value: '0x0',
    chainId: args.chainId,
    summary: 'Update the public profile URI of the bound ERC-8004 identity',
    fields: {agentId: args.agentId.toString(), registry, agentUri: args.agentUri},
  };
}

/** Verify the registry's canonical binding record, then read the Adapter and current token owner. */
export async function readBoundAgent(client: PublicClient, chainId: number, agentId: bigint) {
  const deployment = agentNftDeployment(chainId);
  const identity = {address: deployment.registry, abi: identityAbi} as const;
  const bindingAddress = await client.readContract({
    ...identity, functionName: 'getMetadata', args: [agentId, 'agent-binding'],
  });
  if (bindingAddress.length !== 42 || !isAddressEqual(getAddress(bindingAddress), deployment.adapter)) {
    throw new Error('This ERC-8004 identity has no binding on the supported Adapter deployment.');
  }
  const binding = await client.readContract({
    address: deployment.adapter, abi: agentNftAdapterAbi, functionName: 'bindingOf', args: [agentId],
  });
  if (binding.standard !== ERC721 || isAddressEqual(binding.boundAddress, zeroAddress)) {
    throw new Error('This CLI flow supports ERC-721 Adapter bindings.');
  }
  const token = {collection: binding.boundAddress, tokenId: binding.tokenId};
  const [identityOwner, agentUri, agentWallet, bindingHash, owner] = await Promise.all([
    client.readContract({...identity, functionName: 'ownerOf', args: [agentId]}),
    client.readContract({...identity, functionName: 'tokenURI', args: [agentId]}),
    client.readContract({...identity, functionName: 'getAgentWallet', args: [agentId]}),
    client.readContract({
      address: deployment.adapter, abi: agentNftAdapterAbi, functionName: 'bindingHashOf', args: [agentId],
    }),
    // The registry binding can outlive a burn. Preserve inspection even if its bound token no longer has an owner.
    tokenOwner(client, token).catch(() => null),
  ]);
  if (!isAddressEqual(identityOwner, deployment.adapter)) {
    throw new Error('The registry identity is not held by the Adapter recorded in its binding.');
  }
  return {...deployment, ...token, agentId, agentUri, agentWallet: agentWallet === zeroAddress ? null : agentWallet, bindingHash, owner};
}

/** Recover the assigned ID from the actual receipt, not a simulated return value or a guessed next ID. */
export async function readBoundAgentFromTransaction(client: PublicClient, chainId: number, txHash: Hex) {
  const {adapter} = agentNftDeployment(chainId);
  const receipt = await client.getTransactionReceipt({hash: txHash});
  if (receipt.status !== 'success') throw new Error('The Adapter transaction reverted: ' + txHash);
  const events = parseEventLogs({
    abi: agentNftAdapterAbi, eventName: 'AgentBound',
    logs: receipt.logs.filter((log) => isAddressEqual(log.address, adapter)),
  });
  if (events.length !== 1) {
    throw new Error('Expected one Adapter AgentBound event in ' + txHash + '. Inspect a specific ERC-8004 agent ID for a batch.');
  }
  const event = events[0].args;
  const binding = await readBoundAgent(client, chainId, event.agentId);
  if (event.standard !== ERC721 || !isAddressEqual(event.boundAddress, binding.collection) || event.tokenId !== binding.tokenId) {
    throw new Error('The verified registry binding does not match the Adapter event from ' + txHash + '.');
  }
  return {...binding, txHash};
}
