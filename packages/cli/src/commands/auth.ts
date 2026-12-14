import { basename, resolve as resolvePath } from 'node:path'
import { formatEther, getAddress, isAddress, parseEther, zeroAddress } from 'viem'
import {
  ACCOUNT_API_INTERFACE,
  CreatorApiClient,
  isTempoChainId,
  makePublicClient,
  pinGas,
  resolveChain,
  type Address,
  type CreatorAccount,
  type Hex,
  type PreparedTx,
  type PublicClient
} from '@artblocks/abx-sdk'
import {
  CREATOR_GRANTS_URL,
  CreatorOperationRecoveryError,
  assertSponsorConfigured,
  creatorAccountPath,
  creatorApiUrl,
  describeCreatorPayment,
  deviceLogin,
  pendingCreatorOperationId,
  oauthLogout,
  preflightCreatorPayment,
  provisionCreatorWallet,
  quoteCreatorPayment,
  readCreatorAccountToken,
  sponsoredOperationStatus,
  type CreatorFeeCeiling
} from '@artblocks/abx-creator-wallet'
import { type Flags, isDryRun, positionalArgs, refuseStrayFlags } from '../flags.js'
import { AUTH_WALLET_WITHDRAW_FLAGS } from '../flag-allowlists.js'
import { withJson } from '../jsonout.js'
import { envKeyRequiresYes, signTx, type SignOptions, type SignResult } from '../signer.js'
import {
  ABX_SERVICES_API_KEY_VAR,
  requireRemoteToken,
  resolveRemote,
  serviceInterfaceClient,
  type RemoteTarget
} from '../remote.js'
import { bold, dim, g, info, ok } from '../output.js'
import { CHAIN } from '../config.js'

function targetForAuth(spec: string, action: 'login' | 'logout' | 'keys' | 'revoke-key' | 'wallet'): RemoteTarget {
  const target = resolveRemote(spec)
  if (!target) throw new Error(`auth ${action} needs a remote`)
  if (target.source === 'url' || target.source === 'default') {
    throw new Error(
      `auth ${action} needs a named remote so the credential has an unambiguous env var. Configure ABX_REMOTE_<NAME>_URL, then run \`abx auth ${action} <name>\`.`
    )
  }
  return target
}

export async function cmdAuth(args: string[], flags: Flags): Promise<void> {
  const positions = positionalArgs(args)
  const subcommand = positions[0]
  if (!['login', 'logout', 'keys', 'revoke-key', 'wallet', 'operation', 'access'].includes(subcommand ?? '')) {
    throw new Error('usage: abx auth <login|logout|keys|revoke-key|wallet|operation|access> ...')
  }
  if (subcommand === 'access') {
    if (positions.length !== 1) throw new Error('usage: abx auth access')
    console.log(`\n  ${bold('Manage agent access')}`)
    info(`Open ${CREATOR_GRANTS_URL} in your browser.`)
    info('Sign in to review or revoke creator-wallet grants. Access tokens already issued can remain valid for up to 15 minutes.')
    info(`Manage API keys with ${g('abx auth keys')}.`)
    return
  }
  if (subcommand === 'operation') {
    if (positions.length !== 2) throw new Error('usage: abx auth operation <operation-id> [--json]')
    if (flags.remote !== undefined) throw new Error('`abx auth operation` currently reads the first-party ABX creator service only.')
    const operation = await sponsoredOperationStatus(CHAIN, positions[1])
    if (flags.json !== undefined) {
      const {operationId, state, chainId, paymentMode, transactionHash, userOperationHash, errorCode, nextAction} = operation
      console.log(JSON.stringify({operationId, state, chainId, paymentMode, transactionHash, userOperationHash, errorCode, nextAction}))
      return
    }
    console.log(`\n  ${bold('Creator-wallet operation')} ${operation.operationId}`)
    info(`state          ${operation.state}`)
    info(`gas payer      ${operation.paymentMode === 'self-paid' ? 'creator wallet' : 'ABX sponsorship'}`)
    info(`chain          ${operation.chainId}`)
    info(`transaction    ${operation.transactionHash ?? dim('not assigned')}`)
    info(`user operation ${operation.userOperationHash ?? dim('not assigned')}`)
    if (operation.errorCode) info(`error           ${operation.errorCode}`)
    info(`next action     ${operation.nextAction.replaceAll('_', ' ')}`)
    return
  }
  // `abx auth wallet withdraw` is a subcommand, recognized before the optional remote name.
  const withdraw = subcommand === 'wallet' && positions[1] === 'withdraw'
  if (subcommand === 'revoke-key' && (positions.length < 2 || positions.length > 3)) {
    throw new Error('usage: abx auth revoke-key <key-id> [<remote-name>]')
  }
  if (withdraw && positions.length > 3) {
    throw new Error('usage: abx auth wallet withdraw --to <address> --amount <eth> [--dry-run] [--json] [--yes]')
  }
  if (subcommand !== 'revoke-key' && !withdraw && positions.length > 2) {
    throw new Error('usage: abx auth <login|logout|keys|wallet> [<remote-name>]')
  }
  if (flags.remote === 'true') throw new Error('--remote needs a named remote, for example `--remote abx`')
  const keyId = subcommand === 'revoke-key' ? positions[1] : undefined
  const positionalTarget = subcommand === 'revoke-key' || withdraw ? positions[2] : positions[1]
  const flagTarget = typeof flags.remote === 'string' && flags.remote !== 'true' ? flags.remote : undefined
  if (positionalTarget && flagTarget) throw new Error('choose a positional remote name or --remote, not both')
  const spec = positionalTarget ?? flagTarget ?? 'abx'
  const target = targetForAuth(spec, subcommand as 'login' | 'logout' | 'keys' | 'revoke-key' | 'wallet')
  const sharedAccount = target.name?.toUpperCase() === 'ABX' && !process.env[ABX_SERVICES_API_KEY_VAR]
  const envPath = sharedAccount
    ? creatorAccountPath(subcommand === 'login')
    : resolvePath(process.cwd(), '.env')

  if (subcommand === 'keys' || subcommand === 'revoke-key') {
    requireRemoteToken(target)
    const account = await serviceInterfaceClient(target, ACCOUNT_API_INTERFACE)
    if (subcommand === 'revoke-key') {
      const result = await account.revokeApiKey(keyId!)
      ok(`revoked API key ${result.keyId}`)
      return
    }
    const result = await account.listApiKeys()
    console.log(`\n  ${bold('ABX API keys')} ${dim(`→ ${target.url}`)}`)
    for (const key of result.keys) {
      const current = key.current ? ` ${g('(current)')}` : ''
      console.log(`  ${key.id}${current}  ${dim(`${key.label ?? 'unlabeled'} · ${key.createdAt}`)}`)
    }
    info(`${result.keys.length} of ${result.limit} active keys`)
    return
  }

  if (subcommand === 'wallet') {
    if (target.name?.toUpperCase() !== 'ABX') {
      throw new Error(
        withdraw
          ? '`abx auth wallet withdraw` currently sends from the first-party ABX creator wallet only.'
          : '`abx auth wallet` currently provisions the first-party ABX creator wallet only.'
      )
    }
    if (withdraw) {
      requireRemoteToken(target)
      return walletWithdraw(flags, CHAIN)
    }
    // Withdraw flags on the bare command would otherwise be ignored while the wallet is shown.
    const misplaced = ['to', 'amount', 'dry-run', 'json', 'yes'].filter((flag) => flags[flag] !== undefined)
    if (misplaced.length) {
      throw new Error(
        `${misplaced.map((flag) => `--${flag}`).join(', ')} belong to \`abx auth wallet withdraw\`. Nothing was sent.`
      )
    }
    requireRemoteToken(target)
    const wallet = await provisionCreatorWallet()
    ok(`${wallet.created ? 'created' : 'reusing'} creator wallet ${wallet.address}`)
    return
  }

  if (subcommand === 'logout') {
    console.log(`\n  ${bold('ABX logout')} ${dim(`→ ${target.url}`)}`)
    const result = await oauthLogout({
      baseUrl: target.url,
      envVar: target.tokenVar,
      envPath,
      token: target.token
    })
    if (result.status === 'absent') {
      info(`no ${target.tokenVar} credential is active; already logged out locally`)
      return
    }
    ok('revoked the current API key at the provider')
    if (result.local === 'removed') ok(`removed ${target.tokenVar} from ${basename(envPath)}`)
    else if (result.local === 'external') {
      info(`${target.tokenVar} came from your shell or another environment source; unset it there (the value is now revoked).`)
    } else {
      info(
        `${basename(envPath)} contains a different ${target.tokenVar}; it is still active and was left unchanged. ` +
          `Unset the shadowing environment value, then run logout again to revoke the file credential too.`
      )
    }
    return
  }

  if (target.token && flags.force === undefined) {
    if (flags.json !== undefined) {
      console.log(JSON.stringify({status: 'completed', reused: true}))
      return
    }
    ok(`reusing the existing ${target.tokenVar} credential`)
    info(`verify it with ${g(`abx remote ${target.name?.toLowerCase() ?? spec}`)}`)
    return
  }

  const structured = flags.json !== undefined
  if (!structured) {
    console.log(`\n  ${bold('ABX device login')} ${dim(`→ ${target.url}`)}`)
    info('Email and the one-time code stay in your browser. The CLI receives the API key after approval and never prints it.')
  }
  const result = await deviceLogin({
    baseUrl: target.url,
    envVar: target.tokenVar,
    envPath,
    force: flags.force !== undefined,
    noOpen: flags['no-open'] !== undefined,
    noWait: flags['no-wait'] !== undefined,
    resume: flags.resume !== undefined,
    structured
  }, structured ? {line: () => {}, warning: (message) => process.stderr.write(`${message}\n`)} : {})
  if (structured) console.log(JSON.stringify(result))
  if (result.status === 'pending') {
    if (!structured) info(`Approval is pending. Resume with abx auth login ${positionalTarget ?? ''} --resume${flagTarget ? ` --remote ${flagTarget}` : ''}`)
    return
  }
  if (result.status !== 'completed') {
    if (!structured) info(`Device login ${result.status}; run login again to start a new approval.`)
    process.exitCode = 1
    return
  }
  if (structured) return
  ok(`authorized and saved ${target.tokenVar} in ${sharedAccount ? 'your private creator account credentials' : 'your private .env'}`)
  info(`verify it with ${g(`abx remote ${target.name?.toLowerCase() ?? spec}`)}`)
}

/** A validated withdraw request: where the ETH goes and how much, in wei. */
export interface WithdrawRequest {
  chainId: number
  to: Address
  value: bigint
}

const WITHDRAW_USAGE = 'usage: abx auth wallet withdraw --to <address> --amount <eth> [--dry-run] [--json] [--yes]'

/** Validate `--to` and `--amount` without touching the network. The wallet-is-not-`--to` check needs
 *  the account, so it happens in {@link walletWithdraw}. */
export function parseWithdrawRequest(flags: Flags, chainKey: string): WithdrawRequest {
  const chain = resolveChain(chainKey)
  if (isTempoChainId(chain.id)) {
    throw new Error(
      'Tempo rejects native-value payments (CALLVALUE is always 0), so there is no native ETH to withdraw on Tempo. Nothing was signed.'
    )
  }
  const rawTo = flags.to
  if (rawTo === undefined || rawTo === 'true') throw new Error(`--to <address> is required. ${WITHDRAW_USAGE}`)
  // strict isAddress: 40 hex characters, and a mixed-case address must carry a valid EIP-55 checksum.
  if (!isAddress(rawTo)) {
    throw new Error(`--to ${rawTo} is not a valid address (40 hex characters; a mixed-case address must have a correct checksum). Nothing was signed.`)
  }
  const to = getAddress(rawTo)
  if (to === zeroAddress) throw new Error('--to must be a nonzero address.')
  const rawAmount = flags.amount
  if (rawAmount === undefined || rawAmount === 'true') throw new Error(`--amount <eth> is required. ${WITHDRAW_USAGE}`)
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(rawAmount)) {
    throw new Error(`--amount ${rawAmount} is not a positive ETH amount; write it in ETH, for example --amount 0.05. Nothing was signed.`)
  }
  // parseEther rounds past 18 decimals; refuse rather than send a different amount than was typed.
  if ((rawAmount.split('.')[1] ?? '').length > 18) {
    throw new Error(`--amount ${rawAmount} has more than 18 decimal places (1 wei = 0.000000000000000001 ETH). Nothing was signed.`)
  }
  const value = parseEther(rawAmount)
  if (value <= 0n) throw new Error('--amount must be greater than zero. Nothing was signed.')
  return { chainId: chain.id, to, value }
}

/** The exact plain ETH transfer the creator wallet sends: no calldata, value in wei. */
export function buildWithdrawTx(request: WithdrawRequest, chainName: string): PreparedTx & { to: Address } {
  const amount = `${formatEther(request.value)} ETH`
  return {
    op: 'withdraw',
    summary: `Withdraw ${amount} from the creator wallet`,
    fields: { to: request.to, amount, network: chainName },
    chainId: request.chainId,
    to: request.to,
    value: `0x${request.value.toString(16)}` as Hex,
    data: '0x'
  }
}

/** Injected for tests; the defaults are the real creator-wallet service, RPC, and signing lane. */
export interface WithdrawDeps {
  readAccount(chainKey: string): Promise<CreatorAccount>
  publicClient(chainKey: string): PublicClient
  sign(tx: PreparedTx, opts: SignOptions): Promise<SignResult | null>
  pendingOperationId?(wallet: Address, tx: PreparedTx): string | undefined
}

const defaultWithdrawDeps: WithdrawDeps = {
  async readAccount(chainKey) {
    assertSponsorConfigured(chainKey)
    const chain = resolveChain(chainKey)
    return new CreatorApiClient({ baseUrl: await creatorApiUrl(chain.id), token: readCreatorAccountToken()! }).account()
  },
  publicClient: (chainKey) => makePublicClient({ chainKey }),
  sign: signTx,
  pendingOperationId: pendingCreatorOperationId
}

/**
 * `abx auth wallet withdraw`: send native ETH out of the creator wallet. Nothing new signs here: the
 * transfer goes through the same creator-wallet lane every other creator-wallet write uses, so the
 * payer choice, fee ceilings (and Base's L1 reserve), intent printing, and `abx auth operation`
 * recovery are the existing ones. Check the initial fee quote before requesting an agent grant.
 */
export async function walletWithdraw(flags: Flags, chainKey: string, deps: WithdrawDeps = defaultWithdrawDeps): Promise<void> {
  refuseStrayFlags(flags, AUTH_WALLET_WITHDRAW_FLAGS, 'auth wallet withdraw')
  const request = parseWithdrawRequest(flags, chainKey)
  const chain = resolveChain(chainKey)
  const dryRun = isDryRun(flags)
  if (!dryRun && envKeyRequiresYes(chainKey) && flags.yes === undefined) {
    throw new Error(
      `Refusing to withdraw on '${chainKey}' without --yes: this moves real funds. Preview it with --dry-run, then rerun with --yes. Nothing was signed.`
    )
  }
  return withJson(flags, async (emit) => {
    const account = await deps.readAccount(chainKey)
    if (!account.wallet || !account.capabilities.wallet) {
      throw new Error('This account has no creator wallet yet, so there is nothing to withdraw. Funds are unchanged; nothing was signed.')
    }
    const from = account.wallet.address
    if (from.toLowerCase() === request.to.toLowerCase()) {
      throw new Error(`--to ${request.to} is the creator wallet itself. Choose a different destination. Nothing was signed.`)
    }
    // Sponsorship never pays a transfer that carries ETH, so a withdraw always needs self-payment.
    if (!(account.capabilities.selfPayment && account.capabilities.walletChains?.includes(chain.id))) {
      throw new Error(
        `This provider must enable creator-wallet self-payment on ${chain.name} before you can withdraw.`
      )
    }
    const tx = buildWithdrawTx(request, chain.name)
    const base = {
      schemaVersion: 1,
      command: 'auth wallet withdraw',
      chain: chainKey,
      chainId: chain.id,
      from,
      to: request.to,
      value: request.value.toString(),
      amount: formatEther(request.value)
    }

    let feeCeiling: CreatorFeeCeiling | undefined
    // Recovery must work after the original transfer has already debited the wallet.
    const pendingOperationId = dryRun ? undefined : deps.pendingOperationId?.(from, tx)
    if (!pendingOperationId) {
      const client = deps.publicClient(chainKey)
      await preflightCreatorPayment(client, account, tx)
      const gas = await pinGas(client, { from, to: tx.to, data: tx.data, value: tx.value })
      const payment = await quoteCreatorPayment(client, account, tx, gas)
      if (payment.mode !== 'self-paid') throw new Error('The withdrawal must pay its own fees. Nothing was signed.')
      feeCeiling = { gasLimit: gas, maxFeePerGas: payment.maxFeePerGas, maxPriorityFeePerGas: payment.maxPriorityFeePerGas }
      if (dryRun) {
        console.log(`\n  ${bold(tx.summary)} ${dim('(dry run)')}`)
        info(`from       ${from}`)
        info(`to         ${request.to}`)
        info(`network    ${chain.name}`)
        info('payer      creator wallet (self-paid)')
        console.log(describeCreatorPayment(payment))
        info('dry run: nothing was signed or sent.')
        return {
          ...base,
          dryRun: true,
          sent: false,
          gas: gas.toString(),
          payment: {
            mode: payment.mode,
            requiredBalance: payment.requiredBalance.toString(),
            maxFeePerGas: payment.maxFeePerGas,
            maxPriorityFeePerGas: payment.maxPriorityFeePerGas
          }
        }
      }
    }

    let result: SignResult | null
    try {
      result = await deps.sign(tx, {
        lane: 'sponsor', chainKey, expectedSigner: from, yes: flags.yes !== undefined,
        creatorSend: {
          recover: pendingOperationId ? {operationId: pendingOperationId} : true,
          ...(feeCeiling ? {feeCeiling} : {})
        }
      })
    } catch (cause) {
      if (cause instanceof CreatorOperationRecoveryError) {
        emit({...base, dryRun: false, sent: null, recovery: cause.recovery})
      }
      throw cause
    }
    if (!result) throw new Error('The creator-wallet lane returned no transaction.')
    ok(`withdrew ${formatEther(request.value)} ETH to ${request.to}`)
    return { ...base, dryRun: false, sent: true, txHash: result.txHash, blockNumber: result.blockNumber.toString() }
  })
}

export const AUTH_HELP = `
  ${bold('abx auth login')} [<remote-name>] ${dim('— authorize this CLI with OAuth 2.0 Device Authorization Grant')}
    ${g('abx auth login')}             first-party ABX Services (default)
    ${g('abx auth login <name>')}      another named remote configured by ABX_REMOTE_<NAME>_URL
    ${g('--remote <name>')}            equivalent target spelling for agent workflows
    ${g('--no-open')}                  print the browser URL and code without trying to open it
    ${g('--no-wait --json')}           return approval details; keep the pending grant in the private .env
    ${g('--resume [--no-wait] --json')} resume waiting, or poll once when the provider interval allows
    ${g('--force')}                    recovery only: replace the local value without revoking the displaced key
    ${dim(`The browser owns email + OTP approval. The waiting CLI saves ${ABX_SERVICES_API_KEY_VAR} in private creator account credentials`)}
    ${dim('(or the named remote\'s token variable), and never prints it. .env must be Git-ignored and must not be tracked.')}
    ${dim('The stored key remains valid until revoked; reuse it across normal tasks and agent sessions.')}

  ${bold('abx auth logout')} [<remote-name>] ${dim('— revoke the current API key, then remove the matching saved key')}
    ${g('abx auth logout')}            first-party ABX Services (default)
    ${g('abx auth logout <name>')}     another named remote with OAuth revocation discovery
    ${g('--remote <name>')}            equivalent target spelling for agent workflows
    ${dim('Use for teardown, compromise, rotation, or cleanup—not after each task. Remote revocation happens before local removal.')}
    ${dim('Revoke creator-wallet grants separately in the browser. Find the URL with abx auth access.')}

  ${bold('abx auth keys')} [<remote-name>] ${dim('— list active key metadata for this account')}
    ${g('abx auth keys')}              show key ids, labels, creation times, and the current key

  ${bold('abx auth revoke-key')} <key-id> [<remote-name>] ${dim('— revoke another active key')}
    ${g('abx auth revoke-key <id>')}   free an unused key slot; use ${g('abx auth logout')} for the current key

  ${bold('abx auth wallet')} ${dim('— provision or show the stable creator wallet for this ABX Services account')}
    ${g('abx auth wallet')}            safe setup for sponsored dry runs; reuses the same wallet every time

  ${bold('abx auth wallet withdraw')} --to <address> --amount <eth> ${dim('— send native ETH out of the creator wallet')}
    ${g('--to <address>')}             destination; must not be the creator wallet itself
    ${g('--amount <eth>')}             amount in ETH, for example 0.05 (fees are paid on top, from the same wallet)
    ${g('--dry-run')}                  quote the payer, funds required, and fee cap; signs nothing
    ${g('--yes')}                      required on production networks (real funds)
    ${g('--json')}                     print one JSON result on stdout
    ${dim('The network is ABX_CHAIN. Requires the provider to support creator-wallet self-payment on that network.')}
    ${dim('The command checks payment support before requesting a wallet grant. Tempo uses ERC-20 payment.')}

  ${bold('abx auth access')} ${dim('— show where to manage or revoke creator-wallet agent access in the browser')}
    ${g('abx auth access')}            print the Manage agent access URL

  ${bold('abx auth operation')} <operation-id> [--json] ${dim('— check durable status and the next recovery action')}
    ${g('abx auth operation op_…')}    read-only; never submits or retries the transaction`
