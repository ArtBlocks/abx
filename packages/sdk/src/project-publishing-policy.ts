import {
  concatHex, encodeAbiParameters, encodeFunctionData, getContractAddress, isAddressEqual, keccak256,
  parseAbi, parseAbiParameters, stringToHex, toFunctionSelector, toHex, type Address, type Hex, type PublicClient,
} from 'viem';
import {ABXFS_ROOT_KEY, assertAbxfsProjectOwner, prepareAbxfsRootWrite} from './agent-account.js';
import type {PreparedTx} from './ops.js';

// Zodiac 2.1.1 and its linked libraries, plus the canonical Module Proxy Factory 1.2.0.
// https://docs.zodiac.eco/developers/roles/deployments
const ROLES = '0xF2964CE6161ce0e75964Fe7927cE114cb0B283D5';
const MODULE_FACTORY = '0x000000000000aDdB49795b0f9bA5BC298cDda236';
const ZODIAC_DEPLOYMENTS = [
  [ROLES, '0x471d8b3b419f1eb955230c0326c8812176df49bf3c7b414a563fda5a3c6c10b6'],
  [MODULE_FACTORY, '0x01623cbcf010a1c326230f1b2d5f48a66b440232ee49096102bc84967dc5f21e'],
  ['0x6a6Af4b16458Bc39817e4019fB02BD3b26d41049', '0xee8ec55ea4ac609a3fc768eccf3f0479631454fe0a802e4a4b8132102d10d495'],
  ['0x869718c939652084bc491fbc5ce0d3c1d5b309f0', '0xc28f5fb0c8857669286d01e3df89f310d5ddfbf98205ad46d2f7d28767a76c82'],
] as const;
// https://github.com/safe-global/safe-deployments/tree/main/src/assets/v1.4.1
const SAFE_PROXY_HASH = '0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c';
const SAFE_SINGLETONS = [
  ['0x41675C099F32341bf84BFc5382aF534df5C7461a', '0x1fe2df852ba3299d6534ef416eefa406e56ced995bca886ab7a553e6d0c5e1c4'],
  ['0x29fcB43b46531BcA003ddC8FCB67FFE91900C762', '0xb1f926978a0f44a2c0ec8fe822418ae969bd8c3f18d61e5103100339894f81ff'],
] as const;
const SAFE_MODULE_SENTINEL = '0x0000000000000000000000000000000000000001';
const ROLE = stringToHex('abxfs-publish-only-v1', {size: 32});
const PUBLISH_SELECTOR = toFunctionSelector('configureTokenParam(uint256,bytes32,bytes32)');
const ROOT_KEY = stringToHex(ABXFS_ROOT_KEY, {size: 32});
const PROXY_RUNTIME = concatHex(['0x363d3d373d3d3d363d73', ROLES, '0x5af43d82803e903d91602b57fd5bf3']);

const safeAbi = parseAbi([
  'function masterCopy() view returns (address)',
  'function getOwners() view returns (address[])',
  'function isModuleEnabled(address module) view returns (bool)',
  'function getModulesPaginated(address start,uint256 pageSize) view returns (address[] array,address next)',
  'function enableModule(address module)',
  'function disableModule(address prevModule,address module)',
]);
const rolesAbi = parseAbi([
  'function setUp(bytes initializeParams)',
  'function owner() view returns (address)',
  'function avatar() view returns (address)',
  'function target() view returns (address)',
  'function scopeTarget(bytes32 roleKey,address targetAddress)',
  'function scopeFunction(bytes32 roleKey,address targetAddress,bytes4 selector,(uint8 parent,uint8 paramType,uint8 operator,bytes compValue)[] conditions,uint8 options)',
  'function assignRoles(address module,bytes32[] roleKeys,bool[] memberOf)',
  'function execTransactionWithRole(address to,uint256 value,bytes data,uint8 operation,bytes32 roleKey,bool shouldRevert) returns (bool)',
]);
const factoryAbi = parseAbi(['function deployModule(address masterCopy,bytes initializer,uint256 saltNonce) returns (address proxy)']);

export interface ProjectPublishingScope {
  chainId: number;
  safe: Address;
  org: Address;
  projectId: bigint;
  worker: Address;
  policyNonce?: bigint;
}

export interface ProjectPublishingPolicyBatch {
  module: Address;
  transactions: readonly {to: Address; value: '0'; data: Hex}[];
}

function policyDeployment(scope: ProjectPublishingScope) {
  const {safe, org, projectId, worker, chainId, policyNonce = 0n} = scope;
  const initParams = encodeAbiParameters(parseAbiParameters('address,address,address'), [safe, safe, safe]);
  const initializer = encodeFunctionData({abi: rolesAbi, functionName: 'setUp', args: [initParams]});
  const identity = encodeAbiParameters(parseAbiParameters('bytes32,uint256,address,address,uint256,address,uint256'),
    [ROLE, BigInt(chainId), safe, org, projectId, worker, policyNonce]);
  const nonce = keccak256(identity);
  const salt = keccak256(concatHex([keccak256(initializer), nonce]));
  const bytecodeHash = keccak256(concatHex(['0x602d8060093d393df3', PROXY_RUNTIME]));
  const module = getContractAddress({opcode: 'CREATE2', from: MODULE_FACTORY, salt, bytecodeHash});
  return {module, initializer, nonce: BigInt(nonce)};
}

async function assertSafe(client: PublicClient, {chainId, safe}: ProjectPublishingScope): Promise<void> {
  const actual = await client.getChainId();
  if (actual !== chainId) throw new Error(`Publishing policy requires chain ${chainId}; the RPC reports chain ${actual}.`);
  const code = await client.getBytecode({address: safe});
  if (!code || keccak256(code) !== SAFE_PROXY_HASH) throw new Error('Use a canonical Safe 1.4.1 account on this chain.');
  const singleton = await client.readContract({address: safe, abi: safeAbi, functionName: 'masterCopy'});
  const deployment = SAFE_SINGLETONS.find(([address]) => isAddressEqual(address, singleton));
  const singletonCode = deployment && await client.getBytecode({address: singleton});
  if (!deployment || !singletonCode || keccak256(singletonCode) !== deployment[1]) {
    throw new Error('The Safe must use a verified 1.4.1 or 1.4.1 L2 singleton.');
  }
}

async function assertZodiacDeployments(client: PublicClient): Promise<void> {
  const matches = await Promise.all(ZODIAC_DEPLOYMENTS.map(async ([address, hash]) => {
    const code = await client.getBytecode({address});
    return !!code && keccak256(code) === hash;
  }));
  if (matches.some((match) => !match)) throw new Error('Zodiac Roles 2.1.1 and its factory and libraries could not be verified on this chain.');
}

async function assertProjectSafe(client: PublicClient, scope: ProjectPublishingScope): Promise<void> {
  await assertSafe(client, scope);
  await assertAbxfsProjectOwner(client, {...scope, publisher: scope.safe});
  const owners = await client.readContract({address: scope.safe, abi: safeAbi, functionName: 'getOwners'});
  if (!owners.length) throw new Error('Initialize the Safe with its owners before granting publish access.');
  if (owners.some((owner) => isAddressEqual(owner, scope.worker))) {
    throw new Error('Use a worker key separate from the Safe owners.');
  }
}

function safeCall(to: Address, data: Hex): ProjectPublishingPolicyBatch['transactions'][number] {
  return {to, value: '0', data};
}

/** Prepare a new dedicated module and its policy as one all-CALL batch for the owning Safe. */
export async function prepareProjectPublishingGrant(
  client: PublicClient, scope: ProjectPublishingScope,
): Promise<ProjectPublishingPolicyBatch> {
  await Promise.all([assertProjectSafe(client, scope), assertZodiacDeployments(client)]);
  const {module, initializer, nonce} = policyDeployment(scope);
  const code = await client.getBytecode({address: module});
  if (code && code !== '0x') throw new Error('This publishing module already exists. Choose a new policy nonce for a new grant.');

  // Zodiac v2 conditions, in breadth-first order: match the static ABI arguments,
  // require the project ID and root key, and leave only the root value open.
  const conditions = [
    {parent: 0, paramType: 5, operator: 5, compValue: '0x' as Hex}, // Calldata, Matches
    {parent: 0, paramType: 1, operator: 16, compValue: toHex(scope.projectId, {size: 32})}, // Static, EqualTo
    {parent: 0, paramType: 1, operator: 16, compValue: ROOT_KEY},
    {parent: 0, paramType: 1, operator: 0, compValue: '0x' as Hex}, // Static, Pass
  ];
  return {module, transactions: [
    safeCall(MODULE_FACTORY, encodeFunctionData({abi: factoryAbi, functionName: 'deployModule', args: [ROLES, initializer, nonce]})),
    safeCall(module, encodeFunctionData({abi: rolesAbi, functionName: 'scopeTarget', args: [ROLE, scope.org]})),
    safeCall(module, encodeFunctionData({abi: rolesAbi, functionName: 'scopeFunction',
      args: [ROLE, scope.org, PUBLISH_SELECTOR, conditions, 0]})), // None: zero value and CALL only
    safeCall(module, encodeFunctionData({abi: rolesAbi, functionName: 'assignRoles', args: [scope.worker, [ROLE], [true]]})),
    safeCall(scope.safe, encodeFunctionData({abi: safeAbi, functionName: 'enableModule', args: [module]})),
  ]};
}

/** The Safe can detach the dedicated module even after the ABX FS project has moved. */
export async function prepareProjectPublishingRevocation(
  client: PublicClient, scope: ProjectPublishingScope,
): Promise<ProjectPublishingPolicyBatch> {
  await assertSafe(client, scope);
  const {module} = policyDeployment(scope);
  let cursor: Address = SAFE_MODULE_SENTINEL;
  do {
    const [modules, next] = await client.readContract({address: scope.safe, abi: safeAbi,
      functionName: 'getModulesPaginated', args: [cursor, 50n]});
    const index = modules.findIndex((entry) => isAddressEqual(entry, module));
    if (index !== -1) {
      const data = encodeFunctionData({abi: safeAbi, functionName: 'disableModule', args: [modules[index - 1] ?? cursor, module]});
      return {module, transactions: [safeCall(scope.safe, data)]};
    }
    cursor = next;
  } while (!isAddressEqual(cursor, SAFE_MODULE_SENTINEL));
  return {module, transactions: []};
}

export async function prepareScopedProjectPublication(
  client: PublicClient, scope: ProjectPublishingScope, root: Hex,
): Promise<PreparedTx> {
  await Promise.all([assertSafe(client, scope), assertZodiacDeployments(client)]);
  const {module} = policyDeployment(scope);
  const runtime = await client.getBytecode({address: module});
  if (!runtime || runtime.toLowerCase() !== PROXY_RUNTIME.toLowerCase() ||
      !(await client.readContract({address: scope.safe, abi: safeAbi, functionName: 'isModuleEnabled', args: [module]}))) {
    throw new Error('This publish-only module is missing or disabled on the Safe.');
  }
  const accounts = await Promise.all((['owner', 'avatar', 'target'] as const).map((functionName) =>
    client.readContract({address: module, abi: rolesAbi, functionName})));
  if (accounts.some((address) => !isAddressEqual(address, scope.safe))) {
    throw new Error('The publish-only module must be owned by and execute through the project Safe.');
  }
  const inner = await prepareAbxfsRootWrite(client, {...scope, publisher: scope.safe, root});
  return {
    ...inner, op: 'agent-publish-scoped', to: module,
    data: encodeFunctionData({abi: rolesAbi, functionName: 'execTransactionWithRole',
      args: [scope.org, 0n, inner.data, 0, ROLE, true]}),
    summary: 'Publish this ABX FS project root through the Safe’s publish-only module',
    fields: {...inner.fields, safe: scope.safe, module, worker: scope.worker},
  };
}
