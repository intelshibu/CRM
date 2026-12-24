import { BLUEPRINT_LIMITS, clampString, round2 } from './validation.ts';
import type {
  BankAccount,
  BankTransaction,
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
  bankTransactions?: BankTransaction[];
  firmDocuments: FirmDocument[];
  invoices: Invoice[];
  projectBills: ProjectBill[];
}

export interface OperatorIdentity {
  uid?: string;
  fullName?: string;
}

export function normalizeBankTxOperatorIds(raw: unknown): string[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) list = parsed;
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
    const cleaned = clampString(item.trim(), BLUEPRINT_LIMITS.id.maxLength);
    if (!cleaned || !BLUEPRINT_LIMITS.id.pattern.test(cleaned)) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= BLUEPRINT_LIMITS.BankTransaction.maxOperators) break;
  }
  return out;
}

export function normalizeBankTxOperatorNames(raw: unknown): string[] {
  return normalizeNameList(
    raw,
    BLUEPRINT_LIMITS.BankTransaction.maxOperators,
    BLUEPRINT_LIMITS.BankTransaction.operatorNameMaxLength,
  );
}

export function matchesOperatorBankTransaction(
  tx: Pick<BankTransaction, 'operatorIds' | 'operatorNames'>,
  operator?: OperatorIdentity | null,
): boolean {
  if (!operator) return false;
  const uid = String(operator.uid ?? '').trim();
  const ids = Array.isArray(tx.operatorIds)
    ? tx.operatorIds.map((v) => String(v ?? '').trim()).filter(Boolean)
    : [];
  if (uid && ids.includes(uid)) {
    return true;
  }
  const fullNameNorm = String(operator.fullName ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (!fullNameNorm) return false;
  const names = Array.isArray(tx.operatorNames) ? tx.operatorNames : [];
  return names.some(
    (name) =>
      String(name ?? '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase() === fullNameNorm,
  );
}

export interface OperatorScopedBankSummary {
  balanceByBankId: Map<string, number>;
  remainingByBorrower: { borrowerName: string; remaining: number }[];
  totalRemainingByBorrower: number;
  totalClientExpenses: number;
  nonLoanClientExpenses: number;
  manualBankNetDelta: number;
  totalBankScopedBalance: number;
}

export function computeOperatorScopedBankSummary(data: {
  bankAccounts: BankAccount[];
  bankTransactions?: BankTransaction[];
  loans: Loan[];
  loanExpenses: LoanExpense[];
  projectExpenses: ProjectExpense[];
  labourPayments: LabourPayment[];
  vendorTransactions: VendorTransaction[];
  gstPayments: GstPayment[];
  pettyCashEntries: PettyCashEntry[];
}): OperatorScopedBankSummary {
  const balanceByBankId = new Map<string, number>();
  const addDelta = (bankId: string | undefined, delta: number) => {
    const id = String(bankId ?? '').trim();
    if (!id || !Number.isFinite(delta) || delta === 0) return;
    balanceByBankId.set(id, round2((balanceByBankId.get(id) ?? 0) + delta));
  };

  const spentByLoanId = new Map<string, number>();
  const loanExpenseProjectIds = new Set<string>();
  let loanExpenseTotal = 0;

  for (const le of data.loanExpenses) {
    const amt = round2(Number(le.amount) || 0);
    loanExpenseTotal = round2(loanExpenseTotal + amt);
    if (le.loanId) {
      spentByLoanId.set(le.loanId, round2((spentByLoanId.get(le.loanId) ?? 0) + amt));
    }
    if (le.projectExpenseId) {
      loanExpenseProjectIds.add(le.projectExpenseId);
    }
    if (le.bankAccountId && le.status !== 'Unpaid' && amt > 0) {
      addDelta(le.bankAccountId, -amt);
    }
  }

  const borrowerMap = new Map<string, { borrowerName: string; remaining: number }>();
  for (const loan of data.loans) {
    const loanAmt = round2(Number(loan.loanAmount) || 0);
    if (loan.bankAccountId && loanAmt > 0) {
      addDelta(loan.bankAccountId, loanAmt);
    }
    const spent = spentByLoanId.get(loan.id) ?? 0;
    const rem = round2(loanAmt - spent);
    const key = loan.borrowerName.trim().toLowerCase() || loan.id;
    const existing = borrowerMap.get(key);
    if (existing) {
      existing.remaining = round2(existing.remaining + rem);
    } else {
      borrowerMap.set(key, {
        borrowerName: loan.borrowerName.trim() || 'Unnamed Borrower',
        remaining: rem,
      });
    }
  }
  const remainingByBorrower = Array.from(borrowerMap.values());
  const totalRemainingByBorrower = round2(
    remainingByBorrower.reduce((sum, item) => sum + item.remaining, 0),
  );

  let nonLoanProjectExpenseTotal = 0;
  const paidProjectExpenseOnBank = new Set<string>();
  const nonLoanProjectExpenseIds = new Set<string>();
  for (const pe of data.projectExpenses) {
    if (pe.loanId || loanExpenseProjectIds.has(pe.id)) {
      continue;
    }
    const amt = round2(Number(pe.amount) || 0);
    nonLoanProjectExpenseTotal = round2(nonLoanProjectExpenseTotal + amt);
    nonLoanProjectExpenseIds.add(pe.id);
    if (pe.status === 'Paid' && pe.bankAccountId && amt > 0) {
      paidProjectExpenseOnBank.add(`${pe.id}::${pe.bankAccountId}`);
      addDelta(pe.bankAccountId, -amt);
    }
  }

  let labourTotal = 0;
  for (const lp of data.labourPayments) {
    labourTotal = round2(labourTotal + (Number(lp.netPaid) || 0));
    const initAmt = round2(Number(lp.initialPaid) || 0);
    if (lp.bankAccountId && initAmt > 0) {
      addDelta(lp.bankAccountId, -initAmt);
    }
    if (Array.isArray(lp.balancePayments)) {
      for (const bp of lp.balancePayments) {
        const bpAmt = round2(Number(bp.amount) || 0);
        if (bp.bankAccountId && bpAmt > 0) {
          addDelta(bp.bankAccountId, -bpAmt);
        }
      }
    }
  }

  let vendorPaymentTotal = 0;
  for (const vtx of data.vendorTransactions) {
    if (vtx.txType !== 'Payment') continue;
    const amt = round2(Number(vtx.amount) || 0);
    if (!vtx.projectExpenseId || !nonLoanProjectExpenseIds.has(vtx.projectExpenseId)) {
      vendorPaymentTotal = round2(vendorPaymentTotal + amt);
    }
    if (
      vtx.bankAccountId &&
      amt > 0 &&
      !(vtx.projectExpenseId && paidProjectExpenseOnBank.has(`${vtx.projectExpenseId}::${vtx.bankAccountId}`))
    ) {
      addDelta(vtx.bankAccountId, -amt);
    }
  }

  let gstTotal = 0;
  for (const gp of data.gstPayments) {
    const amt = round2(Number(gp.amount) || 0);
    gstTotal = round2(gstTotal + amt);
    if (gp.bankAccountId && amt > 0) {
      addDelta(gp.bankAccountId, -amt);
    }
  }

  for (const pc of data.pettyCashEntries) {
    if (pc.loanId || loanExpenseProjectIds.has(pc.id)) continue;
    const amt = round2(Number(pc.amount) || 0);
    if (pc.bankAccountId && amt > 0) {
      addDelta(pc.bankAccountId, -amt);
    }
  }

  const activeBankIds = new Set(
    data.bankAccounts.filter((acc) => acc.status === 'Active').map((acc) => acc.id),
  );
  let manualBankNetDelta = 0;
  for (const tx of data.bankTransactions ?? []) {
    if (!tx.bankAccountId) continue;
    const amt = round2(Number(tx.amount) || 0);
    if (amt <= 0) continue;
    const delta = tx.txType === 'Debit' ? -amt : amt;
    addDelta(tx.bankAccountId, delta);
    if (activeBankIds.has(tx.bankAccountId)) {
      manualBankNetDelta = round2(manualBankNetDelta + delta);
    }
  }

  const nonLoanClientExpenses = round2(
    nonLoanProjectExpenseTotal + labourTotal + vendorPaymentTotal + gstTotal,
  );
  const totalClientExpenses = round2(loanExpenseTotal + nonLoanClientExpenses);
  let totalBankScopedBalance = 0;
  for (const acc of data.bankAccounts) {
    if (acc.status === 'Active') {
      totalBankScopedBalance = round2(
        totalBankScopedBalance + (balanceByBankId.get(acc.id) ?? 0),
      );
    }
  }

  return {
    balanceByBankId,
    remainingByBorrower,
    totalRemainingByBorrower,
    totalClientExpenses,
    nonLoanClientExpenses,
    manualBankNetDelta,
    totalBankScopedBalance,
  };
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
  operatorIdentity?: OperatorIdentity,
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
  let pettyCashEntries = data.pettyCashEntries;
  let allowedLoanIds = new Set<string>();

  if (hasBorrowerScope) {
    const allowedBorrowerSet = new Set(normBorrowers.map((b) => normalizeKey(b)));
    loans = data.loans.filter((loan) =>
      allowedBorrowerSet.has(normalizeKey(loan.borrowerName)),
    );
    allowedLoanIds = new Set(loans.map((loan) => loan.id).filter(Boolean));
    loanExpenses = data.loanExpenses.filter((le) => {
      const borrower = normalizeKey(le.borrowerName);
      if (borrower && allowedBorrowerSet.has(borrower)) return true;
      if (le.loanId && allowedLoanIds.has(le.loanId)) return true;
      return false;
    });
    pettyCashEntries = data.pettyCashEntries.filter((pc) => {
      const borrower = normalizeKey(pc.borrowerName);
      if (borrower && allowedBorrowerSet.has(borrower)) return true;
      if (pc.loanId && allowedLoanIds.has(pc.loanId)) return true;
      return false;
    });
  } else if (hasClientScope) {
    loanExpenses = data.loanExpenses.filter((le) => {
      if (matchesWorkOrder(le.workOrderId, le.workOrderNo)) return true;
      const client = normalizeKey(le.clientName);
      return Boolean(client && allowedClientSet.has(client));
    });
    allowedLoanIds = new Set(
      loanExpenses.map((le) => le.loanId).filter(Boolean),
    );
    loans = data.loans.filter((loan) => allowedLoanIds.has(loan.id));
    pettyCashEntries = data.pettyCashEntries.filter(
      (pc) => Boolean(pc.loanId && allowedLoanIds.has(pc.loanId)),
    );
  }

  // Manual bank credit/debit entries are visible only to explicitly assigned operators
  const bankTransactions: BankTransaction[] =
    operatorIdentity && Array.isArray(data.bankTransactions)
      ? data.bankTransactions.filter((tx) =>
          matchesOperatorBankTransaction(tx, operatorIdentity),
        )
      : [];

  const scopedBankSummary = computeOperatorScopedBankSummary({
    bankAccounts: data.bankAccounts,
    bankTransactions,
    loans,
    loanExpenses,
    projectExpenses,
    labourPayments,
    vendorTransactions,
    gstPayments,
    pettyCashEntries,
  });

  const bankAccounts = data.bankAccounts.map((acc) => ({
    ...acc,
    openingBalance: round2(scopedBankSummary.balanceByBankId.get(acc.id) ?? 0),
  }));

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
    pettyCashEntries,
    loans,
    loanExpenses,
    bankAccounts,
    ...(Array.isArray(data.bankTransactions) ? { bankTransactions } : {}),
    firmDocuments,
    invoices,
    projectBills,
  };
}
