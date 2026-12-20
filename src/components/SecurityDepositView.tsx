import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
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
  updateSecurityDeposit,
  updateSecurityDepositStatus,
} from '../lib/firestoreService';
import { formatCurrency } from '../lib/format';
import { exportSecurityDepositsExcel } from '../lib/excelExport';
import { exportSecurityDepositsPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS, calculateSecurityAmount } from '../lib/validation';
import type {
  CurrencyCode,
  PurchaseOrder,
  SecurityDeposit,
  SecurityDepositStatus,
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
    subDivisionName: '',
    commencementDate: '',
    completionDate: '',
    cbNo: '',
    cbDate: '',
    mbPageNo: '',
    totalBillValue: '',
    status: 'Held' as SecurityDepositStatus,
    remarks: '',
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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

  const workOrderById = useMemo(() => {
    const map = new Map<string, WorkOrder>();
    for (const w of workOrders) {
      map.set(w.id, w);
    }
    return map;
  }, [workOrders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return securityDeposits
      .filter((e) => {
        if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
        if (woFilter !== 'ALL' && e.workOrderNo !== woFilter) return false;
        if (!q) return true;
        const clientName = e.workOrderId ? (workOrderById.get(e.workOrderId)?.clientName ?? '') : '';
        return (
          e.workOrderNo.toLowerCase().includes(q) ||
          clientName.toLowerCase().includes(q) ||
          e.poNumber.toLowerCase().includes(q) ||
          e.subDivisionName.toLowerCase().includes(q) ||
          e.cbNo.toLowerCase().includes(q) ||
          e.mbPageNo.toLowerCase().includes(q) ||
          e.remarks.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        (b.cbDate || b.commencementDate || b.completionDate).localeCompare(
          a.cbDate || a.commencementDate || a.completionDate,
        ),
      );
  }, [securityDeposits, workOrderById, search, statusFilter, woFilter]);

  const totals = useMemo(() => {
    const totalBill = filtered.reduce((s, e) => s + e.totalBillValue, 0);
    const totalSecurity = filtered.reduce((s, e) => s + e.securityAmount, 0);
    const heldSecurity = filtered
      .filter((e) => e.status === 'Held')
      .reduce((s, e) => s + e.securityAmount, 0);
    return { totalBill, totalSecurity, heldSecurity };
  }, [filtered]);

  const calculatedSecurityPreview = useMemo(
    () => calculateSecurityAmount(Number(form.totalBillValue || 0)),
    [form.totalBillValue],
  );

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
      subDivisionName: '',
      commencementDate: '',
      completionDate: '',
      cbNo: '',
      cbDate: '',
      mbPageNo: '',
      totalBillValue: '',
      status: 'Held',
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
      subDivisionName: entry.subDivisionName,
      commencementDate: entry.commencementDate,
      completionDate: entry.completionDate,
      cbNo: entry.cbNo,
      cbDate: entry.cbDate,
      mbPageNo: entry.mbPageNo,
      totalBillValue: String(entry.totalBillValue),
      status: entry.status,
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
    const fallbackPoNumber =
      selectedPo?.poNumber ?? (editingEntry && !form.poKey ? '' : editingEntry?.poNumber ?? '');
    if (!wo && !selectedPo) {
      setFormError(
        'Select at least one Work Order or Purchase Order (P.O.) to link this SD Money entry.',
      );
      return;
    }

    const totalBillValue = Number(form.totalBillValue || 0);
    if (!Number.isFinite(totalBillValue) || totalBillValue <= 0) {
      setFormError('Enter a valid Total Bill Value of Work greater than 0.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        workOrderId: wo?.id ?? selectedPo?.workOrderId ?? '',
        workOrderNo: wo?.workOrderNo ?? selectedPo?.workOrderNo ?? '',
        poId: selectedPo?.poId ?? '',
        poNumber: fallbackPoNumber,
        subDivisionName: form.subDivisionName,
        commencementDate: form.commencementDate,
        completionDate: form.completionDate,
        cbNo: form.cbNo,
        cbDate: form.cbDate,
        mbPageNo: form.mbPageNo,
        totalBillValue,
        status: form.status,
        remarks: form.remarks,
      };
      if (editingEntry) {
        await updateSecurityDeposit(editingEntry.id, payload);
      } else {
        await createSecurityDeposit(uid, payload);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to save SD Money record.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Bill Value of Work</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(totals.totalBill, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total 10% Security Amount</div>
          <div className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {formatCurrency(totals.totalSecurity, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Security Money Currently Held</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatCurrency(totals.heldSecurity, currency)}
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
              placeholder="Search WO, P.O., Sub-Division, C.B, MB..."
              className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md w-64"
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
            aria-label="Filter SD Money status"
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
            <span>Record SD Money</span>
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
                <th className="py-3 px-4">Name of Sub-Division</th>
                <th className="py-3 px-4 whitespace-nowrap">Commencement / Completion</th>
                <th className="py-3 px-4 whitespace-nowrap">C.B No & Date</th>
                <th className="py-3 px-4 whitespace-nowrap">MB Page No</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Bill Value</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">10% Security Amt</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 px-4 text-center text-slate-500">
                    {workOrders.length === 0 && purchaseOrders.length === 0
                      ? 'Create a Work Order or P.O. first, then record SD Money.'
                      : 'No SD Money entries match the current filter.'}
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => {
                  const isTerminal = entry.status === 'Released' || entry.status === 'Forfeited';
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors align-top">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-blue-700">
                          {entry.workOrderNo || '—'}
                        </div>
                        <div className="font-mono text-xs text-slate-600">
                          P.O.: {entry.poNumber || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-sm font-medium text-slate-900">
                          {entry.subDivisionName || '—'}
                        </div>
                        {entry.remarks && (
                          <div className="text-xs text-slate-500 mt-0.5 max-w-xs truncate">
                            {entry.remarks}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        <div>Start: {entry.commencementDate || '—'}</div>
                        <div className="text-slate-500">End: {entry.completionDate || '—'}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                        <div className="font-medium text-slate-900">{entry.cbNo || '—'}</div>
                        <div className="text-slate-500 tabular-nums">{entry.cbDate || '—'}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {entry.mbPageNo || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {formatCurrency(entry.totalBillValue, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-blue-700 whitespace-nowrap">
                        {formatCurrency(entry.securityAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            entry.status === 'Released'
                              ? 'text-emerald-700'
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
                                onClick={() =>
                                  updateSecurityDepositStatus(entry.id, 'Released', entry.remarks)
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded transition-colors cursor-pointer"
                                title="Mark Security Money Released"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Release</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditModal(entry)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                                title="Edit SD Money"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteSecurityDeposit(entry.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                            title="Delete SD Money"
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

      {/* Create / Edit SD Money Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingEntry
            ? `Edit SD Money — ${editingEntry.workOrderNo || editingEntry.poNumber}`
            : 'Record SD Money'
        }
        subtitle="Record bill value, auto-calculated 10% rounded security money, Sub-Division, C.B., and M.B. details."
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
                Client Name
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
                    {w.clientName ? `${w.clientName} (${w.workOrderNo})` : `${w.workOrderNo} — ${w.title}`}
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

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Name of Sub-Division *
            </label>
            <input
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.SecurityDeposit.subDivisionName.maxLength}
              value={form.subDivisionName}
              onChange={(e) => setForm({ ...form, subDivisionName: e.target.value })}
              placeholder="e.g., 33/11 KV Electrical Sub-Division"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Date of Commencement
              </label>
              <input
                type="date"
                value={form.commencementDate}
                onChange={(e) => setForm({ ...form, commencementDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Date of Completion
              </label>
              <input
                type="date"
                value={form.completionDate}
                onChange={(e) => setForm({ ...form, completionDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">C.B No</label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.SecurityDeposit.cbNo.maxLength}
                value={form.cbNo}
                onChange={(e) => setForm({ ...form, cbNo: e.target.value })}
                placeholder="e.g., CB-1104/26"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">CB Date</label>
              <input
                type="date"
                value={form.cbDate}
                onChange={(e) => setForm({ ...form, cbDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">MB Page No</label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.SecurityDeposit.mbPageNo.maxLength}
                value={form.mbPageNo}
                onChange={(e) => setForm({ ...form, mbPageNo: e.target.value })}
                placeholder="e.g., MB-14 / Pg 42"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Total Bill Value of Work *
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={form.totalBillValue}
                onChange={(e) => setForm({ ...form, totalBillValue: e.target.value })}
                placeholder="Enter total bill value"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                10% Security Amount (Round Off)
              </label>
              <div className="w-full px-3 py-2 text-sm font-mono font-bold tabular-nums bg-slate-50 border border-slate-200 rounded-md text-blue-700">
                {formatCurrency(calculatedSecurityPreview, currency)}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Auto-calculated at 10% of Total Bill Value (rounded off).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as SecurityDepositStatus })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.SecurityDeposit.statuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.SecurityDeposit.remarks.maxLength}
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                placeholder="Optional note or bill reference"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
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
              className="px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : editingEntry ? 'Save Changes' : 'Save SD Money'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
