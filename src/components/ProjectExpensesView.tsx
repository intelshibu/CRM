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
  round2,
  suggestNextProjectExpenseVoucherNo,
} from '../lib/validation';
import { computeVendorSettlement } from '../lib/vendorSettlement';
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
  readOnly?: boolean;
}

function mapProjectCategoryToLoanExpenseType(category: string): LoanExpenseType {
  switch (category) {
    case 'Material Purchase':
      return 'Material Purchase';
    case 'Site Fuel & Transport':
      return 'Transportation';
    case 'Subcontractor':
      return 'Labour Payment';
    case 'Testing & Permits':
      return 'EMD';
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
  readOnly = false,
}: ProjectExpensesViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [woFilter, setWoFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ProjectExpenseStatus>('ALL');
  const [actionError, setActionError] = useState<string | null>(null);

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
    status: '' as '' | ProjectExpenseStatus,
    voucherNo: '',
    remarks: '',
  });
  const [vendorAllocMap, setVendorAllocMap] = useState<Record<string, string>>({});
  const [vendorSearch, setVendorSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts],
  );

  const vendorSettlement = useMemo(
    () => computeVendorSettlement(vendors, vendorTransactions, editingEntry?.id),
    [vendors, vendorTransactions, editingEntry?.id],
  );

  const sortedSelectableVendors = useMemo(() => {
    const q = vendorSearch.trim().toLowerCase();
    return [...vendors]
      .filter((v) => {
        if (!q) return true;
        return (
          v.vendorName.toLowerCase().includes(q) ||
          v.category.toLowerCase().includes(q) ||
          (vendorSettlement.byVendorId.get(v.id)?.unpaidPurchases ?? []).some((up) =>
            up.tx.referenceNo.toLowerCase().includes(q),
          )
        );
      })
      .sort((a, b) => {
        const aChecked = Object.prototype.hasOwnProperty.call(vendorAllocMap, a.id) ? 1 : 0;
        const bChecked = Object.prototype.hasOwnProperty.call(vendorAllocMap, b.id) ? 1 : 0;
        if (aChecked !== bChecked) return bChecked - aChecked;
        const aDue = vendorSettlement.byVendorId.get(a.id)?.remainingBalance ?? 0;
        const bDue = vendorSettlement.byVendorId.get(b.id)?.remainingBalance ?? 0;
        if ((aDue > 0.005) !== (bDue > 0.005)) return bDue - aDue;
        return a.vendorName.localeCompare(b.vendorName);
      });
  }, [vendors, vendorSearch, vendorSettlement, vendorAllocMap]);

  const selectedVendorCount = Object.keys(vendorAllocMap).length;
  const selectedVendorTotal = useMemo(
    () =>
      round2(
        Object.values(vendorAllocMap).reduce((s, val) => s + Math.max(0, Number(val) || 0), 0),
      ),
    [vendorAllocMap],
  );

  const loanRemainingById = useMemo(() => {
    const spent = new Map<string, number>();
    for (const le of loanExpenses) {
      if (!le.loanId) continue;
      spent.set(le.loanId, round2((spent.get(le.loanId) ?? 0) + le.amount));
    }
    const rem = new Map<string, number>();
    for (const loan of loans) {
      rem.set(loan.id, round2(loan.loanAmount - (spent.get(loan.id) ?? 0)));
    }
    return rem;
  }, [loans, loanExpenses]);

  const sortedLoans = useMemo(
    () => [...loans].sort((a, b) => b.loanDate.localeCompare(a.loanDate)),
    [loans],
  );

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
          clientName.toLowerCase().includes(q) ||
          linkedBorrower.toLowerCase().includes(q) ||
          linkedVendorNames.includes(q) ||
          e.category.toLowerCase().includes(q) ||
          e.voucherNo.toLowerCase().includes(q) ||
          entryStatus.toLowerCase().includes(q)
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
      status: '',
      voucherNo: suggestNextProjectExpenseVoucherNo(projectExpenses),
      remarks: '',
    });
    setVendorAllocMap({});
    setVendorSearch('');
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
    const initialVendorMap: Record<string, string> = {};
    const savedAllocs =
      entry.vendorAllocations && entry.vendorAllocations.length > 0
        ? entry.vendorAllocations
        : vendorTransactions
            .filter((t) => t.projectExpenseId === entry.id && t.txType === 'Payment')
            .map((t) => ({ vendorId: t.vendorId, vendorName: t.vendorName, amount: t.amount }));
    for (const a of savedAllocs) {
      if (a.vendorId && a.amount > 0) {
        initialVendorMap[a.vendorId] = String(a.amount);
      }
    }
    setVendorAllocMap(initialVendorMap);
    setVendorSearch('');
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
      status: entry.status === 'Unpaid' ? 'Unpaid' : 'Paid',
      voucherNo,
      remarks: entry.remarks,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const toggleVendorSelection = (vendor: Vendor) => {
    const prevTotal = round2(
      Object.values(vendorAllocMap).reduce((s, val) => s + Math.max(0, Number(val) || 0), 0),
    );
    const nextMap = { ...vendorAllocMap };
    if (Object.prototype.hasOwnProperty.call(nextMap, vendor.id)) {
      delete nextMap[vendor.id];
    } else {
      const due = Math.max(0, vendorSettlement.byVendorId.get(vendor.id)?.remainingBalance ?? 0);
      nextMap[vendor.id] = due > 0 ? String(due) : '';
    }
    const nextTotal = round2(
      Object.values(nextMap).reduce((s, val) => s + Math.max(0, Number(val) || 0), 0),
    );
    setVendorAllocMap(nextMap);
    setForm((prev) => {
      const currentAmt = Number(prev.amount || 0);
      const shouldAutoSync =
        prev.amount.trim() === '' || Math.abs(currentAmt - prevTotal) < 0.01;
      if (!shouldAutoSync) return prev;
      return { ...prev, amount: nextTotal > 0 ? String(nextTotal) : '' };
    });
  };

  const updateVendorAllocAmount = (vendorId: string, val: string) => {
    const prevTotal = round2(
      Object.values(vendorAllocMap).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0),
    );
    const nextMap = { ...vendorAllocMap, [vendorId]: val };
    const nextTotal = round2(
      Object.values(nextMap).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0),
    );
    setVendorAllocMap(nextMap);
    setForm((prev) => {
      const currentAmt = Number(prev.amount || 0);
      const shouldAutoSync =
        prev.amount.trim() === '' || Math.abs(currentAmt - prevTotal) < 0.01;
      if (!shouldAutoSync) return prev;
      return { ...prev, amount: nextTotal > 0 ? String(nextTotal) : '' };
    });
  };

  const clearVendorSelection = () => {
    const prevTotal = round2(
      Object.values(vendorAllocMap).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0),
    );
    setVendorAllocMap({});
    setForm((prev) => {
      const currentAmt = Number(prev.amount || 0);
      if (prevTotal > 0 && Math.abs(currentAmt - prevTotal) < 0.01) {
        return { ...prev, amount: '' };
      }
      return prev;
    });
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
    const selectedVendorAllocs: ProjectExpenseVendorAllocation[] = [];
    for (const vId of Object.keys(vendorAllocMap)) {
      const vendorObj = vendors.find((v) => v.id === vId);
      if (!vendorObj) continue;
      const vAmt = round2(Number(vendorAllocMap[vId] || 0));
      if (!Number.isFinite(vAmt) || vAmt <= 0) {
        setFormError(
          `Enter a valid payment amount greater than zero for ${vendorObj.vendorName}, or uncheck it.`,
        );
        return;
      }
      selectedVendorAllocs.push({
        vendorId: vendorObj.id,
        vendorName: vendorObj.vendorName,
        amount: vAmt,
      });
    }
    if (selectedVendorAllocs.length > BLUEPRINT_LIMITS.ProjectExpense.maxVendorAllocations) {
      setFormError(
        `You can select up to ${BLUEPRINT_LIMITS.ProjectExpense.maxVendorAllocations} vendors per expense.`,
      );
      return;
    }
    const vendorAllocTotal = round2(selectedVendorAllocs.reduce((s, item) => s + item.amount, 0));
    if (vendorAllocTotal > amount + 0.001) {
      setFormError(
        `Total selected vendor payment (${formatCurrency(vendorAllocTotal, currency)}) cannot exceed Expense Amount (${formatCurrency(amount, currency)}).`,
      );
      return;
    }

    const bankAccountName = selectedBank ? buildBankAccountLabel(selectedBank) : '';

    const payload: Omit<ProjectExpense, 'id' | 'ownerId'> = {
      workOrderId: wo.id,
      workOrderNo: wo.workOrderNo,
      expenseDate: form.expenseDate,
      category: form.category,
      title: form.title.trim(),
      paidTo: form.paidTo.trim(),
      amount,
      paymentMode: form.paymentMode,
      bankAccountId: selectedBank ? selectedBank.id : '',
      bankAccountName,
      loanId: selectedLoan ? selectedLoan.id : '',
      borrowerName: selectedLoan ? selectedLoan.borrowerName : '',
      vendorAllocations: selectedVendorAllocs,
      status: form.status,
      voucherNo: form.voucherNo.trim(),
      remarks: '',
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
          remarks: '',
        };
        if (existingLinkedLoanExpense) {
          await updateLoanExpense(existingLinkedLoanExpense.id, loanExpPayload);
        } else {
          await createLoanExpense(uid, loanExpPayload);
        }
      } else if (existingLinkedLoanExpense) {
        await deleteLoanExpense(existingLinkedLoanExpense.id);
      }

      // Sync Vendor Ledger Payment entries ONLY when Status is Paid.
      // CRITICAL: Leave bankAccountId empty ('') on the synced VendorTransaction so
      // Bank Accounts are debited ONLY ONCE (from Project Expenses above).
      const existingLinkedVendorTxs = editingEntry
        ? vendorTransactions.filter((t) => t.projectExpenseId === editingEntry.id)
        : [];
      const claimedTxIds = new Set<string>();

      if (payload.status === 'Paid' && selectedVendorAllocs.length > 0) {
        const syncedRefNo = clampString(
          payload.voucherNo || `EXP-${savedProjectExpenseId.slice(-8).toUpperCase()}`,
          BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength,
        );
        const syncedPaymentMode = clampString(
          form.paymentMode === 'None' ? 'Via Project Expense' : form.paymentMode,
          BLUEPRINT_LIMITS.VendorTransaction.paymentMode.maxLength,
        );
        const syncedDescription = clampString(
          `Paid via Project Expense: ${payload.title}${payload.bankAccountName ? ` (${payload.bankAccountName})` : ''}`,
          BLUEPRINT_LIMITS.VendorTransaction.description.maxLength,
        );

        for (const alloc of selectedVendorAllocs) {
          const matched = existingLinkedVendorTxs.find(
            (t) => t.vendorId === alloc.vendorId && !claimedTxIds.has(t.id),
          );
          if (matched) {
            claimedTxIds.add(matched.id);
            await updateVendorTransaction(matched.id, {
              workOrderNo: wo.workOrderNo,
              txType: 'Payment',
              txDate: form.expenseDate,
              amount: alloc.amount,
              baseAmount: 0,
              gstAmount: 0,
              referenceNo: syncedRefNo,
              paymentMode: syncedPaymentMode,
              bankAccountId: '',
              bankAccountName: '',
              projectExpenseId: savedProjectExpenseId,
              description: syncedDescription,
            });
          } else {
            await createVendorTransaction(uid, {
              vendorId: alloc.vendorId,
              vendorName: alloc.vendorName,
              workOrderNo: wo.workOrderNo,
              txType: 'Payment',
              txDate: form.expenseDate,
              amount: alloc.amount,
              baseAmount: 0,
              gstAmount: 0,
              referenceNo: syncedRefNo,
              paymentMode: syncedPaymentMode,
              bankAccountId: '',
              bankAccountName: '',
              projectExpenseId: savedProjectExpenseId,
              description: syncedDescription,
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
              placeholder="Search client, expense, payee..."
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
            {BLUEPRINT_LIMITS.ProjectExpense.categories.map((cat) => (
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
            <option value="ALL">All Statuses</option>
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
                <th className="py-3 px-4">Expense Particulars & Payee</th>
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
                      {entry.paidTo && (
                        <div className="text-xs text-slate-500">Paid to: {entry.paidTo}</div>
                      )}
                      {entry.vendorAllocations && entry.vendorAllocations.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          {entry.vendorAllocations.map((va) => (
                            <span
                              key={va.vendorId}
                              className={`inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded border ${
                                status === 'Paid'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {va.vendorName}: {formatCurrency(va.amount, currency)}
                            </span>
                          ))}
                        </div>
                      )}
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
                {BLUEPRINT_LIMITS.ProjectExpense.categories.map((cat) => (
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
              <option value="">Select Borrower Name</option>
              <option value={NO_BORROWER_VALUE}>None</option>
              {sortedLoans.map((loan) => {
                const rem = loanRemainingById.get(loan.id) ?? loan.loanAmount;
                return (
                  <option key={loan.id} value={loan.id}>
                    {loan.borrowerName} — Bal: {formatCurrency(rem, currency)} ({loan.loanDate})
                  </option>
                );
              })}
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              Required. Select None to skip Loans &amp; Repayments, or pick a borrower to deduct when Status is Paid.
            </p>
          </div>

          <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Vendor Name &amp; Payment Amount (Multiple Select)
                </label>
                <p className="text-[11px] text-slate-500">
                  Select one or more vendors to mark their purchase entries Paid in Vendor Ledger without double-debiting Bank Accounts.
                </p>
              </div>
              <button
                type="button"
                onClick={clearVendorSelection}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer transition-colors ${
                  selectedVendorCount === 0
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                None
              </button>
            </div>

            {vendors.length === 0 ? (
              <div className="text-xs text-slate-500 bg-white border border-slate-200 rounded px-3 py-2">
                No vendors added in Vendor Ledger yet.
              </div>
            ) : (
              <>
                {vendors.length > 4 && (
                  <input
                    type="text"
                    value={vendorSearch}
                    onChange={(e) => setVendorSearch(e.target.value)}
                    placeholder="Filter vendors or purchase bill ref..."
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                  />
                )}
                <div className="max-h-48 overflow-y-auto bg-white border border-slate-200 rounded divide-y divide-slate-100">
                  {sortedSelectableVendors.length === 0 ? (
                    <div className="px-3 py-2.5 text-xs text-slate-500">
                      No vendors match your filter.
                    </div>
                  ) : (
                    sortedSelectableVendors.map((vendor) => {
                      const isChecked = Object.prototype.hasOwnProperty.call(
                        vendorAllocMap,
                        vendor.id,
                      );
                      const summary = vendorSettlement.byVendorId.get(vendor.id);
                      const due = summary ? summary.remainingBalance : 0;
                      const unpaidBills = summary?.unpaidPurchases ?? [];
                      return (
                        <div
                          key={vendor.id}
                          className={`px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                            isChecked ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleVendorSelection(vendor)}
                              className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-slate-900">
                                  {vendor.vendorName}
                                </span>
                                <span
                                  className={`text-[11px] font-mono tabular-nums font-medium ${
                                    due > 0.005 ? 'text-red-700' : 'text-emerald-700'
                                  }`}
                                >
                                  {due > 0.005
                                    ? `Due: ${formatCurrency(due, currency)}`
                                    : due < -0.005
                                      ? `Advance: ${formatCurrency(Math.abs(due), currency)}`
                                      : 'Settled (Due: 0)'}
                                </span>
                              </div>
                              {unpaidBills.length > 0 && (
                                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                  Unpaid Purchase{unpaidBills.length > 1 ? 's' : ''}:{' '}
                                  {unpaidBills
                                    .slice(0, 3)
                                    .map(
                                      (up) =>
                                        `${up.tx.referenceNo} (${formatCurrency(up.dueAmount, currency)})`,
                                    )
                                    .join(', ')}
                                  {unpaidBills.length > 3 ? ` +${unpaidBills.length - 3} more` : ''}
                                </div>
                              )}
                            </div>
                          </label>
                          {isChecked && (
                            <div className="flex items-center gap-1.5 pl-6 sm:pl-0 shrink-0">
                              <span className="text-[11px] text-slate-500">Pay:</span>
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                required
                                value={vendorAllocMap[vendor.id] ?? ''}
                                onChange={(e) =>
                                  updateVendorAllocAmount(vendor.id, e.target.value)
                                }
                                placeholder="Amount"
                                aria-label={`Payment amount for ${vendor.vendorName}`}
                                className="w-28 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {selectedVendorCount > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-0.5">
                    <span className="font-medium text-slate-700">
                      {selectedVendorCount} vendor{selectedVendorCount === 1 ? '' : 's'} selected ·
                      Vendor Total:{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {formatCurrency(selectedVendorTotal, currency)}
                      </span>
                    </span>
                    {selectedVendorTotal > 0 &&
                      Math.abs(Number(form.amount || 0) - selectedVendorTotal) > 0.01 && (
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({ ...prev, amount: String(selectedVendorTotal) }))
                          }
                          className="px-2 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded font-medium cursor-pointer"
                        >
                          Set Expense Amount = {formatCurrency(selectedVendorTotal, currency)}
                        </button>
                      )}
                  </div>
                )}
              </>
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
                  setForm({
                    ...form,
                    paymentMode: nextMode,
                    bankAccountId: nextMode === 'None' ? NO_BANK_VALUE : form.bankAccountId,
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
                  setForm({
                    ...form,
                    bankAccountId: nextBankId,
                    paymentMode:
                      pickedRealBank && form.paymentMode === 'None'
                        ? 'Bank Transfer'
                        : form.paymentMode,
                    status: pickedRealBank ? 'Paid' : form.status,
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Paid To</label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.ProjectExpense.paidTo.maxLength}
                value={form.paidTo}
                onChange={(e) => setForm({ ...form, paidTo: e.target.value })}
                placeholder="Party / Agency name"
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
    </div>
  );
}
