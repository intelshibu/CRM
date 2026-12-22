import { BLUEPRINT_LIMITS, clampString } from './validation.ts';
import type {
  EarnestMoney,
  FirmDocument,
  GstPayment,
  InventoryItem,
  Invoice,
  LabourPayment,
  Loan,
  LoanExpense,
  ProjectBill,
  ProjectExpense,
  PurchaseOrder,
  SecurityDeposit,
  Vendor,
  VendorTransaction,
  WorkOrder,
} from '../types/domain.ts';

export interface ScopableOperationsData {
  workOrders: WorkOrder[];
  purchaseOrders: PurchaseOrder[];
  earnestMoney: EarnestMoney[];
  securityDeposits: SecurityDeposit[];
  inventoryItems: InventoryItem[];
  labourPayments: LabourPayment[];
  vendors: Vendor[];
  vendorTransactions: VendorTransaction[];
  gstPayments: GstPayment[];
  projectExpenses: ProjectExpense[];
  loans: Loan[];
  loanExpenses: LoanExpense[];
  firmDocuments: FirmDocument[];
  invoices: Invoice[];
  projectBills: ProjectBill[];
}

function normalizeNameList(raw: unknown, maxItems: number, maxLength: number): string[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        list = parsed;
      }
    } catch {
      return [];
    }
  } else {
    return [];
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const cleaned = clampString(item.trim(), maxLength);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeAllowedClients(raw: unknown): string[] {
  return normalizeNameList(
    raw,
    BLUEPRINT_LIMITS.WorkspaceMember.maxAllowedClients,
    BLUEPRINT_LIMITS.WorkspaceMember.clientNameMaxLength,
  );
}

export function normalizeAllowedBorrowers(raw: unknown): string[] {
  return normalizeNameList(
    raw,
    BLUEPRINT_LIMITS.WorkspaceMember.maxAllowedBorrowers,
    BLUEPRINT_LIMITS.WorkspaceMember.borrowerNameMaxLength,
  );
}

export function isClientRestrictedOperator(
  role: string | undefined,
  allowedClients: string[] | undefined,
  allowedBorrowers?: string[] | undefined,
): boolean {
  if (role !== 'Operator') return false;
  const hasClients = Array.isArray(allowedClients) && allowedClients.length > 0;
  const hasBorrowers = Array.isArray(allowedBorrowers) && allowedBorrowers.length > 0;
  return hasClients || hasBorrowers;
}

export function filterOperationsByAllowedClients<T extends ScopableOperationsData>(
  data: T,
  allowedClients: string[],
  allowedBorrowers: string[] = [],
): T {
  const normClients = normalizeAllowedClients(allowedClients);
  const normBorrowers = normalizeAllowedBorrowers(allowedBorrowers);
  if (normClients.length === 0 && normBorrowers.length === 0) {
    return data;
  }

  const hasClientScope = normClients.length > 0;
  const hasBorrowerScope = normBorrowers.length > 0;

  let workOrders = data.workOrders;
  let purchaseOrders = data.purchaseOrders;
  let earnestMoney = data.earnestMoney;
  let securityDeposits = data.securityDeposits;
  let inventoryItems = data.inventoryItems;
  let labourPayments = data.labourPayments;
  let vendorTransactions = data.vendorTransactions;
  let vendors = data.vendors;
  let gstPayments = data.gstPayments;
  let projectExpenses = data.projectExpenses;
  let invoices = data.invoices;
  let projectBills = data.projectBills;

  const allowedClientSet = new Set(normClients.map((c) => c.toLowerCase()));
  const allowedWoIds = new Set<string>();
  const allowedWoNos = new Set<string>();
  const allowedPoNos = new Set<string>();

  const matchesWorkOrder = (workOrderId?: string, workOrderNo?: string): boolean => {
    if (workOrderId && allowedWoIds.has(workOrderId)) return true;
    const no = String(workOrderNo ?? '').trim().toLowerCase();
    if (no && allowedWoNos.has(no)) return true;
    return false;
  };

  if (hasClientScope) {
    workOrders = data.workOrders.filter((wo) =>
      allowedClientSet.has(String(wo.clientName ?? '').trim().toLowerCase()),
    );

    for (const wo of workOrders) {
      if (wo.id) allowedWoIds.add(wo.id);
      const woNo = String(wo.workOrderNo ?? '').trim().toLowerCase();
      if (woNo) allowedWoNos.add(woNo);
      const poNo = String(wo.poNumber ?? '').trim().toLowerCase();
      if (poNo) allowedPoNos.add(poNo);
    }

    purchaseOrders = data.purchaseOrders.filter((po) =>
      matchesWorkOrder(po.workOrderId, po.workOrderNo),
    );
    const allowedPoIds = new Set<string>();
    for (const po of purchaseOrders) {
      if (po.id) allowedPoIds.add(po.id);
      const poNo = String(po.poNumber ?? '').trim().toLowerCase();
      if (poNo) allowedPoNos.add(poNo);
    }

    earnestMoney = data.earnestMoney.filter((emd) =>
      matchesWorkOrder(emd.workOrderId, emd.workOrderNo),
    );

    securityDeposits = data.securityDeposits.filter((sd) => {
      if (matchesWorkOrder(sd.workOrderId, sd.workOrderNo)) return true;
      if (sd.poId && allowedPoIds.has(sd.poId)) return true;
      const poNo = String(sd.poNumber ?? '').trim().toLowerCase();
      if (poNo && allowedPoNos.has(poNo)) return true;
      return false;
    });

    inventoryItems = data.inventoryItems.filter((item) => {
      const no = String(item.workOrderNo ?? '').trim().toLowerCase();
      return Boolean(no && allowedWoNos.has(no));
    });

    labourPayments = data.labourPayments.filter((lp) =>
      matchesWorkOrder(lp.workOrderId, lp.workOrderNo),
    );

    vendorTransactions = data.vendorTransactions.filter((tx) => {
      const no = String(tx.workOrderNo ?? '').trim().toLowerCase();
      return Boolean(no && allowedWoNos.has(no));
    });
    const allowedVendorIds = new Set(
      vendorTransactions.map((tx) => tx.vendorId).filter(Boolean),
    );
    vendors = data.vendors.filter((v) => allowedVendorIds.has(v.id));

    gstPayments = data.gstPayments.filter((gp) =>
      matchesWorkOrder(gp.workOrderId, gp.workOrderNo),
    );

    projectExpenses = data.projectExpenses.filter((pe) =>
      matchesWorkOrder(pe.workOrderId, pe.workOrderNo),
    );

    invoices = data.invoices.filter((inv) => {
      if (matchesWorkOrder(inv.workOrderId, inv.workOrderNo)) return true;
      const poNo = String(inv.poNo ?? '').trim().toLowerCase();
      return Boolean(poNo && allowedPoNos.has(poNo));
    });
    const allowedInvoiceNos = new Set<string>();
    for (const inv of invoices) {
      const invNo = String(inv.invoiceNo ?? '').trim().toLowerCase();
      if (invNo) allowedInvoiceNos.add(invNo);
    }

    projectBills = data.projectBills.filter((bill) => {
      if (matchesWorkOrder(bill.workOrderId, bill.workOrderNo)) return true;
      const poNo = String(bill.poNo ?? '').trim().toLowerCase();
      if (poNo && allowedPoNos.has(poNo)) return true;
      const billNo = String(bill.billNo ?? '').trim().toLowerCase();
      if (billNo && allowedInvoiceNos.has(billNo)) return true;
      return false;
    });
  }

  let loans = data.loans;
  let loanExpenses = data.loanExpenses;

  if (hasBorrowerScope) {
    const allowedBorrowerSet = new Set(normBorrowers.map((b) => b.toLowerCase()));
    loans = data.loans.filter((loan) =>
      allowedBorrowerSet.has(String(loan.borrowerName ?? '').trim().toLowerCase()),
    );
    const allowedLoanIds = new Set(loans.map((loan) => loan.id).filter(Boolean));
    loanExpenses = data.loanExpenses.filter((le) => {
      const borrower = String(le.borrowerName ?? '').trim().toLowerCase();
      if (borrower && allowedBorrowerSet.has(borrower)) return true;
      if (le.loanId && allowedLoanIds.has(le.loanId)) return true;
      return false;
    });
  } else if (hasClientScope) {
    loanExpenses = data.loanExpenses.filter((le) => {
      if (matchesWorkOrder(le.workOrderId, le.workOrderNo)) return true;
      const client = String(le.clientName ?? '').trim().toLowerCase();
      return Boolean(client && allowedClientSet.has(client));
    });
    const allowedLoanIds = new Set(
      loanExpenses.map((le) => le.loanId).filter(Boolean),
    );
    loans = data.loans.filter((loan) => allowedLoanIds.has(loan.id));
  }

  // Official firm documents are company-wide, hidden for scoped operators
  const firmDocuments: FirmDocument[] = [];

  return {
    ...data,
    workOrders,
    purchaseOrders,
    earnestMoney,
    securityDeposits,
    inventoryItems,
    labourPayments,
    vendors,
    vendorTransactions,
    gstPayments,
    projectExpenses,
    loans,
    loanExpenses,
    firmDocuments,
    invoices,
    projectBills,
  };
}
