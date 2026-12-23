import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Trash2,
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
import {
  BLUEPRINT_LIMITS,
  round2,
  suggestNextPettyCashVoucherNo,
  toNonNegNumber,
} from '../lib/validation';
import type {
  BankAccount,
  CurrencyCode,
  Loan,
  LoanExpense,
  PaymentMode,
  PettyCashEntry,
  PettyCashEntryType,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';

interface PettyCashViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  pettyCashEntries: PettyCashEntry[];
  bankAccounts: BankAccount[];
  loans: Loan[];
  loanExpenses: LoanExpense[];
  readOnly?: boolean;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const NO_BORROWER_VALUE = '__NONE__';

export function PettyCashView({
  uid,
  workspace,
  pettyCashEntries,
  bankAccounts,
  loans,
  loanExpenses,
  readOnly = false,
}: PettyCashViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | PettyCashEntryType>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [actionError, setActionError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<PettyCashEntry | null>(null);
  const [form, setForm] = useState({
    entryDate: todayIsoDate(),
    entryType: 'Cash Out' as PettyCashEntryType,
    category: BLUEPRINT_LIMITS.PettyCashEntry.categories[0] as string,
    title: '',
    partyName: '',
    amount: '',
    voucherNo: '',
    bankAccountId: '',
    loanId: '',
    remarks: '',
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts],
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

  // Compute running balance chronologically across all entries
  const { runningBalanceById, globalTotals } = useMemo(() => {
    const chronological = [...pettyCashEntries].sort((a, b) => {
      const cmp = a.entryDate.localeCompare(b.entryDate);
      if (cmp !== 0) return cmp;
      return a.id.localeCompare(b.id);
    });
    const balanceMap = new Map<string, number>();
    let running = 0;
    let totalIn = 0;
    let totalOut = 0;
    let countIn = 0;
    let countOut = 0;
    for (const entry of chronological) {
      if (entry.entryType === 'Cash In') {
        running = round2(running + entry.amount);
        totalIn = round2(totalIn + entry.amount);
        countIn += 1;
      } else {
        running = round2(running - entry.amount);
        totalOut = round2(totalOut + entry.amount);
        countOut += 1;
      }
      balanceMap.set(entry.id, running);
    }
    return {
      runningBalanceById: balanceMap,
      globalTotals: {
        balance: running,
        totalIn,
        totalOut,
        countIn,
        countOut,
        totalCount: pettyCashEntries.length,
      },
    };
  }, [pettyCashEntries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pettyCashEntries
      .filter((e) => {
        if (typeFilter !== 'ALL' && e.entryType !== typeFilter) return false;
        if (categoryFilter !== 'ALL' && e.category !== categoryFilter) return false;
        if (!q) return true;
        return (
          e.title.toLowerCase().includes(q) ||
          e.partyName.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q) ||
          e.voucherNo.toLowerCase().includes(q) ||
          e.remarks.toLowerCase().includes(q) ||
          (e.borrowerName || '').toLowerCase().includes(q) ||
          (e.bankAccountName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const cmp = b.entryDate.localeCompare(a.entryDate);
        if (cmp !== 0) return cmp;
        return b.id.localeCompare(a.id);
      });
  }, [pettyCashEntries, search, typeFilter, categoryFilter]);

  const getBankWithdrawalEffect = (entry: {
    entryType: PettyCashEntryType;
    bankAccountId?: string;
    amount: number;
  }) => {
    if (entry.entryType !== 'Cash In') return { bankAccountId: '', amount: 0 };
    const bankAccountId = String(entry.bankAccountId ?? '').trim();
    if (!bankAccountId) return { bankAccountId: '', amount: 0 };
    return { bankAccountId, amount: round2(entry.amount) };
  };

  const openCreateModal = (defaultType: PettyCashEntryType = 'Cash Out') => {
    setEditingEntry(null);
    setFormError(null);
    setForm({
      entryDate: todayIsoDate(),
      entryType: defaultType,
      category:
        defaultType === 'Cash In'
          ? 'Advance / Imprest'
          : BLUEPRINT_LIMITS.PettyCashEntry.categories[0],
      title: defaultType === 'Cash In' ? 'Petty Cash Replenishment' : '',
      partyName: '',
      amount: '',
      voucherNo: suggestNextPettyCashVoucherNo(pettyCashEntries),
      bankAccountId: '',
      loanId: '',
      remarks: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (entry: PettyCashEntry) => {
    setEditingEntry(entry);
    setFormError(null);
    setForm({
      entryDate: entry.entryDate,
      entryType: entry.entryType,
      category: entry.category,
      title: entry.title,
      partyName: entry.partyName,
      amount: String(entry.amount),
      voucherNo: entry.voucherNo,
      bankAccountId: entry.entryType === 'Cash In' ? entry.bankAccountId || '' : '',
      loanId: entry.entryType === 'Cash In' ? entry.loanId || NO_BORROWER_VALUE : '',
      remarks: entry.remarks,
    });
    setModalOpen(true);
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
      setFormError('Please enter particulars / title.');
      return;
    }

    const isNoBorrower = form.loanId === NO_BORROWER_VALUE;
    const selectedLoan =
      form.entryType === 'Cash In' && !isNoBorrower && form.loanId
        ? loans.find((l) => l.id === form.loanId)
        : undefined;
    if (form.entryType === 'Cash In' && !isNoBorrower && !selectedLoan) {
      setFormError('Borrower Name is required when adding cash.');
      return;
    }

    const existingLinkedLoanExpense = editingEntry
      ? loanExpenses.find((le) => le.projectExpenseId === editingEntry.id)
      : undefined;

    if (form.entryType === 'Cash In' && selectedLoan) {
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

    const nextBankId = form.entryType === 'Cash In' ? form.bankAccountId.trim() : '';
    const selectedBank = nextBankId ? bankAccounts.find((b) => b.id === nextBankId) : undefined;
    const bankAccountName = selectedBank ? buildBankAccountLabel(selectedBank) : '';

    const payload: Omit<PettyCashEntry, 'id' | 'ownerId'> = {
      entryDate: form.entryDate,
      entryType: form.entryType,
      category: form.category,
      title: form.title.trim(),
      partyName: form.partyName.trim(),
      amount,
      voucherNo: form.voucherNo.trim(),
      bankAccountId: nextBankId,
      bankAccountName,
      loanId: selectedLoan ? selectedLoan.id : '',
      borrowerName: selectedLoan ? selectedLoan.borrowerName : '',
      remarks: form.remarks.trim(),
    };

    const adjustments: { bankAccountId: string; delta: number }[] = [];
    if (editingEntry) {
      const prevEff = getBankWithdrawalEffect(editingEntry);
      if (prevEff.bankAccountId && prevEff.amount > 0) {
        adjustments.push({ bankAccountId: prevEff.bankAccountId, delta: prevEff.amount });
      }
    }
    const nextEff = getBankWithdrawalEffect(payload);
    if (nextEff.bankAccountId && nextEff.amount > 0) {
      adjustments.push({ bankAccountId: nextEff.bankAccountId, delta: -nextEff.amount });
    }

    // Validate net bank deductions upfront before saving entry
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
            `Insufficient balance in ${buildBankAccountLabel(account)}. Available: ${avail.toFixed(2)}, Required withdrawal: ${Math.abs(delta).toFixed(2)}.`,
          );
          return;
        }
      }
    }

    setSaving(true);
    try {
      let savedPettyCashId: string;
      if (editingEntry) {
        await updatePettyCashEntry(editingEntry.id, payload);
        savedPettyCashId = editingEntry.id;
      } else {
        savedPettyCashId = await createPettyCashEntry(uid, payload);
      }

      if (form.entryType === 'Cash In' && selectedLoan) {
        const loanExpPayload = {
          loanId: selectedLoan.id,
          borrowerName: selectedLoan.borrowerName,
          workOrderId: '',
          workOrderNo: '',
          clientName: 'Petty Cash',
          expenseDate: form.entryDate,
          expenseType: 'Misc Exp' as const,
          title: payload.title,
          paidTo: payload.partyName,
          projectExpenseId: savedPettyCashId,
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
      setFormError(err instanceof Error ? err.message : 'Unable to save petty cash entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entry: PettyCashEntry) => {
    setActionError(null);
    if (!window.confirm(`Delete petty cash entry "${entry.title}"?`)) return;
    const linkedLoanExpense = loanExpenses.find((le) => le.projectExpenseId === entry.id);
    try {
      await deletePettyCashEntry(entry.id);
      if (linkedLoanExpense) {
        await deleteLoanExpense(linkedLoanExpense.id);
      }
      const eff = getBankWithdrawalEffect(entry);
      if (eff.bankAccountId && eff.amount > 0) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          [{ bankAccountId: eff.bankAccountId, delta: eff.amount }],
          updateBankAccount,
          { allowFloorZero: true },
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete petty cash entry.');
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Date',
      'Type',
      'Category',
      'Particulars',
      'Paid To / Received From',
      'Voucher No',
      'Borrower Name',
      'Source Bank',
      'Cash In',
      'Cash Out',
      'Running Balance',
      'Remarks',
    ];
    const rows = filtered.map((entry) => [
      entry.entryDate,
      entry.entryType,
      entry.category,
      entry.title,
      entry.partyName || '',
      entry.voucherNo || '',
      entry.borrowerName || '',
      entry.bankAccountName || '',
      entry.entryType === 'Cash In' ? entry.amount.toFixed(2) : '',
      entry.entryType === 'Cash Out' ? entry.amount.toFixed(2) : '',
      (runningBalanceById.get(entry.id) ?? 0).toFixed(2),
      entry.remarks || '',
    ]);
    const csv = [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `petty-cash-ledger-${todayIsoDate()}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Current Petty Cash Balance</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              globalTotals.balance < 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {formatCurrency(globalTotals.balance, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {globalTotals.totalCount} total {globalTotals.totalCount === 1 ? 'entry' : 'entries'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Cash In (Replenished)</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatCurrency(globalTotals.totalIn, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {globalTotals.countIn} {globalTotals.countIn === 1 ? 'receipt' : 'receipts'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Cash Out (Spent)</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {formatCurrency(globalTotals.totalOut, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {globalTotals.countOut} {globalTotals.countOut === 1 ? 'expense' : 'expenses'}
          </div>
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
              placeholder="Search particulars, party, voucher..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'ALL' | PettyCashEntryType)}
            aria-label="Filter by Entry Type"
            className="w-full sm:w-auto min-w-0 px-2.5 sm:px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Types</option>
            <option value="Cash In">Cash In</option>
            <option value="Cash Out">Cash Out</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by Category"
            className="w-full sm:w-auto min-w-0 px-2.5 sm:px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Categories</option>
            {BLUEPRINT_LIMITS.PettyCashEntry.categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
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
          {!readOnly && (
            <>
              <button
                type="button"
                onClick={() => openCreateModal('Cash In')}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowDownLeft className="w-3.5 h-3.5" />
                <span>Add Cash</span>
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('Cash Out')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Record Expense</span>
              </button>
            </>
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
                <th className="py-3 px-4 whitespace-nowrap">Type</th>
                <th className="py-3 px-4">Particulars & Party</th>
                <th className="py-3 px-4 whitespace-nowrap">Category</th>
                <th className="py-3 px-4 whitespace-nowrap">Voucher / Bank</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Cash In</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Cash Out</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Balance</th>
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 8 : 9} className="py-12 px-4 text-center text-slate-500">
                    {readOnly
                      ? 'No petty cash entries recorded yet.'
                      : 'No petty cash entries recorded yet. Click "Add Cash" or "Record Expense" to begin tracking daily cash.'}
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => {
                  const isIn = entry.entryType === 'Cash In';
                  const runBal = runningBalanceById.get(entry.id) ?? 0;
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {entry.entryDate}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded border ${
                            isIn
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {isIn ? (
                            <ArrowDownLeft className="w-3 h-3" />
                          ) : (
                            <ArrowUpRight className="w-3 h-3" />
                          )}
                          {entry.entryType}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{entry.title}</div>
                        {entry.borrowerName && (
                          <div className="text-[11px] font-medium text-blue-700 mt-0.5">
                            Borrower: {entry.borrowerName}
                          </div>
                        )}
                        {entry.partyName && (
                          <div className="text-xs text-slate-500">
                            {isIn ? 'Received from' : 'Paid to'}: {entry.partyName}
                          </div>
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
                        {entry.bankAccountName && (
                          <div className="text-[11px] text-blue-700">{entry.bankAccountName}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                        {isIn ? formatCurrency(entry.amount, currency) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {!isIn ? formatCurrency(entry.amount, currency) : '—'}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                          runBal < 0 ? 'text-red-700' : 'text-slate-700'
                        }`}
                      >
                        {formatCurrency(runBal, currency)}
                      </td>
                      {!readOnly && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(entry)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                              title="Edit petty cash entry"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(entry)}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                              title="Delete petty cash entry"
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
        title={
          editingEntry
            ? `Edit Petty Cash — ${editingEntry.title}`
            : form.entryType === 'Cash In'
              ? 'Add Petty Cash (Cash In)'
              : 'Record Petty Cash Expense (Cash Out)'
        }
        subtitle="Track day-to-day office and site cash receipts, replenishments, and small disbursements."
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Entry Type *</label>
              <select
                value={form.entryType}
                onChange={(e) => {
                  const nextType = e.target.value as PettyCashEntryType;
                  setForm({
                    ...form,
                    entryType: nextType,
                    bankAccountId: nextType === 'Cash In' ? form.bankAccountId : '',
                    loanId: nextType === 'Cash In' ? form.loanId : '',
                    category:
                      nextType === 'Cash In' && !editingEntry
                        ? 'Advance / Imprest'
                        : form.category,
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Cash Out">Cash Out (Expense)</option>
                <option value="Cash In">Cash In (Replenishment)</option>
              </select>
            </div>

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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.PettyCashEntry.categories.map((cat) => (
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
              Particulars / Description *
            </label>
            <input
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.PettyCashEntry.title.maxLength}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder={
                form.entryType === 'Cash In'
                  ? 'e.g., Cash withdrawn for office petty cash'
                  : 'e.g., Tea & snacks, Auto fare, Printing'
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {form.entryType === 'Cash In' ? 'Received From' : 'Paid To'}
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.PettyCashEntry.partyName.maxLength}
                value={form.partyName}
                onChange={(e) => setForm({ ...form, partyName: e.target.value })}
                placeholder={form.entryType === 'Cash In' ? 'Bank / Person name' : 'Shop / Person name'}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Voucher No</label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.PettyCashEntry.voucherNo.maxLength}
                value={form.voucherNo}
                onChange={(e) => setForm({ ...form, voucherNo: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          {form.entryType === 'Cash In' && (
            <>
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
                  Select None to skip Loans &amp; Repayments, or pick a borrower to deduct from their loan balance.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Source Bank Account (Optional Withdrawal)
                </label>
                <select
                  value={form.bankAccountId}
                  onChange={(e) => setForm({ ...form, bankAccountId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">None (Cash in hand / External source)</option>
                  {activeBankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {buildBankAccountLabel(b)} — {formatCurrency(b.openingBalance, currency)}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Selecting a bank account deducts this replenishment from that bank balance.
                </p>
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <input
              type="text"
              maxLength={BLUEPRINT_LIMITS.PettyCashEntry.remarks.maxLength}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              placeholder="Optional note or reference"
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
              {saving ? 'Saving...' : editingEntry ? 'Save Changes' : 'Save Entry'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
