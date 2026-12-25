import React, { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { exportGstReportExcel } from '../lib/excelExport';
import {
  createGstPayment,
  createGstTdsReceipt,
  deleteGstPayment,
  deleteGstTdsReceipt,
  updateBankAccount,
  updateGstPayment,
  updateGstTdsReceipt,
} from '../lib/firestoreService';
import { applyBankBalanceAdjustments, buildBankAccountLabel } from '../lib/bankBalance';
import { formatCurrency, todayIsoDate } from '../lib/format';
import {
  buildGstSummary,
  buildGstTdsSummary,
  getGstProjectKey,
  type GstInvoiceScope,
  type GstTdsInvoiceRow,
  type ProjectGstRow,
} from '../lib/gstSummary';
import { exportGstReportPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS, round2 } from '../lib/validation';
import { computeVendorSettlement } from '../lib/vendorSettlement';
import type { WorkspaceMember } from '../types/domain';
import type {
  BankAccount,
  CurrencyCode,
  GstPayment,
  GstTdsReceipt,
  Invoice,
  PaymentMode,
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

interface GstViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  invoices: Invoice[];
  vendors?: Vendor[];
  vendorTransactions: VendorTransaction[];
  gstPayments: GstPayment[];
  gstTdsReceipts?: GstTdsReceipt[];
  bankAccounts: BankAccount[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

type DetailTab = 'ALL' | 'OUTPUT' | 'INPUT' | 'PAYMENTS';
type GstTdsSubTab = 'INVOICES' | 'RECEIPTS';

const PAYMENT_MODES: PaymentMode[] = ['Bank Transfer', 'IMPS', 'UPI', 'Cash', 'Cheque'];

export function GstView({
  uid,
  workspace,
  workOrders,
  invoices,
  vendors = [],
  vendorTransactions,
  gstPayments,
  gstTdsReceipts = [],
  bankAccounts,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: GstViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [projectFilter, setProjectFilter] = useState<string>('ALL');
  const [vendorFilter, setVendorFilter] = useState<string>('ALL');
  const [invoiceScope, setInvoiceScope] = useState<GstInvoiceScope>('ACTIVE');
  const [search, setSearch] = useState('');
  const [detailTab, setDetailTab] = useState<DetailTab>('ALL');
  const [tdsSubTab, setTdsSubTab] = useState<GstTdsSubTab>('INVOICES');
  const [actionError, setActionError] = useState<string | null>(null);
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);

  // Record / Edit GST Payment Modal
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [editingPayment, setEditingPayment] = useState<GstPayment | null>(null);
  const [payForm, setPayForm] = useState({
    projectKey: 'UNALLOCATED',
    paymentDate: todayIsoDate(),
    amount: '',
    paymentMode: 'Bank Transfer' as PaymentMode,
    bankAccountId: '',
    challanNo: '',
    remarks: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Record / Edit GST Portal Receipt (1% CGST + 1% SGST) Modal
  const [tdsModalOpen, setTdsModalOpen] = useState(false);
  const [editingTdsReceipt, setEditingTdsReceipt] = useState<GstTdsReceipt | null>(null);
  const [tdsForm, setTdsForm] = useState({
    projectKey: 'UNALLOCATED',
    invoiceId: '',
    invoiceNo: '',
    receivedDate: todayIsoDate(),
    cgstTdsAmount: '',
    sgstTdsAmount: '',
    portalReferenceNo: '',
    remarks: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [tdsSaving, setTdsSaving] = useState(false);
  const [tdsError, setTdsError] = useState<string | null>(null);

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts],
  );

  const projectOptions = useMemo(() => {
    const activeWoNos = new Set<string>();
    invoices.forEach((inv) => {
      if (inv.status !== 'Cancelled' && inv.workOrderNo.trim()) {
        activeWoNos.add(inv.workOrderNo.trim());
      }
    });
    vendorTransactions.forEach((tx) => {
      if (tx.txType === 'Purchase' && tx.workOrderNo.trim()) {
        activeWoNos.add(tx.workOrderNo.trim());
      }
    });
    gstPayments.forEach((p) => {
      if (p.workOrderNo.trim()) {
        activeWoNos.add(p.workOrderNo.trim());
      }
    });
    gstTdsReceipts.forEach((r) => {
      if (r.workOrderNo.trim()) {
        activeWoNos.add(r.workOrderNo.trim());
      }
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
          clientLabel: wo ? wo.clientName || wo.title : (inv?.billedToName.trim() || woNo),
        };
      });
    const hasUnallocated =
      invoices.some((inv) => inv.status !== 'Cancelled' && !inv.workOrderNo.trim() && (inv.totalCgstAmount + inv.totalSgstAmount > 0)) ||
      vendorTransactions.some((tx) => tx.txType === 'Purchase' && !tx.workOrderNo.trim() && tx.gstAmount > 0) ||
      gstPayments.some((p) => !p.workOrderNo.trim() && p.amount > 0) ||
      gstTdsReceipts.some((r) => !r.workOrderNo.trim() && r.amount > 0);
    if (hasUnallocated || list.length === 0) {
      if (list.length === 0 && !hasUnallocated) return [];
      list.push({
        key: 'UNALLOCATED',
        workOrderId: '',
        workOrderNo: '',
        label: 'General / Unallocated',
        clientLabel: 'General / Unallocated',
      });
    }
    return list;
  }, [workOrders, invoices, vendorTransactions, gstPayments, gstTdsReceipts]);

  const vendorOptions = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; gstin: string }>();
    for (const v of vendors) {
      if (v.vendorName.trim()) {
        byId.set(v.id, {
          id: v.id,
          name: v.vendorName.trim(),
          gstin: v.gstOrTaxId.trim(),
        });
      }
    }
    for (const tx of vendorTransactions) {
      if (tx.txType !== 'Purchase' || !tx.vendorName.trim()) continue;
      if (tx.vendorId && byId.has(tx.vendorId)) continue;
      const key = tx.vendorId || `name:${tx.vendorName.trim().toLowerCase()}`;
      if (!byId.has(key)) {
        byId.set(key, {
          id: key,
          name: tx.vendorName.trim(),
          gstin: '',
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [vendors, vendorTransactions]);

  const selectedVendorOption = useMemo(
    () => (vendorFilter === 'ALL' ? null : vendorOptions.find((v) => v.id === vendorFilter) ?? null),
    [vendorFilter, vendorOptions],
  );

  const vendorSettlement = useMemo(
    () => computeVendorSettlement(vendors, vendorTransactions),
    [vendors, vendorTransactions],
  );

  const paidVendorPurchaseIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [txId, info] of vendorSettlement.byPurchaseTxId.entries()) {
      if (info.status === 'Paid') {
        ids.add(txId);
      }
    }
    return ids;
  }, [vendorSettlement]);

  const summary = useMemo(
    () =>
      buildGstSummary({
        workOrders,
        invoices,
        vendorTransactions,
        gstPayments,
        invoiceScope,
        paidVendorPurchaseIds,
        projectFilter,
        vendorFilter,
        vendorFilterName: selectedVendorOption?.name,
        search,
      }),
    [
      workOrders,
      invoices,
      vendorTransactions,
      gstPayments,
      invoiceScope,
      paidVendorPurchaseIds,
      projectFilter,
      vendorFilter,
      selectedVendorOption,
      search,
    ],
  );

  const unfilteredSummary = useMemo(
    () =>
      buildGstSummary({
        workOrders,
        invoices,
        vendorTransactions,
        gstPayments,
        invoiceScope,
        paidVendorPurchaseIds,
      }),
    [workOrders, invoices, vendorTransactions, gstPayments, invoiceScope, paidVendorPurchaseIds],
  );

  const paidSummary = useMemo(
    () =>
      buildGstSummary({
        workOrders,
        invoices,
        vendorTransactions,
        gstPayments,
        invoiceScope: 'PAID_ONLY',
        paidVendorPurchaseIds,
        projectFilter,
        vendorFilter,
        vendorFilterName: selectedVendorOption?.name,
        search,
      }),
    [
      workOrders,
      invoices,
      vendorTransactions,
      gstPayments,
      paidVendorPurchaseIds,
      projectFilter,
      vendorFilter,
      selectedVendorOption,
      search,
    ],
  );

  const gstTdsSummary = useMemo(
    () =>
      buildGstTdsSummary({
        workOrders,
        invoices,
        gstTdsReceipts,
        invoiceScope,
        projectFilter,
        search,
      }),
    [workOrders, invoices, gstTdsReceipts, invoiceScope, projectFilter, search],
  );

  const unfilteredGstTdsSummary = useMemo(
    () =>
      buildGstTdsSummary({
        workOrders,
        invoices,
        gstTdsReceipts,
        invoiceScope,
      }),
    [workOrders, invoices, gstTdsReceipts, invoiceScope],
  );

  const { rows, outputInvoices, inputPurchases, gstPayments: filteredPayments, totals } = summary;
  const paidTotals = paidSummary.totals;
  const tdsTotals = gstTdsSummary.totals;
  const hasAnyData =
    rows.length > 0 || gstTdsSummary.invoiceRows.length > 0 || gstTdsSummary.receipts.length > 0;
  const selectedProjectLabel =
    projectFilter === 'ALL'
      ? 'All Projects'
      : (projectOptions.find((p) => p.key === projectFilter)?.clientLabel ?? projectFilter);

  const exportSubtitle = `${selectedProjectLabel}${
    selectedVendorOption ? ` · Vendor: ${selectedVendorOption.name}` : ''
  } · ${
    invoiceScope === 'PAID_ONLY'
      ? 'Paid Invoices Only'
      : invoiceScope === 'ISSUED_PAID'
        ? 'Issued & Paid Invoices'
        : 'All Active Invoices (Excl. Cancelled)'
  }`;

  const selectedVendorInputDetail = useMemo(() => {
    if (!selectedVendorOption) return null;
    const allVendorPurchases = buildGstSummary({
      workOrders,
      invoices,
      vendorTransactions,
      gstPayments,
      invoiceScope: 'ACTIVE',
      paidVendorPurchaseIds,
      projectFilter,
      vendorFilter,
      vendorFilterName: selectedVendorOption.name,
      search,
    }).inputPurchases;

    let totalBase = 0;
    let totalGst = 0;
    let totalBilled = 0;
    let paidBase = 0;
    let paidGst = 0;
    let paidCount = 0;
    let unpaidGst = 0;
    let unpaidCount = 0;

    for (const tx of allVendorPurchases) {
      totalBase = round2(totalBase + tx.baseAmount);
      totalGst = round2(totalGst + tx.gstAmount);
      totalBilled = round2(totalBilled + tx.amount);
      const status = vendorSettlement.byPurchaseTxId.get(tx.id)?.status ?? 'Unpaid';
      if (status === 'Paid') {
        paidBase = round2(paidBase + tx.baseAmount);
        paidGst = round2(paidGst + tx.gstAmount);
        paidCount += 1;
      } else {
        unpaidGst = round2(unpaidGst + tx.gstAmount);
        unpaidCount += 1;
      }
    }

    return {
      vendor: selectedVendorOption,
      billCount: allVendorPurchases.length,
      totalBase,
      totalGst,
      totalBilled,
      paidBase,
      paidGst,
      paidCount,
      unpaidGst,
      unpaidCount,
    };
  }, [
    selectedVendorOption,
    workOrders,
    invoices,
    vendorTransactions,
    gstPayments,
    paidVendorPurchaseIds,
    projectFilter,
    vendorFilter,
    search,
    vendorSettlement,
  ]);

  const modalProjectRow = useMemo(
    () => unfilteredSummary.rows.find((r) => r.key === payForm.projectKey) ?? null,
    [unfilteredSummary.rows, payForm.projectKey],
  );

  const openNewPayment = (row?: ProjectGstRow) => {
    const defaultKey =
      row?.key ??
      (projectFilter !== 'ALL' ? projectFilter : (projectOptions[0]?.key ?? 'UNALLOCATED'));
    const targetRow = row ?? unfilteredSummary.rows.find((r) => r.key === defaultKey);
    const defaultAmount =
      targetRow && targetRow.gstBalanceDue > 0 ? String(targetRow.gstBalanceDue) : '';

    setEditingPayment(null);
    setPayForm({
      projectKey: defaultKey,
      paymentDate: todayIsoDate(),
      amount: defaultAmount,
      paymentMode: 'Bank Transfer',
      bankAccountId: activeBankAccounts[0]?.id ?? '',
      challanNo: `GST-${String(gstPayments.length + 1001)}`,
      remarks: '',
      operatorIds: [],
      operatorNames: [],
    });
    setError(null);
    setPayModalOpen(true);
  };

  const openEditPayment = (p: GstPayment) => {
    setEditingPayment(p);
    setPayForm({
      projectKey: getGstProjectKey(p.workOrderNo),
      paymentDate: p.paymentDate,
      amount: String(p.amount),
      paymentMode: p.paymentMode,
      bankAccountId: p.bankAccountId || '',
      challanNo: p.challanNo,
      remarks: p.remarks,
      operatorIds: Array.isArray(p.operatorIds) ? p.operatorIds : [],
      operatorNames: Array.isArray(p.operatorNames) ? p.operatorNames : [],
    });
    setError(null);
    setPayModalOpen(true);
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amt = Number(payForm.amount || 0);
    if (amt <= 0) {
      setError('Payment amount must be greater than zero.');
      return;
    }
    if (!payForm.paymentDate || !payForm.challanNo.trim()) {
      setError('Payment Date and Challan / Reference No are required.');
      return;
    }
    const isUnallocated = payForm.projectKey === 'UNALLOCATED';
    const matchedWo = isUnallocated
      ? undefined
      : workOrders.find((w) => w.workOrderNo.trim() === payForm.projectKey);

    const selectedBank = payForm.bankAccountId
      ? bankAccounts.find((b) => b.id === payForm.bankAccountId)
      : undefined;
    const bankAccountName = selectedBank ? buildBankAccountLabel(selectedBank) : '';

    setSaving(true);
    try {
      const payload = {
        workOrderId: matchedWo?.id ?? '',
        workOrderNo: isUnallocated ? '' : payForm.projectKey,
        paymentDate: payForm.paymentDate,
        amount: amt,
        paymentMode: payForm.paymentMode,
        bankAccountId: selectedBank ? selectedBank.id : '',
        bankAccountName,
        challanNo: payForm.challanNo,
        remarks: payForm.remarks,
        operatorIds: payForm.operatorIds,
        operatorNames: payForm.operatorNames,
      };
      await applyBankBalanceAdjustments(
        bankAccounts,
        [
          { bankAccountId: editingPayment?.bankAccountId || '', delta: editingPayment?.amount || 0 },
          { bankAccountId: payload.bankAccountId, delta: -amt },
        ],
        updateBankAccount,
      );
      if (editingPayment) {
        await updateGstPayment(editingPayment.id, payload);
      } else {
        await createGstPayment(uid, payload);
      }
      setPayModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save GST payment.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePayment = async (p: GstPayment) => {
    setActionError(null);
    try {
      await deleteGstPayment(p.id);
      if (p.amount > 0 && p.bankAccountId) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          [{ bankAccountId: p.bankAccountId, delta: p.amount }],
          updateBankAccount,
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete GST payment.');
    }
  };

  const openNewTdsReceipt = (row?: GstTdsInvoiceRow) => {
    const defaultKey =
      row?.projectKey ??
      (projectFilter !== 'ALL' ? projectFilter : (projectOptions[0]?.key ?? 'UNALLOCATED'));
    const suggestedCgst = row
      ? round2(Math.max(0, row.cgstTds1Pct - row.receivedCgst)) || row.cgstTds1Pct
      : 0;
    const suggestedSgst = row
      ? round2(Math.max(0, row.sgstTds1Pct - row.receivedSgst)) || row.sgstTds1Pct
      : 0;

    setEditingTdsReceipt(null);
    setTdsForm({
      projectKey: defaultKey,
      invoiceId: row?.invoice.id ?? '',
      invoiceNo: row?.invoice.invoiceNo ?? '',
      receivedDate: todayIsoDate(),
      cgstTdsAmount: suggestedCgst > 0 ? String(suggestedCgst) : '',
      sgstTdsAmount: suggestedSgst > 0 ? String(suggestedSgst) : '',
      portalReferenceNo: '',
      remarks: '',
      operatorIds: [],
      operatorNames: [],
    });
    setTdsError(null);
    setTdsModalOpen(true);
  };

  const openEditTdsReceipt = (rec: GstTdsReceipt) => {
    setEditingTdsReceipt(rec);
    setTdsForm({
      projectKey: getGstProjectKey(rec.workOrderNo),
      invoiceId: rec.invoiceId || '',
      invoiceNo: rec.invoiceNo || '',
      receivedDate: rec.receivedDate,
      cgstTdsAmount: String(rec.cgstTdsAmount),
      sgstTdsAmount: String(rec.sgstTdsAmount),
      portalReferenceNo: rec.portalReferenceNo || '',
      remarks: rec.remarks || '',
      operatorIds: Array.isArray(rec.operatorIds) ? rec.operatorIds : [],
      operatorNames: Array.isArray(rec.operatorNames) ? rec.operatorNames : [],
    });
    setTdsError(null);
    setTdsModalOpen(true);
  };

  const handleSaveTdsReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    setTdsError(null);
    if (!tdsForm.receivedDate) {
      setTdsError('Received Date in GST Portal is required.');
      return;
    }
    const cgst = round2(Number(tdsForm.cgstTdsAmount || 0));
    const sgst = round2(Number(tdsForm.sgstTdsAmount || 0));
    const total = round2(cgst + sgst);
    if (cgst < 0 || sgst < 0 || total <= 0) {
      setTdsError('1% CGST + 1% SGST received amount must be greater than zero.');
      return;
    }

    const matchedInv = tdsForm.invoiceId
      ? invoices.find((inv) => inv.id === tdsForm.invoiceId)
      : undefined;
    const effectiveKey = matchedInv
      ? getGstProjectKey(matchedInv.workOrderNo)
      : tdsForm.projectKey;
    const isUnallocated = effectiveKey === 'UNALLOCATED';
    const matchedWo = isUnallocated
      ? undefined
      : workOrders.find((w) => w.workOrderNo.trim() === effectiveKey);

    setTdsSaving(true);
    try {
      const payload: Omit<GstTdsReceipt, 'id' | 'ownerId'> = {
        workOrderId: matchedWo?.id ?? '',
        workOrderNo: isUnallocated ? '' : effectiveKey,
        invoiceId: matchedInv?.id ?? tdsForm.invoiceId,
        invoiceNo: matchedInv?.invoiceNo ?? tdsForm.invoiceNo.trim(),
        receivedDate: tdsForm.receivedDate,
        cgstTdsAmount: cgst,
        sgstTdsAmount: sgst,
        amount: total,
        portalReferenceNo: tdsForm.portalReferenceNo.trim(),
        remarks: tdsForm.remarks.trim(),
        operatorIds: tdsForm.operatorIds,
        operatorNames: tdsForm.operatorNames,
      };
      if (editingTdsReceipt) {
        await updateGstTdsReceipt(editingTdsReceipt.id, payload);
      } else {
        await createGstTdsReceipt(uid, payload);
      }
      setTdsModalOpen(false);
    } catch (err) {
      setTdsError(err instanceof Error ? err.message : 'Failed to save GST Portal receipt.');
    } finally {
      setTdsSaving(false);
    }
  };

  const handleDeleteTdsReceipt = async (rec: GstTdsReceipt) => {
    setActionError(null);
    try {
      await deleteGstTdsReceipt(rec.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete GST Portal receipt.');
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
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Output GST (Invoices)</div>
          <div className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {formatCurrency(totals.outputGst, currency)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
            CGST {formatCurrency(totals.outputCgst, currency)} + SGST{' '}
            {formatCurrency(totals.outputSgst, currency)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Input GST (Vendor Purchases 18%)</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {formatCurrency(totals.inputGst, currency)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
            Base {formatCurrency(totals.inputBase, currency)} · {totals.purchaseCount} Bill(s)
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {totals.netGst > 0
              ? 'Net GST Payable (Out − In)'
              : totals.netGst < 0
                ? 'Net Input Tax Credit (ITC)'
                : 'Net GST Position'}
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              totals.netGst > 0
                ? 'text-red-700'
                : totals.netGst < 0
                  ? 'text-emerald-700'
                  : 'text-slate-900'
            }`}
          >
            {formatCurrency(Math.abs(totals.netGst), currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {totals.netGst > 0
              ? 'Before GST payments recorded'
              : totals.netGst < 0
                ? 'Available credit carried forward'
                : 'Output GST equals Input GST'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Remaining GST Payable Due</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              totals.gstBalanceDue > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {formatCurrency(totals.gstBalanceDue, currency)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
            Paid {formatCurrency(totals.gstPaid, currency)} ({totals.paymentCount} Payment{totals.paymentCount === 1 ? '' : 's'})
          </div>
        </div>
      </div>

      {/* Paid Invoices Only — GST Details Row */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
            Paid Invoices Only — GST Details ({paidTotals.invoiceCount} Paid Invoice{paidTotals.invoiceCount === 1 ? '' : 's'} · {paidTotals.purchaseCount} Paid Vendor Bill{paidTotals.purchaseCount === 1 ? '' : 's'})
          </h3>
          <span className="text-[11px] text-slate-500">
            Showing GST details exclusively for Paid customer invoices &amp; Paid vendor bills
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-emerald-50/40 border border-emerald-200 rounded-lg p-4">
            <div className="text-xs text-emerald-900 font-medium">Output GST (Paid Invoices)</div>
            <div className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-1">
              {formatCurrency(paidTotals.outputGst, currency)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-1">
              CGST {formatCurrency(paidTotals.outputCgst, currency)} + SGST{' '}
              {formatCurrency(paidTotals.outputSgst, currency)}
            </div>
          </div>

          <div className="bg-emerald-50/40 border border-emerald-200 rounded-lg p-4">
            <div className="text-xs text-emerald-900 font-medium">Input GST (Paid Vendor Purchases 18%)</div>
            <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
              {formatCurrency(paidTotals.inputGst, currency)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-1">
              Base {formatCurrency(paidTotals.inputBase, currency)} · {paidTotals.purchaseCount} Paid Bill(s)
            </div>
          </div>

          <div className="bg-emerald-50/40 border border-emerald-200 rounded-lg p-4">
            <div className="text-xs text-emerald-900 font-medium">
              {paidTotals.netGst > 0
                ? 'Net GST Payable (Out − In)'
                : paidTotals.netGst < 0
                  ? 'Net Input Tax Credit (ITC)'
                  : 'Net GST Position'}
            </div>
            <div
              className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                paidTotals.netGst > 0
                  ? 'text-red-700'
                  : paidTotals.netGst < 0
                    ? 'text-emerald-700'
                    : 'text-slate-900'
              }`}
            >
              {formatCurrency(Math.abs(paidTotals.netGst), currency)}
            </div>
            <div className="text-[11px] text-slate-600 mt-1">
              {paidTotals.netGst > 0
                ? 'Paid invoices net GST payable'
                : paidTotals.netGst < 0
                  ? 'Available credit carried forward'
                  : 'Paid Output GST equals Input GST'}
            </div>
          </div>

          <div className="bg-emerald-50/40 border border-emerald-200 rounded-lg p-4">
            <div className="text-xs text-emerald-900 font-medium">Remaining GST Payable Due</div>
            <div
              className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                paidTotals.gstBalanceDue > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {formatCurrency(paidTotals.gstBalanceDue, currency)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-1">
              Net Payable {formatCurrency(paidTotals.netGst, currency)} − Paid {formatCurrency(paidTotals.gstPaid, currency)}
            </div>
          </div>
        </div>

        {/* Standalone Paid GST Payable Summary Highlight */}
        <div className="bg-gradient-to-r from-emerald-900 to-slate-900 rounded-lg p-4 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
          <div>
            <div className="text-xs font-medium text-emerald-300 uppercase tracking-wider">
              GST Summary {selectedVendorOption ? `(${selectedVendorOption.name})` : selectedProjectLabel !== 'All Projects' ? `(${selectedProjectLabel})` : ''}
            </div>
            <div className="text-xs text-slate-300 mt-0.5">
              Output GST (Invoices) − Input GST (Paid Vendor Purchases 18%)
            </div>
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <div className="text-right">
              <div className="text-[11px] text-slate-300">Net GST Difference</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-emerald-400">
                {formatCurrency(round2(totals.outputGst - paidTotals.inputGst), currency)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 1% CGST & 1% SGST (APDCL Invoices -> GST Portal Cash Ledger) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              1% CGST &amp; 1% SGST — APDCL GST TDS &amp; GST Portal Receipts
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Auto-calculated from APDCL invoices (1% CGST + 1% SGST on taxable value). Record with date when received in your GST Portal.
            </p>
          </div>
          {!readOnly && (
            <button
              type="button"
              onClick={() => openNewTdsReceipt()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap self-start sm:self-center"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record Received in GST Portal</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 p-4 border-b border-slate-200">
          <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
            <div className="text-xs text-slate-500">1% CGST (APDCL Invoices)</div>
            <div className="text-lg font-bold font-mono tabular-nums text-blue-700 mt-1">
              {formatCurrency(tdsTotals.cgstTds1Pct, currency)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-1">
              Portal Received: {formatCurrency(tdsTotals.receivedCgst, currency)}
            </div>
          </div>

          <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
            <div className="text-xs text-slate-500">1% SGST (APDCL Invoices)</div>
            <div className="text-lg font-bold font-mono tabular-nums text-blue-700 mt-1">
              {formatCurrency(tdsTotals.sgstTds1Pct, currency)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-1">
              Portal Received: {formatCurrency(tdsTotals.receivedSgst, currency)}
            </div>
          </div>

          <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
            <div className="text-xs text-slate-500">Total 2% GST TDS Deducted</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
              {formatCurrency(tdsTotals.totalTds2Pct, currency)}
            </div>
            <div className="text-[11px] text-slate-600 mt-1">
              Across {tdsTotals.invoiceCount} APDCL Invoice{tdsTotals.invoiceCount === 1 ? '' : 's'}
            </div>
          </div>

          <div className="bg-emerald-50/50 border border-emerald-200 rounded-md p-3.5">
            <div className="text-xs text-emerald-900 font-medium">Received in GST Portal</div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-1">
              {formatCurrency(tdsTotals.receivedTotal, currency)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-1">
              Pending: {formatCurrency(tdsTotals.pendingTotal, currency)} · {tdsTotals.receiptCount} Record{tdsTotals.receiptCount === 1 ? '' : 's'}
            </div>
          </div>
        </div>

        <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-md gap-1">
            <button
              type="button"
              onClick={() => setTdsSubTab('INVOICES')}
              className={`px-3 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                tdsSubTab === 'INVOICES' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              APDCL Invoices — 1% CGST &amp; 1% SGST ({gstTdsSummary.invoiceRows.length})
            </button>
            <button
              type="button"
              onClick={() => setTdsSubTab('RECEIPTS')}
              className={`px-3 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                tdsSubTab === 'RECEIPTS' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              GST Portal Received History ({gstTdsSummary.receipts.length})
            </button>
          </div>
        </div>

        {tdsSubTab === 'INVOICES' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">Invoice Date</th>
                  <th className="py-3 px-4 whitespace-nowrap">Invoice No</th>
                  <th className="py-3 px-4">Work Order / Client</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Taxable Amt</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">1% CGST</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">1% SGST</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Total 2% TDS</th>
                  <th className="py-3 px-4 whitespace-nowrap">GST Portal Status</th>
                  {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Record</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {gstTdsSummary.invoiceRows.length === 0 ? (
                  <tr>
                    <td colSpan={readOnly ? 8 : 9} className="py-8 px-4 text-center text-slate-500">
                      No matching APDCL invoices found for 1% CGST &amp; 1% SGST calculation.
                    </td>
                  </tr>
                ) : (
                  gstTdsSummary.invoiceRows.map((row) => {
                    const latestReceipt = row.receipts[0];
                    return (
                      <tr key={row.invoice.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                          {row.invoice.invoiceDate}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-900 font-medium whitespace-nowrap">
                          <div>{row.invoice.invoiceNo}</div>
                          <div className="text-[10px] font-sans text-slate-500">{row.invoice.status}</div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          <div className="font-mono text-blue-700">{row.invoice.workOrderNo || 'Unallocated'}</div>
                          <div className="text-slate-600 truncate max-w-xs">{row.clientName || row.projectTitle}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatCurrency(row.taxableAmount, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 font-medium whitespace-nowrap">
                          {formatCurrency(row.cgstTds1Pct, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 font-medium whitespace-nowrap">
                          {formatCurrency(row.sgstTds1Pct, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 font-semibold whitespace-nowrap">
                          {formatCurrency(row.totalTds2Pct, currency)}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {row.receipts.length > 0 ? (
                            <div>
                              <span
                                className={`inline-block font-semibold px-2 py-0.5 rounded border ${
                                  row.pendingTotal <= 0
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-blue-50 text-blue-700 border-blue-200'
                                }`}
                              >
                                {row.pendingTotal <= 0 ? 'Received' : 'Part Received'} · {latestReceipt.receivedDate}
                              </span>
                              <div className="text-[11px] font-mono text-slate-600 mt-0.5">
                                {formatCurrency(row.receivedTotal, currency)}
                                {row.pendingTotal > 0 ? ` (Bal: ${formatCurrency(row.pendingTotal, currency)})` : ''}
                              </div>
                            </div>
                          ) : (
                            <span className="inline-block font-semibold px-2 py-0.5 rounded border bg-amber-50 text-amber-700 border-amber-200">
                              Pending in Portal
                            </span>
                          )}
                        </td>
                        {!readOnly && (
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openNewTdsReceipt(row)}
                              className="px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded cursor-pointer"
                            >
                              {row.receipts.length > 0 ? '+ Add' : 'Record'}
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
              {gstTdsSummary.invoiceRows.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                    <td colSpan={3} className="py-3 px-4">
                      Totals ({tdsTotals.invoiceCount} Invoice{tdsTotals.invoiceCount === 1 ? '' : 's'})
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(tdsTotals.taxableAmount, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                      {formatCurrency(tdsTotals.cgstTds1Pct, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                      {formatCurrency(tdsTotals.sgstTds1Pct, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(tdsTotals.totalTds2Pct, currency)}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      Rec: {formatCurrency(tdsTotals.receivedTotal, currency)}
                    </td>
                    {!readOnly && <td className="py-3 px-4" />}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">Received Date</th>
                  <th className="py-3 px-4 whitespace-nowrap">Portal Ref / ARN</th>
                  <th className="py-3 px-4 whitespace-nowrap">Invoice No</th>
                  <th className="py-3 px-4 whitespace-nowrap">Work Order</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">1% CGST</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">1% SGST</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Total Received</th>
                  <th className="py-3 px-4">Remarks</th>
                  {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {gstTdsSummary.receipts.length === 0 ? (
                  <tr>
                    <td colSpan={readOnly ? 8 : 9} className="py-8 px-4 text-center text-slate-500">
                      {readOnly
                        ? 'No GST Portal receipts recorded yet.'
                        : 'No GST Portal receipts recorded yet. Click “Record Received in GST Portal” or “Record” on an invoice row.'}
                    </td>
                  </tr>
                ) : (
                  gstTdsSummary.receipts.map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-slate-900 font-medium tabular-nums whitespace-nowrap">
                        {rec.receivedDate}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {rec.portalReferenceNo || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-900 whitespace-nowrap">
                        {rec.invoiceNo || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-blue-700 whitespace-nowrap">
                        {rec.workOrderNo || 'Unallocated'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                        {formatCurrency(rec.cgstTdsAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                        {formatCurrency(rec.sgstTdsAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-semibold whitespace-nowrap">
                        {formatCurrency(rec.amount, currency)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                        <div className="truncate">{rec.remarks || '—'}</div>
                        <div className="mt-1">
                          <OperatorBadges
                            names={rec.operatorNames}
                            canEdit={!readOnly}
                            onClick={() =>
                              setAssignTarget({
                                collection: 'gst-tds-receipts',
                                id: rec.id,
                                label: rec.invoiceNo || rec.portalReferenceNo || 'GST Portal Receipt',
                                operatorIds: rec.operatorIds,
                                operatorNames: rec.operatorNames,
                              })
                            }
                          />
                        </div>
                      </td>
                      {!readOnly && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditTdsReceipt(rec)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                              title="Edit GST Portal receipt"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteTdsReceipt(rec)}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                              title="Delete GST Portal receipt"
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
              {gstTdsSummary.receipts.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                    <td colSpan={4} className="py-3 px-4">
                      Total Received in GST Portal ({gstTdsSummary.receipts.length} Record{gstTdsSummary.receipts.length === 1 ? '' : 's'})
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                      {formatCurrency(tdsTotals.receivedCgst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                      {formatCurrency(tdsTotals.receivedSgst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {formatCurrency(tdsTotals.receivedTotal, currency)}
                    </td>
                    <td className="py-3 px-4" />
                    {!readOnly && <td className="py-3 px-4" />}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 w-full xl:w-auto min-w-0">
          <div className="relative w-full sm:w-60 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search project, invoice, challan..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label="Filter by project"
            className="w-full sm:w-auto sm:max-w-xs min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Projects ({projectOptions.length})</option>
            {projectOptions.map((p) => (
              <option key={p.key} value={p.key}>
                {p.clientLabel}
              </option>
            ))}
          </select>

          <select
            value={vendorFilter}
            onChange={(e) => setVendorFilter(e.target.value)}
            aria-label="Select Vendors"
            className="w-full sm:w-auto sm:max-w-xs min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Vendors ({vendorOptions.length})</option>
            {vendorOptions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>

          <div className="inline-flex items-center p-1 bg-slate-100 rounded-md w-full sm:w-auto overflow-x-auto">
            {(
              [
                { id: 'ACTIVE', label: 'All Active Invoices' },
                { id: 'ISSUED_PAID', label: 'Issued & Paid Only' },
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
            onClick={() => exportGstReportExcel(workspace, summary, gstTdsSummary)}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            disabled={!hasAnyData}
            onClick={() => exportGstReportPdf(workspace, summary, exportSubtitle, gstTdsSummary)}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export GST PDF</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={() => openNewPayment()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record GST Payment</span>
            </button>
          )}
        </div>
      </div>

      {/* Selected Vendor Input GST Credit Summary */}
      {selectedVendorInputDetail && (
        <div className="bg-white border border-amber-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-amber-200 bg-amber-50/50 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Vendor Input GST Credit — {selectedVendorInputDetail.vendor.name}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {selectedVendorInputDetail.billCount} Purchase Bill{selectedVendorInputDetail.billCount === 1 ? '' : 's'}
                {selectedVendorInputDetail.vendor.gstin
                  ? ` · GSTIN: ${selectedVendorInputDetail.vendor.gstin}`
                  : ''}
                {projectFilter !== 'ALL' ? ` · Project: ${selectedProjectLabel}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setVendorFilter('ALL')}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Show All Vendors
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 p-4">
            <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
              <div className="text-[11px] font-medium text-slate-500">
                Total Input GST Credited (18%)
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-amber-700 mt-1">
                {formatCurrency(selectedVendorInputDetail.totalGst, currency)}
              </div>
              <div className="text-[11px] font-mono text-slate-600 mt-1">
                Base {formatCurrency(selectedVendorInputDetail.totalBase, currency)} · {selectedVendorInputDetail.billCount} Bill(s)
              </div>
            </div>

            <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
              <div className="text-[11px] font-medium text-slate-500">
                Paid Input GST (18%)
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-1">
                {formatCurrency(selectedVendorInputDetail.paidGst, currency)}
              </div>
              <div className="text-[11px] font-mono text-slate-600 mt-1">
                Base {formatCurrency(selectedVendorInputDetail.paidBase, currency)} · {selectedVendorInputDetail.paidCount} Paid Bill(s)
              </div>
            </div>

            <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
              <div className="text-[11px] font-medium text-slate-500">
                Unpaid / Pending Input GST
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-red-700 mt-1">
                {formatCurrency(selectedVendorInputDetail.unpaidGst, currency)}
              </div>
              <div className="text-[11px] text-slate-600 mt-1">
                {selectedVendorInputDetail.unpaidCount} Unpaid / Part-Paid Bill(s)
              </div>
            </div>

            <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
              <div className="text-[11px] font-medium text-slate-500">
                Total Vendor Billed Value
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                {formatCurrency(selectedVendorInputDetail.totalBilled, currency)}
              </div>
              <div className="text-[11px] text-slate-600 mt-1">
                Base + 18% GST
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Section 1: Project-wise Input vs Output GST Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Project-wise Input & Output GST Reconciliation
            </h3>
            <p className="text-xs text-slate-500">
              Input GST from Vendor Ledger (18%) vs Output GST from Tax Invoices (CGST + SGST) and GST payments recorded
            </p>
          </div>
          <span className="text-xs text-slate-500 whitespace-nowrap">
            Balance Due = Net Payable − GST Paid
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">Project / Work Order</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Input Base</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Input GST (18%)</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Output Taxable</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Output GST</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Net GST (Out − In)</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">GST Paid</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Balance Due</th>
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 8 : 9} className="py-10 px-4 text-center text-slate-500">
                    No GST records found for this selection. Add vendor purchases, tax invoices, or GST payments.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr
                    key={r.key}
                    className={`hover:bg-slate-50/70 transition-colors ${
                      projectFilter === r.key ? 'bg-blue-50/40' : ''
                    }`}
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => setProjectFilter(projectFilter === r.key ? 'ALL' : r.key)}
                        className="text-left font-medium text-slate-900 hover:text-blue-700 cursor-pointer"
                      >
                        {r.workOrderNo}
                      </button>
                      <div className="text-xs text-slate-500 truncate max-w-xs">
                        {r.projectTitle}
                        {r.clientName ? ` · ${r.clientName}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(r.inputBase, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 font-medium whitespace-nowrap">
                      {formatCurrency(r.inputGst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(r.outputTaxable, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 font-medium whitespace-nowrap">
                      {formatCurrency(r.outputGst, currency)}
                      {r.outputGst > 0 && (
                        <div className="text-[10px] font-sans text-slate-500">
                          C: {formatCurrency(r.outputCgst, currency)} / S: {formatCurrency(r.outputSgst, currency)}
                        </div>
                      )}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                        r.netGst > 0
                          ? 'text-slate-900'
                          : r.netGst < 0
                            ? 'text-emerald-700'
                            : 'text-slate-600'
                      }`}
                    >
                      {formatCurrency(r.netGst, currency)}
                      <div className="text-[10px] font-sans text-slate-500">
                        {r.netGst > 0 ? 'Payable' : r.netGst < 0 ? 'ITC Credit' : 'Nil'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                      {formatCurrency(r.gstPaid, currency)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                        r.gstBalanceDue > 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatCurrency(r.gstBalanceDue, currency)}
                    </td>
                    {!readOnly && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {r.gstBalanceDue > 0 ? (
                          <button
                            type="button"
                            onClick={() => openNewPayment(r)}
                            className="px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                          >
                            + Pay GST
                          </button>
                        ) : (
                          <span className="text-xs font-medium text-emerald-700">
                            {r.netGst > 0 ? 'Paid' : '—'}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                  <td className="py-3 px-4">Totals ({rows.length} Project{rows.length === 1 ? '' : 's'})</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(totals.inputBase, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                    {formatCurrency(totals.inputGst, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(totals.outputTaxable, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                    {formatCurrency(totals.outputGst, currency)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                      totals.netGst < 0 ? 'text-emerald-700' : 'text-slate-900'
                    }`}
                  >
                    {formatCurrency(totals.netGst, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                    {formatCurrency(totals.gstPaid, currency)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                      totals.gstBalanceDue > 0 ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatCurrency(totals.gstBalanceDue, currency)}
                  </td>
                  {!readOnly && <td className="py-3 px-4" />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Detail Tabs */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex items-center flex-wrap p-1 bg-slate-200/70 rounded-md gap-1">
          {(
            [
              { id: 'ALL', label: 'All GST Entries' },
              { id: 'PAYMENTS', label: `GST Payments (${filteredPayments.length})` },
              { id: 'OUTPUT', label: `Output GST — Invoices (${outputInvoices.length})` },
              { id: 'INPUT', label: `Input GST — Purchases (${inputPurchases.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setDetailTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                detailTab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* GST Payment History Register */}
      {(detailTab === 'ALL' || detailTab === 'PAYMENTS') && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                GST Payment Track Record
              </h3>
              <p className="text-xs text-slate-500">
                Project-wise GST challan payments recorded against GST payable balances
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">Date</th>
                  <th className="py-3 px-4 whitespace-nowrap">Challan / Ref No</th>
                  <th className="py-3 px-4 whitespace-nowrap">Work Order</th>
                  <th className="py-3 px-4 whitespace-nowrap">Payment Mode</th>
                  <th className="py-3 px-4">Remarks</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Amount Paid</th>
                  {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredPayments.length === 0 ? (
                  <tr>
                    <td colSpan={readOnly ? 6 : 7} className="py-8 px-4 text-center text-slate-500">
                      {readOnly
                        ? 'No GST payments recorded yet.'
                        : 'No GST payments recorded yet. Click “Record GST Payment” or “+ Pay GST” on a project row to track payments.'}
                    </td>
                  </tr>
                ) : (
                  filteredPayments.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {p.paymentDate}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-900 font-medium whitespace-nowrap">
                        {p.challanNo}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-blue-700 whitespace-nowrap">
                        {p.workOrderNo || 'Unallocated'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        <div>{p.paymentMode}</div>
                        {p.bankAccountName && (
                          <div className="text-[11px] text-blue-700">{p.bankAccountName}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                        <div className="truncate">{p.remarks || '—'}</div>
                        <div className="mt-1">
                          <OperatorBadges
                            names={p.operatorNames}
                            canEdit={!readOnly}
                            onClick={() =>
                              setAssignTarget({
                                collection: 'gst-payments',
                                id: p.id,
                                label: p.challanNo || p.workOrderNo || 'GST Payment',
                                operatorIds: p.operatorIds,
                                operatorNames: p.operatorNames,
                              })
                            }
                          />
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                        {formatCurrency(p.amount, currency)}
                      </td>
                      {!readOnly && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditPayment(p)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                              title="Edit GST payment"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePayment(p)}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                              title="Delete GST payment"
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
              {filteredPayments.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                    <td colSpan={5} className="py-3 px-4">
                      Total GST Paid ({filteredPayments.length} Payment{filteredPayments.length === 1 ? '' : 's'})
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {formatCurrency(totals.gstPaid, currency)}
                    </td>
                    {!readOnly && <td className="py-3 px-4" />}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Output GST Detail Table (Tax Invoices) */}
      {(detailTab === 'ALL' || detailTab === 'OUTPUT') && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Output GST Register (Project Tax Invoices)
            </h3>
            <p className="text-xs text-slate-500">
              CGST and SGST collected across active project invoices
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">Date</th>
                  <th className="py-3 px-4 whitespace-nowrap">Invoice No</th>
                  <th className="py-3 px-4 whitespace-nowrap">Work Order</th>
                  <th className="py-3 px-4">Billed To</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Taxable Amt</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">CGST</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">SGST</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Output GST</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Invoice Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {outputInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 px-4 text-center text-slate-500">
                      No matching tax invoices found.
                    </td>
                  </tr>
                ) : (
                  outputInvoices.map((inv) => {
                    const invGst = inv.totalCgstAmount + inv.totalSgstAmount;
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                          {inv.invoiceDate}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-900 font-medium whitespace-nowrap">
                          {inv.invoiceNo}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-blue-700 whitespace-nowrap">
                          {inv.workOrderNo || 'Unallocated'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          <div className="font-medium text-slate-900">{inv.billedToName}</div>
                          {inv.billedToGstin && (
                            <div className="font-mono text-[11px] text-slate-500">
                              GSTIN: {inv.billedToGstin}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-600 whitespace-nowrap">
                          {inv.status}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatCurrency(inv.totalTaxableAmount, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatCurrency(inv.totalCgstAmount, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatCurrency(inv.totalSgstAmount, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 font-medium whitespace-nowrap">
                          {formatCurrency(invGst, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {formatCurrency(inv.totalInvoiceValue, currency)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {outputInvoices.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                    <td colSpan={5} className="py-3 px-4">
                      Output GST Totals ({outputInvoices.length} Invoices)
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.outputTaxable, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.outputCgst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.outputSgst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                      {formatCurrency(totals.outputGst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.outputTotal, currency)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Input GST Detail Table (Vendor Purchases) */}
      {(detailTab === 'ALL' || detailTab === 'INPUT') && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Input GST Register (Vendor Purchases — 18% GST)
            </h3>
            <p className="text-xs text-slate-500">
              Base value and 18% GST recorded on purchase bills in the Vendor Ledger
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">Date</th>
                  <th className="py-3 px-4 whitespace-nowrap">Bill / Ref No</th>
                  <th className="py-3 px-4 whitespace-nowrap">Work Order</th>
                  <th className="py-3 px-4">Vendor</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Base Value</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Input GST (18%)</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Total Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {inputPurchases.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 px-4 text-center text-slate-500">
                      No matching vendor purchase entries found.
                    </td>
                  </tr>
                ) : (
                  inputPurchases.map((tx) => {
                    const settlementStatus =
                      vendorSettlement.byPurchaseTxId.get(tx.id)?.status ?? 'Unpaid';
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                          {tx.txDate}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-900 font-medium whitespace-nowrap">
                          {tx.referenceNo}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-blue-700 whitespace-nowrap">
                          {tx.workOrderNo || 'Unallocated'}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">
                          <div>{tx.vendorName}</div>
                          <span
                            className={`inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                              settlementStatus === 'Paid'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : settlementStatus === 'Part Paid'
                                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}
                          >
                            {settlementStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-xs truncate">
                          {tx.description || '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatCurrency(tx.baseAmount, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 font-medium whitespace-nowrap">
                          {formatCurrency(tx.gstAmount, currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {formatCurrency(tx.amount, currency)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {inputPurchases.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                    <td colSpan={5} className="py-3 px-4">
                      Input GST Totals ({inputPurchases.length} Purchase Bills)
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.inputBase, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                      {formatCurrency(totals.inputGst, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totals.inputTotal, currency)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Record / Edit GST Payment Modal */}
      <Modal
        open={payModalOpen}
        onClose={() => setPayModalOpen(false)}
        title={
          editingPayment
            ? `Edit GST Payment — ${editingPayment.challanNo}`
            : 'Record GST Payment'
        }
        subtitle="Track challan payments against a project's GST payable amount."
      >
        <form onSubmit={handleSavePayment} className="space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="gst-client-name" className="block text-xs font-medium text-slate-700 mb-1">
              Client Name *
            </label>
            <select
              id="gst-client-name"
              required
              value={payForm.projectKey}
              onChange={(e) => {
                const nextKey = e.target.value;
                const nextRow = unfilteredSummary.rows.find((r) => r.key === nextKey);
                setPayForm({
                  ...payForm,
                  projectKey: nextKey,
                  amount:
                    !editingPayment && nextRow && nextRow.gstBalanceDue > 0
                      ? String(nextRow.gstBalanceDue)
                      : payForm.amount,
                });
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
                <div className="text-[11px] text-slate-500">Net GST (Out − In)</div>
                <div
                  className={`text-sm font-mono tabular-nums font-medium mt-0.5 ${
                    modalProjectRow.netGst < 0 ? 'text-emerald-700' : 'text-slate-900'
                  }`}
                >
                  {formatCurrency(modalProjectRow.netGst, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Already Paid</div>
                <div className="text-sm font-mono tabular-nums font-medium text-emerald-700 mt-0.5">
                  {formatCurrency(modalProjectRow.gstPaid, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Remaining Payable</div>
                <div
                  className={`text-sm font-mono tabular-nums font-bold mt-0.5 ${
                    modalProjectRow.gstBalanceDue > 0 ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {formatCurrency(modalProjectRow.gstBalanceDue, currency)}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Payment Date *
              </label>
              <input
                type="date"
                required
                value={payForm.paymentDate}
                onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Amount Paid *
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Payment Mode *
              </label>
              <select
                value={payForm.paymentMode}
                onChange={(e) =>
                  setPayForm({ ...payForm, paymentMode: e.target.value as PaymentMode })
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
                Bank Account
              </label>
              <select
                value={payForm.bankAccountId}
                onChange={(e) => setPayForm({ ...payForm, bankAccountId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">None (No Bank Deduction)</option>
                {activeBankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {buildBankAccountLabel(b)} — {formatCurrency(b.openingBalance, currency)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Challan / CPIN / UTR Ref No *
            </label>
            <input
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.GstPayment.challanNo.maxLength}
              value={payForm.challanNo}
              onChange={(e) => setPayForm({ ...payForm, challanNo: e.target.value })}
              placeholder="e.g., CPIN-26120001234567"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.GstPayment.remarks.maxLength}
              value={payForm.remarks}
              onChange={(e) => setPayForm({ ...payForm, remarks: e.target.value })}
              placeholder="Optional period or filing note (e.g., GSTR-3B Nov 2026)"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <OperatorMultiSelect
            operators={operators}
            selectedIds={payForm.operatorIds}
            onChange={(operatorIds, operatorNames) =>
              setPayForm((prev) => ({ ...prev, operatorIds, operatorNames }))
            }
            loading={operatorsLoading}
            disabled={saving}
          />

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setPayModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Saving...' : editingPayment ? 'Save Changes' : 'Save Payment'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Record / Edit GST Portal Receipt (1% CGST + 1% SGST) Modal */}
      <Modal
        open={tdsModalOpen}
        onClose={() => setTdsModalOpen(false)}
        title={
          editingTdsReceipt
            ? `Edit GST Portal Receipt — ${editingTdsReceipt.invoiceNo || editingTdsReceipt.receivedDate}`
            : 'Record 1% CGST & 1% SGST Received in GST Portal'
        }
        subtitle="Record the date and 1% CGST + 1% SGST amounts received in your GST Portal Electronic Cash Ledger."
      >
        <form onSubmit={handleSaveTdsReceipt} className="space-y-4">
          {tdsError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {tdsError}
            </div>
          )}

          <div>
            <label htmlFor="gst-tds-invoice" className="block text-xs font-medium text-slate-700 mb-1">
              APDCL Invoice (Optional — Auto-fills 1% CGST &amp; 1% SGST)
            </label>
            <select
              id="gst-tds-invoice"
              value={tdsForm.invoiceId}
              onChange={(e) => {
                const nextId = e.target.value;
                const matchedRow = unfilteredGstTdsSummary.invoiceRows.find(
                  (r) => r.invoice.id === nextId,
                );
                if (matchedRow) {
                  const remCgst =
                    round2(Math.max(0, matchedRow.cgstTds1Pct - matchedRow.receivedCgst)) ||
                    matchedRow.cgstTds1Pct;
                  const remSgst =
                    round2(Math.max(0, matchedRow.sgstTds1Pct - matchedRow.receivedSgst)) ||
                    matchedRow.sgstTds1Pct;
                  setTdsForm((prev) => ({
                    ...prev,
                    invoiceId: matchedRow.invoice.id,
                    invoiceNo: matchedRow.invoice.invoiceNo,
                    projectKey: matchedRow.projectKey,
                    cgstTdsAmount: String(remCgst),
                    sgstTdsAmount: String(remSgst),
                  }));
                } else {
                  setTdsForm((prev) => ({
                    ...prev,
                    invoiceId: '',
                    invoiceNo: '',
                  }));
                }
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">Manual / General Entry (No Specific Invoice)</option>
              {unfilteredGstTdsSummary.invoiceRows.map((row) => (
                <option key={row.invoice.id} value={row.invoice.id}>
                  {row.invoice.invoiceNo} ({row.invoice.invoiceDate}) — 1% C: {formatCurrency(row.cgstTds1Pct, currency)} / 1% S: {formatCurrency(row.sgstTds1Pct, currency)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="gst-tds-project" className="block text-xs font-medium text-slate-700 mb-1">
                Project / Work Order
              </label>
              <select
                id="gst-tds-project"
                value={tdsForm.projectKey}
                onChange={(e) => setTdsForm((prev) => ({ ...prev, projectKey: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {projectOptions.length === 0 && (
                  <option value="UNALLOCATED">General / Unallocated</option>
                )}
                {projectOptions.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.clientLabel}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="gst-tds-date" className="block text-xs font-medium text-slate-700 mb-1">
                Received Date in GST Portal *
              </label>
              <input
                id="gst-tds-date"
                type="date"
                required
                value={tdsForm.receivedDate}
                onChange={(e) => setTdsForm((prev) => ({ ...prev, receivedDate: e.target.value }))}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="gst-tds-cgst" className="block text-xs font-medium text-slate-700 mb-1">
                1% CGST Received *
              </label>
              <input
                id="gst-tds-cgst"
                type="number"
                min="0"
                step="0.01"
                required
                value={tdsForm.cgstTdsAmount}
                onChange={(e) => setTdsForm((prev) => ({ ...prev, cgstTdsAmount: e.target.value }))}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="gst-tds-sgst" className="block text-xs font-medium text-slate-700 mb-1">
                1% SGST Received *
              </label>
              <input
                id="gst-tds-sgst"
                type="number"
                min="0"
                step="0.01"
                required
                value={tdsForm.sgstTdsAmount}
                onChange={(e) => setTdsForm((prev) => ({ ...prev, sgstTdsAmount: e.target.value }))}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="bg-emerald-50 border border-emerald-200 rounded-md px-3.5 py-2.5 flex items-center justify-between">
            <span className="text-xs font-medium text-emerald-900">
              Total Received in GST Portal (1% CGST + 1% SGST)
            </span>
            <span className="text-sm font-bold font-mono tabular-nums text-emerald-700">
              {formatCurrency(
                round2(Number(tdsForm.cgstTdsAmount || 0) + Number(tdsForm.sgstTdsAmount || 0)),
                currency,
              )}
            </span>
          </div>

          <div>
            <label htmlFor="gst-tds-ref" className="block text-xs font-medium text-slate-700 mb-1">
              GST Portal Ref / GSTR-7 ARN No (Optional)
            </label>
            <input
              id="gst-tds-ref"
              type="text"
              maxLength={BLUEPRINT_LIMITS.GstTdsReceipt.portalReferenceNo.maxLength}
              value={tdsForm.portalReferenceNo}
              onChange={(e) => setTdsForm((prev) => ({ ...prev, portalReferenceNo: e.target.value }))}
              placeholder="e.g., ARN-AA181226001234"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label htmlFor="gst-tds-remarks" className="block text-xs font-medium text-slate-700 mb-1">
              Remarks
            </label>
            <textarea
              id="gst-tds-remarks"
              rows={2}
              maxLength={BLUEPRINT_LIMITS.GstTdsReceipt.remarks.maxLength}
              value={tdsForm.remarks}
              onChange={(e) => setTdsForm((prev) => ({ ...prev, remarks: e.target.value }))}
              placeholder="Optional note (e.g., Accepted in GST TDS Credit Received)"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <OperatorMultiSelect
            operators={operators}
            selectedIds={tdsForm.operatorIds}
            onChange={(operatorIds, operatorNames) =>
              setTdsForm((prev) => ({ ...prev, operatorIds, operatorNames }))
            }
            loading={operatorsLoading}
            disabled={tdsSaving}
          />

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setTdsModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={tdsSaving}
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {tdsSaving ? 'Saving...' : editingTdsReceipt ? 'Save Changes' : 'Save Receipt'}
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
