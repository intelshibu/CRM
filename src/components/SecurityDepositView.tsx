import React, { useMemo, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  FileDown,
  FileSpreadsheet,
  Lock,
  Mail,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { IS_MARIADB_MODE } from '../lib/backendConfig';
import {
  createSecurityDeposit,
  deleteSecurityDeposit,
  updateSecurityDeposit,
  updateSecurityDepositStatus,
} from '../lib/firestoreService';
import { formatCurrency, formatDisplayDate } from '../lib/format';
import { exportSecurityDepositsExcel } from '../lib/excelExport';
import { apiRequest } from '../lib/mariadbClient';
import { exportSecurityDepositsPdf } from '../lib/pdfExport';
import {
  coerceCircleName,
  computeSdWithdrawalReminder,
  findMatchingInvoiceForSd,
  getInvoiceBillAmount,
  inferCircleFromInvoice,
  type SdWithdrawalReminder,
} from '../lib/sdReminder';
import { BLUEPRINT_LIMITS, calculateSecurityAmount } from '../lib/validation';
import type { WorkspaceMember } from '../types/domain';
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
import {
  AssignOperatorsModal,
  OperatorBadges,
  OperatorMultiSelect,
  type AssignOperatorsTarget,
} from './OperatorMultiSelect';

interface SecurityDepositViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  purchaseOrders: PurchaseOrder[];
  securityDeposits: SecurityDeposit[];
  invoices: Invoice[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

export function SecurityDepositView({
  uid,
  workspace,
  workOrders,
  purchaseOrders,
  securityDeposits,
  invoices,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: SecurityDepositViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [woFilter, setWoFilter] = useState<string>('ALL');
  const [circleFilter, setCircleFilter] = useState<string>('ALL');
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);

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
    status: 'Held' as SecurityDepositStatus | '',
    remarks: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [emailNotice, setEmailNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [sendingEmailId, setSendingEmailId] = useState<string | null>(null);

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
        status: (form.status || 'Held') as SecurityDepositStatus,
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
          entry.remarks.toLowerCase().includes(q) ||
          (entry.operatorNames ?? []).some((n) => n.toLowerCase().includes(q))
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
    setEditingEntry(null);
    setForm({
      workOrderId: '',
      poKey: '',
      circleName: '',
      subDivisionName: '',
      commencementDate: '',
      completionDate: '',
      cbNo: '',
      cbDate: '',
      mbPageNo: '',
      totalBillValue: '',
      status: 'Held',
      remarks: '',
      operatorIds: [],
      operatorNames: [],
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
    const invCircle = matchedInv ? inferCircleFromInvoice(matchedInv) : '';
    const resolvedCircle = invCircle || coerceCircleName(entry.circleName);
    const invCompletion = matchedInv?.dateOfCompletion?.trim() ?? '';
    const resolvedCompletion = invCompletion || entry.completionDate;
    const invAmount = getInvoiceBillAmount(matchedInv);
    const resolvedBillValue = invAmount > 0 ? String(invAmount) : String(entry.totalBillValue);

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
      totalBillValue: resolvedBillValue,
      status: entry.status,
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

    const wo = workOrders.find((w) => w.id === form.workOrderId);
    const selectedPo = poOptions.find((o) => o.key === form.poKey);
    const autoPoNumber = (
      selectedPo?.poNumber ||
      wo?.poNumber ||
      formMatchedInvoice?.poNo ||
      (editingEntry && editingEntry.workOrderId === form.workOrderId ? editingEntry.poNumber : '')
    ).trim();

    if (!wo) {
      setFormError('Client Name is required.');
      return;
    }
    if (!autoPoNumber) {
      setFormError(
        'P.O No is required. Add a P.O No in Work Orders, Purchase Orders, or APDCL Invoices for this client.',
      );
      return;
    }
    const invoiceCircle = formMatchedInvoice ? inferCircleFromInvoice(formMatchedInvoice) : '';
    const resolvedCircleName = coerceCircleName(
      invoiceCircle ||
        (editingEntry && editingEntry.workOrderId === form.workOrderId
          ? editingEntry.circleName
          : ''),
    );
    if (!resolvedCircleName) {
      setFormError(
        'Circle Name is required. Ensure the selected client has a Circle Name (GEC-I or GEC-II) in APDCL Invoices.',
      );
      return;
    }
    if (!form.subDivisionName.trim()) {
      setFormError('Name of Sub-Division is required.');
      return;
    }
    const invoiceCompletion = formMatchedInvoice?.dateOfCompletion?.trim() ?? '';
    const resolvedCompletionDate =
      invoiceCompletion ||
      (editingEntry && editingEntry.workOrderId === form.workOrderId
        ? editingEntry.completionDate.trim()
        : '');
    if (!resolvedCompletionDate) {
      setFormError(
        'Date of Completion is required. Ensure the selected client has a Date of Completion in APDCL Invoices.',
      );
      return;
    }
    if (!form.cbNo.trim()) {
      setFormError('C.B No is required.');
      return;
    }
    if (!form.cbDate.trim()) {
      setFormError('CB Date is required.');
      return;
    }
    if (!form.mbPageNo.trim()) {
      setFormError('MB Page No is required.');
      return;
    }
    if (!form.status) {
      setFormError('Status is required.');
      return;
    }

    const totalBillValue = Number(form.totalBillValue || 0);
    if (!Number.isFinite(totalBillValue) || totalBillValue <= 0) {
      setFormError(
        'No APDCL Invoice amount found for the selected Client Name. Create an APDCL Invoice for this client first so Total Bill Value of Work fetches automatically.',
      );
      return;
    }

    const fallbackPoNumber = autoPoNumber;

    setSaving(true);
    try {
      const payload = {
        workOrderId: wo.id,
        workOrderNo: wo.workOrderNo,
        poId: selectedPo?.poId ?? '',
        poNumber: fallbackPoNumber,
        circleName: resolvedCircleName,
        subDivisionName: form.subDivisionName,
        commencementDate: form.commencementDate,
        completionDate: resolvedCompletionDate,
        cbNo: form.cbNo,
        cbDate: form.cbDate,
        mbPageNo: form.mbPageNo,
        totalBillValue,
        status: form.status as SecurityDepositStatus,
        remarks: form.remarks,
        operatorIds: form.operatorIds,
        operatorNames: form.operatorNames,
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

  const handleSendReminderEmail = async (entryId: string) => {
    setEmailNotice(null);
    setSendingEmailId(entryId);
    try {
      const res = await apiRequest<{ ok: boolean; recipient: string; dueDate: string }>(
        `/api/security-deposits/${encodeURIComponent(entryId)}/send-reminder`,
        { method: 'POST' },
      );
      setEmailNotice({
        tone: 'ok',
        text: `Withdrawal reminder email sent to ${res.recipient} (Due: ${formatDisplayDate(res.dueDate)}).`,
      });
    } catch (err) {
      setEmailNotice({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Unable to send reminder email.',
      });
    } finally {
      setSendingEmailId(null);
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

      {/* Email Notice */}
      {emailNotice && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs flex items-center justify-between gap-3 ${
            emailNotice.tone === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{emailNotice.text}</span>
          <button
            type="button"
            onClick={() => setEmailNotice(null)}
            className="text-xs font-medium underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Withdrawal Reminder Banner */}
      {withdrawalAlerts.length > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-lg p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
            <Bell className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Timely Withdrawal Reminder — {withdrawalAlerts.length}{' '}
              {withdrawalAlerts.length === 1 ? 'SD Money entry' : 'SD Money entries'} eligible or
              due within 30 days (GEC-I(1Yr) · GEC-II(1.5Yr) from Date of Completion)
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
                  {!readOnly && (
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
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4 min-w-0">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3 w-full xl:w-auto min-w-0">
          <div className="relative col-span-2 w-full sm:w-64 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search client, WO, Circle, P.O., C.B..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={woFilter}
            onChange={(e) => setWoFilter(e.target.value)}
            aria-label="Filter by Work Order"
            className="col-span-2 w-full sm:w-auto sm:max-w-[260px] min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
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
            className="w-full sm:w-auto min-w-0 px-2.5 sm:px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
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
            className="w-full sm:w-auto min-w-0 px-2.5 sm:px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Status</option>
            {BLUEPRINT_LIMITS.SecurityDeposit.statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full xl:w-auto xl:shrink-0">
          <button
            type="button"
            onClick={() => exportSecurityDepositsExcel(workspace, filteredEntriesOnly, invoices)}
            disabled={filtered.length === 0}
            className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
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
            className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={openCreateModal}
              disabled={workOrders.length === 0 && purchaseOrders.length === 0}
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 disabled:opacity-40 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record SD Money</span>
            </button>
          )}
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
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 8 : 9} className="py-10 px-4 text-left sm:text-center text-slate-500">
                    {workOrders.length === 0 && purchaseOrders.length === 0
                      ? readOnly
                        ? 'No SD Money entries recorded yet.'
                        : 'Create a Work Order or P.O. first, then record SD Money.'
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
                        <div className="mt-1">
                          <OperatorBadges
                            names={entry.operatorNames}
                            canEdit={!readOnly}
                            onClick={() =>
                              setAssignTarget({
                                collection: 'security-deposits',
                                id: entry.id,
                                label: entry.workOrderNo || entry.poNumber || 'SD Entry',
                                operatorIds: entry.operatorIds,
                                operatorNames: entry.operatorNames,
                              })
                            }
                          />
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
                      {!readOnly && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {!isTerminal && (
                              <>
                                {IS_MARIADB_MODE && reminder.dueDate && (
                                  <button
                                    type="button"
                                    disabled={sendingEmailId === entry.id}
                                    onClick={() => void handleSendReminderEmail(entry.id)}
                                    className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 disabled:opacity-50 rounded transition-colors cursor-pointer"
                                    title="Send Withdrawal Reminder Email"
                                  >
                                    <Mail className="w-3.5 h-3.5" />
                                  </button>
                                )}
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
                      )}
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
                Client Name *
              </label>
              <select
                required
                value={form.workOrderId}
                onChange={(e) => {
                  const nextWoId = e.target.value;
                  const nextWo = workOrders.find((w) => w.id === nextWoId);
                  const matchingPo = nextWo
                    ? allPoOptions.find((p) => p.workOrderId === nextWo.id)
                    : undefined;
                  const nextPoKey = matchingPo
                    ? matchingPo.key
                    : nextWo?.poNumber
                      ? `wo:${nextWo.id}`
                      : '';
                  const matchedInv = nextWo
                    ? resolveMatchedInvoiceForForm(nextWoId, nextPoKey)
                    : null;
                  const nextCircle = matchedInv ? inferCircleFromInvoice(matchedInv) : '';
                  const nextCompletion = matchedInv?.dateOfCompletion?.trim() ?? '';
                  const invAmount = getInvoiceBillAmount(matchedInv);

                  setForm({
                    ...form,
                    workOrderId: nextWoId,
                    poKey: nextPoKey,
                    circleName: nextCircle,
                    completionDate: nextCompletion,
                    totalBillValue: invAmount > 0 ? String(invAmount) : '',
                  });
                }}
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
                P.O No *
              </label>
              <input
                type="text"
                required
                readOnly
                value={
                  poOptions.find((p) => p.key === form.poKey)?.poNumber ||
                  workOrderById.get(form.workOrderId)?.poNumber ||
                  formMatchedInvoice?.poNo ||
                  (editingEntry && editingEntry.workOrderId === form.workOrderId
                    ? editingEntry.poNumber
                    : '')
                }
                placeholder="Auto-fetched from Client Name"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-800 cursor-not-allowed"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Circle Name *
              </label>
              <input
                type="text"
                required
                readOnly
                value={
                  form.circleName === 'GEC-I'
                    ? 'GEC-I(1Yr)'
                    : form.circleName === 'GEC-II'
                      ? 'GEC-II(1.5Yr)'
                      : ''
                }
                placeholder="Auto-fetched from Invoice"
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md text-slate-800 cursor-not-allowed"
              />
              {form.workOrderId && !form.circleName && (
                <p className="text-[11px] text-amber-700 mt-1">
                  No Circle Name found in APDCL Invoice for this client.
                </p>
              )}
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
                Date of Completion *
              </label>
              <input
                type="text"
                required
                readOnly
                value={form.completionDate ? formatDisplayDate(form.completionDate) : ''}
                placeholder="Auto-fetched from Invoice"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-800 cursor-not-allowed"
              />
              {form.workOrderId && !form.completionDate && (
                <p className="text-[11px] text-amber-700 mt-1">
                  No Date of Completion found in APDCL Invoice for this client.
                </p>
              )}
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
              {formReminderPreview.completionSource === 'invoice' &&
                formReminderPreview.matchedInvoiceNo && (
                  <div className="text-slate-500">
                    Fetched from Invoice {formReminderPreview.matchedInvoiceNo}:{' '}
                    {formatDisplayDate(formReminderPreview.completionDate)}
                  </div>
                )}
            </div>
            <div className="text-right shrink-0">{renderReminderBadge(formReminderPreview)}</div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">C.B No *</label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.SecurityDeposit.cbNo.maxLength}
                value={form.cbNo}
                onChange={(e) => setForm({ ...form, cbNo: e.target.value })}
                placeholder="e.g., CB-1104/26"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">CB Date *</label>
              <input
                type="date"
                required
                value={form.cbDate}
                onChange={(e) => setForm({ ...form, cbDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">MB Page No *</label>
              <input
                type="text"
                required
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
                readOnly
                value={form.totalBillValue}
                placeholder="Auto-fetched from APDCL Invoice"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-800 cursor-not-allowed"
              />
              {form.workOrderId && !form.totalBillValue && (
                <p className="text-[11px] text-amber-700 mt-1">
                  No APDCL Invoice found for this client yet. Create one to auto-fill this amount.
                </p>
              )}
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Status *</label>
              <select
                required
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as SecurityDepositStatus | '' })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select Status</option>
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
              {saving ? 'Saving...' : editingEntry ? 'Save Changes' : 'Save SD Money'}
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
