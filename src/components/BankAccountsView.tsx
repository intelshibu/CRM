import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Check,
  Copy,
  CreditCard,
  Pencil,
  Plus,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  createBankAccount,
  deleteBankAccount,
  updateBankAccount,
} from '../lib/firestoreService';
import { applyBankBalanceAdjustments, buildBankAccountLabel } from '../lib/bankBalance';
import { formatCurrency } from '../lib/format';
import { BLUEPRINT_LIMITS, round2 } from '../lib/validation';
import type {
  BankAccount,
  BankAccountStatus,
  BankAccountType,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';

interface BankAccountsViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  bankAccounts: BankAccount[];
  readOnly?: boolean;
}

interface BankAccountFormState {
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  branchName: string;
  accountType: BankAccountType;
  openingBalance: string;
  upiId: string;
  status: BankAccountStatus;
  remarks: string;
}

const EMPTY_FORM: BankAccountFormState = {
  bankName: '',
  accountHolderName: 'M/S Shiv Enterprise',
  accountNumber: '',
  ifscCode: '',
  branchName: '',
  accountType: 'Current',
  openingBalance: '',
  upiId: '',
  status: 'Active',
  remarks: '',
};

export function BankAccountsView({
  uid,
  workspace,
  bankAccounts,
  readOnly = false,
}: BankAccountsViewProps) {
  const currency = workspace?.currencyCode ?? 'INR';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | BankAccountStatus>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | BankAccountType>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BankAccount | null>(null);
  const [form, setForm] = useState<BankAccountFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<BankAccount | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [adjustTarget, setAdjustTarget] = useState<BankAccount | null>(null);
  const [adjustMode, setAdjustMode] = useState<'CREDIT' | 'DEBIT'>('CREDIT');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...bankAccounts]
      .filter((acc) => {
        if (statusFilter !== 'ALL' && acc.status !== statusFilter) return false;
        if (typeFilter !== 'ALL' && acc.accountType !== typeFilter) return false;
        if (!q) return true;
        return (
          acc.bankName.toLowerCase().includes(q) ||
          acc.accountHolderName.toLowerCase().includes(q) ||
          acc.accountNumber.toLowerCase().includes(q) ||
          acc.ifscCode.toLowerCase().includes(q) ||
          acc.branchName.toLowerCase().includes(q) ||
          acc.upiId.toLowerCase().includes(q) ||
          acc.remarks.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'Active' ? -1 : 1;
        return a.bankName.localeCompare(b.bankName);
      });
  }, [bankAccounts, search, statusFilter, typeFilter]);

  const summary = useMemo(() => {
    let activeCount = 0;
    let inactiveCount = 0;
    let activeBalance = 0;
    for (const acc of bankAccounts) {
      if (acc.status === 'Active') {
        activeCount += 1;
        activeBalance += Number(acc.openingBalance || 0);
      } else {
        inactiveCount += 1;
      }
    }
    return {
      total: bankAccounts.length,
      activeCount,
      inactiveCount,
      activeBalance: Math.round(activeBalance * 100) / 100,
    };
  }, [bankAccounts]);

  const openCreateModal = () => {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      accountHolderName: workspace?.companyName || 'M/S Shiv Enterprise',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (acc: BankAccount) => {
    setEditing(acc);
    setForm({
      bankName: acc.bankName,
      accountHolderName: acc.accountHolderName,
      accountNumber: acc.accountNumber,
      ifscCode: acc.ifscCode,
      branchName: acc.branchName,
      accountType: acc.accountType,
      openingBalance: String(acc.openingBalance ?? 0),
      upiId: acc.upiId,
      status: acc.status,
      remarks: acc.remarks,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const bankName = form.bankName.trim();
    const accountHolderName = form.accountHolderName.trim();
    const accountNumber = form.accountNumber.trim();
    const ifscCode = form.ifscCode.trim().toUpperCase();
    const openingBalance = Number(form.openingBalance || 0);

    if (!bankName) {
      setFormError('Bank Name is required.');
      return;
    }
    if (!accountHolderName) {
      setFormError('Account Holder Name is required.');
      return;
    }
    if (!accountNumber) {
      setFormError('Account Number is required.');
      return;
    }
    if (ifscCode.length < BLUEPRINT_LIMITS.BankAccount.ifscCode.minLength) {
      setFormError('Please enter a valid IFSC Code.');
      return;
    }
    if (!Number.isFinite(openingBalance) || openingBalance < 0) {
      setFormError('Opening / Current Balance must be zero or greater.');
      return;
    }

    const payload: Omit<BankAccount, 'id' | 'ownerId'> = {
      bankName,
      accountHolderName,
      accountNumber,
      ifscCode,
      branchName: form.branchName.trim(),
      accountType: form.accountType,
      openingBalance: Math.round(openingBalance * 100) / 100,
      upiId: form.upiId.trim(),
      status: form.status,
      remarks: form.remarks.trim(),
    };

    setSaving(true);
    try {
      if (editing) {
        await updateBankAccount(editing.id, payload);
      } else {
        await createBankAccount(uid, payload);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save bank account.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteBankAccount(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete bank account.');
    } finally {
      setDeleting(false);
    }
  };

  const openAdjustModal = (acc: BankAccount, mode: 'CREDIT' | 'DEBIT') => {
    setAdjustTarget(acc);
    setAdjustMode(mode);
    setAdjustAmount('');
    setAdjustError(null);
  };

  const handleConfirmAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setAdjustError(null);
    const amt = round2(Number(adjustAmount || 0));
    if (!Number.isFinite(amt) || amt <= 0) {
      setAdjustError('Amount must be greater than zero.');
      return;
    }
    const delta = adjustMode === 'CREDIT' ? amt : -amt;
    setAdjustSaving(true);
    try {
      await applyBankBalanceAdjustments(
        bankAccounts,
        [{ bankAccountId: adjustTarget.id, delta }],
        updateBankAccount,
      );
      setAdjustTarget(null);
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : 'Failed to update bank balance.');
    } finally {
      setAdjustSaving(false);
    }
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Bank Accounts</span>
            <Building2 className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {summary.total}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {summary.activeCount} active
            {summary.inactiveCount > 0 ? ` · ${summary.inactiveCount} inactive` : ''}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Active Balance</span>
            <Wallet className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {formatCurrency(summary.activeBalance, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Sum of balances across active accounts
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Active Accounts</span>
            <CreditCard className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {summary.activeCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Ready for billing & transactions
          </div>
        </div>
      </div>

      {/* Filter & Action Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <div className="relative w-full sm:w-64 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bank, holder, account, IFSC..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'ALL' | BankAccountType)}
            aria-label="Filter by account type"
            className="w-full sm:w-auto min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Types</option>
            {BLUEPRINT_LIMITS.BankAccount.accountTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | BankAccountStatus)}
            aria-label="Filter by account status"
            className="w-full sm:w-auto min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            {BLUEPRINT_LIMITS.BankAccount.statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Bank Account</span>
          </button>
        )}
      </div>

      {/* Accounts Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">Bank & Branch</th>
                <th className="py-3 px-4">Account Holder</th>
                <th className="py-3 px-4 whitespace-nowrap">Account Number</th>
                <th className="py-3 px-4 whitespace-nowrap">IFSC Code</th>
                <th className="py-3 px-4 whitespace-nowrap">Type</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Balance</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                {!readOnly && (
                  <th className="py-3 px-4 whitespace-nowrap">Credit / Debit</th>
                )}
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 7 : 9} className="py-10 px-4 text-center text-slate-500">
                    {bankAccounts.length === 0
                      ? readOnly
                        ? 'No bank accounts recorded yet.'
                        : 'No bank accounts added yet. Click "+ Add Bank Account" to add one.'
                      : 'No bank accounts match your current search or filters.'}
                  </td>
                </tr>
              ) : (
                filtered.map((acc) => {
                  const acctCopyKey = `acct-${acc.id}`;
                  const ifscCopyKey = `ifsc-${acc.id}`;
                  return (
                    <tr key={acc.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{acc.bankName}</div>
                        {acc.branchName && (
                          <div className="text-xs text-slate-500 mt-0.5">{acc.branchName}</div>
                        )}
                        {acc.remarks && (
                          <div className="text-[11px] text-slate-400 mt-0.5 max-w-xs truncate" title={acc.remarks}>
                            {acc.remarks}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-800">{acc.accountHolderName}</div>
                        {acc.upiId && (
                          <div className="text-xs text-slate-500 font-mono mt-0.5">{acc.upiId}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 font-mono tabular-nums text-slate-900">
                          <span>{acc.accountNumber}</span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(acc.accountNumber, acctCopyKey)}
                            className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
                            title="Copy Account Number"
                            aria-label={`Copy account number for ${acc.bankName}`}
                          >
                            {copiedKey === acctCopyKey ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 font-mono tabular-nums text-slate-700">
                          <span>{acc.ifscCode}</span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(acc.ifscCode, ifscCopyKey)}
                            className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
                            title="Copy IFSC Code"
                            aria-label={`Copy IFSC code for ${acc.bankName}`}
                          >
                            {copiedKey === ifscCopyKey ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-700">
                        {acc.accountType}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                        {formatCurrency(acc.openingBalance, currency)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                        <span
                          className={
                            acc.status === 'Active' ? 'text-emerald-700' : 'text-slate-500'
                          }
                        >
                          {acc.status}
                        </span>
                      </td>
                      {!readOnly && (
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openAdjustModal(acc, 'CREDIT')}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded transition-colors cursor-pointer"
                              title="Deposit / Credit money manually"
                              aria-label={`Deposit to ${acc.bankName}`}
                            >
                              <ArrowDownLeft className="w-3 h-3" />
                              <span>Deposit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openAdjustModal(acc, 'DEBIT')}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded transition-colors cursor-pointer"
                              title="Withdraw / Debit money manually"
                              aria-label={`Withdraw from ${acc.bankName}`}
                            >
                              <ArrowUpRight className="w-3 h-3" />
                              <span>Withdraw</span>
                            </button>
                          </div>
                        </td>
                      )}
                      {!readOnly && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(acc)}
                              className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                              title="Edit bank account"
                              aria-label={`Edit ${acc.bankName}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTarget(acc);
                              }}
                              className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                              title="Delete bank account"
                              aria-label={`Delete ${acc.bankName}`}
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

      {/* Add / Edit Bank Account Modal */}
      <Modal
        open={modalOpen}
        title={editing ? 'Edit Bank Account' : 'Add Bank Account'}
        subtitle="Store your firm's bank account details, IFSC code, and balance."
        onClose={() => !saving && setModalOpen(false)}
        maxWidth="max-w-2xl"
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
                Bank Name *
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.BankAccount.bankName.maxLength}
                value={form.bankName}
                onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                placeholder="e.g. Punjab National Bank"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Account Holder Name *
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.BankAccount.accountHolderName.maxLength}
                value={form.accountHolderName}
                onChange={(e) => setForm({ ...form, accountHolderName: e.target.value })}
                placeholder="e.g. M/S Shiv Enterprise"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Account Number *
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.BankAccount.accountNumber.maxLength}
                value={form.accountNumber}
                onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
                placeholder="e.g. 0853050021641"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                IFSC Code *
              </label>
              <input
                type="text"
                required
                minLength={BLUEPRINT_LIMITS.BankAccount.ifscCode.minLength}
                maxLength={BLUEPRINT_LIMITS.BankAccount.ifscCode.maxLength}
                value={form.ifscCode}
                onChange={(e) => setForm({ ...form, ifscCode: e.target.value.toUpperCase() })}
                placeholder="e.g. PUNB0085320"
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Branch Name
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.BankAccount.branchName.maxLength}
                value={form.branchName}
                onChange={(e) => setForm({ ...form, branchName: e.target.value })}
                placeholder="e.g. Ulubari Branch, Guwahati"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Account Type *
              </label>
              <select
                value={form.accountType}
                onChange={(e) =>
                  setForm({ ...form, accountType: e.target.value as BankAccountType })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.BankAccount.accountTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Balance ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.openingBalance}
                onChange={(e) => setForm({ ...form, openingBalance: e.target.value })}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                UPI ID (Optional)
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.BankAccount.upiId.maxLength}
                value={form.upiId}
                onChange={(e) => setForm({ ...form, upiId: e.target.value })}
                placeholder="e.g. shiv@upi"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Status *
              </label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as BankAccountStatus })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.BankAccount.statuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Remarks / Notes
            </label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.BankAccount.remarks.maxLength}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              placeholder="Optional notes (e.g. primary billing account, OD limit details...)"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={saving}
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-black hover:bg-red-600 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Saving...' : editing ? 'Save Bank Account' : 'Add Bank Account'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        title="Delete Bank Account"
        subtitle="This action cannot be undone."
        onClose={() => !deleting && setDeleteTarget(null)}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          {deleteError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {deleteError}
            </div>
          )}
          <p className="text-sm text-slate-700">
            Remove{' '}
            <span className="font-semibold text-slate-900">{deleteTarget?.bankName}</span>{' '}
            (<span className="font-mono">{deleteTarget?.accountNumber}</span>)?
          </p>
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="px-4 py-2 text-xs font-semibold text-white bg-black hover:bg-red-600 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              {deleting ? 'Deleting...' : 'Delete Account'}
            </button>
          </div>
        </div>
      </Modal>
      {/* Manual Credit (Deposit) / Debit (Withdrawal) Modal */}
      <Modal
        open={Boolean(adjustTarget)}
        title={adjustMode === 'CREDIT' ? 'Deposit / Credit Money' : 'Withdraw / Debit Money'}
        subtitle={
          adjustTarget
            ? `${buildBankAccountLabel(adjustTarget)} · Current Balance: ${formatCurrency(adjustTarget.openingBalance, currency)}`
            : ''
        }
        onClose={() => !adjustSaving && setAdjustTarget(null)}
        maxWidth="max-w-md"
      >
        {adjustTarget && (
          <form onSubmit={handleConfirmAdjust} className="space-y-4">
            {adjustError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                {adjustError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Transaction Type *
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAdjustMode('CREDIT');
                    setAdjustError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                    adjustMode === 'CREDIT'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <ArrowDownLeft className="w-3.5 h-3.5" />
                  <span>Deposit (Credit +)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdjustMode('DEBIT');
                    setAdjustError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                    adjustMode === 'DEBIT'
                      ? 'bg-red-600 text-white border-red-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>Withdraw (Debit −)</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Amount ({currency}) *
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                autoFocus
                value={adjustAmount}
                onChange={(e) => setAdjustAmount(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            {(() => {
              const currentBal = Number(adjustTarget.openingBalance) || 0;
              const enteredAmt = Math.max(0, round2(Number(adjustAmount || 0) || 0));
              const nextBal =
                adjustMode === 'CREDIT'
                  ? round2(currentBal + enteredAmt)
                  : round2(currentBal - enteredAmt);
              const isOverdraft = nextBal < -0.005;
              return (
                <div className="grid grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
                  <div>
                    <div className="text-[11px] text-slate-500">Current Balance</div>
                    <div className="text-sm font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                      {formatCurrency(currentBal, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">
                      {adjustMode === 'CREDIT' ? 'Deposit (+)' : 'Withdrawal (−)'}
                    </div>
                    <div
                      className={`text-sm font-mono tabular-nums font-medium mt-0.5 ${
                        adjustMode === 'CREDIT' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {adjustMode === 'CREDIT' ? '+' : '−'}
                      {formatCurrency(enteredAmt, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">New Balance</div>
                    <div
                      className={`text-sm font-mono tabular-nums font-bold mt-0.5 ${
                        isOverdraft ? 'text-red-700' : 'text-slate-900'
                      }`}
                    >
                      {formatCurrency(nextBal, currency)}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={adjustSaving}
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={adjustSaving}
                className={`px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 rounded-md transition-colors cursor-pointer ${
                  adjustMode === 'CREDIT'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-black hover:bg-red-600'
                }`}
              >
                {adjustSaving
                  ? 'Updating...'
                  : adjustMode === 'CREDIT'
                    ? 'Confirm Deposit'
                    : 'Confirm Withdrawal'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
