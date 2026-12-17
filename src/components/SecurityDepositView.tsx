import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  FileDown,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  createSecurityDeposit,
  deleteSecurityDeposit,
  recordSecurityDepositWithdrawal,
  updateSecurityDeposit,
} from '../lib/firestoreService';
import { formatCurrency, todayIsoDate } from '../lib/format';
import { exportSecurityDepositsExcel } from '../lib/excelExport';
import { exportSecurityDepositsPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type {
  CurrencyCode,
  PurchaseOrder,
  SecurityDeposit,
  SecurityDepositStatus,
  SecurityDepositType,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';

interface SecurityDepositViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  purchaseOrders: PurchaseOrder[];
  securityDeposits: SecurityDeposit[];
}

export function SecurityDepositView({
  uid,
  workspace,
  workOrders,
  purchaseOrders,
  securityDeposits,
}: SecurityDepositViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [woFilter, setWoFilter] = useState<string>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<SecurityDeposit | null>(null);
  const [form, setForm] = useState({
    workOrderId: '',
    poKey: '',
    instrumentNo: '',
    depositType: 'Bank Guarantee' as SecurityDepositType,
    depositedAmount: '',
    depositDate: todayIsoDate(),
    withdrawnAmount: '0',
    withdrawalDate: '',
    maturityDate: '',
    remarks: '',
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [withdrawEntry, setWithdrawEntry] = useState<SecurityDeposit | null>(null);
  const [withdrawForm, setWithdrawForm] = useState({
    withdrawnAmount: '',
    withdrawalDate: todayIsoDate(),
    status: 'Withdrawn' as SecurityDepositStatus,
    remarks: '',
  });

  const poOptions = useMemo(() => {
    const opts: {
      key: string;
      poId: string;
      poNumber: string;
      poDate: string;
      workOrderId: string;
      workOrderNo: string;
    }[] = [];

    for (const p of purchaseOrders) {
      opts.push({
        key: `po:${p.id}`,
        poId: p.id,
        poNumber: p.poNumber,
        poDate: p.poDate,
        workOrderId: p.workOrderId,
        workOrderNo: p.workOrderNo,
      });
    }

    for (const w of workOrders) {
      if (!w.poNumber) continue;
      const dup = opts.some(
        (o) => o.poNumber === w.poNumber && o.workOrderNo === w.workOrderNo,
      );
      if (!dup) {
        opts.push({
          key: `wo:${w.id}`,
          poId: '',
          poNumber: w.poNumber,
          poDate: w.poDate,
          workOrderId: w.id,
          workOrderNo: w.workOrderNo,
        });
      }
    }

    if (!form.workOrderId) return opts;
    const matching = opts.filter((o) => o.workOrderId === form.workOrderId);
    return matching.length > 0 ? matching : opts;
  }, [purchaseOrders, workOrders, form.workOrderId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return securityDeposits
      .filter((e) => {
        if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
        if (woFilter !== 'ALL' && e.workOrderNo !== woFilter) return false;
        if (!q) return true;
        return (
          e.workOrderNo.toLowerCase().includes(q) ||
          e.poNumber.toLowerCase().includes(q) ||
          e.instrumentNo.toLowerCase().includes(q) ||
          e.depositType.toLowerCase().includes(q) ||
          e.remarks.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.depositDate.localeCompare(a.depositDate));
  }, [securityDeposits, search, statusFilter, woFilter]);

  const totals = useMemo(() => {
    const deposited = filtered.reduce((s, e) => s + e.depositedAmount, 0);
    const withdrawn = filtered.reduce((s, e) => s + e.withdrawnAmount, 0);
    return { deposited, withdrawn, held: deposited - withdrawn };
  }, [filtered]);

  const openCreateModal = () => {
    const defaultWo = workOrders[0];
    const matchingLegacyPo = defaultWo
      ? purchaseOrders.find((p) => p.workOrderId === defaultWo.id)
      : purchaseOrders[0];
    const defaultPoKey = matchingLegacyPo
      ? `po:${matchingLegacyPo.id}`
      : defaultWo?.poNumber
      ? `wo:${defaultWo.id}`
      : '';
    setEditingEntry(null);
    setForm({
      workOrderId: defaultWo?.id ?? '',
      poKey: defaultPoKey,
      instrumentNo: `SD-${new Date().getFullYear()}-${String(securityDeposits.length + 201)}`,
      depositType: 'Bank Guarantee',
      depositedAmount: '',
      depositDate: todayIsoDate(),
      withdrawnAmount: '0',
      withdrawalDate: '',
      maturityDate: '',
      remarks: '',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (entry: SecurityDeposit) => {
    setEditingEntry(entry);
    let resolvedKey = '';
    if (entry.poId) {
      resolvedKey = `po:${entry.poId}`;
    } else if (entry.poNumber) {
      const woMatch = workOrders.find(
        (w) => w.poNumber === entry.poNumber && (!entry.workOrderId || w.id === entry.workOrderId),
      );
      if (woMatch) resolvedKey = `wo:${woMatch.id}`;
    }
    setForm({
      workOrderId: entry.workOrderId,
      poKey: resolvedKey,
      instrumentNo: entry.instrumentNo,
      depositType: entry.depositType,
      depositedAmount: String(entry.depositedAmount),
      depositDate: entry.depositDate,
      withdrawnAmount: String(entry.withdrawnAmount),
      withdrawalDate: entry.withdrawalDate,
      maturityDate: entry.maturityDate,
      remarks: entry.remarks,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const wo = workOrders.find((w) => w.id === form.workOrderId);
    const selectedPo = poOptions.find((o) => o.key === form.poKey);
    const fallbackPoNumber = selectedPo?.poNumber ?? (editingEntry && !form.poKey ? '' : editingEntry?.poNumber ?? '');
    if (!wo && !selectedPo) {
      setFormError('Select at least one Work Order or Purchase Order (P.O.) to link this Security Money Deposit.');
      return;
    }

    const dep = Number(form.depositedAmount || 0);
    const wth = Number(form.withdrawnAmount || 0);
    if (wth > dep) {
      setFormError('Withdrawn amount cannot exceed deposited amount.');
      return;
    }
    if (wth > 0 && !form.withdrawalDate) {
      setFormError('Please enter the Date of Withdrawn for the withdrawn amount.');
      return;
    }

    const derivedStatus: SecurityDepositStatus =
      wth === 0 ? 'Held' : wth >= dep ? 'Withdrawn' : 'Partially Withdrawn';

    setSaving(true);
    try {
      const payload = {
        workOrderId: wo?.id ?? selectedPo?.workOrderId ?? '',
        workOrderNo: wo?.workOrderNo ?? selectedPo?.workOrderNo ?? '',
        poId: selectedPo?.poId ?? '',
        poNumber: fallbackPoNumber,
        instrumentNo: form.instrumentNo,
        depositType: form.depositType,
        depositedAmount: dep,
        depositDate: form.depositDate,
        withdrawnAmount: wth,
        withdrawalDate: form.withdrawalDate,
        maturityDate: form.maturityDate,
        status: derivedStatus,
        remarks: form.remarks,
      };
      if (editingEntry) {
        await updateSecurityDeposit(editingEntry.id, payload);
      } else {
        await createSecurityDeposit(uid, payload);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save Security Money Deposit record.');
    } finally {
      setSaving(false);
    }
  };

  const openWithdrawModal = (entry: SecurityDeposit) => {
    setWithdrawEntry(entry);
    setWithdrawForm({
      withdrawnAmount: String(entry.depositedAmount),
      withdrawalDate: todayIsoDate(),
      status: 'Withdrawn',
      remarks: entry.remarks,
    });
    setFormError(null);
  };

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!withdrawEntry) return;
    setFormError(null);
    const amt = Number(withdrawForm.withdrawnAmount || 0);
    if (amt > withdrawEntry.depositedAmount) {
      setFormError('Total withdrawn amount cannot exceed deposited amount.');
      return;
    }
    if (!withdrawForm.withdrawalDate) {
      setFormError('Date of Withdrawn is required.');
      return;
    }

    const nextStatus: SecurityDepositStatus =
      withdrawForm.status === 'Forfeited'
        ? 'Forfeited'
        : amt >= withdrawEntry.depositedAmount
        ? 'Withdrawn'
        : amt > 0
        ? 'Partially Withdrawn'
        : 'Held';

    setSaving(true);
    try {
      await recordSecurityDepositWithdrawal(withdrawEntry.id, {
        withdrawnAmount: amt,
        withdrawalDate: withdrawForm.withdrawalDate,
        status: nextStatus,
        remarks: withdrawForm.remarks,
      });
      setWithdrawEntry(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to record Security Money Deposit withdrawal.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Security Money Deposited</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(totals.deposited, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Security Money Withdrawn</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatCurrency(totals.withdrawn, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Remaining Security Money Held</div>
          <div className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {formatCurrency(totals.held, currency)}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search WO No, P.O. No, BG/FDR..."
              className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md w-60"
            />
          </div>

          <select
            value={woFilter}
            onChange={(e) => setWoFilter(e.target.value)}
            aria-label="Filter by Work Order"
            className="px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Work Orders</option>
            {workOrders.map((w) => (
              <option key={w.id} value={w.workOrderNo}>
                {w.workOrderNo}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter Security Money Deposit status"
            className="px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            {BLUEPRINT_LIMITS.SecurityDeposit.statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => exportSecurityDepositsExcel(workspace, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => exportSecurityDepositsPdf(workspace, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            disabled={workOrders.length === 0 && purchaseOrders.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-40 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Record Security Money Deposit</span>
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Work Order & P.O.</th>
                <th className="py-3 px-4">Instrument & Type</th>
                <th className="py-3 px-4 whitespace-nowrap">Deposit Date</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Deposited</th>
                <th className="py-3 px-4 whitespace-nowrap">Date of Withdrawn</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Withdrawn</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Balance Held</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 px-4 text-center text-slate-500">
                    {workOrders.length === 0 && purchaseOrders.length === 0
                      ? 'Create a Work Order or P.O. first, then record a Security Money Deposit.'
                      : 'No Security Money Deposit entries match the current filter.'}
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => {
                  const balance = entry.depositedAmount - entry.withdrawnAmount;
                  const isTerminal = entry.status === 'Withdrawn' || entry.status === 'Forfeited';
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-blue-700">
                          {entry.workOrderNo || '—'}
                        </div>
                        <div className="font-mono text-xs text-slate-600">
                          P.O.: {entry.poNumber || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono text-xs font-medium text-slate-900">
                          {entry.instrumentNo}
                        </div>
                        <div className="text-xs text-slate-500">
                          {entry.depositType}
                          {entry.maturityDate ? ` · Maturity ${entry.maturityDate}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {entry.depositDate}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {formatCurrency(entry.depositedAmount, currency)}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {entry.withdrawalDate || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                        {formatCurrency(entry.withdrawnAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrency(balance, currency)}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            entry.status === 'Withdrawn'
                              ? 'text-emerald-700'
                              : entry.status === 'Partially Withdrawn'
                              ? 'text-blue-700'
                              : entry.status === 'Held'
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }`}
                        >
                          {isTerminal && <Lock className="w-3 h-3" />}
                          {entry.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {!isTerminal && (
                            <>
                              <button
                                type="button"
                                onClick={() => openWithdrawModal(entry)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                              >
                                <ArrowDownLeft className="w-3.5 h-3.5" />
                                <span>Withdraw</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditModal(entry)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                                title="Edit Security Money Deposit"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteSecurityDeposit(entry.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                            title="Delete Security Money Deposit"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Security Money Deposit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingEntry
            ? `Edit Security Money Deposit — ${editingEntry.instrumentNo}`
            : 'Record Security Money Deposit'
        }
        subtitle="Link to a Work Order and/or Purchase Order (P.O.) with deposit and withdrawal dates."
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
                Work Order Option
              </label>
              <select
                value={form.workOrderId}
                onChange={(e) => {
                  const nextWoId = e.target.value;
                  const nextWo = workOrders.find((w) => w.id === nextWoId);
                  const matchingPo = purchaseOrders.find((p) => p.workOrderId === nextWoId);
                  const nextPoKey = matchingPo
                    ? `po:${matchingPo.id}`
                    : nextWo?.poNumber
                    ? `wo:${nextWo.id}`
                    : form.poKey;
                  setForm({
                    ...form,
                    workOrderId: nextWoId,
                    poKey: nextPoKey,
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">None (Link by P.O. Only)</option>
                {workOrders.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.workOrderNo} — {w.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                P.O. Number Option
              </label>
              <select
                value={form.poKey}
                onChange={(e) => setForm({ ...form, poKey: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">None (Link by Work Order Only)</option>
                {poOptions.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.poNumber}
                    {p.poDate ? ` (${p.poDate})` : ''} — {p.workOrderNo}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Instrument / Ref No *
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.SecurityDeposit.instrumentNo.maxLength}
                value={form.instrumentNo}
                onChange={(e) => setForm({ ...form, instrumentNo: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Deposit Type *</label>
              <select
                value={form.depositType}
                onChange={(e) =>
                  setForm({ ...form, depositType: e.target.value as SecurityDepositType })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.SecurityDeposit.depositTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Deposit Date *</label>
              <input
                type="date"
                required
                value={form.depositDate}
                onChange={(e) => setForm({ ...form, depositDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Deposited Amount *
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={form.depositedAmount}
                onChange={(e) => setForm({ ...form, depositedAmount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Maturity / DLP Date
              </label>
              <input
                type="date"
                value={form.maturityDate}
                onChange={(e) => setForm({ ...form, maturityDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Withdrawn Amount
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.withdrawnAmount}
                onChange={(e) => setForm({ ...form, withdrawnAmount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Date of Withdrawn
              </label>
              <input
                type="date"
                value={form.withdrawalDate}
                onChange={(e) => setForm({ ...form, withdrawalDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.SecurityDeposit.remarks.maxLength}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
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
              className="px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : editingEntry ? 'Save Changes' : 'Save Security Money Deposit'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Withdraw Security Money Deposit Modal */}
      <Modal
        open={Boolean(withdrawEntry)}
        onClose={() => setWithdrawEntry(null)}
        title={`Record Security Money Deposit Withdrawal — ${withdrawEntry?.instrumentNo ?? ''}`}
        subtitle={`WO: ${withdrawEntry?.workOrderNo || '—'} · P.O.: ${
          withdrawEntry?.poNumber || '—'
        } · Deposited ${
          withdrawEntry ? formatCurrency(withdrawEntry.depositedAmount, currency) : ''
        }`}
      >
        <form onSubmit={handleWithdrawSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Cumulative Withdrawn Amount *
              </label>
              <input
                type="number"
                min="0"
                max={withdrawEntry?.depositedAmount}
                step="0.01"
                required
                value={withdrawForm.withdrawnAmount}
                onChange={(e) => setWithdrawForm({ ...withdrawForm, withdrawnAmount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Date of Withdrawn *
              </label>
              <input
                type="date"
                required
                value={withdrawForm.withdrawalDate}
                onChange={(e) => setWithdrawForm({ ...withdrawForm, withdrawalDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.SecurityDeposit.remarks.maxLength}
              value={withdrawForm.remarks}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, remarks: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setWithdrawEntry(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              {saving ? 'Updating...' : 'Confirm Withdrawal'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
