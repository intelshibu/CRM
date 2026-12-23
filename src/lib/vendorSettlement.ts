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
    const txs = vendorTransactions.filter(
      (t) =>
        t.vendorId === vendor.id &&
        (!excludeProjectExpenseId || t.projectExpenseId !== excludeProjectExpenseId),
    );
    const purchases = txs
      .filter((t) => t.txType === 'Purchase')
      .sort((a, b) => a.txDate.localeCompare(b.txDate) || a.id.localeCompare(b.id));
    const payments = txs.filter((t) => t.txType === 'Payment');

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

    // Separate payments directly linked to a Purchase via the same projectExpenseId
    // from general FIFO payments (opening balance + unlinked/manual purchases).
    const linkedPurchasePeIds = new Set(
      purchases.map((p) => p.projectExpenseId).filter((id): id is string => Boolean(id)),
    );
    const linkedPayPoolByPe = new Map<string, number>();
    let generalPool = 0;
    for (const pay of payments) {
      if (pay.projectExpenseId && linkedPurchasePeIds.has(pay.projectExpenseId)) {
        linkedPayPoolByPe.set(
          pay.projectExpenseId,
          round2((linkedPayPoolByPe.get(pay.projectExpenseId) ?? 0) + pay.amount),
        );
      } else {
        generalPool = round2(generalPool + pay.amount);
      }
    }

    // First apply directly linked ProjectExpense payments to their matching Purchases.
    const linkedAppliedByPurchaseId = new Map<string, number>();
    for (const p of purchases) {
      if (!p.projectExpenseId) continue;
      const avail = linkedPayPoolByPe.get(p.projectExpenseId) ?? 0;
      if (avail <= 0.005) continue;
      const applied = round2(Math.min(p.amount, avail));
      linkedAppliedByPurchaseId.set(p.id, applied);
      linkedPayPoolByPe.set(p.projectExpenseId, round2(avail - applied));
    }
    // Any excess from linked payments flows back into the general FIFO pool.
    for (const leftover of linkedPayPoolByPe.values()) {
      if (leftover > 0.005) {
        generalPool = round2(generalPool + leftover);
      }
    }

    let fifoPool = Math.max(0, round2(generalPool - openingBalance));
    const unpaidPurchases: {
      tx: VendorTransaction;
      status: 'Paid' | 'Part Paid' | 'Unpaid';
      dueAmount: number;
    }[] = [];

    for (const p of purchases) {
      const linkedApplied = linkedAppliedByPurchaseId.get(p.id) ?? 0;
      const remainingAfterLinked = round2(Math.max(0, p.amount - linkedApplied));
      let fromFifo = 0;
      if (remainingAfterLinked > 0.005 && fifoPool > 0.005) {
        fromFifo = round2(Math.min(remainingAfterLinked, fifoPool));
        fifoPool = round2(fifoPool - fromFifo);
      }
      const paidAmount = round2(linkedApplied + fromFifo);
      const dueAmount = round2(Math.max(0, p.amount - paidAmount));

      let pStatus: 'Paid' | 'Part Paid' | 'Unpaid';
      if (dueAmount <= 0.005) {
        pStatus = 'Paid';
      } else if (paidAmount > 0.005) {
        pStatus = 'Part Paid';
      } else {
        pStatus = 'Unpaid';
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
