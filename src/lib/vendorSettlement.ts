import { round2 } from './validation';
import type { Vendor, VendorTransaction } from '../types/domain';

export type VendorSettlementStatus = 'Paid' | 'Part Paid' | 'Unpaid' | 'No Dues';

export interface PurchaseSettlementInfo {
  status: 'Paid' | 'Part Paid' | 'Unpaid';
  paidAmount: number;
  dueAmount: number;
}

export interface VendorSettlementSummary {
  vendorId: string;
  vendorName: string;
  openingBalance: number;
  totalPurchased: number;
  totalPaid: number;
  remainingBalance: number;
  status: VendorSettlementStatus;
  unpaidPurchases: {
    tx: VendorTransaction;
    status: 'Paid' | 'Part Paid' | 'Unpaid';
    dueAmount: number;
  }[];
}

export interface VendorSettlementMap {
  byVendorId: Map<string, VendorSettlementSummary>;
  byPurchaseTxId: Map<string, PurchaseSettlementInfo>;
}

/**
 * Computes each vendor's remaining payable balance and allocates total payments
 * FIFO (opening balance first, then chronological purchase entries) so every
 * Purchase entry and vendor summary reflects Paid / Part Paid / Unpaid status.
 *
 * When editing a ProjectExpense, pass `excludeProjectExpenseId` to calculate
 * the vendor's balance excluding payments previously synced from that expense.
 */
export function computeVendorSettlement(
  vendors: Vendor[],
  vendorTransactions: VendorTransaction[],
  excludeProjectExpenseId?: string,
): VendorSettlementMap {
  const byVendorId = new Map<string, VendorSettlementSummary>();
  const byPurchaseTxId = new Map<string, PurchaseSettlementInfo>();

  for (const vendor of vendors) {
    const txs = vendorTransactions.filter((t) => t.vendorId === vendor.id);
    const purchases = txs
      .filter((t) => t.txType === 'Purchase')
      .sort((a, b) => a.txDate.localeCompare(b.txDate) || a.id.localeCompare(b.id));
    const payments = txs.filter(
      (t) =>
        t.txType === 'Payment' &&
        (!excludeProjectExpenseId || t.projectExpenseId !== excludeProjectExpenseId),
    );

    const openingBalance = round2(Math.max(0, vendor.openingBalance));
    const totalPurchased = round2(purchases.reduce((s, t) => s + t.amount, 0));
    const totalPaid = round2(payments.reduce((s, t) => s + t.amount, 0));
    const totalObligation = round2(openingBalance + totalPurchased);
    const remainingBalance = round2(totalObligation - totalPaid);

    let status: VendorSettlementStatus;
    if (totalObligation <= 0.005) {
      status = 'No Dues';
    } else if (remainingBalance <= 0.005) {
      status = 'Paid';
    } else if (totalPaid > 0.005) {
      status = 'Part Paid';
    } else {
      status = 'Unpaid';
    }

    let pool = Math.max(0, round2(totalPaid - openingBalance));
    const unpaidPurchases: {
      tx: VendorTransaction;
      status: 'Paid' | 'Part Paid' | 'Unpaid';
      dueAmount: number;
    }[] = [];

    for (const p of purchases) {
      let pStatus: 'Paid' | 'Part Paid' | 'Unpaid';
      let paidAmount: number;
      let dueAmount: number;

      if (pool >= p.amount - 0.005) {
        pStatus = 'Paid';
        paidAmount = round2(p.amount);
        dueAmount = 0;
        pool = Math.max(0, round2(pool - p.amount));
      } else if (pool > 0.005) {
        pStatus = 'Part Paid';
        paidAmount = round2(pool);
        dueAmount = round2(p.amount - pool);
        pool = 0;
      } else {
        pStatus = 'Unpaid';
        paidAmount = 0;
        dueAmount = round2(p.amount);
      }

      byPurchaseTxId.set(p.id, { status: pStatus, paidAmount, dueAmount });
      if (dueAmount > 0.005) {
        unpaidPurchases.push({ tx: p, status: pStatus, dueAmount });
      }
    }

    byVendorId.set(vendor.id, {
      vendorId: vendor.id,
      vendorName: vendor.vendorName,
      openingBalance,
      totalPurchased,
      totalPaid,
      remainingBalance,
      status,
      unpaidPurchases,
    });
  }

  return { byVendorId, byPurchaseTxId };
}
