import React, { useMemo, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  FileDown,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  createSecurityDeposit,
  deleteSecurityDeposit,
  updateSecurityDeposit,
  updateSecurityDepositStatus,
} from '../lib/firestoreService';
import { formatCurrency, formatDisplayDate } from '../lib/format';
import { exportSecurityDepositsExcel } from '../lib/excelExport';
import { exportSecurityDepositsPdf } from '../lib/pdfExport';
import {
  coerceCircleName,
  computeSdWithdrawalReminder,
  findMatchingInvoiceForSd,
  inferCircleFromInvoice,
  type SdWithdrawalReminder,
} from '../lib/sdReminder';
import { BLUEPRINT_LIMITS, calculateSecurityAmount } from '../lib/validation';
import type {
  CircleName,
  CurrencyCode,
  Invoice,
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
  invoices: Invoice[];
}

export function SecurityDepositView({
  uid,
  workspace,
  workOrders,
  purchaseOrders,
  securityDeposits,
  invoices,
}: SecurityDepositViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [woFilter, setWoFilter] = useState<string>('ALL');
  const [circleFilter, setCircleFilter] = useState<string>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<SecurityDeposit | null>(null);
  const [form, setForm] = useState({
    workOrderId: '',
    poKey: '',
    circleName: '' as CircleName,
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

  const workOrderById = useMemo(() => {
    const map = new Map<string, WorkOrder>();
    for (const w of workOrders) {
      map.set(w.id, w);
    }
    return map;
  }, [workOrders]);

  const allPoOptions = useMemo(() => {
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

    return opts;
  }, [purchaseOrders, workOrders]);

  const poOptions = useMemo(() => {
    if (!form.workOrderId) return allPoOptions;
    const matching = allPoOptions.filter((o) => o.workOrderId === form.workOrderId);
    return matching.length > 0 ? matching : allPoOptions;
  }, [allPoOptions, form.workOrderId]);

  const resolveMatchedInvoiceForForm = (workOrderId: string, poKey: string): Invoice | null => {
    const wo = workOrders.find((w) => w.id === workOrderId);
    const po = allPoOptions.find((o) => o.key === poKey);
    return findMatchingInvoiceForSd(
      {
        workOrderId: wo?.id ?? po?.workOrderId ?? '',
        workOrderNo: wo?.workOrderNo ?? po?.workOrderNo ?? '',
        poNumber: po?.poNumber ?? wo?.poNumber ?? '',
      },
      invoices,
    );
  };

  const formMatchedInvoice = useMemo(
    () => resolveMatchedInvoiceForForm(form.workOrderId, form.poKey),
    [form.workOrderId, form.poKey, workOrders, allPoOptions, invoices],
  );

  const formReminderPreview = useMemo(() => {
    const wo = workOrders.find((w) => w.id === form.workOrderId);
    const po = allPoOptions.find((o) => o.key === form.poKey);
    return computeSdWithdrawalReminder(
      {
        workOrderId: wo?.id ?? po?.workOrderId ?? '',
        workOrderNo: wo?.workOrderNo ?? po?.workOrderNo ?? '',
        poNumber: po?.poNumber ?? wo?.poNumber ?? '',
        circleName: form.circleName,
        completionDate: form.completionDate,
        status: form.status,
      },
      invoices,
    );
  }, [
    form.workOrderId,
    form.poKey,
    form.circleName,
    form.completionDate,
    form.status,
    workOrders,
    allPoOptions,
    invoices,
  ]);

  const enrichedEntries = useMemo(() => {
    return securityDeposits.map((entry) => ({
      entry,
      clientName: entry.workOrderId ? (workOrderById.get(entry.workOrderId)?.clientName ?? '') : '',
      reminder: computeSdWithdrawalReminder(entry, invoices),
    }));
  }, [securityDeposits, workOrderById, invoices]);

  const withdrawalAlerts = useMemo(() => {
    return enrichedEntries
      .filter(
        ({ entry, reminder }) =>
          entry.status === 'Held' && (reminder.state === 'due' || reminder.state === 'soon'),
      )
      .sort((a, b) => (a.reminder.daysRemaining ?? 0) - (b.reminder.daysRemaining ?? 0));
  }, [enrichedEntries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedEntries
      .filter(({ entry, clientName, reminder }) => {
        if (statusFilter !== 'ALL' && entry.status !== statusFilter) return false;
        if (woFilter !== 'ALL' && entry.workOrderNo !== woFilter) return false;
        if (circleFilter === 'UNSET' && reminder.circleName !== '') return false;
        if (
          circleFilter !== 'ALL' &&
          circleFilter !== 'UNSET' &&
          reminder.circleName !== circleFilter
        ) {
          return false;
        }
        if (!q) return true;
        return (
          entry.workOrderNo.toLowerCase().includes(q) ||
          clientName.toLowerCase().includes(q) ||
          reminder.circleName.toLowerCase().includes(q) ||
          entry.poNumber.toLowerCase().includes(q) ||
          entry.subDivisionName.toLowerCase().includes(q) ||
          entry.cbNo.toLowerCase().includes(q) ||
          entry.mbPageNo.toLowerCase().includes(q) ||
          entry.remarks.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aDate = a.entry.cbDate || a.entry.commencementDate || a.reminder.completionDate;
        const bDate = b.entry.cbDate || b.entry.commencementDate || b.reminder.completionDate;
        return bDate.localeCompare(aDate);
      });
  }, [enrichedEntries, search, statusFilter, woFilter, circleFilter]);

  const filteredEntriesOnly = useMemo(() => filtered.map((x) => x.entry), [filtered]);

  const totals = useMemo(() => {
    const totalBill = filtered.reduce((s, x) => s + x.entry.totalBillValue, 0);
    const totalSecurity = filtered.reduce((s, x) => s + x.entry.securityAmount, 0);
    const heldSecurity = filtered
      .filter((x) => x.entry.status === 'Held')
      .reduce((s, x) => s + x.entry.securityAmount, 0);
    const alertEntries = filtered.filter(
      (x) =>
        x.entry.status === 'Held' &&
        (x.reminder.state === 'due' || x.reminder.state === 'soon'),
    );
    const dueSecurity = alertEntries.reduce((s, x) => s + x.entry.securityAmount, 0);
    return {
      totalBill,
      totalSecurity,
      heldSecurity,
      dueCount: alertEntries.length,
      dueSecurity,
    };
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
    const matchedInv = resolveMatchedInvoiceForForm(defaultWo?.id ?? '', defaultPoKey);
    const inferredCircle = matchedInv ? inferCircleFromInvoice(matchedInv) : '';

    setEditingEntry(null);
    setForm({
      workOrderId: defaultWo?.id ?? '',
      poKey: defaultPoKey,
      circleName: inferredCircle,
      subDivisionName: '',
      commencementDate: '',
      completionDate: matchedInv?.dateOfCompletion ?? '',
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
    const matchedInv = findMatchingInvoiceForSd(entry, invoices);
    const resolvedCircle =
      coerceCircleName(entry.circleName) ||
      (matchedInv ? inferCircleFromInvoice(matchedInv) : '');
    const resolvedCompletion = entry.completionDate || matchedInv?.dateOfCompletion || '';

    setForm({
      workOrderId: entry.workOrderId,
      poKey: resolvedKey,
      circleName: resolvedCircle,
      subDivisionName: entry.subDivisionName,
      commencementDate: entry.commencementDate,
      completionDate: resolvedCompletion,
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
        'Select at least one Client / Work Order or Purchase Order (P.O.) to link this SD Money entry.',
      );
      return;
    }

    const totalBillValue = Number(form.totalBillValue || 0);
    if (!Number.isFinite(totalBillValue) || totalBillValue <= 0) {
      setFormError('Enter a valid Total Bill Value of Work greater than 0.');
      return;
    }

    const resolvedCompletionDate =
      form.completionDate.trim() || formMatchedInvoice?.dateOfCompletion?.trim() || '';

    setSaving(true);
    try {
      const payload = {
        workOrderId: wo?.id ?? selectedPo?.workOrderId ?? '',
        workOrderNo: wo?.workOrderNo ?? selectedPo?.workOrderNo ?? '',
        poId: selectedPo?.poId ?? '',
        poNumber: fallbackPoNumber,
        circleName: coerceCircleName(form.circleName),
        subDivisionName: form.subDivisionName,
        commencementDate: form.commencementDate,
        completionDate: resolvedCompletionDate,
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

  const renderReminderBadge = (reminder: SdWithdrawalReminder) => {
    if (reminder.state === 'released') {
      return <span className="text-xs font-medium text-emerald-700">Released</span>;
    }
    if (reminder.state === 'forfeited') {
      return <span className="text-xs font-medium text-red-700">Forfeited</span>;
    }
    if (reminder.state === 'missing-circle' || reminder.state === 'missing-completion') {
      return (
        <div className="text-xs text-slate-500">
          {reminder.label}
        </div>
      );
    }

    const toneCls =
      reminder.state === 'due'
        ? 'text-red-700 font-semibold'
        : reminder.state === 'soon'
          ? 'text-amber-700 font-semibold'
          : 'text-slate-600';

    return (
      <div className="space-y-0.5">
        <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
          Due: {formatDisplayDate(reminder.dueDate)}
        </div>
        <div className={`text-[11px] ${toneCls}`}>
          {reminder.label} ({reminder.retentionLabel})
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
        <div
          className={`border rounded-lg p-4 ${
            totals.dueCount > 0
              ? 'bg-amber-50/80 border-amber-200'
              : 'bg-white border-slate-200'
          }`}
        >
          <div className="text-xs text-slate-600">Withdrawal Reminders (Due / ≤30d)</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              totals.dueCount > 0 ? 'text-amber-800' : 'text-slate-900'
            }`}
          >
            {formatCurrency(totals.dueSecurity, currency)}
          </div>
          <div className="text-[11px] text-slate-600 mt-0.5">
            {totals.dueCount} {totals.dueCount === 1 ? 'deposit' : 'deposits'} ready or due soon
          </div>
        </div>
      </div>

      {/* Withdrawal Reminder Banner */}
      {withdrawalAlerts.length > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-lg p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
            <Bell className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Timely Withdrawal Reminder — {withdrawalAlerts.length}{' '}
              {withdrawalAlerts.length === 1 ? 'SD Money entry' : 'SD Money entries'} eligible or
              due within 30 days (GEC-I: 1 Yr · GEC-II: 1.5 Yr from Date of Completion)
            </span>
          </div>
          <div className="divide-y divide-amber-200/70 bg-white/80 border border-amber-200/80 rounded-md">
            {withdrawalAlerts.slice(0, 5).map(({ entry, clientName, reminder }) => (
              <div
                key={entry.id}
                className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-900">
                    {clientName ? `${clientName} · ` : ''}
                    <span className="font-mono text-blue-700">{entry.workOrderNo || entry.poNumber}</span>
                    {reminder.circleName && (
                      <span className="ml-2 font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-800">
                        {reminder.circleName} ({reminder.retentionLabel})
                      </span>
                    )}
                  </div>
                  <div className="text-slate-600 font-mono tabular-nums">
                    Completed {formatDisplayDate(reminder.completionDate)}
                    {reminder.matchedInvoiceNo ? ` (Invoice ${reminder.matchedInvoiceNo})` : ''} ·
                    Due {formatDisplayDate(reminder.dueDate)} ·{' '}
                    <span
                      className={
                        reminder.state === 'due'
                          ? 'text-red-700 font-semibold'
                          : 'text-amber-700 font-semibold'
                      }
                    >
                      {reminder.label}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {formatCurrency(entry.securityAmount, currency)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateSecurityDepositStatus(entry.id, 'Released', entry.remarks)
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Mark Released</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search client, WO, Circle, P.O., C.B..."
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
                {w.clientName ? `${w.clientName} (${w.workOrderNo})` : w.workOrderNo}
              </option>
            ))}
          </select>

          <select
            value={circleFilter}
            onChange={(e) => setCircleFilter(e.target.value)}
            aria-label="Filter by Circle Name"
            className="px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Circles</option>
            <option value="GEC-I">GEC-I (1 Yr)</option>
            <option value="GEC-II">GEC-II (1.5 Yr)</option>
            <option value="UNSET">Circle Not Set</option>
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
            onClick={() => exportSecurityDepositsExcel(workspace, filteredEntriesOnly, invoices)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() =>
              exportSecurityDepositsPdf(workspace, filteredEntriesOnly, undefined, invoices)
            }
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
                <th className="py-3 px-4 whitespace-nowrap">Client / Work Order & P.O.</th>
                <th className="py-3 px-4 whitespace-nowrap">Circle</th>
                <th className="py-3 px-4">Name of Sub-Division</th>
                <th className="py-3 px-4 whitespace-nowrap">Commencement / Completion</th>
                <th className="py-3 px-4 whitespace-nowrap">Withdrawal Reminder</th>
                <th className="py-3 px-4 whitespace-nowrap">C.B No & MB Page</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Bill / 10% Security</th>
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
                filtered.map(({ entry, clientName, reminder }) => {
                  const isTerminal = entry.status === 'Released' || entry.status === 'Forfeited';
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors align-top">
                      <td className="py-3 px-4 whitespace-nowrap">
                        {clientName && (
                          <div className="text-xs font-semibold text-slate-900 mb-0.5">
                            {clientName}
                          </div>
                        )}
                        <div className="font-mono text-xs font-semibold text-blue-700">
                          {entry.workOrderNo || '—'}
                        </div>
                        <div className="font-mono text-xs text-slate-600">
                          P.O.: {entry.poNumber || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {reminder.circleName ? (
                          <div>
                            <div className="font-mono text-xs font-semibold text-slate-900">
                              {reminder.circleName}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {reminder.retentionLabel} hold
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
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
                        <div className="text-slate-700">
                          End: {reminder.completionDate || '—'}
                        </div>
                        {reminder.completionSource === 'invoice' && reminder.matchedInvoiceNo && (
                          <div className="text-[11px] text-blue-700 font-sans">
                            Inv: {reminder.matchedInvoiceNo}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {renderReminderBadge(reminder)}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                        <div className="font-medium text-slate-900">{entry.cbNo || '—'}</div>
                        <div className="text-slate-500 tabular-nums">{entry.cbDate || '—'}</div>
                        <div className="text-slate-600">{entry.mbPageNo || '—'}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-xs text-slate-600">
                          {formatCurrency(entry.totalBillValue, currency)}
                        </div>
                        <div className="text-sm font-semibold text-blue-700">
                          {formatCurrency(entry.securityAmount, currency)}
                        </div>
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
        subtitle="Select Circle (GEC-I / GEC-II) to calculate 1 Yr or 1.5 Yr withdrawal reminders from the Date of Completion."
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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
                  const matchedInv = resolveMatchedInvoiceForForm(nextWoId, nextPoKey);
                  const nextCircle =
                    (matchedInv ? inferCircleFromInvoice(matchedInv) : '') || form.circleName;
                  const nextCompletion =
                    matchedInv?.dateOfCompletion || (!editingEntry ? '' : form.completionDate);

                  setForm({
                    ...form,
                    workOrderId: nextWoId,
                    poKey: nextPoKey,
                    circleName: nextCircle,
                    completionDate: nextCompletion,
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
                onChange={(e) => {
                  const nextPoKey = e.target.value;
                  const matchedInv = resolveMatchedInvoiceForForm(form.workOrderId, nextPoKey);
                  const nextCircle =
                    (matchedInv ? inferCircleFromInvoice(matchedInv) : '') || form.circleName;
                  const nextCompletion =
                    matchedInv?.dateOfCompletion || form.completionDate;
                  setForm({
                    ...form,
                    poKey: nextPoKey,
                    circleName: nextCircle,
                    completionDate: nextCompletion,
                  });
                }}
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

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Circle Name
              </label>
              <select
                value={form.circleName}
                onChange={(e) =>
                  setForm({ ...form, circleName: coerceCircleName(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select Circle</option>
                <option value="GEC-I">GEC-I (1 Yr Reminder)</option>
                <option value="GEC-II">GEC-II (1.5 Yr Reminder)</option>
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
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">
                  Date of Completion
                </label>
                {formMatchedInvoice?.dateOfCompletion && (
                  <button
                    type="button"
                    onClick={() => {
                      const inferred = inferCircleFromInvoice(formMatchedInvoice);
                      setForm({
                        ...form,
                        completionDate: formMatchedInvoice.dateOfCompletion,
                        circleName: form.circleName || inferred,
                      });
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Fetch from Invoice ({formMatchedInvoice.invoiceNo})</span>
                  </button>
                )}
              </div>
              <input
                type="date"
                value={form.completionDate}
                onChange={(e) => setForm({ ...form, completionDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          {/* Live Withdrawal Reminder Preview */}
          <div className="bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="font-medium text-slate-700">
                Withdrawal Reminder Preview
                {formReminderPreview.circleName
                  ? ` (${formReminderPreview.circleName} · ${formReminderPreview.retentionLabel})`
                  : ''}
              </div>
              <div className="text-slate-500">
                {formReminderPreview.completionSource === 'manual'
                  ? `Using inserted Date of Completion: ${formatDisplayDate(formReminderPreview.completionDate)}`
                  : formReminderPreview.completionSource === 'invoice' &&
                      formReminderPreview.matchedInvoiceNo
                    ? `Fetched from Invoice ${formReminderPreview.matchedInvoiceNo}: ${formatDisplayDate(formReminderPreview.completionDate)}`
                    : 'Insert Date of Completion above or fetch it from a linked Invoice.'}
              </div>
            </div>
            <div className="text-right shrink-0">{renderReminderBadge(formReminderPreview)}</div>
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
