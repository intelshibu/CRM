import React, { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { applyBankBalanceAdjustments, buildBankAccountLabel } from '../lib/bankBalance';
import { exportIncomeTaxReportExcel } from '../lib/excelExport';
import {
  createIncomeTaxRecord,
  deleteIncomeTaxRecord,
  updateBankAccount,
  updateIncomeTaxRecord,
} from '../lib/firestoreService';
import { formatCurrency, todayIsoDate } from '../lib/format';
import type { GstInvoiceScope } from '../lib/gstSummary';
import { exportIncomeTaxReportPdf } from '../lib/pdfExport';
import {
  buildIncomeTaxSummary,
  deriveFinancialYear,
  getTaxCessProjectKey,
  type InvoiceTaxCessRow,
  type ProjectIncomeTaxRow,
} from '../lib/taxCessSummary';
import { BLUEPRINT_LIMITS, getIncomeTaxBankDelta, round2 } from '../lib/validation';
import type {
  BankAccount,
  CurrencyCode,
  IncomeTaxRecord,
  IncomeTaxRecordType,
  Invoice,
  PaymentMode,
  WorkOrder,
  WorkspaceMember,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';
import {
  AssignOperatorsModal,
  OperatorBadges,
  OperatorMultiSelect,
  type AssignOperatorsTarget,
} from './OperatorMultiSelect';

interface IncomeTaxViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  invoices: Invoice[];
  incomeTaxRecords: IncomeTaxRecord[];
  bankAccounts: BankAccount[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

type DetailTab = 'ALL' | 'RECORDS' | 'INVOICES';

const RECORD_TYPES: IncomeTaxRecordType[] = [...BLUEPRINT_LIMITS.IncomeTaxRecord.recordTypes];
const PAYMENT_MODES: PaymentMode[] = [...BLUEPRINT_LIMITS.IncomeTaxRecord.paymentModes];

export function IncomeTaxView({
  uid,
  workspace,
  workOrders,
  invoices,
  incomeTaxRecords,
  bankAccounts,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: IncomeTaxViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [projectFilter, setProjectFilter] = useState<string>('ALL');
  const [fyFilter, setFyFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [invoiceScope, setInvoiceScope] = useState<GstInvoiceScope>('ACTIVE');
  const [search, setSearch] = useState('');
  const [detailTab, setDetailTab] = useState<DetailTab>('ALL');
  const [actionError, setActionError] = useState<string | null>(null);
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<IncomeTaxRecord | null>(null);
  const [fyManuallyEdited, setFyManuallyEdited] = useState(false);
  const [form, setForm] = useState({
    projectKey: 'UNALLOCATED',
    recordDate: todayIsoDate(),
    recordType: 'TDS Deducted (Invoice)' as IncomeTaxRecordType,
    financialYear: deriveFinancialYear(todayIsoDate()),
    challanOrCertNo: '',
    panOrTan: '',
    taxableValue: '',
    amount: '',
    paymentMode: 'Bank Transfer' as PaymentMode,
    bankAccountId: '',
    remarks: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts],
  );

  const projectOptions = useMemo(() => {
    const activeWoNos = new Set<string>();
    workOrders.forEach((wo) => {
      if (wo.workOrderNo.trim()) activeWoNos.add(wo.workOrderNo.trim());
    });
    invoices.forEach((inv) => {
      if (inv.status !== 'Cancelled' && inv.workOrderNo.trim()) {
        activeWoNos.add(inv.workOrderNo.trim());
      }
    });
    incomeTaxRecords.forEach((rec) => {
      if (rec.workOrderNo.trim()) activeWoNos.add(rec.workOrderNo.trim());
    });

    const list = Array.from(activeWoNos)
      .sort()
      .map((woNo) => {
        const wo = workOrders.find((w) => w.workOrderNo.trim() === woNo);
        const inv = invoices.find((i) => i.workOrderNo.trim() === woNo && i.billedToName.trim());
        return {
          key: woNo,
          workOrderId: wo?.id ?? '',
          workOrderNo: woNo,
          label: wo ? `${woNo} — ${wo.title}` : woNo,
          clientLabel: wo ? `${wo.clientName || wo.title} (${woNo})` : (inv?.billedToName.trim() ? `${inv.billedToName.trim()} (${woNo})` : woNo),
        };
      });

    list.push({
      key: 'UNALLOCATED',
      workOrderId: '',
      workOrderNo: '',
      label: 'General / Unallocated',
      clientLabel: 'General / Unallocated',
    });
    return list;
  }, [workOrders, invoices, incomeTaxRecords]);

  const fyOptions = useMemo(() => {
    const set = new Set<string>();
    const currentFy = deriveFinancialYear(todayIsoDate());
    if (currentFy) set.add(currentFy);
    invoices.forEach((inv) => {
      if (inv.status === 'Cancelled') return;
      const fy = deriveFinancialYear(inv.invoiceDate);
      if (fy) set.add(fy);
    });
    incomeTaxRecords.forEach((rec) => {
      const fy = (rec.financialYear || deriveFinancialYear(rec.recordDate)).trim();
      if (fy) set.add(fy);
    });
    return Array.from(set).sort().reverse();
  }, [invoices, incomeTaxRecords]);

  const summary = useMemo(
    () =>
      buildIncomeTaxSummary({
        workOrders,
        invoices,
        incomeTaxRecords,
        invoiceScope,
        projectFilter,
        fyFilter,
        recordTypeFilter: typeFilter,
        search,
      }),
    [workOrders, invoices, incomeTaxRecords, invoiceScope, projectFilter, fyFilter, typeFilter, search],
  );

  const unfilteredSummary = useMemo(
    () =>
      buildIncomeTaxSummary({
        workOrders,
        invoices,
        incomeTaxRecords,
        invoiceScope,
      }),
    [workOrders, invoices, incomeTaxRecords, invoiceScope],
  );

  const paidSummary = useMemo(
    () =>
      buildIncomeTaxSummary({
        workOrders,
        invoices,
        incomeTaxRecords,
        invoiceScope: 'PAID_ONLY',
        projectFilter,
        fyFilter,
        recordTypeFilter: typeFilter,
        search,
      }),
    [workOrders, invoices, incomeTaxRecords, projectFilter, fyFilter, typeFilter, search],
  );

  const { rows, invoiceRows, records: filteredRecords, totals } = summary;
  const paidTotals = paidSummary.totals;
  const hasAnyData = rows.length > 0 || filteredRecords.length > 0 || invoiceRows.length > 0;

  const selectedProjectLabel =
    projectFilter === 'ALL'
      ? 'All Projects'
      : (projectOptions.find((p) => p.key === projectFilter)?.clientLabel ?? projectFilter);

  const exportSubtitle = `${selectedProjectLabel}${
    fyFilter !== 'ALL' ? ` · FY ${fyFilter}` : ''
  }${typeFilter !== 'ALL' ? ` · ${typeFilter}` : ''} · ${
    invoiceScope === 'PAID_ONLY'
      ? 'Paid Invoices Only'
      : invoiceScope === 'ISSUED_PAID'
        ? 'Issued & Paid Invoices'
        : 'All Active Invoices (Excl. Cancelled)'
  }`;

  const modalProjectRow = useMemo(
    () => unfilteredSummary.rows.find((r) => r.key === form.projectKey) ?? null,
    [unfilteredSummary.rows, form.projectKey],
  );

  const isSourceTdsType = form.recordType === 'TDS Deducted (Invoice)';

  const openNewRecord = (opts?: {
    row?: ProjectIncomeTaxRow;
    invoiceRow?: InvoiceTaxCessRow;
    recordType?: IncomeTaxRecordType;
  }) => {
    const defaultKey =
      opts?.invoiceRow?.projectKey ??
      opts?.row?.key ??
      (projectFilter !== 'ALL' ? projectFilter : (projectOptions[0]?.key ?? 'UNALLOCATED'));
    const targetRow = opts?.row ?? unfilteredSummary.rows.find((r) => r.key === defaultKey);
    const rType = opts?.recordType ?? 'TDS Deducted (Invoice)';
    const recDate = todayIsoDate();

    const defaultTaxable = opts?.invoiceRow
      ? String(opts.invoiceRow.taxableAmount)
      : targetRow && targetRow.taxableValue > 0
        ? String(targetRow.taxableValue)
        : '';
    const defaultAmt = opts?.invoiceRow
      ? String(opts.invoiceRow.incomeTax2Pct)
      : targetRow && targetRow.pendingTdsToRecord > 0
        ? String(targetRow.pendingTdsToRecord)
        : '';
    const defaultRef = opts?.invoiceRow
      ? `TDS-${opts.invoiceRow.invoice.invoiceNo}`
      : `IT-${String(incomeTaxRecords.length + 1001)}`;

    setEditingRecord(null);
    setFyManuallyEdited(false);
    setForm({
      projectKey: defaultKey,
      recordDate: recDate,
      recordType: rType,
      financialYear:
        opts?.invoiceRow?.financialYear ||
        (fyFilter !== 'ALL' ? fyFilter : deriveFinancialYear(recDate)),
      challanOrCertNo: defaultRef,
      panOrTan: opts?.invoiceRow?.invoice.supplierPan || '',
      taxableValue: defaultTaxable,
      amount: defaultAmt,
      paymentMode: 'Bank Transfer',
      bankAccountId: rType === 'TDS Deducted (Invoice)' ? '' : (activeBankAccounts[0]?.id ?? ''),
      remarks: opts?.invoiceRow
        ? `2% I.T deducted against Invoice ${opts.invoiceRow.invoice.invoiceNo}`
        : '',
      operatorIds: [],
      operatorNames: [],
    });
    setError(null);
    setModalOpen(true);
  };

  const openEditRecord = (rec: IncomeTaxRecord) => {
    setEditingRecord(rec);
    setFyManuallyEdited(true);
    setForm({
      projectKey: getTaxCessProjectKey(rec.workOrderNo),
      recordDate: rec.recordDate,
      recordType: rec.recordType,
      financialYear: rec.financialYear || deriveFinancialYear(rec.recordDate),
      challanOrCertNo: rec.challanOrCertNo,
      panOrTan: rec.panOrTan,
      taxableValue: rec.taxableValue > 0 ? String(rec.taxableValue) : '',
      amount: String(rec.amount),
      paymentMode: rec.paymentMode,
      bankAccountId: rec.recordType === 'TDS Deducted (Invoice)' ? '' : (rec.bankAccountId || ''),
      remarks: rec.remarks,
      operatorIds: Array.isArray(rec.operatorIds) ? rec.operatorIds : [],
      operatorNames: Array.isArray(rec.operatorNames) ? rec.operatorNames : [],
    });
    setError(null);
    setModalOpen(true);
  };

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amt = round2(Number(form.amount || 0));
    const taxableVal = round2(Number(form.taxableValue || 0));
    if (amt <= 0) {
      setError('Income Tax amount must be greater than zero.');
      return;
    }
    if (taxableVal < 0) {
      setError('Taxable value cannot be negative.');
      return;
    }
    if (!form.recordDate || !form.challanOrCertNo.trim()) {
      setError('Record Date and Challan / Certificate Reference No are required.');
      return;
    }
    const isUnallocated = form.projectKey === 'UNALLOCATED';
    const matchedWo = isUnallocated
      ? undefined
      : workOrders.find((w) => w.workOrderNo.trim() === form.projectKey);

    const selectedBank =
      !isSourceTdsType && form.bankAccountId
        ? bankAccounts.find((b) => b.id === form.bankAccountId)
        : undefined;
    const bankAccountId = selectedBank ? selectedBank.id : '';
    const bankAccountName = selectedBank ? buildBankAccountLabel(selectedBank) : '';

    setSaving(true);
    try {
      const payload = {
        workOrderId: matchedWo?.id ?? '',
        workOrderNo: isUnallocated ? '' : form.projectKey,
        recordDate: form.recordDate,
        recordType: form.recordType,
        financialYear: form.financialYear.trim() || deriveFinancialYear(form.recordDate),
        challanOrCertNo: form.challanOrCertNo.trim(),
        panOrTan: form.panOrTan.trim().toUpperCase(),
        taxableValue: taxableVal,
        amount: amt,
        paymentMode: form.paymentMode,
        bankAccountId,
        bankAccountName,
        remarks: form.remarks.trim(),
        operatorIds: form.operatorIds,
        operatorNames: form.operatorNames,
      };

      const oldDelta = editingRecord ? getIncomeTaxBankDelta(editingRecord) : 0;
      const newDelta = getIncomeTaxBankDelta({
        recordType: payload.recordType,
        bankAccountId: payload.bankAccountId,
        amount: payload.amount,
      });

      await applyBankBalanceAdjustments(
        bankAccounts,
        [
          ...(editingRecord?.bankAccountId && oldDelta !== 0
            ? [{ bankAccountId: editingRecord.bankAccountId, delta: -oldDelta }]
            : []),
          ...(payload.bankAccountId && newDelta !== 0
            ? [{ bankAccountId: payload.bankAccountId, delta: newDelta }]
            : []),
        ],
        updateBankAccount,
      );

      if (editingRecord) {
        await updateIncomeTaxRecord(editingRecord.id, payload);
      } else {
        await createIncomeTaxRecord(uid, payload);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Income Tax record.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRecord = async (rec: IncomeTaxRecord) => {
    setActionError(null);
    try {
      const delta = getIncomeTaxBankDelta(rec);
      if (rec.bankAccountId && delta !== 0) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          [{ bankAccountId: rec.bankAccountId, delta: -delta }],
          updateBankAccount,
        );
      }
      await deleteIncomeTaxRecord(rec.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete Income Tax record.');
    }
  };

  return (
    <div className="space-y-6">
      {actionError && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {actionError}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">
            Invoice 2% I.T (APDCL TDS)
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatCurrency(totals.invoiceTds2Pct, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
            {totals.invoiceCount} Invoices · Taxable {formatCurrency(totals.taxableValue, currency)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">
            TDS Certificates Logged
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1.5">
            {formatCurrency(totals.recordedTds, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
            Pending to Log: {formatCurrency(totals.pendingTdsToRecord, currency)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">
            Direct Challan / Advance Tax
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
            {formatCurrency(totals.challanPaid, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
            IT Refunds Received: {formatCurrency(totals.refundReceived, currency)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">
            Net Income Tax Accounted
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatCurrency(totals.netTaxAccounted, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
            {totals.recordCount} Recorded Entry{totals.recordCount === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {/* Paid-Only Realized Reference Strip */}
      {invoiceScope !== 'PAID_ONLY' && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <div className="text-[11px] font-medium text-slate-500">
              Paid Invoices — 2% I.T Deducted
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {formatCurrency(paidTotals.invoiceTds2Pct, currency)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {paidTotals.invoiceCount} Paid Invoice{paidTotals.invoiceCount === 1 ? '' : 's'}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium text-slate-500">
              Paid Invoices Taxable Base
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {formatCurrency(paidTotals.taxableValue, currency)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Basis for 2% u/s 194C calculation
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium text-slate-500">
              TDS Logged vs Paid Invoices
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-blue-700 mt-0.5">
              {formatCurrency(paidTotals.recordedTds, currency)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Form 16A / 26AS matched entries
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium text-slate-500">
              Unlogged 2% I.T (Paid Bills)
            </div>
            <div
              className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                paidTotals.pendingTdsToRecord > 0 ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {formatCurrency(paidTotals.pendingTdsToRecord, currency)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {paidTotals.pendingTdsToRecord > 0 ? 'Pending certificate log' : 'Fully reconciled'}
            </div>
          </div>
        </div>
      )}

      {/* Filter & Export Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search WO, Challan/Cert, PAN, remarks..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            />
          </div>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label="Filter by Project"
            className="w-full sm:w-auto sm:max-w-[230px] px-3 py-2 text-xs border border-slate-200 rounded-md bg-white text-slate-700 truncate"
          >
            <option value="ALL">All Projects ({unfilteredSummary.rows.length})</option>
            {projectOptions.map((p) => (
              <option key={p.key} value={p.key}>
                {p.clientLabel}
              </option>
            ))}
          </select>

          <select
            value={fyFilter}
            onChange={(e) => setFyFilter(e.target.value)}
            aria-label="Filter by Financial Year"
            className="w-full sm:w-auto px-3 py-2 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Financial Years</option>
            {fyOptions.map((fy) => (
              <option key={fy} value={fy}>
                FY {fy}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by Entry Type"
            className="w-full sm:w-auto px-3 py-2 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Entry Types</option>
            {RECORD_TYPES.map((rt) => (
              <option key={rt} value={rt}>
                {rt}
              </option>
            ))}
          </select>

          <div className="flex w-full sm:w-auto items-center bg-slate-100 p-0.5 rounded-md border border-slate-200 overflow-x-auto">
            {(
              [
                { id: 'ACTIVE', label: 'All Active Invoices' },
                { id: 'ISSUED_PAID', label: 'Issued & Paid' },
                { id: 'PAID_ONLY', label: 'Paid Only' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setInvoiceScope(opt.id)}
                className={`flex-1 sm:flex-initial px-3 py-1.5 sm:py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                  invoiceScope === opt.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={!hasAnyData}
            onClick={() => exportIncomeTaxReportExcel(workspace, summary)}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            disabled={!hasAnyData}
            onClick={() => exportIncomeTaxReportPdf(workspace, summary, exportSubtitle)}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export Income Tax PDF</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={() => openNewRecord()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record Income Tax</span>
            </button>
          )}
        </div>
      </div>

      {/* Section 1: Project-wise Income Tax Reconciliation */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Project-wise Income Tax (2% I.T / TDS & Challans) Summary
            </h3>
            <p className="text-xs text-slate-500">
              2% I.T auto-calculated on APDCL Invoice Taxable Value (excl. GST) compared against recorded TDS certificates & tax challans
            </p>
          </div>
          <span className="text-xs text-slate-500 whitespace-nowrap">
            Formula: 2% × Taxable Amount
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">Project / Work Order</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Taxable Value</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Invoice 2% I.T</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">TDS Logged</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Challan Paid</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Refund Recv.</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Pending I.T Log</th>
                {!readOnly && <th className="py-3 px-4 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 7 : 8} className="py-10 px-4 text-center text-xs text-slate-500">
                    No Income Tax or APDCL Invoice records match the current filters.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.key} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs font-semibold text-slate-900">
                        {row.workOrderNo}
                      </div>
                      <div className="text-xs text-slate-500 truncate max-w-[240px]">
                        {row.clientName ? `${row.clientName} — ${row.projectTitle}` : row.projectTitle}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                      {formatCurrency(row.taxableValue, currency)}
                      <div className="text-[11px] text-slate-400">{row.invoiceCount} Inv.</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                      {formatCurrency(row.invoiceTds2Pct, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-medium text-blue-700">
                      {formatCurrency(row.recordedTds, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-medium text-emerald-700">
                      {formatCurrency(row.challanPaid, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                      {formatCurrency(row.refundReceived, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold">
                      <span
                        className={
                          row.pendingTdsToRecord > 0 ? 'text-amber-700' : 'text-emerald-700'
                        }
                      >
                        {formatCurrency(row.pendingTdsToRecord, currency)}
                      </span>
                    </td>
                    {!readOnly && (
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => openNewRecord({ row })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Record</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-300 text-xs font-bold text-slate-900 font-mono tabular-nums">
                  <td className="py-3 px-4 font-sans">TOTAL ({rows.length} Projects)</td>
                  <td className="py-3 px-4 text-right">{formatCurrency(totals.taxableValue, currency)}</td>
                  <td className="py-3 px-4 text-right">{formatCurrency(totals.invoiceTds2Pct, currency)}</td>
                  <td className="py-3 px-4 text-right text-blue-700">{formatCurrency(totals.recordedTds, currency)}</td>
                  <td className="py-3 px-4 text-right text-emerald-700">{formatCurrency(totals.challanPaid, currency)}</td>
                  <td className="py-3 px-4 text-right">{formatCurrency(totals.refundReceived, currency)}</td>
                  <td className="py-3 px-4 text-right text-amber-700">{formatCurrency(totals.pendingTdsToRecord, currency)}</td>
                  {!readOnly && <td className="py-3 px-4" />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Section 2: Detailed Tabs (Recorded Entries + APDCL Invoices) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: 'All Registers' },
                { id: 'RECORDS', label: `Recorded Income Tax (${filteredRecords.length})` },
                { id: 'INVOICES', label: `APDCL Invoices 2% I.T (${invoiceRows.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setDetailTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  detailTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500">
            Bank-linked Challans & Refunds sync directly with Bank Accounts Statements
          </span>
        </div>

        {(detailTab === 'ALL' || detailTab === 'RECORDS') && (
          <div className="border-b border-slate-200">
            <div className="px-5 py-2.5 bg-slate-50/70 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                Recorded Income Tax Details (TDS Certificates, Challans & Refunds)
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-600">
                Net Accounted: {formatCurrency(totals.netTaxAccounted, currency)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                    <th className="py-3 px-4 whitespace-nowrap">Date</th>
                    <th className="py-3 px-4 whitespace-nowrap">FY</th>
                    <th className="py-3 px-4 whitespace-nowrap">Type</th>
                    <th className="py-3 px-4">Project / WO No</th>
                    <th className="py-3 px-4">Challan / Cert No</th>
                    <th className="py-3 px-4">PAN / TAN</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Taxable Base</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Amount</th>
                    <th className="py-3 px-4">Mode / Bank Account</th>
                    {!readOnly && <th className="py-3 px-4">Operators</th>}
                    {!readOnly && <th className="py-3 px-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={readOnly ? 9 : 11} className="py-8 px-4 text-center text-xs text-slate-500">
                        No Income Tax records entered yet. Click &ldquo;Record Income Tax&rdquo; to log Form 16A/26AS TDS, Challan 280 payments, or IT refunds.
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((rec) => {
                      const isSource = rec.recordType === 'TDS Deducted (Invoice)';
                      const isRefund = rec.recordType === 'Refund Received';
                      return (
                        <tr key={rec.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                            {rec.recordDate}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                            {rec.financialYear || '-'}
                          </td>
                          <td className="py-3 px-4 text-xs font-medium text-slate-800 whitespace-nowrap">
                            <span
                              className={
                                isRefund
                                  ? 'text-emerald-700'
                                  : isSource
                                    ? 'text-blue-700'
                                    : 'text-slate-900'
                              }
                            >
                              {rec.recordType}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-800">
                            {rec.workOrderNo || 'General / Unallocated'}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                            {rec.challanOrCertNo}
                            {rec.remarks && (
                              <div className="font-sans font-normal text-[11px] text-slate-500 truncate max-w-[200px]">
                                {rec.remarks}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-600">
                            {rec.panOrTan || '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                            {rec.taxableValue > 0 ? formatCurrency(rec.taxableValue, currency) : '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-bold text-slate-900 whitespace-nowrap">
                            {formatCurrency(rec.amount, currency)}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            {isSource ? (
                              <span className="text-slate-500">Deducted at source</span>
                            ) : (
                              <div>
                                <div className="font-medium text-slate-800">{rec.paymentMode}</div>
                                {rec.bankAccountName && (
                                  <div className="text-[11px] text-slate-500 truncate max-w-[180px]">
                                    {rec.bankAccountName}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          {!readOnly && (
                            <td className="py-3 px-4">
                              <OperatorBadges
                                names={rec.operatorNames}
                                onClick={() =>
                                  setAssignTarget({
                                    collection: 'income-tax-records',
                                    id: rec.id,
                                    label: `${rec.challanOrCertNo} (${rec.recordType})`,
                                    operatorIds: rec.operatorIds ?? [],
                                    operatorNames: rec.operatorNames ?? [],
                                  })
                                }
                              />
                            </td>
                          )}
                          {!readOnly && (
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditRecord(rec)}
                                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                                  aria-label={`Edit ${rec.challanOrCertNo}`}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteRecord(rec)}
                                  className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                                  aria-label={`Delete ${rec.challanOrCertNo}`}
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
        )}

        {(detailTab === 'ALL' || detailTab === 'INVOICES') && (
          <div>
            <div className="px-5 py-2.5 bg-slate-50/70 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                APDCL Invoices — 2% Income Tax Deduction Register
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-600">
                Total 2% I.T: {formatCurrency(totals.invoiceTds2Pct, currency)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                    <th className="py-3 px-4 whitespace-nowrap">Date</th>
                    <th className="py-3 px-4 whitespace-nowrap">FY</th>
                    <th className="py-3 px-4">Invoice No</th>
                    <th className="py-3 px-4">Project / WO No</th>
                    <th className="py-3 px-4">Client</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Taxable Value</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">2% I.T (TDS)</th>
                    {!readOnly && <th className="py-3 px-4 text-right">Quick Log</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {invoiceRows.length === 0 ? (
                    <tr>
                      <td colSpan={readOnly ? 8 : 9} className="py-8 px-4 text-center text-xs text-slate-500">
                        No eligible APDCL invoices found for the current filter.
                      </td>
                    </tr>
                  ) : (
                    invoiceRows.map((item) => (
                      <tr key={item.invoice.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                          {item.invoice.invoiceDate}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {item.financialYear || '-'}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                          {item.invoice.invoiceNo}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-700">
                          {item.invoice.workOrderNo || 'Unallocated'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 truncate max-w-[200px]">
                          {item.clientName || '-'}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-700">
                          {item.invoice.status}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                          {formatCurrency(item.taxableAmount, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold text-blue-700">
                          {formatCurrency(item.incomeTax2Pct, currency)}
                        </td>
                        {!readOnly && (
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => openNewRecord({ invoiceRow: item })}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded cursor-pointer whitespace-nowrap"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Log TDS</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Record / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingRecord ? 'Edit Income Tax Entry' : 'Record Income Tax Details'}
        subtitle="Log 2% TDS deducted on invoices, ITNS 280 challan payments, or tax refunds."
      >
        <form onSubmit={handleSaveRecord} className="space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="it-project-key" className="block text-xs font-medium text-slate-700 mb-1">
              Project / Client Name *
            </label>
            <select
              id="it-project-key"
              required
              value={form.projectKey}
              onChange={(e) => {
                const nextKey = e.target.value;
                const nextRow = unfilteredSummary.rows.find((r) => r.key === nextKey);
                setForm((prev) => ({
                  ...prev,
                  projectKey: nextKey,
                  taxableValue:
                    !editingRecord && nextRow && nextRow.taxableValue > 0
                      ? String(nextRow.taxableValue)
                      : prev.taxableValue,
                  amount:
                    !editingRecord && nextRow && nextRow.pendingTdsToRecord > 0
                      ? String(nextRow.pendingTdsToRecord)
                      : prev.amount,
                }));
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {projectOptions.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.clientLabel}
                </option>
              ))}
            </select>
          </div>

          {modalProjectRow && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
              <div>
                <div className="text-[11px] text-slate-500">Invoice 2% I.T</div>
                <div className="text-sm font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                  {formatCurrency(modalProjectRow.invoiceTds2Pct, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">TDS Already Logged</div>
                <div className="text-sm font-mono tabular-nums font-medium text-blue-700 mt-0.5">
                  {formatCurrency(modalProjectRow.recordedTds, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Pending to Log</div>
                <div
                  className={`text-sm font-mono tabular-nums font-bold mt-0.5 ${
                    modalProjectRow.pendingTdsToRecord > 0 ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {formatCurrency(modalProjectRow.pendingTdsToRecord, currency)}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Entry Type *
              </label>
              <select
                value={form.recordType}
                onChange={(e) => {
                  const nextType = e.target.value as IncomeTaxRecordType;
                  setForm((prev) => ({
                    ...prev,
                    recordType: nextType,
                    bankAccountId:
                      nextType === 'TDS Deducted (Invoice)'
                        ? ''
                        : prev.bankAccountId || (activeBankAccounts[0]?.id ?? ''),
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {RECORD_TYPES.map((rt) => (
                  <option key={rt} value={rt}>
                    {rt}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Financial Year
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.IncomeTaxRecord.financialYear.maxLength}
                value={form.financialYear}
                onChange={(e) => {
                  setFyManuallyEdited(true);
                  setForm({ ...form, financialYear: e.target.value });
                }}
                placeholder="e.g., 2026-27"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Record Date *
              </label>
              <input
                type="date"
                required
                value={form.recordDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    recordDate: nextDate,
                    financialYear: fyManuallyEdited
                      ? prev.financialYear
                      : deriveFinancialYear(nextDate) || prev.financialYear,
                  }));
                }}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Challan / Certificate No *
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.IncomeTaxRecord.challanOrCertNo.maxLength}
                value={form.challanOrCertNo}
                onChange={(e) => setForm({ ...form, challanOrCertNo: e.target.value })}
                placeholder="e.g., BSR-0510002 / Cert-26AS"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                PAN / TAN
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.IncomeTaxRecord.panOrTan.maxLength}
                value={form.panOrTan}
                onChange={(e) => setForm({ ...form, panOrTan: e.target.value.toUpperCase() })}
                placeholder="e.g., SHVA01234B"
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Taxable Bill Value
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.taxableValue}
                onChange={(e) => setForm({ ...form, taxableValue: e.target.value })}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Income Tax Amount *
              </label>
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

          {!isSourceTdsType && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Mode *
                </label>
                <select
                  value={form.paymentMode}
                  onChange={(e) =>
                    setForm({ ...form, paymentMode: e.target.value as PaymentMode })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {PAYMENT_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Bank Account {form.recordType === 'Refund Received' ? '(Credit To)' : '(Debit From)'}
                </label>
                <select
                  value={form.bankAccountId}
                  onChange={(e) => setForm({ ...form, bankAccountId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">None (No Bank Adjustment)</option>
                  {activeBankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {buildBankAccountLabel(b)} — {formatCurrency(b.openingBalance, currency)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.IncomeTaxRecord.remarks.maxLength}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              placeholder="Optional assessment year, Qtr, BSR code, or invoice reference"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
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
              {saving ? 'Saving...' : editingRecord ? 'Save Changes' : 'Save Income Tax Entry'}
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
