import {
  BLUEPRINT_LIMITS,
  OPERATOR_ASSIGNMENT_LIMITS,
  clampString,
  getIncomeTaxBankDelta,
  getLabourCessBankDelta,
  round2,
} from './validation.ts';
import type {
  BankAccount,
  BankTransaction,
  EarnestMoney,
  FirmDocument,
  GstPayment,
  GstTdsReceipt,
  IncomeTaxRecord,
  InventoryItem,
  Invoice,
  LabourCessRecord,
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
  gstTdsReceipts?: GstTdsReceipt[];
  incomeTaxRecords?: IncomeTaxRecord[];
  labourCessRecords?: LabourCessRecord[];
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

export interface OperatorAssignable {
  operatorIds?: string[];
  operatorNames?: string[];
}

export function normalizeOperatorIds(raw: unknown): string[] {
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
    if (out.length >= OPERATOR_ASSIGNMENT_LIMITS.maxOperators) break;
  }
  return out;
}

export function normalizeOperatorNames(raw: unknown): string[] {
  return normalizeNameList(
    raw,
    OPERATOR_ASSIGNMENT_LIMITS.maxOperators,
    OPERATOR_ASSIGNMENT_LIMITS.operatorNameMaxLength,
  );
}

export function hasAssignedOperators(record: OperatorAssignable): boolean {
  const ids = Array.isArray(record.operatorIds)
    ? record.operatorIds.filter((v) => String(v ?? '').trim().length > 0)
    : [];
  const names = Array.isArray(record.operatorNames)
    ? record.operatorNames.filter((v) => String(v ?? '').trim().length > 0)
    : [];
  return ids.length > 0 || names.length > 0;
}

export function matchesOperatorAssignment(
  record: OperatorAssignable,
  operator?: OperatorIdentity | null,
): boolean {
  if (!operator) return false;
  const uid = String(operator.uid ?? '').trim();
  const ids = Array.isArray(record.operatorIds)
    ? record.operatorIds.map((v) => String(v ?? '').trim()).filter(Boolean)
    : [];
  if (uid && ids.includes(uid)) {
    return true;
  }
  const fullNameNorm = String(operator.fullName ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (!fullNameNorm) return false;
  const names = Array.isArray(record.operatorNames) ? record.operatorNames : [];
  return names.some(
    (name) =>
      String(name ?? '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase() === fullNameNorm,
  );
}

export function matchesSingleOperatorField(
  record: { operatorId?: string; operatorName?: string },
  operator?: OperatorIdentity | null,
): boolean {
  if (!operator) return false;
  const uid = String(operator.uid ?? '').trim();
  const recId = String(record.operatorId ?? '').trim();
  if (uid && recId && uid === recId) return true;
  const fullNameNorm = String(operator.fullName ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  const recNameNorm = String(record.operatorName ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return Boolean(fullNameNorm && recNameNorm && fullNameNorm === recNameNorm);
}

export function normalizeBankTxOperatorIds(raw: unknown): string[] {
  return normalizeOperatorIds(raw);
}

export function normalizeBankTxOperatorNames(raw: unknown): string[] {
  return normalizeOperatorNames(raw);
}

export function matchesOperatorBankTransaction(
  tx: Pick<BankTransaction, 'operatorIds' | 'operatorNames'>,
  operator?: OperatorIdentity | null,
): boolean {
  return matchesOperatorAssignment(tx, operator);
}

export function normalizeCustomLoanClientNames(raw: unknown): string[] {
  return normalizeNameList(
    raw,
    BLUEPRINT_LIMITS.WorkspaceProfile.maxCustomLoanClientNames,
    BLUEPRINT_LIMITS.WorkspaceProfile.customLoanClientNameMaxLength,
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
  incomeTaxRecords?: IncomeTaxRecord[];
  labourCessRecords?: LabourCessRecord[];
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

  let taxAndCessChallanTotal = 0;
  for (const itRec of data.incomeTaxRecords ?? []) {
    const delta = getIncomeTaxBankDelta(itRec);
    if (itRec.bankAccountId && delta !== 0) {
      addDelta(itRec.bankAccountId, delta);
    }
    if (delta < 0) {
      taxAndCessChallanTotal = round2(taxAndCessChallanTotal + Math.abs(delta));
    }
  }

  for (const lcRec of data.labourCessRecords ?? []) {
    const delta = getLabourCessBankDelta(lcRec);
    if (lcRec.bankAccountId && delta !== 0) {
      addDelta(lcRec.bankAccountId, delta);
    }
    if (delta < 0) {
      taxAndCessChallanTotal = round2(taxAndCessChallanTotal + Math.abs(delta));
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
    nonLoanProjectExpenseTotal +
      labourTotal +
      vendorPaymentTotal +
      gstTotal +
      taxAndCessChallanTotal,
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
  let gstTdsReceipts = data.gstTdsReceipts ?? [];
  let incomeTaxRecords = data.incomeTaxRecords ?? [];
  let labourCessRecords = data.labourCessRecords ?? [];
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

  const allowByAssignment = (record: OperatorAssignable, baseAllowed: boolean): boolean => {
    if (!operatorIdentity) return baseAllowed;
    if (hasAssignedOperators(record)) {
      return matchesOperatorAssignment(record, operatorIdentity);
    }
    return baseAllowed;
  };

  if (hasClientScope) {
    workOrders = data.workOrders.filter((wo) =>
      allowByAssignment(wo, allowedClientSet.has(normalizeKey(wo.clientName))),
    );

    for (const wo of workOrders) {
      if (wo.id) allowedWoIds.add(wo.id);
      addWoNo(wo.workOrderNo);
      const poNo = normalizeKey(wo.poNumber);
      if (poNo) allowedPoNos.add(poNo);
    }

    purchaseOrders = data.purchaseOrders.filter((po) =>
      allowByAssignment(po, matchesWorkOrder(po.workOrderId, po.workOrderNo)),
    );
    const allowedPoIds = new Set<string>();
    for (const po of purchaseOrders) {
      if (po.id) allowedPoIds.add(po.id);
      const poNo = normalizeKey(po.poNumber);
      if (poNo) allowedPoNos.add(poNo);
    }

    invoices = data.invoices.filter((inv) => {
      const baseMatch =
        matchesWorkOrder(inv.workOrderId, inv.workOrderNo) ||
        matchesPoNo(inv.poNo) ||
        Boolean(normalizeKey(inv.billedToName) && allowedClientSet.has(normalizeKey(inv.billedToName)));
      return allowByAssignment(inv, baseMatch);
    });
    const allowedInvoiceNos = new Set<string>();
    for (const inv of invoices) {
      const invNo = normalizeKey(inv.invoiceNo);
      if (invNo) allowedInvoiceNos.add(invNo);
      const poNo = normalizeKey(inv.poNo);
      if (poNo) allowedPoNos.add(poNo);
    }

    earnestMoney = data.earnestMoney.filter((emd) =>
      allowByAssignment(emd, matchesWorkOrder(emd.workOrderId, emd.workOrderNo)),
    );

    securityDeposits = data.securityDeposits.filter((sd) => {
      const baseMatch =
        matchesWorkOrder(sd.workOrderId, sd.workOrderNo) ||
        Boolean(sd.poId && allowedPoIds.has(sd.poId)) ||
        matchesPoNo(sd.poNumber);
      return allowByAssignment(sd, baseMatch);
    });

    inventoryItems = data.inventoryItems.filter((item) =>
      allowByAssignment(item, matchesWorkOrder(undefined, item.workOrderNo)),
    );

    labourPayments = data.labourPayments.filter((lp) =>
      allowByAssignment(lp, matchesWorkOrder(lp.workOrderId, lp.workOrderNo)),
    );

    vendorTransactions = data.vendorTransactions.filter((tx) =>
      allowByAssignment(tx, matchesWorkOrder(undefined, tx.workOrderNo)),
    );
    const allowedVendorIds = new Set(
      vendorTransactions.map((tx) => tx.vendorId).filter(Boolean),
    );
    vendors = data.vendors.filter((v) =>
      allowByAssignment(v, allowedVendorIds.has(v.id)),
    );

    gstPayments = data.gstPayments.filter((gp) =>
      allowByAssignment(gp, matchesWorkOrder(gp.workOrderId, gp.workOrderNo)),
    );

    gstTdsReceipts = (data.gstTdsReceipts ?? []).filter((rec) =>
      allowByAssignment(rec, matchesWorkOrder(rec.workOrderId, rec.workOrderNo)),
    );

    incomeTaxRecords = (data.incomeTaxRecords ?? []).filter((rec) =>
      allowByAssignment(rec, matchesWorkOrder(rec.workOrderId, rec.workOrderNo)),
    );

    labourCessRecords = (data.labourCessRecords ?? []).filter((rec) =>
      allowByAssignment(rec, matchesWorkOrder(rec.workOrderId, rec.workOrderNo)),
    );

    projectExpenses = data.projectExpenses.filter((pe) =>
      allowByAssignment(pe, matchesWorkOrder(pe.workOrderId, pe.workOrderNo)),
    );

    projectBills = data.projectBills.filter((bill) => {
      if (matchesWorkOrder(bill.workOrderId, bill.workOrderNo)) return true;
      if (matchesPoNo(bill.poNo)) return true;
      const billNo = normalizeKey(bill.billNo);
      if (billNo && allowedInvoiceNos.has(billNo)) return true;
      return false;
    });
  } else if (operatorIdentity) {
    workOrders = data.workOrders.filter((wo) => allowByAssignment(wo, true));
    purchaseOrders = data.purchaseOrders.filter((po) => allowByAssignment(po, true));
    earnestMoney = data.earnestMoney.filter((emd) => allowByAssignment(emd, true));
    securityDeposits = data.securityDeposits.filter((sd) => allowByAssignment(sd, true));
    inventoryItems = data.inventoryItems.filter((item) => allowByAssignment(item, true));
    labourPayments = data.labourPayments.filter((lp) => allowByAssignment(lp, true));
    vendorTransactions = data.vendorTransactions.filter((tx) => allowByAssignment(tx, true));
    vendors = data.vendors.filter((v) => allowByAssignment(v, true));
    gstPayments = data.gstPayments.filter((gp) => allowByAssignment(gp, true));
    gstTdsReceipts = (data.gstTdsReceipts ?? []).filter((rec) => allowByAssignment(rec, true));
    incomeTaxRecords = (data.incomeTaxRecords ?? []).filter((rec) => allowByAssignment(rec, true));
    labourCessRecords = (data.labourCessRecords ?? []).filter((rec) => allowByAssignment(rec, true));
    projectExpenses = data.projectExpenses.filter((pe) => allowByAssignment(pe, true));
    invoices = data.invoices.filter((inv) => allowByAssignment(inv, true));
  }

  let loans = data.loans;
  let loanExpenses = data.loanExpenses;
  let pettyCashEntries = data.pettyCashEntries;
  let allowedLoanIds = new Set<string>();

  if (hasBorrowerScope) {
    const allowedBorrowerSet = new Set(normBorrowers.map((b) => normalizeKey(b)));
    loans = data.loans.filter((loan) =>
      allowByAssignment(loan, allowedBorrowerSet.has(normalizeKey(loan.borrowerName))),
    );
    allowedLoanIds = new Set(loans.map((loan) => loan.id).filter(Boolean));
    const hiddenLoanIds = new Set(
      data.loans
        .filter((loan) => operatorIdentity && hasAssignedOperators(loan) && !matchesOperatorAssignment(loan, operatorIdentity))
        .map((loan) => loan.id)
        .filter(Boolean),
    );
    loanExpenses = data.loanExpenses.filter((le) => {
      if (le.loanId && hiddenLoanIds.has(le.loanId)) return false;
      const borrower = normalizeKey(le.borrowerName);
      if (borrower && allowedBorrowerSet.has(borrower)) return true;
      if (le.loanId && allowedLoanIds.has(le.loanId)) return true;
      return false;
    });
    pettyCashEntries = data.pettyCashEntries.filter((pc) => {
      if (operatorIdentity && hasAssignedOperators(pc)) {
        return matchesOperatorAssignment(pc, operatorIdentity);
      }
      if (operatorIdentity && matchesSingleOperatorField(pc, operatorIdentity)) return true;
      const borrower = normalizeKey(pc.borrowerName);
      if (borrower && allowedBorrowerSet.has(borrower)) return true;
      if (pc.loanId && allowedLoanIds.has(pc.loanId)) return true;
      return false;
    });
  } else if (hasClientScope) {
    const hiddenLoanIds = new Set(
      data.loans
        .filter((loan) => operatorIdentity && hasAssignedOperators(loan) && !matchesOperatorAssignment(loan, operatorIdentity))
        .map((loan) => loan.id)
        .filter(Boolean),
    );
    loanExpenses = data.loanExpenses.filter((le) => {
      if (le.loanId && hiddenLoanIds.has(le.loanId)) return false;
      if (matchesWorkOrder(le.workOrderId, le.workOrderNo)) return true;
      const client = normalizeKey(le.clientName);
      return Boolean(client && allowedClientSet.has(client));
    });
    allowedLoanIds = new Set(
      loanExpenses.map((le) => le.loanId).filter(Boolean),
    );
    loans = data.loans.filter((loan) =>
      allowByAssignment(loan, allowedLoanIds.has(loan.id)),
    );
    pettyCashEntries = data.pettyCashEntries.filter((pc) => {
      if (operatorIdentity && hasAssignedOperators(pc)) {
        return matchesOperatorAssignment(pc, operatorIdentity);
      }
      if (operatorIdentity && matchesSingleOperatorField(pc, operatorIdentity)) return true;
      return Boolean(pc.loanId && allowedLoanIds.has(pc.loanId));
    });
  } else if (operatorIdentity) {
    const hiddenLoanIds = new Set(
      data.loans
        .filter((loan) => hasAssignedOperators(loan) && !matchesOperatorAssignment(loan, operatorIdentity))
        .map((loan) => loan.id)
        .filter(Boolean),
    );
    loans = data.loans.filter((loan) => allowByAssignment(loan, true));
    loanExpenses = data.loanExpenses.filter((le) => !le.loanId || !hiddenLoanIds.has(le.loanId));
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
    incomeTaxRecords,
    labourCessRecords,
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
    ...(Array.isArray(data.gstTdsReceipts) ? { gstTdsReceipts } : {}),
    ...(Array.isArray(data.incomeTaxRecords) ? { incomeTaxRecords } : {}),
    ...(Array.isArray(data.labourCessRecords) ? { labourCessRecords } : {}),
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

export function filterOperationsByOperatorAssignments<T extends ScopableOperationsData>(
  data: T,
  operatorIdentity: OperatorIdentity,
): T {
  const allow = (record: OperatorAssignable): boolean => {
    if (hasAssignedOperators(record)) {
      return matchesOperatorAssignment(record, operatorIdentity);
    }
    return true;
  };
  const allowPettyCash = (pc: PettyCashEntry): boolean => {
    if (hasAssignedOperators(pc)) {
      return matchesOperatorAssignment(pc, operatorIdentity);
    }
    const hasOp = Boolean(String(pc.operatorId ?? '').trim() || String(pc.operatorName ?? '').trim());
    if (hasOp) {
      return matchesSingleOperatorField(pc, operatorIdentity);
    }
    return true;
  };

  const hiddenLoanIds = new Set(
    data.loans
      .filter((loan) => hasAssignedOperators(loan) && !matchesOperatorAssignment(loan, operatorIdentity))
      .map((loan) => loan.id)
      .filter(Boolean),
  );

  return {
    ...data,
    workOrders: data.workOrders.filter(allow),
    purchaseOrders: data.purchaseOrders.filter(allow),
    earnestMoney: data.earnestMoney.filter(allow),
    securityDeposits: data.securityDeposits.filter(allow),
    inventoryItems: data.inventoryItems.filter(allow),
    labourPayments: data.labourPayments.filter(allow),
    vendors: data.vendors.filter(allow),
    vendorTransactions: data.vendorTransactions.filter(allow),
    gstPayments: data.gstPayments.filter(allow),
    ...(Array.isArray(data.gstTdsReceipts)
      ? { gstTdsReceipts: data.gstTdsReceipts.filter(allow) }
      : {}),
    ...(Array.isArray(data.incomeTaxRecords)
      ? { incomeTaxRecords: data.incomeTaxRecords.filter(allow) }
      : {}),
    ...(Array.isArray(data.labourCessRecords)
      ? { labourCessRecords: data.labourCessRecords.filter(allow) }
      : {}),
    projectExpenses: data.projectExpenses.filter(allow),
    pettyCashEntries: data.pettyCashEntries.filter(allowPettyCash),
    loans: data.loans.filter(allow),
    loanExpenses: data.loanExpenses.filter((le) => !le.loanId || !hiddenLoanIds.has(le.loanId)),
    invoices: data.invoices.filter(allow),
    ...(Array.isArray(data.bankTransactions)
      ? {
          bankTransactions: data.bankTransactions.filter((tx) =>
            matchesOperatorBankTransaction(tx, operatorIdentity),
          ),
        }
      : {}),
  };
}
