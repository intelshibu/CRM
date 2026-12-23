import type { BankAccount } from '../types/domain';
import { round2 } from './validation';

export type BankAccountInput = Omit<BankAccount, 'id' | 'ownerId'>;

export interface BankBalanceDelta {
  bankAccountId: string;
  delta: number;
}

export function buildBankAccountLabel(account: Pick<BankAccount, 'bankName' | 'accountNumber'>): string {
  const acctTail = String(account.accountNumber || '').trim().slice(-4);
  return `${account.bankName}${acctTail ? ` (••${acctTail})` : ''}`;
}

export function toBankAccountInput(
  account: BankAccount,
  nextOpeningBalance: number,
): BankAccountInput {
  return {
    bankName: account.bankName,
    accountHolderName: account.accountHolderName,
    accountNumber: account.accountNumber,
    ifscCode: account.ifscCode,
    branchName: account.branchName,
    accountType: account.accountType,
    openingBalance: round2(nextOpeningBalance),
    upiId: account.upiId,
    status: account.status,
    remarks: account.remarks,
  };
}

export async function applyBankBalanceAdjustments(
  bankAccounts: BankAccount[],
  adjustments: BankBalanceDelta[],
  updateBankAccountFn: (id: string, input: BankAccountInput) => Promise<void>,
  options?: { allowFloorZero?: boolean },
): Promise<void> {
  const netByBankId = new Map<string, number>();
  for (const adj of adjustments) {
    const id = String(adj.bankAccountId ?? '').trim();
    if (!id || !Number.isFinite(adj.delta) || Math.abs(adj.delta) < 0.005) continue;
    netByBankId.set(id, round2((netByBankId.get(id) ?? 0) + adj.delta));
  }

  const updates: { account: BankAccount; nextBalance: number }[] = [];
  for (const [bankId, delta] of netByBankId.entries()) {
    if (Math.abs(delta) < 0.005) continue;
    const account = bankAccounts.find((b) => b.id === bankId);
    if (!account) {
      if (delta < 0 && !options?.allowFloorZero) {
        throw new Error('Selected bank account was not found. Please select an active bank account.');
      }
      continue;
    }
    const currentBalance = Number(account.openingBalance) || 0;
    const nextBalance = round2(currentBalance + delta);
    if (nextBalance < -0.005 && !options?.allowFloorZero) {
      throw new Error(
        `Insufficient balance in ${buildBankAccountLabel(account)}. Available: ${currentBalance.toFixed(2)}, Required deduction: ${Math.abs(delta).toFixed(2)}.`,
      );
    }
    updates.push({ account, nextBalance: Math.max(0, nextBalance) });
  }

  for (const item of updates) {
    await updateBankAccountFn(item.account.id, toBankAccountInput(item.account, item.nextBalance));
  }
}
