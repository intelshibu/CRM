import React, { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  createVendor,
  createVendorTransaction,
  deleteVendor,
  deleteVendorTransaction,
  updateVendor,
  updateVendorTransaction,
} from '../lib/firestoreService';
import { exportVendorLedgerExcel } from '../lib/excelExport';
import { formatCurrency, todayIsoDate } from '../lib/format';
import { exportVendorLedgerPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS, computeVendorPurchaseGst, round2 } from '../lib/validation';
import type {
  CurrencyCode,
  Vendor,
  VendorBalanceSummary,
  VendorTransaction,
  VendorTxType,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';

interface VendorLedgerViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  vendors: Vendor[];
  vendorSummaries: VendorBalanceSummary[];
  vendorTransactions: VendorTransaction[];
  workOrders: WorkOrder[];
}

export function VendorLedgerView({
  uid,
  workspace,
  vendors,
  vendorSummaries,
  vendorTransactions,
  workOrders,
}: VendorLedgerViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [selectedVendorId, setSelectedVendorId] = useState<string>('ALL');
  const [txTypeFilter, setTxTypeFilter] = useState<'ALL' | VendorTxType>('ALL');
  const [search, setSearch] = useState('');

  // Vendor Modal
  const [vendorModalOpen, setVendorModalOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState<Vendor | null>(null);
  const [vendorForm, setVendorForm] = useState({
    vendorName: '',
    contactPerson: '',
    phone: '',
    category: 'Materials & Supply',
    gstOrTaxId: '',
    openingBalance: '0',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Transaction Modal (Purchase or Payment)
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<VendorTransaction | null>(null);
  const [txForm, setTxForm] = useState({
    vendorId: '',
    txType: 'Purchase' as VendorTxType,
    txDate: todayIsoDate(),
    amount: '',
    referenceNo: '',
    paymentMode: 'Credit',
    workOrderNo: '',
    description: '',
  });

  const filteredSummaries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vendorSummaries.filter((s) => {
      if (!q) return true;
      return (
        s.vendor.vendorName.toLowerCase().includes(q) ||
        s.vendor.category.toLowerCase().includes(q) ||
        s.vendor.contactPerson.toLowerCase().includes(q)
      );
    });
  }, [vendorSummaries, search]);

  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vendorTransactions
      .filter((t) => {
        if (selectedVendorId !== 'ALL' && t.vendorId !== selectedVendorId) return false;
        if (txTypeFilter !== 'ALL' && t.txType !== txTypeFilter) return false;
        if (!q) return true;
        return (
          t.vendorName.toLowerCase().includes(q) ||
          t.referenceNo.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.workOrderNo.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.txDate.localeCompare(a.txDate));
  }, [vendorTransactions, selectedVendorId, txTypeFilter, search]);

  const totals = useMemo(() => {
    const opening = round2(filteredSummaries.reduce((s, v) => s + v.vendor.openingBalance, 0));
    const basePurchased = round2(filteredSummaries.reduce((s, v) => s + v.totalBasePurchased, 0));
    const gstAmount = round2(filteredSummaries.reduce((s, v) => s + v.totalGstAmount, 0));
    const purchased = round2(filteredSummaries.reduce((s, v) => s + v.totalPurchased, 0));
    const paid = round2(filteredSummaries.reduce((s, v) => s + v.totalPaid, 0));
    const remaining = round2(filteredSummaries.reduce((s, v) => s + v.remainingBalance, 0));
    return { opening, basePurchased, gstAmount, purchased, paid, remaining };
  }, [filteredSummaries]);

  const txTotals = useMemo(() => {
    const purchaseTxs = filteredTransactions.filter((t) => t.txType === 'Purchase');
    const paymentTxs = filteredTransactions.filter((t) => t.txType === 'Payment');
    return {
      basePurchased: round2(purchaseTxs.reduce((s, t) => s + t.baseAmount, 0)),
      gstAmount: round2(purchaseTxs.reduce((s, t) => s + t.gstAmount, 0)),
      totalPurchased: round2(purchaseTxs.reduce((s, t) => s + t.amount, 0)),
      totalPaid: round2(paymentTxs.reduce((s, t) => s + t.amount, 0)),
    };
  }, [filteredTransactions]);

  const purchasePreview = useMemo(() => {
    if (txForm.txType !== 'Purchase') {
      return { baseAmount: 0, gstAmount: 0, totalAmount: 0 };
    }
    return computeVendorPurchaseGst(txForm.amount || 0);
  }, [txForm.txType, txForm.amount]);

  const selectedVendorObj = vendors.find((v) => v.id === selectedVendorId) ?? null;

  const openNewVendor = () => {
    setEditingVendor(null);
    setVendorForm({
      vendorName: '',
      contactPerson: '',
      phone: '',
      category: 'Materials & Supply',
      gstOrTaxId: '',
      openingBalance: '0',
    });
    setError(null);
    setVendorModalOpen(true);
  };

  const openEditVendor = (v: Vendor) => {
    setEditingVendor(v);
    setVendorForm({
      vendorName: v.vendorName,
      contactPerson: v.contactPerson,
      phone: v.phone,
      category: v.category,
      gstOrTaxId: v.gstOrTaxId,
      openingBalance: String(v.openingBalance),
    });
    setError(null);
    setVendorModalOpen(true);
  };

  const handleSaveVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!vendorForm.vendorName.trim()) {
      setError('Vendor Name is required.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        vendorName: vendorForm.vendorName,
        contactPerson: vendorForm.contactPerson,
        phone: vendorForm.phone,
        category: vendorForm.category,
        gstOrTaxId: vendorForm.gstOrTaxId,
        openingBalance: Number(vendorForm.openingBalance || 0),
      };
      if (editingVendor) {
        await updateVendor(editingVendor.id, payload);
      } else {
        await createVendor(uid, payload);
      }
      setVendorModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save vendor.');
    } finally {
      setSaving(false);
    }
  };

  const openNewTx = (txType: VendorTxType, preselectVendorId?: string) => {
    const fallbackVendor =
      vendors.find((v) => v.id === preselectVendorId) ??
      (selectedVendorId !== 'ALL' ? vendors.find((v) => v.id === selectedVendorId) : undefined) ??
      vendors[0];

    setEditingTx(null);
    setTxForm({
      vendorId: fallbackVendor?.id ?? '',
      txType,
      txDate: todayIsoDate(),
      amount: '',
      referenceNo:
        txType === 'Purchase'
          ? `INV-${String(vendorTransactions.length + 1001)}`
          : `PAY-${String(vendorTransactions.length + 1001)}`,
      paymentMode: txType === 'Purchase' ? 'Credit' : 'NEFT',
      workOrderNo: workOrders[0]?.workOrderNo ?? '',
      description: '',
    });
    setError(null);
    setTxModalOpen(true);
  };

  const openEditTx = (tx: VendorTransaction) => {
    setEditingTx(tx);
    setTxForm({
      vendorId: tx.vendorId,
      txType: tx.txType,
      txDate: tx.txDate,
      amount: String(tx.txType === 'Purchase' ? tx.baseAmount : tx.amount),
      referenceNo: tx.referenceNo,
      paymentMode: tx.paymentMode,
      workOrderNo: tx.workOrderNo,
      description: tx.description,
    });
    setError(null);
    setTxModalOpen(true);
  };

  const handleSaveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const vendor = vendors.find((v) => v.id === txForm.vendorId);
    if (!editingTx && !vendor) {
      setError('Please add or select a Vendor first.');
      return;
    }
    const rawVal = Number(txForm.amount || 0);
    if (rawVal <= 0) {
      setError(
        txForm.txType === 'Purchase'
          ? 'Base value must be greater than zero.'
          : 'Amount must be greater than zero.',
      );
      return;
    }
    if (!txForm.referenceNo.trim() || !txForm.txDate) {
      setError('Date and Invoice/Payment Reference No are required.');
      return;
    }
    const isPurchase = txForm.txType === 'Purchase';
    const breakdown = isPurchase ? computeVendorPurchaseGst(rawVal) : null;
    const baseAmount = isPurchase ? breakdown!.baseAmount : 0;
    const gstAmount = isPurchase ? breakdown!.gstAmount : 0;
    const totalAmount = isPurchase ? breakdown!.totalAmount : round2(rawVal);

    setSaving(true);
    try {
      if (editingTx) {
        await updateVendorTransaction(editingTx.id, {
          workOrderNo: txForm.workOrderNo,
          txType: txForm.txType,
          txDate: txForm.txDate,
          amount: totalAmount,
          baseAmount,
          gstAmount,
          referenceNo: txForm.referenceNo,
          paymentMode: txForm.paymentMode,
          description: txForm.description,
        });
      } else if (vendor) {
        await createVendorTransaction(uid, {
          vendorId: vendor.id,
          vendorName: vendor.vendorName,
          workOrderNo: txForm.workOrderNo,
          txType: txForm.txType,
          txDate: txForm.txDate,
          amount: totalAmount,
          baseAmount,
          gstAmount,
          referenceNo: txForm.referenceNo,
          paymentMode: txForm.paymentMode,
          description: txForm.description,
        });
      }
      setTxModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save transaction.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportVendorPdf = (singleVendorId?: string) => {
    if (singleVendorId && singleVendorId !== 'ALL') {
      const sum = vendorSummaries.filter((s) => s.vendor.id === singleVendorId);
      const txs = vendorTransactions.filter((t) => t.vendorId === singleVendorId);
      const vName = sum[0]?.vendor.vendorName;
      exportVendorLedgerPdf(workspace, sum, txs, vName);
    } else {
      exportVendorLedgerPdf(workspace, filteredSummaries, filteredTransactions);
    }
  };

  const handleExportVendorExcel = (singleVendorId?: string) => {
    if (singleVendorId && singleVendorId !== 'ALL') {
      const sum = vendorSummaries.filter((s) => s.vendor.id === singleVendorId);
      const txs = vendorTransactions.filter((t) => t.vendorId === singleVendorId);
      exportVendorLedgerExcel(workspace, sum, txs);
    } else {
      exportVendorLedgerExcel(workspace, filteredSummaries, filteredTransactions);
    }
  };

  return (
    <div className="space-y-6">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Opening Balances</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(totals.opening, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Purchases (Incl. GST 18%)</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(totals.purchased, currency)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
            Base {formatCurrency(totals.basePurchased, currency)} + GST {formatCurrency(totals.gstAmount, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Payments Done</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatCurrency(totals.paid, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Remaining Vendor Balance</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              totals.remaining > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {formatCurrency(totals.remaining, currency)}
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
              placeholder="Search vendor, bill no, ref..."
              className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md w-60"
            />
          </div>

          <select
            value={selectedVendorId}
            onChange={(e) => setSelectedVendorId(e.target.value)}
            aria-label="Filter by vendor"
            className="px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Vendors ({vendors.length})</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.vendorName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => handleExportVendorExcel(selectedVendorId)}
            disabled={vendors.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => handleExportVendorPdf(selectedVendorId)}
            disabled={vendors.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>{selectedVendorObj ? 'Export Vendor PDF' : 'Export All Vendors PDF'}</span>
          </button>
          <button
            type="button"
            onClick={openNewVendor}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Vendor</span>
          </button>
          <button
            type="button"
            onClick={() => openNewTx('Purchase')}
            disabled={vendors.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Purchase Entry</span>
          </button>
          <button
            type="button"
            onClick={() => openNewTx('Payment')}
            disabled={vendors.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-40 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Record Payment</span>
          </button>
        </div>
      </div>

      {/* Section 1: Vendor Balances Summary Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Vendor Balance Reconciliation</h3>
          <span className="text-xs text-slate-500">
            Remaining Balance = Opening + Total Amount (Base + GST 18%) − Payments Done
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">Vendor & Contact</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Opening Bal.</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Base Value</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">GST 18%</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Amount</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Payments Done</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Remaining Balance</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Quick Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredSummaries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 px-4 text-center text-slate-500">
                    No vendors added yet. Click &ldquo;Add Vendor&rdquo; to create a supplier account.
                  </td>
                </tr>
              ) : (
                filteredSummaries.map((s) => (
                  <tr
                    key={s.vendor.id}
                    className={`hover:bg-slate-50/70 transition-colors ${
                      selectedVendorId === s.vendor.id ? 'bg-blue-50/40' : ''
                    }`}
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedVendorId(selectedVendorId === s.vendor.id ? 'ALL' : s.vendor.id)
                        }
                        className="text-left font-medium text-slate-900 hover:text-blue-700 cursor-pointer"
                      >
                        {s.vendor.vendorName}
                      </button>
                      <div className="text-xs text-slate-500">
                        {s.vendor.category}
                        {s.vendor.contactPerson ? ` · ${s.vendor.contactPerson}` : ''}
                        {s.vendor.gstOrTaxId ? ` · Tax ID: ${s.vendor.gstOrTaxId}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatCurrency(s.vendor.openingBalance, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(s.totalBasePurchased, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                      {formatCurrency(s.totalGstAmount, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                      {formatCurrency(s.totalPurchased, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                      {formatCurrency(s.totalPaid, currency)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                        s.remainingBalance > 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatCurrency(s.remainingBalance, currency)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openNewTx('Purchase', s.vendor.id)}
                          className="px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
                        >
                          + Purchase
                        </button>
                        {s.remainingBalance > 0 && (
                          <button
                            type="button"
                            onClick={() => openNewTx('Payment', s.vendor.id)}
                            className="px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                          >
                            + Pay
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleExportVendorPdf(s.vendor.id)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                          title="Export vendor PDF statement"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditVendor(s.vendor)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                          title="Edit vendor"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteVendor(s.vendor.id)}
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                          title="Delete vendor"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredSummaries.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                  <td className="py-3 px-4">Totals ({filteredSummaries.length} Vendors)</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(totals.opening, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(totals.basePurchased, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                    {formatCurrency(totals.gstAmount, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(totals.purchased, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                    {formatCurrency(totals.paid, currency)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                      totals.remaining > 0 ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatCurrency(totals.remaining, currency)}
                  </td>
                  <td className="py-3 px-4" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Section 2: Purchase & Payment Ledger Entries */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {selectedVendorObj
                ? `Purchase & Payment Entries — ${selectedVendorObj.vendorName}`
                : 'All Vendor Purchase & Payment Entries'}
            </h3>
            <p className="text-xs text-slate-500">
              Dated purchase invoices from vendors and payments settled with remaining balance impact
            </p>
          </div>
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-md self-start">
            {(['ALL', 'Purchase', 'Payment'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTxTypeFilter(t)}
                className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                  txTypeFilter === t ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {t === 'ALL' ? 'All Entries' : t === 'Purchase' ? 'Purchases' : 'Payments'}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Date</th>
                <th className="py-3 px-4">Vendor</th>
                <th className="py-3 px-4 whitespace-nowrap">Entry Type</th>
                <th className="py-3 px-4 whitespace-nowrap">Bill / Ref No</th>
                <th className="py-3 px-4 whitespace-nowrap">Work Order</th>
                <th className="py-3 px-4">Description & Mode</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Base Value</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">GST 18%</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Amount (+)</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Payment (−)</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-10 px-4 text-center text-slate-500">
                    No purchase or payment entries recorded for this selection.
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {tx.txDate}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900">{tx.vendorName}</td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          tx.txType === 'Purchase' ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {tx.txType}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {tx.referenceNo}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-blue-700 whitespace-nowrap">
                      {tx.workOrderNo || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-xs truncate">
                      {tx.description || '—'} · {tx.paymentMode}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {tx.txType === 'Purchase' ? formatCurrency(tx.baseAmount, currency) : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                      {tx.txType === 'Purchase' ? formatCurrency(tx.gstAmount, currency) : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                      {tx.txType === 'Purchase' ? formatCurrency(tx.amount, currency) : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                      {tx.txType === 'Payment' ? formatCurrency(tx.amount, currency) : '—'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditTx(tx)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                          title="Edit entry"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteVendorTransaction(tx.id)}
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                          title="Delete entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredTransactions.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                  <td colSpan={6} className="py-3 px-4">
                    Totals ({filteredTransactions.length} Entries)
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(txTotals.basePurchased, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                    {formatCurrency(txTotals.gstAmount, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(txTotals.totalPurchased, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                    {formatCurrency(txTotals.totalPaid, currency)}
                  </td>
                  <td className="py-3 px-4" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Add / Edit Vendor Modal */}
      <Modal
        open={vendorModalOpen}
        onClose={() => setVendorModalOpen(false)}
        title={editingVendor ? `Edit Vendor — ${editingVendor.vendorName}` : 'Add Vendor Account'}
      >
        <form onSubmit={handleSaveVendor} className="space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Vendor / Supplier Name *</label>
            <input
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.Vendor.vendorName.maxLength}
              value={vendorForm.vendorName}
              onChange={(e) => setVendorForm({ ...vendorForm, vendorName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.Vendor.category.maxLength}
                value={vendorForm.category}
                onChange={(e) => setVendorForm({ ...vendorForm, category: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Opening Balance</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={vendorForm.openingBalance}
                onChange={(e) => setVendorForm({ ...vendorForm, openingBalance: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Contact Person</label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.Vendor.contactPerson.maxLength}
                value={vendorForm.contactPerson}
                onChange={(e) => setVendorForm({ ...vendorForm, contactPerson: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.Vendor.phone.maxLength}
                value={vendorForm.phone}
                onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">GST / Tax ID</label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.Vendor.gstOrTaxId.maxLength}
                value={vendorForm.gstOrTaxId}
                onChange={(e) => setVendorForm({ ...vendorForm, gstOrTaxId: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setVendorModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Vendor'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Purchase / Payment Transaction Modal */}
      <Modal
        open={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        title={
          editingTx
            ? `Edit ${txForm.txType === 'Purchase' ? 'Purchase Entry' : 'Payment Entry'} — ${editingTx.referenceNo}`
            : txForm.txType === 'Purchase'
              ? 'Record Purchase Entry from Vendor'
              : 'Record Payment Done to Vendor'
        }
        subtitle={
          txForm.txType === 'Purchase'
            ? 'Enter Base Value to auto-calculate GST 18% and Total Amount.'
            : "Automatically recalculates the vendor's remaining payable balance."
        }
      >
        <form onSubmit={handleSaveTx} className="space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Vendor *</label>
              <select
                required
                disabled={Boolean(editingTx)}
                value={txForm.vendorId}
                onChange={(e) => setTxForm({ ...txForm, vendorId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-600"
              >
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.vendorName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Entry Type *</label>
              <select
                value={txForm.txType}
                onChange={(e) =>
                  setTxForm({
                    ...txForm,
                    txType: e.target.value as VendorTxType,
                    paymentMode: e.target.value === 'Purchase' ? 'Credit' : 'NEFT',
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Purchase">Purchase Entry (Increases Balance)</option>
                <option value="Payment">Payment Done (Reduces Balance)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
              <input
                type="date"
                required
                value={txForm.txDate}
                onChange={(e) => setTxForm({ ...txForm, txDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {txForm.txType === 'Purchase' ? 'Base Value *' : 'Amount *'}
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={txForm.amount}
                onChange={(e) => setTxForm({ ...txForm, amount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {txForm.txType === 'Purchase' ? 'Invoice / Bill No *' : 'UTR / Cheque Ref *'}
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength}
                value={txForm.referenceNo}
                onChange={(e) => setTxForm({ ...txForm, referenceNo: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          {txForm.txType === 'Purchase' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
              <div>
                <div className="text-[11px] text-slate-500">Base Value</div>
                <div className="text-sm font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                  {formatCurrency(purchasePreview.baseAmount, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">GST 18%</div>
                <div className="text-sm font-mono tabular-nums font-medium text-amber-700 mt-0.5">
                  {formatCurrency(purchasePreview.gstAmount, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Total Amount (Incl. GST)</div>
                <div className="text-sm font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                  {formatCurrency(purchasePreview.totalAmount, currency)}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work Order No</label>
              <select
                value={txForm.workOrderNo}
                onChange={(e) => setTxForm({ ...txForm, workOrderNo: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">General / Unallocated</option>
                {workOrders.map((w) => (
                  <option key={w.id} value={w.workOrderNo}>
                    {w.workOrderNo} — {w.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Terms / Mode *</label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.VendorTransaction.paymentMode.maxLength}
                value={txForm.paymentMode}
                onChange={(e) => setTxForm({ ...txForm, paymentMode: e.target.value })}
                placeholder="Credit, NEFT, RTGS, UPI, Cheque"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description / Items</label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.VendorTransaction.description.maxLength}
              value={txForm.description}
              onChange={(e) => setTxForm({ ...txForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setTxModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Entry'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
