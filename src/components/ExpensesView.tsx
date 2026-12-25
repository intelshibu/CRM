import React, { useMemo, useState } from 'react';
import {
  FileDown,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  createLoanExpense,
  createPettyCashEntry,
  deleteLoanExpense,
  deletePettyCashEntry,
  updateBankAccount,
  updateLoanExpense,
  updatePettyCashEntry,
} from '../lib/firestoreService';
import { applyBankBalanceAdjustments, buildBankAccountLabel } from '../lib/bankBalance';
import { formatCurrency, todayIsoDate } from '../lib/format';
import { exportDailyExpensesPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS, round2, toNonNegNumber } from '../lib/validation';
import type {
  BankAccount,
  CurrencyCode,
  Loan,
  LoanExpense,
  PaymentMode,
  PettyCashEntry,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';
import type { WorkspaceMember } from '../types/domain';
import {
  AssignOperatorsModal,
  OperatorBadges,
  OperatorMultiSelect,
  getOperatorDisplayName,
  resolveOperatorSelection,
  type AssignOperatorsTarget,
} from './OperatorMultiSelect';

interface ExpensesViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  pettyCashEntries: PettyCashEntry[];
  bankAccounts: BankAccount[];
  loans: Loan[];
  loanExpenses: LoanExpense[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

function getEntryOperatorNames(entry: PettyCashEntry): string[] {
  if (Array.isArray(entry.operatorNames) && entry.operatorNames.length > 0) {
    return entry.operatorNames.filter((n) => String(n ?? '').trim().length > 0);
  }
  const single = String(entry.operatorName ?? '').trim();
  return single ? [single] : [];
}

const NO_LOAN_OPTION = '__NONE__';
const BANK_CASH_OPTION = '__CASH__';
const BANK_NONE_OPTION = '__NONE__';

const DAILY_EXPENSE_CATEGORIES = [
  'Office & Tea',
  'Local Conveyance',
  'Fuel',
  'Transportation',
  'Food & Refreshments',
  'Stationery & Print',
  'Site Misc',
  'Repairs & Maintenance',
  'Postage & Courier',
  'Utilities & Bills',
  'Official Expense',
  'Other',
] as const;

function suggestNextDailyExpenseVoucherNo(
  existing: { voucherNo?: string }[],
  year: number = new Date().getFullYear(),
): string {
  const pattern = new RegExp(`^DEXP-${year}-(\\d+)$`, 'i');
  let maxNum = 100;
  let foundYearMatch = false;
  for (const item of existing) {
    const match = pattern.exec((item.voucherNo || '').trim());
    if (match) {
      foundYearMatch = true;
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  const nextNum = foundYearMatch ? maxNum + 1 : Math.max(maxNum + 1, existing.length + 101);
  return `DEXP-${year}-${nextNum}`;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function ExpensesView({
  uid,
  workspace,
  pettyCashEntries,
  bankAccounts,
  loans,
  loanExpenses,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: ExpensesViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const today = todayIsoDate();
  const currentMonth = today.slice(0, 7);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<PettyCashEntry | null>(null);
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);
  const [form, setForm] = useState({
    entryDate: today,
    category: DAILY_EXPENSE_CATEGORIES[0] as string,
    title: '',
    partyName: '',
    amount: '',
    voucherNo: '',
    bankAccountId: '',
    loanId: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
    remarks: '',
  });
  const [customOperatorInput, setCustomOperatorInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const workspaceOperatorNameSet = useMemo(
    () => new Set(operators.map((op) => getOperatorDisplayName(op).toLowerCase())),
    [operators],
  );
  const customOperatorNames = useMemo(
    () => form.operatorNames.filter((n) => !workspaceOperatorNameSet.has(n.trim().toLowerCase())),
    [form.operatorNames, workspaceOperatorNameSet],
  );

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts],
  );

  // Only treat expense entries (Cash Out) as daily expenses; keep legacy Cash In hidden from totals so existing data is never lost
  const dailyExpenses = useMemo(
    () => pettyCashEntries.filter((entry) => entry.entryType !== 'Cash In'),
    [pettyCashEntries],
  );

  const categoryOptions = useMemo(() => {
    const set = new Set<string>(DAILY_EXPENSE_CATEGORIES);
    for (const entry of dailyExpenses) {
      if (entry.category && entry.category.trim()) {
        set.add(entry.category.trim());
      }
    }
    return Array.from(set);
  }, [dailyExpenses]);

  const existingLinkedLoanExpenseForEdit = useMemo(
    () =>
      editingEntry
        ? loanExpenses.find((le) => le.projectExpenseId === editingEntry.id) ?? null
        : null,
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

  const getBorrowLoansForBank = (bankId: string): Loan[] => {
    if (!bankId || bankId === BANK_CASH_OPTION || bankId === BANK_NONE_OPTION) return [];
    const bank = bankAccounts.find((b) => b.id === bankId);
    if (!bank) return [];
    const effectiveBalance = round2(
      (Number(bank.openingBalance) || 0) +
        (editingEntry && editingEntry.bankAccountId === bankId
          ? Number(editingEntry.amount) || 0
          : 0),
    );
    if (effectiveBalance <= 0.005) return [];
    return sortedLoans.filter((loan) => {
      if (loan.bankAccountId !== bankId) return false;
      const rem = loanRemainingById.get(loan.id) ?? loan.loanAmount;
      return rem > 0.005;
    });
  };

  const selectedFormBank = useMemo(() => {
    if (
      !form.bankAccountId ||
      form.bankAccountId === BANK_CASH_OPTION ||
      form.bankAccountId === BANK_NONE_OPTION
    ) {
      return null;
    }
    return bankAccounts.find((b) => b.id === form.bankAccountId) ?? null;
  }, [bankAccounts, form.bankAccountId]);

  const matchingBankBorrowLoans = useMemo(
    () => (selectedFormBank ? getBorrowLoansForBank(selectedFormBank.id) : []),
    [selectedFormBank, bankAccounts, sortedLoans, loanRemainingById, editingEntry],
  );

  const editInitialBankSelection = editingEntry
    ? editingEntry.bankAccountId ||
      (editingEntry.bankAccountName === 'None' ? BANK_NONE_OPTION : BANK_CASH_OPTION)
    : '';
  const bankChangedOnEdit = Boolean(
    editingEntry && form.bankAccountId !== editInitialBankSelection,
  );
  const isBorrowSelectionMandatory =
    matchingBankBorrowLoans.length > 0 &&
    (!editingEntry || Boolean(editingEntry.loanId) || bankChangedOnEdit);

  const globalTotals = useMemo(() => {
    let todayTotal = 0;
    let todayCount = 0;
    let monthTotal = 0;
    let monthCount = 0;
    let allTotal = 0;

    for (const entry of dailyExpenses) {
      const amt = Number(entry.amount) || 0;
      allTotal = round2(allTotal + amt);
      if (entry.entryDate === today) {
        todayTotal = round2(todayTotal + amt);
        todayCount += 1;
      }
      if ((entry.entryDate || '').startsWith(currentMonth)) {
        monthTotal = round2(monthTotal + amt);
        monthCount += 1;
      }
    }

    return {
      todayTotal,
      todayCount,
      monthTotal,
      monthCount,
      allTotal,
      allCount: dailyExpenses.length,
    };
  }, [dailyExpenses, today, currentMonth]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dailyExpenses
      .filter((e) => {
        if (categoryFilter !== 'ALL' && e.category !== categoryFilter) return false;
        if (fromDate && e.entryDate < fromDate) return false;
        if (toDate && e.entryDate > toDate) return false;
        if (!q) return true;
        return (
          e.title.toLowerCase().includes(q) ||
          e.partyName.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q) ||
          e.voucherNo.toLowerCase().includes(q) ||
          e.remarks.toLowerCase().includes(q) ||
          (e.borrowerName || '').toLowerCase().includes(q) ||
          (e.bankAccountName || '').toLowerCase().includes(q) ||
          (e.operatorName || '').toLowerCase().includes(q) ||
          getEntryOperatorNames(e).some((n) => n.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const cmp = b.entryDate.localeCompare(a.entryDate);
        if (cmp !== 0) return cmp;
        return b.id.localeCompare(a.id);
      });
  }, [dailyExpenses, search, categoryFilter, fromDate, toDate]);

  const filteredTotal = useMemo(
    () => round2(filtered.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0)),
    [filtered],
  );

  const hasFilters = Boolean(search.trim() || categoryFilter !== 'ALL' || fromDate || toDate);

  const clearFilters = () => {
    setSearch('');
    setCategoryFilter('ALL');
    setFromDate('');
    setToDate('');
  };

  const getBankDebitEffect = (entry: { bankAccountId?: string; amount: number }) => {
    const bankAccountId = String(entry.bankAccountId ?? '').trim();
    if (!bankAccountId) return { bankAccountId: '', amount: 0 };
    return { bankAccountId, amount: round2(entry.amount) };
  };

  const openCreateModal = () => {
    setEditingEntry(null);
    setFormError(null);
    setCustomOperatorInput('');
    setForm({
      entryDate: todayIsoDate(),
      category: DAILY_EXPENSE_CATEGORIES[0],
      title: '',
      partyName: '',
      amount: '',
      voucherNo: suggestNextDailyExpenseVoucherNo(dailyExpenses),
      bankAccountId: '',
      loanId: '',
      operatorIds: [],
      operatorNames: [],
      remarks: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (entry: PettyCashEntry) => {
    setEditingEntry(entry);
    setFormError(null);
    setCustomOperatorInput('');
    const existingIds =
      Array.isArray(entry.operatorIds) && entry.operatorIds.length > 0
        ? entry.operatorIds
        : entry.operatorId
          ? [entry.operatorId]
          : [];
    const existingNames = getEntryOperatorNames(entry);
    setForm({
      entryDate: entry.entryDate,
      category: entry.category,
      title: entry.title,
      partyName: entry.partyName,
      amount: String(entry.amount),
      voucherNo: entry.voucherNo,
      bankAccountId:
        entry.bankAccountId ||
        (entry.bankAccountName === 'None' ? BANK_NONE_OPTION : BANK_CASH_OPTION),
      loanId: entry.loanId || NO_LOAN_OPTION,
      operatorIds: existingIds,
      operatorNames: existingNames,
      remarks: entry.remarks,
    });
    setModalOpen(true);
  };

  const handleAddCustomOperator = () => {
    const trimmed = customOperatorInput
      .trim()
      .slice(0, BLUEPRINT_LIMITS.PettyCashEntry.operatorName.maxLength);
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    const matchedMember = operators.find(
      (op) => getOperatorDisplayName(op).toLowerCase() === lower,
    );
    if (matchedMember) {
      const nextIds = Array.from(new Set([...form.operatorIds, matchedMember.id]));
      const resolved = resolveOperatorSelection(operators, nextIds);
      const mergedNames = Array.from(new Set([...resolved.operatorNames, ...customOperatorNames]));
      setForm((prev) => ({
        ...prev,
        operatorIds: resolved.operatorIds,
        operatorNames: mergedNames,
      }));
    } else if (!form.operatorNames.some((n) => n.trim().toLowerCase() === lower)) {
      setForm((prev) => ({
        ...prev,
        operatorNames: [...prev.operatorNames, trimmed].slice(0, 50),
      }));
    }
    setCustomOperatorInput('');
  };

  const handleRemoveCustomOperator = (nameToRemove: string) => {
    const lower = nameToRemove.trim().toLowerCase();
    setForm((prev) => ({
      ...prev,
      operatorNames: prev.operatorNames.filter((n) => n.trim().toLowerCase() !== lower),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const amount = toNonNegNumber(form.amount);
    if (amount <= 0) {
      setFormError('Amount must be greater than zero.');
      return;
    }
    if (!form.title.trim()) {
      setFormError('Please enter expense description / particulars.');
      return;
    }

    const loanChoice = form.loanId.trim();
    if (!loanChoice) {
      setFormError('Please select a loan or choose None.');
      return;
    }
    const isNoLoan = loanChoice === NO_LOAN_OPTION;
    const selectedLoan = !isNoLoan ? loans.find((l) => l.id === loanChoice) : undefined;
    if (!isNoLoan && !selectedLoan) {
      setFormError('Selected loan was not found.');
      return;
    }

    const bankChoice = form.bankAccountId.trim();
    if (!bankChoice) {
      setFormError('Please select a payment bank account, Cash, or None.');
      return;
    }
    const isCashBank = bankChoice === BANK_CASH_OPTION;
    const isNoneBank = bankChoice === BANK_NONE_OPTION;
    const selectedBank =
      !isCashBank && !isNoneBank ? bankAccounts.find((b) => b.id === bankChoice) : undefined;
    if (!isCashBank && !isNoneBank && !selectedBank) {
      setFormError('Selected bank account was not found.');
      return;
    }

    const requiredBorrowLoans = selectedBank ? getBorrowLoansForBank(selectedBank.id) : [];
    const shouldEnforceBorrow =
      requiredBorrowLoans.length > 0 &&
      (!editingEntry || Boolean(editingEntry.loanId) || bankChoice !== editInitialBankSelection);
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

    const nextBankId = selectedBank ? selectedBank.id : '';
    const bankAccountName = selectedBank
      ? buildBankAccountLabel(selectedBank)
      : isNoneBank
        ? 'None'
        : 'Cash';

    const existingLinkedLoanExpense = editingEntry
      ? loanExpenses.find((le) => le.projectExpenseId === editingEntry.id)
      : undefined;

    if (selectedLoan) {
      const otherSpent = round2(
        loanExpenses
          .filter((le) => le.loanId === selectedLoan.id && le.id !== existingLinkedLoanExpense?.id)
          .reduce((s, le) => s + le.amount, 0),
      );
      const remaining = round2(selectedLoan.loanAmount - otherSpent);
      if (amount > remaining + 0.001) {
        setFormError(
          `Amount cannot exceed ${selectedLoan.borrowerName}'s remaining loan balance (${formatCurrency(Math.max(0, remaining), currency)}).`,
        );
        return;
      }
    }

    const pendingCustom = customOperatorInput
      .trim()
      .slice(0, BLUEPRINT_LIMITS.PettyCashEntry.operatorName.maxLength);
    const resolvedMemberOps = resolveOperatorSelection(
      operators,
      form.operatorIds,
      form.operatorNames,
    );
    const extraCustom = [...customOperatorNames, ...(pendingCustom ? [pendingCustom] : [])]
      .map((n) => n.trim())
      .filter(Boolean);
    const finalOperatorNames: string[] = [];
    const seenLower = new Set<string>();
    for (const name of [...resolvedMemberOps.operatorNames, ...extraCustom]) {
      const lower = name.toLowerCase();
      if (seenLower.has(lower)) continue;
      seenLower.add(lower);
      finalOperatorNames.push(name);
      if (finalOperatorNames.length >= 50) break;
    }
    const finalOperatorIds = resolvedMemberOps.operatorIds;
    const resolvedOperatorId = finalOperatorIds[0] ?? '';
    const resolvedOperatorName = finalOperatorNames
      .join(', ')
      .slice(0, BLUEPRINT_LIMITS.PettyCashEntry.operatorName.maxLength);

    const payload: Omit<PettyCashEntry, 'id' | 'ownerId'> = {
      entryDate: form.entryDate,
      entryType: 'Cash Out',
      category: form.category.trim() || DAILY_EXPENSE_CATEGORIES[0],
      title: form.title.trim(),
      partyName: form.partyName.trim(),
      amount,
      voucherNo: form.voucherNo.trim(),
      bankAccountId: nextBankId,
      bankAccountName,
      loanId: selectedLoan ? selectedLoan.id : '',
      borrowerName: selectedLoan ? selectedLoan.borrowerName : '',
      operatorId: resolvedOperatorId,
      operatorName: resolvedOperatorName,
      operatorIds: finalOperatorIds,
      operatorNames: finalOperatorNames,
      remarks: form.remarks.trim(),
    };

    const adjustments: { bankAccountId: string; delta: number }[] = [];
    if (editingEntry) {
      const prevEff = getBankDebitEffect(editingEntry);
      if (prevEff.bankAccountId && prevEff.amount > 0) {
        adjustments.push({ bankAccountId: prevEff.bankAccountId, delta: prevEff.amount });
      }
    }
    const nextEff = getBankDebitEffect(payload);
    if (nextEff.bankAccountId && nextEff.amount > 0) {
      adjustments.push({ bankAccountId: nextEff.bankAccountId, delta: -nextEff.amount });
    }

    if (adjustments.length > 0) {
      const netByBank = new Map<string, number>();
      for (const adj of adjustments) {
        netByBank.set(adj.bankAccountId, round2((netByBank.get(adj.bankAccountId) ?? 0) + adj.delta));
      }
      for (const [bankId, delta] of netByBank.entries()) {
        if (delta >= -0.005) continue;
        const account = bankAccounts.find((b) => b.id === bankId);
        if (!account) {
          setFormError('Selected bank account was not found.');
          return;
        }
        const avail = Number(account.openingBalance) || 0;
        if (avail + delta < -0.005) {
          setFormError(
            `Insufficient balance in ${buildBankAccountLabel(account)}. Available: ${avail.toFixed(2)}, Required debit: ${Math.abs(delta).toFixed(2)}.`,
          );
          return;
        }
      }
    }

    setSaving(true);
    try {
      let savedExpenseId: string;
      if (editingEntry) {
        await updatePettyCashEntry(editingEntry.id, payload);
        savedExpenseId = editingEntry.id;
      } else {
        savedExpenseId = await createPettyCashEntry(uid, payload);
      }

      if (selectedLoan) {
        const loanExpPayload = {
          loanId: selectedLoan.id,
          borrowerName: selectedLoan.borrowerName,
          workOrderId: '',
          workOrderNo: '',
          clientName: 'Daily Expenses',
          expenseDate: form.entryDate,
          expenseType:
            form.category === 'Official Expense'
              ? ('Official Expense' as const)
              : ('Misc Exp' as const),
          title: payload.title,
          paidTo: payload.partyName,
          projectExpenseId: savedExpenseId,
          amount,
          paymentMode: (nextBankId ? 'Bank Transfer' : 'Cash') as PaymentMode,
          bankAccountId: nextBankId,
          bankAccountName,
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

      if (adjustments.length > 0) {
        await applyBankBalanceAdjustments(bankAccounts, adjustments, updateBankAccount);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save expense.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entry: PettyCashEntry) => {
    setActionError(null);
    if (!window.confirm(`Delete expense "${entry.title}"?`)) return;
    const linkedLoanExpense = loanExpenses.find((le) => le.projectExpenseId === entry.id);
    try {
      await deletePettyCashEntry(entry.id);
      if (linkedLoanExpense) {
        await deleteLoanExpense(linkedLoanExpense.id);
      }
      const eff = getBankDebitEffect(entry);
      if (eff.bankAccountId && eff.amount > 0) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          [{ bankAccountId: eff.bankAccountId, delta: eff.amount }],
          updateBankAccount,
          { allowFloorZero: true },
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete expense.');
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Date',
      'Category',
      'Description',
      'Paid To',
      'Bill / Voucher No',
      'Bank Account',
      'Borrower Loan',
      'Operator Name',
      'Amount',
      'Remarks',
    ];
    const rows = filtered.map((entry) => [
      entry.entryDate,
      entry.category,
      entry.title,
      entry.partyName || '',
      entry.voucherNo || '',
      entry.bankAccountName || '',
      entry.borrowerName || '',
      getEntryOperatorNames(entry).join(', '),
      entry.amount.toFixed(2),
      entry.remarks || '',
    ]);
    const csv = [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `daily-expenses-${todayIsoDate()}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportPdf = () => {
    const filterParts: string[] = [`${filtered.length} ${filtered.length === 1 ? 'entry' : 'entries'}`];
    if (categoryFilter !== 'ALL') filterParts.push(`Category: ${categoryFilter}`);
    if (fromDate || toDate) {
      filterParts.push(`Date: ${fromDate || 'Start'} to ${toDate || 'Today'}`);
    }
    if (search.trim()) filterParts.push(`Search: "${search.trim()}"`);
    void exportDailyExpensesPdf(workspace, filtered, filterParts.join(' · '));
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Today&apos;s Expenses</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(globalTotals.todayTotal, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {globalTotals.todayCount} {globalTotals.todayCount === 1 ? 'entry' : 'entries'} today
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">This Month&apos;s Expenses</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {formatCurrency(globalTotals.monthTotal, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {globalTotals.monthCount} {globalTotals.monthCount === 1 ? 'entry' : 'entries'} this month
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {hasFilters ? 'Filtered Total Expenses' : 'Total Daily Expenses'}
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1">
            {formatCurrency(hasFilters ? filteredTotal : globalTotals.allTotal, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {hasFilters
              ? `${filtered.length} of ${globalTotals.allCount} shown`
              : `${globalTotals.allCount} total ${globalTotals.allCount === 1 ? 'expense' : 'expenses'}`}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4 min-w-0">
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 w-full xl:w-auto min-w-0">
          <div className="relative w-full sm:w-56 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search description, paid to..."
              className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by Category"
            className="w-full sm:w-auto min-w-0 px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Categories</option>
            {categoryOptions.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2 flex-wrap">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label="From Date"
              title="From Date"
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white text-slate-700"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="To Date"
              title="To Date"
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white text-slate-700"
            />
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileDown className="w-3.5 h-3.5 text-slate-700" />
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
                <th className="py-3 px-4 whitespace-nowrap">Date</th>
                <th className="py-3 px-4">Description &amp; Paid To</th>
                <th className="py-3 px-4 whitespace-nowrap">Category</th>
                <th className="py-3 px-4 whitespace-nowrap">Bill / Voucher &amp; Bank</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Amount</th>
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 5 : 6} className="py-12 px-4 text-center text-slate-500">
                    {readOnly
                      ? 'No daily expenses recorded yet.'
                      : 'No daily expenses found. Click "Record Expense" to add a daily expense.'}
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {entry.entryDate}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{entry.title}</div>
                      {entry.borrowerName && (
                        <div className="text-[11px] font-medium text-blue-700 mt-0.5">
                          Loan: {entry.borrowerName}
                        </div>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] text-slate-400">Operators:</span>
                        <OperatorBadges
                          names={getEntryOperatorNames(entry)}
                          canEdit={!readOnly}
                          onClick={() =>
                            setAssignTarget({
                              collection: 'petty-cash',
                              id: entry.id,
                              label: entry.title,
                              operatorIds:
                                Array.isArray(entry.operatorIds) && entry.operatorIds.length > 0
                                  ? entry.operatorIds
                                  : entry.operatorId
                                    ? [entry.operatorId]
                                    : [],
                              operatorNames: getEntryOperatorNames(entry),
                            })
                          }
                        />
                      </div>
                      {entry.partyName && (
                        <div className="text-xs text-slate-500">Paid to: {entry.partyName}</div>
                      )}
                      {entry.remarks && (
                        <div className="text-[11px] text-slate-400 mt-0.5">{entry.remarks}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                      {entry.category}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono text-xs text-slate-700">
                        {entry.voucherNo || '—'}
                      </div>
                      {entry.bankAccountName === 'None' ? (
                        <div className="text-[11px] text-slate-400">None</div>
                      ) : entry.bankAccountName && entry.bankAccountName !== 'Cash' ? (
                        <div className="text-[11px] text-blue-700">{entry.bankAccountName}</div>
                      ) : (
                        <div className="text-[11px] text-slate-400">Cash</div>
                      )}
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
                            title="Edit expense"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(entry)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                            title="Delete expense"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
            {filtered.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-800">
                  <td colSpan={4} className="py-3 px-4">
                    Total ({filtered.length} {filtered.length === 1 ? 'expense' : 'expenses'})
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                    {formatCurrency(filteredTotal, currency)}
                  </td>
                  {!readOnly && <td className="py-3 px-4" />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingEntry ? `Edit Expense — ${editingEntry.title}` : 'Record Daily Expense'}
        subtitle="Record day-to-day office, travel, stationery, site, and miscellaneous expenses."
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
              <input
                type="date"
                required
                value={form.entryDate}
                onChange={(e) => setForm({ ...form, entryDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Amount *</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bill / Voucher No
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.PettyCashEntry.voucherNo.maxLength}
                value={form.voucherNo}
                onChange={(e) => setForm({ ...form, voucherNo: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Description / Particulars *
            </label>
            <input
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.PettyCashEntry.title.maxLength}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g., Tea & snacks, Bike fuel, Auto fare, Printing"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Paid To</label>
            <input
              type="text"
              maxLength={BLUEPRINT_LIMITS.PettyCashEntry.partyName.maxLength}
              value={form.partyName}
              onChange={(e) => setForm({ ...form, partyName: e.target.value })}
              placeholder="Shop / Person / Vendor name"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="space-y-2">
            <OperatorMultiSelect
              label="Operators (Recorded For — Multi-Select)"
              operators={operators}
              selectedIds={form.operatorIds}
              onChange={(ids, names) => {
                const mergedNames = Array.from(new Set([...names, ...customOperatorNames]));
                setForm((prev) => ({
                  ...prev,
                  operatorIds: ids,
                  operatorNames: mergedNames,
                }));
              }}
              loading={operatorsLoading}
              disabled={saving}
              helperText="Select one or more operators for this expense. Leave empty for General Office."
            />

            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.PettyCashEntry.operatorName.maxLength}
                value={customOperatorInput}
                onChange={(e) => setCustomOperatorInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomOperator();
                  }
                }}
                placeholder="Or add a custom operator name..."
                className="flex-1 min-w-0 px-3 py-1.5 text-xs border border-slate-300 rounded-md"
              />
              <button
                type="button"
                disabled={saving || !customOperatorInput.trim()}
                onClick={handleAddCustomOperator}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 border border-slate-300 rounded-md cursor-pointer shrink-0"
              >
                Add
              </button>
            </div>

            {customOperatorNames.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {customOperatorNames.map((name) => (
                  <span
                    key={name}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-[11px] font-medium text-slate-700"
                  >
                    <span>{name}</span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleRemoveCustomOperator(name)}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                      title={`Remove "${name}"`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Payment Bank Account *
              </label>
              <select
                required
                value={form.bankAccountId}
                onChange={(e) => {
                  const nextBankId = e.target.value;
                  const nextMatchingLoans = getBorrowLoansForBank(nextBankId);
                  const nextBankChanged = Boolean(
                    editingEntry && nextBankId !== editInitialBankSelection,
                  );
                  const nextMandatory =
                    nextMatchingLoans.length > 0 &&
                    (!editingEntry || Boolean(editingEntry.loanId) || nextBankChanged);
                  setForm((prev) => {
                    const keepCurrentLoan =
                      !nextMandatory ||
                      nextMatchingLoans.some((loan) => loan.id === prev.loanId);
                    return {
                      ...prev,
                      bankAccountId: nextBankId,
                      loanId: keepCurrentLoan ? prev.loanId : '',
                    };
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select bank account...</option>
                <option value={BANK_CASH_OPTION}>Cash</option>
                <option value={BANK_NONE_OPTION}>None</option>
                {activeBankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {buildBankAccountLabel(b)} — {formatCurrency(b.openingBalance, currency)}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                Selecting a bank deducts this expense from its balance. Choose Cash or None for no bank deduction.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Deduct from Loan *
              </label>
              <select
                required
                value={form.loanId}
                onChange={(e) => setForm({ ...form, loanId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">
                  {isBorrowSelectionMandatory ? 'Select Borrow Account...' : 'Select loan...'}
                </option>
                <option value={NO_LOAN_OPTION} disabled={isBorrowSelectionMandatory}>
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
              {isBorrowSelectionMandatory && selectedFormBank && (
                <p className="text-[11px] text-amber-700 mt-1">
                  Compulsory: {buildBankAccountLabel(selectedFormBank)} has active Borrow Account balance (
                  {matchingBankBorrowLoans.map((l) => l.borrowerName).join(', ')}). Select a Borrow Account above.
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <input
              type="text"
              maxLength={BLUEPRINT_LIMITS.PettyCashEntry.remarks.maxLength}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              placeholder="Optional note or bill reference"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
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

      <AssignOperatorsModal
        target={assignTarget}
        operators={operators}
        loading={operatorsLoading}
        onClose={() => setAssignTarget(null)}
      />
    </div>
  );
}
