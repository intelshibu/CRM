import { BLUEPRINT_LIMITS, clampString } from './validation.ts';
import type {
  BankAccount,
  EarnestMoney,
  FirmDocument,
  GstPayment,
  InventoryItem,
  Invoice,
  LabourPayment,
  Loan,
  LoanExpense,
  PettyCashEntry,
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
  pettyCashEntries: PettyCashEntry[];
  loans: Loan[];
  loanExpenses: LoanExpense[];
  bankAccounts: BankAccount[];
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

  const normalizeKey = (raw: unknown): string =>
    String(raw ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();

  const normalizeWoBaseKey = (raw: unknown): string => {
    const full = normalizeKey(raw);
    if (!full) return '';
    return full.split(/\s+dated\b/i)[0].trim();
  };

  const allowedClientSet = new Set(normClients.map((c) => normalizeKey(c)));
  const allowedWoIds = new Set<string>();
  const allowedWoNos = new Set<string>();
  const allowedWoBaseNos = new Set<string>();
  const allowedPoNos = new Set<string>();

  const addWoNo = (raw: unknown) => {
    const full = normalizeKey(raw);
    const base = normalizeWoBaseKey(raw);
    if (full) allowedWoNos.add(full);
    if (base) allowedWoBaseNos.add(base);
  };

  const matchesWorkOrder = (workOrderId?: string, workOrderNo?: string): boolean => {
    if (workOrderId && allowedWoIds.has(workOrderId)) return true;
    const full = normalizeKey(workOrderNo);
    if (full && allowedWoNos.has(full)) return true;
    const base = normalizeWoBaseKey(workOrderNo);
    if (base && (allowedWoNos.has(base) || allowedWoBaseNos.has(base))) return true;
    return false;
  };

  const matchesPoNo = (poNumber?: string): boolean => {
    const po = normalizeKey(poNumber);
    return Boolean(po && allowedPoNos.has(po));
  };

  if (hasClientScope) {
    workOrders = data.workOrders.filter((wo) =>
      allowedClientSet.has(normalizeKey(wo.clientName)),
    );

    for (const wo of workOrders) {
      if (wo.id) allowedWoIds.add(wo.id);
      addWoNo(wo.workOrderNo);
      const poNo = normalizeKey(wo.poNumber);
      if (poNo) allowedPoNos.add(poNo);
    }

    purchaseOrders = data.purchaseOrders.filter((po) =>
      matchesWorkOrder(po.workOrderId, po.workOrderNo),
    );
    const allowedPoIds = new Set<string>();
    for (const po of purchaseOrders) {
      if (po.id) allowedPoIds.add(po.id);
      const poNo = normalizeKey(po.poNumber);
      if (poNo) allowedPoNos.add(poNo);
    }

    invoices = data.invoices.filter((inv) => {
      if (matchesWorkOrder(inv.workOrderId, inv.workOrderNo)) return true;
      if (matchesPoNo(inv.poNo)) return true;
      const billedTo = normalizeKey(inv.billedToName);
      if (billedTo && allowedClientSet.has(billedTo)) return true;
      return false;
    });
    const allowedInvoiceNos = new Set<string>();
    for (const inv of invoices) {
      const invNo = normalizeKey(inv.invoiceNo);
      if (invNo) allowedInvoiceNos.add(invNo);
      const poNo = normalizeKey(inv.poNo);
      if (poNo) allowedPoNos.add(poNo);
    }

    earnestMoney = data.earnestMoney.filter((emd) =>
      matchesWorkOrder(emd.workOrderId, emd.workOrderNo),
    );

    securityDeposits = data.securityDeposits.filter((sd) => {
      if (matchesWorkOrder(sd.workOrderId, sd.workOrderNo)) return true;
      if (sd.poId && allowedPoIds.has(sd.poId)) return true;
      if (matchesPoNo(sd.poNumber)) return true;
      return false;
    });

    inventoryItems = data.inventoryItems.filter((item) =>
      matchesWorkOrder(undefined, item.workOrderNo),
    );

    labourPayments = data.labourPayments.filter((lp) =>
      matchesWorkOrder(lp.workOrderId, lp.workOrderNo),
    );

    vendorTransactions = data.vendorTransactions.filter((tx) =>
      matchesWorkOrder(undefined, tx.workOrderNo),
    );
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

    projectBills = data.projectBills.filter((bill) => {
      if (matchesWorkOrder(bill.workOrderId, bill.workOrderNo)) return true;
      if (matchesPoNo(bill.poNo)) return true;
      const billNo = normalizeKey(bill.billNo);
      if (billNo && allowedInvoiceNos.has(billNo)) return true;
      return false;
    });
  }

  let loans = data.loans;
  let loanExpenses = data.loanExpenses;

  if (hasBorrowerScope) {
    const allowedBorrowerSet = new Set(normBorrowers.map((b) => normalizeKey(b)));
    loans = data.loans.filter((loan) =>
      allowedBorrowerSet.has(normalizeKey(loan.borrowerName)),
    );
    const allowedLoanIds = new Set(loans.map((loan) => loan.id).filter(Boolean));
    loanExpenses = data.loanExpenses.filter((le) => {
      const borrower = normalizeKey(le.borrowerName);
      if (borrower && allowedBorrowerSet.has(borrower)) return true;
      if (le.loanId && allowedLoanIds.has(le.loanId)) return true;
      return false;
    });
  } else if (hasClientScope) {
    loanExpenses = data.loanExpenses.filter((le) => {
      if (matchesWorkOrder(le.workOrderId, le.workOrderNo)) return true;
      const client = normalizeKey(le.clientName);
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
