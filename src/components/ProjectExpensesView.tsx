import React, { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  createLoanExpense,
  createProjectExpense,
  createVendorTransaction,
  deleteLoanExpense,
  deleteProjectExpense,
  deleteVendorTransaction,
  updateBankAccount,
  updateLoanExpense,
  updateProjectExpense,
  updateVendorTransaction,
} from '../lib/firestoreService';
import { applyBankBalanceAdjustments, buildBankAccountLabel } from '../lib/bankBalance';
import { formatCurrency, todayIsoDate } from '../lib/format';
import { exportProjectExpensesExcel } from '../lib/excelExport';
import { exportProjectExpensesPdf } from '../lib/pdfExport';
import {
  BLUEPRINT_LIMITS,
  clampString,
  computeVendorPurchaseFromTotal,
  round2,
  suggestNextProjectExpenseVoucherNo,
} from '../lib/validation';
import { computeVendorSettlement } from '../lib/vendorSettlement';
import type { WorkspaceMember } from '../types/domain';
import type {
  BankAccount,
  CurrencyCode,
  Loan,
  LoanExpense,
  LoanExpenseType,
  PaymentMode,
  ProjectExpense,
  ProjectExpensePaymentMode,
  ProjectExpenseStatus,
  ProjectExpenseVendorAllocation,
  Vendor,
  VendorTransaction,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';
import {
  AssignOperatorsModal,
  OperatorBadges,
  OperatorMultiSelect,
  type AssignOperatorsTarget,
} from './OperatorMultiSelect';

interface ProjectExpensesViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  projectExpenses: ProjectExpense[];
  loans: Loan[];
  loanExpenses: LoanExpense[];
  vendors: Vendor[];
  vendorTransactions: VendorTransaction[];
  bankAccounts: BankAccount[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

function mapProjectCategoryToLoanExpenseType(category: string): LoanExpenseType {
  switch (category) {
    case 'Material Purchase':
      return 'Material Purchase';
    case 'Fuel':
      return 'Fuel';
    case 'Transportation':
    case 'Site Fuel & Transport':
      return 'Transportation';
    case 'Subcontractor':
      return 'Labour Payment';
    case 'Testing & Permits':
      return 'EMD';
    case 'Official Expense':
      return 'Official Expense';
    default:
      return 'Misc Exp';
  }
}

function coerceLoanPaymentMode(mode: ProjectExpensePaymentMode): PaymentMode {
  return mode === 'None' ? 'Cash' : mode;
}

function findLinkedLoanExpense(
  entry: Pick<ProjectExpense, 'id' | 'voucherNo'>,
  loanExpenses: LoanExpense[],
): LoanExpense | undefined {
  const byId = loanExpenses.find((le) => le.projectExpenseId === entry.id);
  if (byId) return byId;
  const voucher = (entry.voucherNo || '').trim();
  if (/^LE-/i.test(voucher)) {
    return loanExpenses.find(
      (le) => `LE-${le.id}`.slice(0, BLUEPRINT_LIMITS.ProjectExpense.voucherNo.maxLength) === voucher,
    );
  }
  return undefined;
}

const NO_BORROWER_VALUE = '__NONE__';
const NO_BANK_VALUE = '__NONE__';

export function ProjectExpensesView({
  uid,
  workspace,
  workOrders,
  projectExpenses,
  loans,
  loanExpenses,
  vendors,
  vendorTransactions,
  bankAccounts,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: ProjectExpensesViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [woFilter, setWoFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ProjectExpenseStatus>('ALL');
  const [actionError, setActionError] = useState<string | null>(null);
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<ProjectExpense | null>(null);
  const [form, setForm] = useState({
    workOrderId: '',
    expenseDate: todayIsoDate(),
    category: BLUEPRINT_LIMITS.ProjectExpense.categories[0] as string,
    title: '',
    paidTo: '',
    amount: '',
    paymentMode: 'Bank Transfer' as ProjectExpensePaymentMode,
    bankAccountId: '',
    loanId: '',
    vendorId: '',
    status: '' as '' | ProjectExpenseStatus,
    voucherNo: '',
    remarks: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts],
  );

  const categoryOptions = useMemo(() => {
    const set = new Set<string>(BLUEPRINT_LIMITS.ProjectExpense.categories);
    for (const entry of projectExpenses) {
      if (entry.category && entry.category.trim()) {
        set.add(entry.category.trim());
      }
    }
    return Array.from(set);
  }, [projectExpenses]);

  const vendorSettlement = useMemo(
    () => computeVendorSettlement(vendors, vendorTransactions, editingEntry?.id),
    [vendors, vendorTransactions, editingEntry?.id],
  );

  const sortedVendors = useMemo(
    () => [...vendors].sort((a, b) => a.vendorName.localeCompare(b.vendorName)),
    [vendors],
  );

  const selectedVendorObj = useMemo(
    () => (form.vendorId ? vendors.find((v) => v.id === form.vendorId) ?? null : null),
    [vendors, form.vendorId],
  );

  const vendorPurchasePreview = useMemo(() => {
    if (!selectedVendorObj) return null;
    const amt = Number(form.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) return null;
    return computeVendorPurchaseFromTotal(amt);
  }, [selectedVendorObj, form.amount]);

  const existingLinkedLoanExpenseForEdit = useMemo(
    () =>
      editingEntry ? findLinkedLoanExpense(editingEntry, loanExpenses) ?? null : null,
    [editingEntry, loanExpenses],
  );

  const loanRemainingById = useMemo(() => {
    const spent = new Map<string, number>();
    for (const le of loanExpenses) {
      if (!le.loanId) continue;
      if (existingLinkedLoanExpenseForEdit && le.id === existingLinkedLoanExpenseForEdit.id) {
        continue;
      }
      spent.set(le.loanId, round2((spent.get(le.loanId) ?? 0) + le.amount));
    }
    const rem = new Map<string, number>();
    for (const loan of loans) {
      rem.set(loan.id, round2(loan.loanAmount - (spent.get(loan.id) ?? 0)));
    }
    return rem;
  }, [loans, loanExpenses, existingLinkedLoanExpenseForEdit]);

  const sortedLoans = useMemo(
    () => [...loans].sort((a, b) => b.loanDate.localeCompare(a.loanDate)),
    [loans],
  );

  const getBorrowLoansForBank = (bankId: string, paymentMode: ProjectExpensePaymentMode): Loan[] => {
    if (paymentMode === 'None' || !bankId || bankId === NO_BANK_VALUE) return [];
    const bank = bankAccounts.find((b) => b.id === bankId);
    if (!bank) return [];
    const editingPaidBankRefund =
      editingEntry &&
      editingEntry.bankAccountId === bankId &&
      editingEntry.status !== 'Unpaid' &&
      editingEntry.paymentMode !== 'None'
        ? Number(editingEntry.amount) || 0
        : 0;
    const effectiveBalance = round2((Number(bank.openingBalance) || 0) + editingPaidBankRefund);
    if (effectiveBalance <= 0.005) return [];
    return sortedLoans.filter((loan) => {
      if (loan.bankAccountId !== bankId) return false;
      const rem = loanRemainingById.get(loan.id) ?? loan.loanAmount;
      return rem > 0.005;
    });
  };

  const selectedFormBank = useMemo(() => {
    if (
      form.paymentMode === 'None' ||
      !form.bankAccountId ||
      form.bankAccountId === NO_BANK_VALUE
    ) {
      return null;
    }
    return bankAccounts.find((b) => b.id === form.bankAccountId) ?? null;
  }, [bankAccounts, form.bankAccountId, form.paymentMode]);

  const matchingBankBorrowLoans = useMemo(
    () =>
      selectedFormBank
        ? getBorrowLoansForBank(selectedFormBank.id, form.paymentMode)
        : [],
    [selectedFormBank, form.paymentMode, bankAccounts, sortedLoans, loanRemainingById, editingEntry],
  );

  const editInitialBankSelection = editingEntry
    ? editingEntry.bankAccountId || NO_BANK_VALUE
    : '';
  const currentEffectiveBankSelection =
    form.paymentMode === 'None' ? NO_BANK_VALUE : form.bankAccountId;
  const bankChangedOnEdit = Boolean(
    editingEntry && currentEffectiveBankSelection !== editInitialBankSelection,
  );
  const editPreviouslyHadBorrower = Boolean(
    editingEntry && (editingEntry.loanId || existingLinkedLoanExpenseForEdit?.loanId),
  );
  const isBorrowSelectionMandatory =
    matchingBankBorrowLoans.length > 0 &&
    (!editingEntry || editPreviouslyHadBorrower || bankChangedOnEdit);

  const clientNameByWoId = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of workOrders) {
      map.set(w.id, w.clientName || w.title || w.workOrderNo);
    }
    return map;
  }, [workOrders]);

  const clientNameByWoNo = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of workOrders) {
      if (w.workOrderNo) {
        map.set(w.workOrderNo, w.clientName || w.title || w.workOrderNo);
      }
    }
    return map;
  }, [workOrders]);

  const getClientName = (entry: ProjectExpense): string => {
    if (entry.workOrderId && clientNameByWoId.has(entry.workOrderId)) {
      return clientNameByWoId.get(entry.workOrderId)!;
    }
    if (entry.workOrderNo && clientNameByWoNo.has(entry.workOrderNo)) {
      return clientNameByWoNo.get(entry.workOrderNo)!;
    }
    return entry.workOrderNo ? entry.workOrderNo : 'General';
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projectExpenses
      .filter((e) => {
        if (woFilter === 'GENERAL' && e.workOrderNo !== '') return false;
        if (woFilter !== 'ALL' && woFilter !== 'GENERAL' && e.workOrderNo !== woFilter) return false;
        if (categoryFilter !== 'ALL' && e.category !== categoryFilter) return false;
        const entryStatus: ProjectExpenseStatus = e.status === 'Unpaid' ? 'Unpaid' : 'Paid';
        if (statusFilter !== 'ALL' && entryStatus !== statusFilter) return false;
        if (!q) return true;
        const clientName =
          (e.workOrderId && clientNameByWoId.get(e.workOrderId)) ||
          (e.workOrderNo && clientNameByWoNo.get(e.workOrderNo)) ||
          e.workOrderNo ||
          'General';
        const linkedBorrower =
          e.borrowerName || findLinkedLoanExpense(e, loanExpenses)?.borrowerName || '';
        const linkedVendorNames = (e.vendorAllocations ?? [])
          .map((va) => va.vendorName)
          .join(' ')
          .toLowerCase();
        return (
          e.title.toLowerCase().includes(q) ||
          e.paidTo.toLowerCase().includes(q) ||
          e.remarks.toLowerCase().includes(q) ||
          clientName.toLowerCase().includes(q) ||
          linkedBorrower.toLowerCase().includes(q) ||
          linkedVendorNames.includes(q) ||
          e.category.toLowerCase().includes(q) ||
          e.voucherNo.toLowerCase().includes(q) ||
          entryStatus.toLowerCase().includes(q) ||
          (e.operatorNames ?? []).some((n) => n.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
  }, [projectExpenses, loanExpenses, search, woFilter, categoryFilter, statusFilter, clientNameByWoId, clientNameByWoNo]);

  const totals = useMemo(() => {
    const totalAmount = filtered.reduce((s, e) => s + e.amount, 0);
    const paidEntries = filtered.filter((e) => e.status !== 'Unpaid');
    const unpaidEntries = filtered.filter((e) => e.status === 'Unpaid');
    return {
      totalAmount,
      count: filtered.length,
      paidAmount: paidEntries.reduce((s, e) => s + e.amount, 0),
      paidCount: paidEntries.length,
      unpaidAmount: unpaidEntries.reduce((s, e) => s + e.amount, 0),
      unpaidCount: unpaidEntries.length,
    };
  }, [filtered]);

  const getPaidEffect = (entry: {
    status?: ProjectExpenseStatus | '';
    paymentMode?: ProjectExpensePaymentMode;
    bankAccountId?: string;
    amount: number;
  }): number => {
    if (entry.status === 'Unpaid' || entry.paymentMode === 'None' || !entry.bankAccountId) {
      return 0;
    }
    return entry.amount;
  };

  const openCreateModal = () => {
    setEditingEntry(null);
    setForm({
      workOrderId: workOrders[0]?.id ?? '',
      expenseDate: todayIsoDate(),
      category: BLUEPRINT_LIMITS.ProjectExpense.categories[0],
      title: '',
      paidTo: '',
      amount: '',
      paymentMode: 'Bank Transfer',
      bankAccountId: activeBankAccounts[0]?.id ?? '',
      loanId: '',
      vendorId: '',
      status: '',
      voucherNo: suggestNextProjectExpenseVoucherNo(projectExpenses),
      remarks: '',
      operatorIds: [],
      operatorNames: [],
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (entry: ProjectExpense) => {
    setEditingEntry(entry);
    const rawVoucher = (entry.voucherNo || '').trim();
    const voucherNo = /^LE-\d+$/i.test(rawVoucher)
      ? suggestNextProjectExpenseVoucherNo(projectExpenses)
      : entry.voucherNo;
    const linkedLoanExpense = findLinkedLoanExpense(entry, loanExpenses);
    const linkedVendorId =
      entry.vendorAllocations?.[0]?.vendorId ||
      vendorTransactions.find((t) => t.projectExpenseId === entry.id && t.txType === 'Purchase')
        ?.vendorId ||
      vendorTransactions.find((t) => t.projectExpenseId === entry.id)?.vendorId ||
      '';
    setForm({
      workOrderId: entry.workOrderId,
      expenseDate: entry.expenseDate,
      category: entry.category,
      title: entry.title,
      paidTo: entry.paidTo,
      amount: String(entry.amount),
      paymentMode: entry.paymentMode || 'None',
      bankAccountId: entry.bankAccountId || NO_BANK_VALUE,
      loanId: entry.loanId || linkedLoanExpense?.loanId || NO_BORROWER_VALUE,
      vendorId: linkedVendorId,
      status: entry.status === 'Unpaid' ? 'Unpaid' : 'Paid',
      voucherNo,
      remarks: entry.remarks,
      operatorIds: Array.isArray(entry.operatorIds) ? entry.operatorIds : [],
      operatorNames: Array.isArray(entry.operatorNames) ? entry.operatorNames : [],
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const amount = Number(form.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      setFormError('Expense amount must be greater than zero.');
      return;
    }
    if (!form.title.trim()) {
      setFormError('Expense title / particulars is required.');
      return;
    }

    const wo = workOrders.find((w) => w.id === form.workOrderId);
    if (!wo) {
      setFormError('Client Name is required.');
      return;
    }
    if (form.status !== 'Paid' && form.status !== 'Unpaid') {
      setFormError('Status (Paid / Unpaid) is required.');
      return;
    }

    const isNoBorrower = form.loanId === NO_BORROWER_VALUE;
    const selectedLoan =
      !isNoBorrower && form.loanId ? loans.find((l) => l.id === form.loanId) : undefined;
    if (!isNoBorrower && !selectedLoan) {
      setFormError('Borrower Name is required.');
      return;
    }
    const existingLinkedLoanExpense = editingEntry
      ? findLinkedLoanExpense(editingEntry, loanExpenses)
      : undefined;

    const isPaid = form.status === 'Paid';
    if (isPaid && selectedLoan) {
      const otherSpent = round2(
        loanExpenses
          .filter((le) => le.loanId === selectedLoan.id && le.id !== existingLinkedLoanExpense?.id)
          .reduce((s, le) => s + le.amount, 0),
      );
      const remaining = round2(selectedLoan.loanAmount - otherSpent);
      if (amount > remaining + 0.001) {
        setFormError(
          `Expense amount cannot exceed ${selectedLoan.borrowerName}'s remaining loan balance (${formatCurrency(Math.max(0, remaining), currency)}).`,
        );
        return;
      }
    }

    const isNoBank = form.paymentMode === 'None' || form.bankAccountId === NO_BANK_VALUE;
    const effectiveBankId = isNoBank ? '' : form.bankAccountId;
    const selectedBank = effectiveBankId
      ? bankAccounts.find((b) => b.id === effectiveBankId)
      : undefined;
    if (!isNoBank && !selectedBank) {
      setFormError('Bank Account is required.');
      return;
    }

    const requiredBorrowLoans = selectedBank
      ? getBorrowLoansForBank(selectedBank.id, form.paymentMode)
      : [];
    const shouldEnforceBorrow =
      requiredBorrowLoans.length > 0 &&
      (!editingEntry ||
        editPreviouslyHadBorrower ||
        (effectiveBankId || NO_BANK_VALUE) !== editInitialBankSelection);
    if (shouldEnforceBorrow && selectedBank) {
      const bankLabel = buildBankAccountLabel(selectedBank);
      const borrowerSummary = requiredBorrowLoans.map((l) => l.borrowerName).join(', ');
      if (!selectedLoan) {
        setFormError(
          `Selecting a Borrow Account is compulsory for ${bankLabel} because it has active Borrow Account balance (${borrowerSummary}).`,
        );
        return;
      }
      if (!requiredBorrowLoans.some((l) => l.id === selectedLoan.id)) {
        setFormError(
          `Please select a Borrow Account linked to ${bankLabel} (${borrowerSummary}).`,
        );
        return;
      }
    }

    const selectedVendor = form.vendorId ? vendors.find((v) => v.id === form.vendorId) : undefined;
    if (form.vendorId && !selectedVendor) {
      setFormError('Selected vendor was not found. Please pick a valid vendor or None.');
      return;
    }
    const purchaseBreakdown = selectedVendor ? computeVendorPurchaseFromTotal(amount) : null;
    const selectedVendorAllocs: ProjectExpenseVendorAllocation[] =
      selectedVendor && purchaseBreakdown
        ? [
            {
              vendorId: selectedVendor.id,
              vendorName: selectedVendor.vendorName,
              amount: purchaseBreakdown.totalAmount,
            },
          ]
        : [];

    const bankAccountName = selectedBank ? buildBankAccountLabel(selectedBank) : '';

    const payload: Omit<ProjectExpense, 'id' | 'ownerId'> = {
      workOrderId: wo.id,
      workOrderNo: wo.workOrderNo,
      expenseDate: form.expenseDate,
      category: form.category,
      title: form.title.trim(),
      paidTo: editingEntry ? editingEntry.paidTo : '',
      amount,
      paymentMode: form.paymentMode,
      bankAccountId: selectedBank ? selectedBank.id : '',
      bankAccountName,
      loanId: selectedLoan ? selectedLoan.id : '',
      borrowerName: selectedLoan ? selectedLoan.borrowerName : '',
      vendorAllocations: selectedVendorAllocs,
      status: form.status,
      voucherNo: form.voucherNo.trim(),
      remarks: form.remarks.trim(),
      operatorIds: form.operatorIds,
      operatorNames: form.operatorNames,
    };

    const oldPaid = editingEntry ? getPaidEffect(editingEntry) : 0;
    const newPaid = getPaidEffect(payload);
    const adjustments = [
      { bankAccountId: editingEntry?.bankAccountId || '', delta: oldPaid },
      { bankAccountId: payload.bankAccountId || '', delta: -newPaid },
    ];

    // Pre-validate net bank deduction before saving records
    const netByBank = new Map<string, number>();
    for (const adj of adjustments) {
      if (!adj.bankAccountId || Math.abs(adj.delta) < 0.005) continue;
      netByBank.set(adj.bankAccountId, round2((netByBank.get(adj.bankAccountId) ?? 0) + adj.delta));
    }
    for (const [bId, delta] of netByBank.entries()) {
      if (delta >= -0.005) continue;
      const acct = bankAccounts.find((b) => b.id === bId);
      if (!acct) {
        setFormError('Selected bank account was not found. Please select an active bank account.');
        return;
      }
      const available = Number(acct.openingBalance) || 0;
      if (available + delta < -0.005) {
        setFormError(
          `Insufficient balance in ${buildBankAccountLabel(acct)}. Available: ${available.toFixed(2)}, Required deduction: ${Math.abs(delta).toFixed(2)}.`,
        );
        return;
      }
    }

    setSaving(true);
    try {
      let savedProjectExpenseId: string;
      if (editingEntry) {
        await updateProjectExpense(editingEntry.id, payload);
        savedProjectExpenseId = editingEntry.id;
      } else {
        savedProjectExpenseId = await createProjectExpense(uid, payload);
      }

      // Sync to Loans & Repayments (and deduct borrower remaining balance) ONLY when Status is Paid.
      if (selectedLoan && payload.status === 'Paid') {
        const syncedBankId = payload.bankAccountId || '';
        const syncedBankName = syncedBankId ? (payload.bankAccountName || '') : '';
        const loanExpPayload = {
          loanId: selectedLoan.id,
          borrowerName: selectedLoan.borrowerName,
          workOrderId: wo.id,
          workOrderNo: wo.workOrderNo,
          clientName: wo.clientName || wo.title,
          expenseDate: form.expenseDate,
          expenseType: mapProjectCategoryToLoanExpenseType(form.category),
          title: payload.title,
          paidTo: payload.paidTo,
          projectExpenseId: savedProjectExpenseId,
          amount,
          paymentMode: coerceLoanPaymentMode(form.paymentMode),
          bankAccountId: syncedBankId,
          bankAccountName: syncedBankName,
          remarks: payload.remarks,
        };
        if (existingLinkedLoanExpense) {
          await updateLoanExpense(existingLinkedLoanExpense.id, loanExpPayload);
        } else {
          await createLoanExpense(uid, loanExpPayload);
        }
      } else if (existingLinkedLoanExpense) {
        await deleteLoanExpense(existingLinkedLoanExpense.id);
      }

      // Sync Vendor Ledger Purchase (+ Payment when Status is Paid) for the selected Vendor.
      // CRITICAL: Leave bankAccountId empty ('') on the synced VendorTransaction so
      // Bank Accounts are debited ONLY ONCE (from Project Expenses above).
      const existingLinkedVendorTxs = editingEntry
        ? vendorTransactions.filter((t) => t.projectExpenseId === editingEntry.id)
        : [];
      const claimedTxIds = new Set<string>();

      if (selectedVendor && purchaseBreakdown) {
        const baseRef = (
          payload.voucherNo || `EXP-${savedProjectExpenseId.slice(-8).toUpperCase()}`
        ).trim();
        const purchaseRefNo = clampString(
          baseRef,
          BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength,
        );
        const paymentRefNo = clampString(
          `PAY-${baseRef}`,
          BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength,
        );
        const syncedPaymentMode = clampString(
          form.paymentMode === 'None' ? 'Via Project Expense' : form.paymentMode,
          BLUEPRINT_LIMITS.VendorTransaction.paymentMode.maxLength,
        );
        const purchaseDescription = clampString(
          `Purchase via Project Expense: ${payload.title}`,
          BLUEPRINT_LIMITS.VendorTransaction.description.maxLength,
        );
        const paymentDescription = clampString(
          `Paid via Project Expense: ${payload.title}${payload.bankAccountName ? ` (${payload.bankAccountName})` : ''}`,
          BLUEPRINT_LIMITS.VendorTransaction.description.maxLength,
        );

        const matchedPurchase = existingLinkedVendorTxs.find(
          (t) =>
            t.txType === 'Purchase' &&
            t.vendorId === selectedVendor.id &&
            !claimedTxIds.has(t.id),
        );
        if (matchedPurchase) {
          claimedTxIds.add(matchedPurchase.id);
          await updateVendorTransaction(matchedPurchase.id, {
            workOrderNo: wo.workOrderNo,
            txType: 'Purchase',
            txDate: form.expenseDate,
            amount: purchaseBreakdown.totalAmount,
            baseAmount: purchaseBreakdown.baseAmount,
            gstAmount: purchaseBreakdown.gstAmount,
            referenceNo: purchaseRefNo,
            paymentMode: payload.status === 'Paid' ? syncedPaymentMode : 'Credit',
            bankAccountId: '',
            bankAccountName: '',
            projectExpenseId: savedProjectExpenseId,
            description: purchaseDescription,
            operatorIds: form.operatorIds,
            operatorNames: form.operatorNames,
          });
        } else {
          await createVendorTransaction(uid, {
            vendorId: selectedVendor.id,
            vendorName: selectedVendor.vendorName,
            workOrderNo: wo.workOrderNo,
            txType: 'Purchase',
            txDate: form.expenseDate,
            amount: purchaseBreakdown.totalAmount,
            baseAmount: purchaseBreakdown.baseAmount,
            gstAmount: purchaseBreakdown.gstAmount,
            referenceNo: purchaseRefNo,
            paymentMode: payload.status === 'Paid' ? syncedPaymentMode : 'Credit',
            bankAccountId: '',
            bankAccountName: '',
            projectExpenseId: savedProjectExpenseId,
            description: purchaseDescription,
            operatorIds: form.operatorIds,
            operatorNames: form.operatorNames,
          });
        }

        if (payload.status === 'Paid') {
          const matchedPayment = existingLinkedVendorTxs.find(
            (t) =>
              t.txType === 'Payment' &&
              t.vendorId === selectedVendor.id &&
              !claimedTxIds.has(t.id),
          );
          if (matchedPayment) {
            claimedTxIds.add(matchedPayment.id);
            await updateVendorTransaction(matchedPayment.id, {
              workOrderNo: wo.workOrderNo,
              txType: 'Payment',
              txDate: form.expenseDate,
              amount: purchaseBreakdown.totalAmount,
              baseAmount: 0,
              gstAmount: 0,
              referenceNo: paymentRefNo,
              paymentMode: syncedPaymentMode,
              bankAccountId: '',
              bankAccountName: '',
              projectExpenseId: savedProjectExpenseId,
              description: paymentDescription,
              operatorIds: form.operatorIds,
              operatorNames: form.operatorNames,
            });
          } else {
            await createVendorTransaction(uid, {
              vendorId: selectedVendor.id,
              vendorName: selectedVendor.vendorName,
              workOrderNo: wo.workOrderNo,
              txType: 'Payment',
              txDate: form.expenseDate,
              amount: purchaseBreakdown.totalAmount,
              baseAmount: 0,
              gstAmount: 0,
              referenceNo: paymentRefNo,
              paymentMode: syncedPaymentMode,
              bankAccountId: '',
              bankAccountName: '',
              projectExpenseId: savedProjectExpenseId,
              description: paymentDescription,
              operatorIds: form.operatorIds,
              operatorNames: form.operatorNames,
            });
          }
        }
      }

      for (const oldTx of existingLinkedVendorTxs) {
        if (!claimedTxIds.has(oldTx.id)) {
          await deleteVendorTransaction(oldTx.id);
        }
      }

      if (netByBank.size > 0) {
        await applyBankBalanceAdjustments(bankAccounts, adjustments, updateBankAccount);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save project expense.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entry: ProjectExpense) => {
    setActionError(null);
    const linkedLoanExpense = findLinkedLoanExpense(entry, loanExpenses);
    const linkedVendorTxs = vendorTransactions.filter((t) => t.projectExpenseId === entry.id);
    const entryPaid = getPaidEffect(entry);
    const refundBankId =
      entryPaid > 0 && entry.bankAccountId
        ? entry.bankAccountId
        : linkedLoanExpense?.bankAccountId || '';
    const refundAmount =
      entryPaid > 0 && entry.bankAccountId
        ? entryPaid
        : linkedLoanExpense?.bankAccountId
          ? linkedLoanExpense.amount
          : 0;
    try {
      await deleteProjectExpense(entry.id);
      if (linkedLoanExpense) {
        await deleteLoanExpense(linkedLoanExpense.id);
      }
      for (const vtx of linkedVendorTxs) {
        await deleteVendorTransaction(vtx.id);
      }
      if (refundAmount > 0 && refundBankId) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          [{ bankAccountId: refundBankId, delta: refundAmount }],
          updateBankAccount,
          { allowFloorZero: true },
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete project expense.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Project Expenses</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(totals.totalAmount, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">{totals.count} entries</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Paid Expenses</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatCurrency(totals.paidAmount, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">{totals.paidCount} paid</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Unpaid Expenses</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {formatCurrency(totals.unpaidAmount, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">{totals.unpaidCount} unpaid</div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4 min-w-0">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3 w-full xl:w-auto min-w-0">
          <div className="relative col-span-2 w-full sm:w-60 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search client, expense, remarks..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={woFilter}
            onChange={(e) => setWoFilter(e.target.value)}
            aria-label="Filter by Client Name"
            className="col-span-2 w-full sm:w-auto sm:max-w-[240px] min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Clients</option>
            <option value="GENERAL">General Overhead (Unlinked)</option>
            {workOrders.map((w) => (
              <option key={w.id} value={w.workOrderNo}>
                {w.clientName || w.title}
              </option>
            ))}
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by Category"
            className="w-full sm:w-auto min-w-0 px-2.5 sm:px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Categories</option>
            {categoryOptions.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ProjectExpenseStatus)}
            aria-label="Filter by Status"
            className="w-full sm:w-auto min-w-0 px-2.5 sm:px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Status</option>
            <option value="Paid">Paid</option>
            <option value="Unpaid">Unpaid</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => exportProjectExpensesExcel(workspace, filtered, workOrders)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => exportProjectExpensesPdf(workspace, filtered, undefined, workOrders)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record Expense</span>
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {actionError}
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Expense Date</th>
                <th className="py-3 px-4 whitespace-nowrap">Client Name</th>
                <th className="py-3 px-4">Expense Particulars &amp; Remarks</th>
                <th className="py-3 px-4 whitespace-nowrap">Category</th>
                <th className="py-3 px-4 whitespace-nowrap">Mode & Bank / Voucher</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Amount</th>
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 7 : 8} className="py-12 px-4 text-center text-slate-500">
                    {readOnly
                      ? 'No project expenses recorded yet.'
                      : 'No project expenses recorded yet. Click "Record Expense" to add a project cost entry.'}
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => {
                  const status: ProjectExpenseStatus = entry.status === 'Unpaid' ? 'Unpaid' : 'Paid';
                  const borrowerLabel =
                    entry.borrowerName || findLinkedLoanExpense(entry, loanExpenses)?.borrowerName || '';
                  return (
                  <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {entry.expenseDate}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="text-xs font-semibold text-blue-700">{getClientName(entry)}</div>
                      {borrowerLabel && (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Borrower: {borrowerLabel}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{entry.title}</div>
                      {entry.remarks && (
                        <div className="text-xs text-slate-500">Remarks: {entry.remarks}</div>
                      )}
                      {entry.paidTo && (
                        <div className="text-[11px] text-slate-400">Paid to: {entry.paidTo}</div>
                      )}
                      {entry.vendorAllocations && entry.vendorAllocations.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          {entry.vendorAllocations.map((va) => (
                            <span
                              key={va.vendorId}
                              className={`inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded border ${
                                status === 'Paid'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              Vendor: {va.vendorName} ({formatCurrency(va.amount, currency)} · {status})
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="mt-1">
                        <OperatorBadges
                          names={entry.operatorNames}
                          canEdit={!readOnly}
                          onClick={() =>
                            setAssignTarget({
                              collection: 'project-expenses',
                              id: entry.id,
                              label: entry.title || entry.voucherNo || 'Project Expense',
                              operatorIds: entry.operatorIds,
                              operatorNames: entry.operatorNames,
                            })
                          }
                        />
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                      {entry.category}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="text-xs font-medium text-slate-800">{entry.paymentMode}</div>
                      {entry.bankAccountName && (
                        <div className="text-[11px] text-blue-700">{entry.bankAccountName}</div>
                      )}
                      <div className="font-mono text-xs text-slate-500">
                        {entry.voucherNo || '—'}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-block text-xs font-semibold px-2 py-0.5 rounded ${
                          status === 'Paid'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        {status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {formatCurrency(entry.amount, currency)}
                    </td>
                    {!readOnly && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(entry)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                            title="Edit project expense"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(entry)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                            title="Delete project expense"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingEntry ? `Edit Expense — ${editingEntry.title}` : 'Record Project Expense'}
        subtitle="Log site, fuel, rental, permit, or general project expenses with payment mode and voucher details."
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Client Name *
              </label>
              <select
                required
                value={form.workOrderId}
                onChange={(e) => setForm({ ...form, workOrderId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select Client Name</option>
                {workOrders.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.clientName || w.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Expense Date *
              </label>
              <input
                type="date"
                required
                value={form.expenseDate}
                onChange={(e) => setForm({ ...form, expenseDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Amount *</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Expense Title / Particulars *
            </label>
            <input
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.ProjectExpense.title.maxLength}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g., Crane Hire, Diesel Fuel, Testing Lab Fee"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Borrower Name *
            </label>
            <select
              required
              value={form.loanId}
              onChange={(e) => setForm({ ...form, loanId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">
                {isBorrowSelectionMandatory ? 'Select Borrow Account' : 'Select Borrower Name'}
              </option>
              <option value={NO_BORROWER_VALUE} disabled={isBorrowSelectionMandatory}>
                None{isBorrowSelectionMandatory ? ' (Disabled — Borrow Bank Account selected)' : ''}
              </option>
              {matchingBankBorrowLoans.length > 0 ? (
                <>
                  <optgroup label="Borrow Accounts for Selected Bank">
                    {matchingBankBorrowLoans.map((loan) => {
                      const rem = loanRemainingById.get(loan.id) ?? loan.loanAmount;
                      return (
                        <option key={loan.id} value={loan.id}>
                          {loan.borrowerName} — Bal: {formatCurrency(rem, currency)} ({loan.loanDate})
                        </option>
                      );
                    })}
                  </optgroup>
                  {sortedLoans.some(
                    (loan) => !matchingBankBorrowLoans.some((m) => m.id === loan.id),
                  ) && (
                    <optgroup label="Other Borrow Accounts">
                      {sortedLoans
                        .filter((loan) => !matchingBankBorrowLoans.some((m) => m.id === loan.id))
                        .map((loan) => {
                          const rem = loanRemainingById.get(loan.id) ?? loan.loanAmount;
                          return (
                            <option
                              key={loan.id}
                              value={loan.id}
                              disabled={isBorrowSelectionMandatory}
                            >
                              {loan.borrowerName} — Bal: {formatCurrency(rem, currency)} ({loan.loanDate})
                              {loan.bankAccountName ? ` [${loan.bankAccountName}]` : ' [Cash]'}
                            </option>
                          );
                        })}
                    </optgroup>
                  )}
                </>
              ) : (
                sortedLoans.map((loan) => {
                  const rem = loanRemainingById.get(loan.id) ?? loan.loanAmount;
                  return (
                    <option key={loan.id} value={loan.id}>
                      {loan.borrowerName} — Bal: {formatCurrency(rem, currency)} ({loan.loanDate})
                    </option>
                  );
                })
              )}
            </select>
            {isBorrowSelectionMandatory && selectedFormBank ? (
              <p className="text-[11px] text-amber-700 mt-1">
                Compulsory: {buildBankAccountLabel(selectedFormBank)} has active Borrow Account balance (
                {matchingBankBorrowLoans.map((l) => l.borrowerName).join(', ')}). Please select a Borrow Account above.
              </p>
            ) : (
              <p className="text-[11px] text-slate-500 mt-1">
                Required. Select None to skip Loans &amp; Repayments, or pick a borrower to deduct when Status is Paid.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Vendor Name
            </label>
            <select
              value={form.vendorId}
              onChange={(e) => setForm({ ...form, vendorId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">None</option>
              {sortedVendors.map((vendor) => {
                const due = vendorSettlement.byVendorId.get(vendor.id)?.remainingBalance ?? 0;
                return (
                  <option key={vendor.id} value={vendor.id}>
                    {vendor.vendorName}
                    {due > 0.005 ? ` (Due: ${formatCurrency(due, currency)})` : ''}
                  </option>
                );
              })}
            </select>
            {selectedVendorObj ? (
              <div className="mt-1.5 text-[11px] rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-700">
                {vendorPurchasePreview ? (
                  <>
                    A Purchase Entry for{' '}
                    <span className="font-semibold text-slate-900">
                      {selectedVendorObj.vendorName}
                    </span>{' '}
                    (Total:{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      {formatCurrency(vendorPurchasePreview.totalAmount, currency)}
                    </span>
                    , Base: {formatCurrency(vendorPurchasePreview.baseAmount, currency)}, GST 18%:{' '}
                    {formatCurrency(vendorPurchasePreview.gstAmount, currency)}) will be recorded in
                    Vendor Ledger as{' '}
                    <span
                      className={`font-semibold ${
                        form.status === 'Paid' ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {form.status === 'Paid' ? 'Paid' : 'Unpaid'}
                    </span>
                    {form.status === 'Paid' ? ' without double-debiting Bank Accounts.' : '.'}
                  </>
                ) : (
                  <>
                    Enter an expense Amount above to create a Purchase Entry for{' '}
                    <span className="font-semibold text-slate-900">
                      {selectedVendorObj.vendorName}
                    </span>{' '}
                    in Vendor Ledger.
                  </>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 mt-1">
                Optional. Select a vendor to record a Purchase Entry in Vendor Ledger (shown as Paid
                or Unpaid matching Status).
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Payment Mode *
              </label>
              <select
                required
                value={form.paymentMode}
                onChange={(e) => {
                  const nextMode = e.target.value as ProjectExpensePaymentMode;
                  const nextBankId = nextMode === 'None' ? NO_BANK_VALUE : form.bankAccountId;
                  const nextMatchingLoans = getBorrowLoansForBank(nextBankId, nextMode);
                  const nextBankChanged = Boolean(
                    editingEntry && nextBankId !== editInitialBankSelection,
                  );
                  const nextMandatory =
                    nextMatchingLoans.length > 0 &&
                    (!editingEntry || editPreviouslyHadBorrower || nextBankChanged);
                  setForm((prev) => {
                    const keepCurrentLoan =
                      !nextMandatory ||
                      nextMatchingLoans.some((loan) => loan.id === prev.loanId);
                    return {
                      ...prev,
                      paymentMode: nextMode,
                      bankAccountId: nextBankId,
                      loanId: keepCurrentLoan ? prev.loanId : '',
                    };
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.ProjectExpense.paymentModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bank Account *
              </label>
              <select
                required
                value={form.bankAccountId}
                onChange={(e) => {
                  const nextBankId = e.target.value;
                  const pickedRealBank = Boolean(nextBankId && nextBankId !== NO_BANK_VALUE);
                  const nextMode: ProjectExpensePaymentMode =
                    pickedRealBank && form.paymentMode === 'None'
                      ? 'Bank Transfer'
                      : form.paymentMode;
                  const nextMatchingLoans = getBorrowLoansForBank(nextBankId, nextMode);
                  const nextBankChanged = Boolean(
                    editingEntry &&
                      (nextMode === 'None' ? NO_BANK_VALUE : nextBankId) !== editInitialBankSelection,
                  );
                  const nextMandatory =
                    nextMatchingLoans.length > 0 &&
                    (!editingEntry || editPreviouslyHadBorrower || nextBankChanged);
                  setForm((prev) => {
                    const keepCurrentLoan =
                      !nextMandatory ||
                      nextMatchingLoans.some((loan) => loan.id === prev.loanId);
                    return {
                      ...prev,
                      bankAccountId: nextBankId,
                      paymentMode: nextMode,
                      status: pickedRealBank ? 'Paid' : prev.status,
                      loanId: keepCurrentLoan ? prev.loanId : '',
                    };
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select Bank Account</option>
                <option value={NO_BANK_VALUE}>None</option>
                {activeBankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {buildBankAccountLabel(b)} — {formatCurrency(b.openingBalance, currency)}
                  </option>
                ))}
              </select>
              {form.bankAccountId === NO_BANK_VALUE && (
                <p className="text-[11px] text-slate-500 mt-1">
                  No amount will be debited from Bank Accounts.
                </p>
              )}
              {form.status === 'Unpaid' && (
                <p className="text-[11px] text-amber-700 mt-1">
                  {form.bankAccountId === NO_BANK_VALUE
                    ? 'Borrower balance deduction applies once marked Paid.'
                    : 'Bank and borrower balance deductions apply once marked Paid.'}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.ProjectExpense.remarks.maxLength}
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                placeholder="Optional note or details"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Voucher / Bill No</label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.ProjectExpense.voucherNo.maxLength}
                value={form.voucherNo}
                onChange={(e) => setForm({ ...form, voucherNo: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Status *
              </label>
              <select
                required
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as '' | ProjectExpenseStatus })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select Status</option>
                {BLUEPRINT_LIMITS.ProjectExpense.statuses.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <OperatorMultiSelect
            operators={operators}
            selectedIds={form.operatorIds}
            onChange={(operatorIds, operatorNames) =>
              setForm((prev) => ({ ...prev, operatorIds, operatorNames }))
            }
            loading={operatorsLoading}
            disabled={saving}
          />

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Saving...' : editingEntry ? 'Save Changes' : 'Save Expense'}
            </button>
          </div>
        </form>
      </Modal>

      <AssignOperatorsModal
        target={assignTarget}
        operators={operators}
        loading={operatorsLoading}
        onClose={() => setAssignTarget(null)}
      />
    </div>
  );
}
