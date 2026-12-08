import type {CreatorAccount} from '@artblocks/abx-sdk';
import type {DeployPlan} from './deploy-plan.js';
import {info} from './output.js';

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 6,
});
const budgetWindowMs = 24 * 60 * 60 * 1_000;

/** Undefined means sponsorship is ineligible. Null means the eligible account has no current reading. */
export function deploySponsorship(chainId: number, account: CreatorAccount): DeployPlan['sponsorshipBudget'] | undefined {
  if (!account.capabilities.sponsorship || !account.capabilities.sponsoredChains.includes(chainId)) return undefined;
  const snapshot = account.sponsorshipBudget;
  if (!snapshot) return null;
  const age = Date.now() - Date.parse(snapshot.checkedAt);
  if (age < -60_000 || age >= budgetWindowMs) return null;
  const balance = snapshot.balances.find((row) => row.chainIds.includes(chainId));
  return balance ? {checkedAt: snapshot.checkedAt, remainingMicros: balance.remainingMicros} : null;
}

export function deployPaymentSummary(chainId: number, account: CreatorAccount, requireSponsorship?: boolean): string {
  if (requireSponsorship) return 'Who pays: sponsorship required for every transaction.';
  const {capabilities} = account;
  const canSelfPay = capabilities.selfPayment && !!capabilities.walletChains?.includes(chainId);
  const canSponsor = capabilities.sponsorship && capabilities.sponsoredChains.includes(chainId);
  if (canSelfPay && canSponsor) {
    return 'Who pays: your creator wallet may pay fees. Eligible zero-value transactions can use sponsorship. ' +
      'The payer is chosen at submission from the fee quote.';
  }
  if (canSelfPay) {
    return 'Who pays: your creator wallet pays fees on this network. ' +
      'The CLI checks funds at submission.';
  }
  if (canSponsor) return 'Who pays: eligible zero-value transactions use sponsorship on this network.';
  return 'Who pays: neither self-payment nor sponsorship is enabled for this account on this network.';
}

export function printDeploySponsorship(budget: ReturnType<typeof deploySponsorship>): void {
  if (budget === undefined) return;
  const amount = budget
    ? `${usd.format(budget.remainingMicros / 1_000_000)} USD (checked at ${budget.checkedAt})`
    : 'unknown';
  info(`Remaining sponsorship budget: ${amount} · rechecked on submit if sponsorship is used.`);
}
