import React, { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  createVendor,
  createVendorTransaction,
  deleteVendor,
  deleteVendorTransaction,
  updateBankAccount,
  updateVendor,
  updateVendorTransaction,
} from '../lib/firestoreService';
import { applyBankBalanceAdjustments, buildBankAccountLabel } from '../lib/bankBalance';
import { exportVendorLedgerExcel } from '../lib/excelExport';
import { formatCurrency, todayIsoDate } from '../lib/format';
import { exportVendorLedgerPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS, computeVendorPurchaseFromTotal, round2 } from '../lib/validation';
import { computeVendorSettlement } from '../lib/vendorSettlement';
import type { WorkspaceMember } from '../types/domain';
import type {
  BankAccount,
  CurrencyCode,
  Vendor,
  VendorBalanceSummary,
  VendorTransaction,
  VendorTxType,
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

interface VendorLedgerViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  vendors: Vendor[];
  vendorSummaries: VendorBalanceSummary[];
  vendorTransactions: VendorTransaction[];
  workOrders: WorkOrder[];
  bankAccounts: BankAccount[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

export function VendorLedgerView({
  uid,
  workspace,
  vendors,
  vendorSummaries,
  vendorTransactions,
  workOrders,
  bankAccounts,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: VendorLedgerViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [selectedVendorId, setSelectedVendorId] = useState<string>('ALL');
  const [txTypeFilter, setTxTypeFilter] = useState<'ALL' | VendorTxType>('ALL');
  const [search, setSearch] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);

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
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Transaction Modal (Purchase or Payment)
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<VendorTransaction | null>(null);
  const [paymentOption, setPaymentOption] = useState<'FULL' | 'PART'>('FULL');
  const [txForm, setTxForm] = useState({
    vendorId: '',
    txType: 'Purchase' as VendorTxType,
    txDate: todayIsoDate(),
    amount: '',
    referenceNo: '',
    paymentMode: 'Credit',
    bankAccountId: '',
    workOrderNo: '',
    description: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts],
  );

  const vendorSettlement = useMemo(
    () => computeVendorSettlement(vendors, vendorTransactions),
    [vendors, vendorTransactions],
  );

  const filteredSummaries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vendorSummaries.filter((s) => {
      if (!q) return true;
      return (
        s.vendor.vendorName.toLowerCase().includes(q) ||
        s.vendor.category.toLowerCase().includes(q) ||
        s.vendor.contactPerson.toLowerCase().includes(q) ||
        (s.vendor.operatorNames ?? []).some((n) => n.toLowerCase().includes(q))
      );
    });
  }, [vendorSummaries, search]);

  const workOrderByNo = useMemo(() => {
    const map = new Map<string, WorkOrder>();
    for (const w of workOrders) {
      map.set(w.workOrderNo, w);
    }
    return map;
  }, [workOrders]);

  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vendorTransactions
      .filter((t) => {
        if (selectedVendorId !== 'ALL' && t.vendorId !== selectedVendorId) return false;
        if (txTypeFilter !== 'ALL' && t.txType !== txTypeFilter) return false;
        if (!q) return true;
        const clientName = t.workOrderNo ? (workOrderByNo.get(t.workOrderNo)?.clientName ?? '') : '';
        return (
          t.vendorName.toLowerCase().includes(q) ||
          t.referenceNo.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.workOrderNo.toLowerCase().includes(q) ||
          clientName.toLowerCase().includes(q) ||
          (t.operatorNames ?? []).some((n) => n.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.txDate.localeCompare(a.txDate));
  }, [vendorTransactions, workOrderByNo, selectedVendorId, txTypeFilter, search]);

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
      return { enteredTotal: 0, roundOffDelta: 0, baseAmount: 0, gstAmount: 0, totalAmount: 0 };
    }
    return computeVendorPurchaseFromTotal(txForm.amount || 0);
  }, [txForm.txType, txForm.amount]);

  const getEffectiveDueForVendor = (vendorId: string, currentEditingTx: VendorTransaction | null) => {
    const summary = vendorSummaries.find((s) => s.vendor.id === vendorId);
    const baseRemaining = summary?.remainingBalance ?? 0;
    if (currentEditingTx && currentEditingTx.vendorId === vendorId) {
      if (currentEditingTx.txType === 'Payment') {
        return round2(Math.max(0, baseRemaining + currentEditingTx.amount));
      }
      return round2(Math.max(0, baseRemaining - currentEditingTx.amount));
    }
    return round2(Math.max(0, baseRemaining));
  };

  const effectiveVendorDue = useMemo(
    () => getEffectiveDueForVendor(txForm.vendorId, editingTx),
    [vendorSummaries, txForm.vendorId, editingTx],
  );

  const enteredPaymentAmount = useMemo(
    () => (txForm.txType === 'Payment' ? round2(Math.max(0, Number(txForm.amount || 0))) : 0),
    [txForm.txType, txForm.amount],
  );

  const balanceAfterPayment = useMemo(
    () => round2(effectiveVendorDue - enteredPaymentAmount),
    [effectiveVendorDue, enteredPaymentAmount],
  );

  const isLockedFullPayment =
    txForm.txType === 'Payment' && paymentOption === 'FULL' && effectiveVendorDue > 0;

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
      operatorIds: [],
      operatorNames: [],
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
      operatorIds: Array.isArray(v.operatorIds) ? v.operatorIds : [],
      operatorNames: Array.isArray(v.operatorNames) ? v.operatorNames : [],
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
        operatorIds: vendorForm.operatorIds,
        operatorNames: vendorForm.operatorNames,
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

    const dueBalance = fallbackVendor ? getEffectiveDueForVendor(fallbackVendor.id, null) : 0;
    const defaultOption: 'FULL' | 'PART' = txType === 'Payment' && dueBalance > 0 ? 'FULL' : 'PART';

    setEditingTx(null);
    setPaymentOption(defaultOption);
    setTxForm({
      vendorId: fallbackVendor?.id ?? '',
      txType,
      txDate: todayIsoDate(),
      amount: txType === 'Payment' && dueBalance > 0 ? String(dueBalance) : '',
      referenceNo:
        txType === 'Purchase'
          ? `INV-${String(vendorTransactions.length + 1001)}`
          : `PAY-${String(vendorTransactions.length + 1001)}`,
      paymentMode: txType === 'Purchase' ? 'Credit' : 'Bank Transfer',
      bankAccountId: txType === 'Payment' ? (activeBankAccounts[0]?.id ?? '') : '',
      workOrderNo: workOrders[0]?.workOrderNo ?? '',
      description: '',
      operatorIds: [],
      operatorNames: [],
    });
    setError(null);
    setTxModalOpen(true);
  };

  const openEditTx = (tx: VendorTransaction) => {
    const dueBeforeEdit = getEffectiveDueForVendor(tx.vendorId, tx);
    const isFull =
      tx.txType === 'Payment' && dueBeforeEdit > 0 && Math.abs(tx.amount - dueBeforeEdit) <= 0.01;
    setEditingTx(tx);
    setPaymentOption(isFull ? 'FULL' : 'PART');
    setTxForm({
      vendorId: tx.vendorId,
      txType: tx.txType,
      txDate: tx.txDate,
      amount: String(tx.amount),
      referenceNo: tx.referenceNo,
      paymentMode: tx.paymentMode,
      bankAccountId: tx.txType === 'Payment' ? (tx.bankAccountId || '') : '',
      workOrderNo: tx.workOrderNo,
      description: tx.description,
      operatorIds: Array.isArray(tx.operatorIds) ? tx.operatorIds : [],
      operatorNames: Array.isArray(tx.operatorNames) ? tx.operatorNames : [],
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
          ? 'Total bill value must be greater than zero.'
          : 'Amount must be greater than zero.',
      );
      return;
    }
    if (!txForm.referenceNo.trim() || !txForm.txDate) {
      setError('Date and Invoice/Payment Reference No are required.');
      return;
    }
    if (txForm.txType === 'Payment' && !txForm.workOrderNo.trim()) {
      setError('Client Name is required.');
      return;
    }
    const isPurchase = txForm.txType === 'Purchase';
    const breakdown = isPurchase ? computeVendorPurchaseFromTotal(rawVal) : null;
    const baseAmount = isPurchase ? breakdown!.baseAmount : 0;
    const gstAmount = isPurchase ? breakdown!.gstAmount : 0;
    const totalAmount = isPurchase ? breakdown!.totalAmount : round2(rawVal);

    let resolvedDescription = txForm.description.trim();
    if (!isPurchase && !resolvedDescription && effectiveVendorDue > 0) {
      if (totalAmount < effectiveVendorDue - 0.009) {
        resolvedDescription = 'Part payment';
      } else if (Math.abs(totalAmount - effectiveVendorDue) <= 0.009) {
        resolvedDescription = 'Full settlement';
      }
    }

    const isLinkedToProjectExpense = Boolean(editingTx?.projectExpenseId);
    const selectedBank =
      !isPurchase && !isLinkedToProjectExpense && txForm.bankAccountId
        ? bankAccounts.find((b) => b.id === txForm.bankAccountId)
        : undefined;
    const bankAccountId = selectedBank ? selectedBank.id : '';
    const bankAccountName = selectedBank ? buildBankAccountLabel(selectedBank) : '';

    const oldPaid =
      editingTx && editingTx.txType === 'Payment' && editingTx.bankAccountId
        ? editingTx.amount
        : 0;
    const newPaid = !isPurchase && bankAccountId ? totalAmount : 0;

    setSaving(true);
    try {
      await applyBankBalanceAdjustments(
        bankAccounts,
        [
          { bankAccountId: editingTx?.bankAccountId || '', delta: oldPaid },
          { bankAccountId, delta: -newPaid },
        ],
        updateBankAccount,
      );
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
          bankAccountId,
          bankAccountName,
          ...(editingTx.projectExpenseId
            ? { projectExpenseId: editingTx.projectExpenseId }
            : {}),
          description: resolvedDescription,
          operatorIds: txForm.operatorIds,
          operatorNames: txForm.operatorNames,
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
          bankAccountId,
          bankAccountName,
          description: resolvedDescription,
          operatorIds: txForm.operatorIds,
          operatorNames: txForm.operatorNames,
        });
      }
      setTxModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save transaction.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTx = async (tx: VendorTransaction) => {
    setActionError(null);
    try {
      await deleteVendorTransaction(tx.id);
      if (tx.txType === 'Payment' && tx.amount > 0 && tx.bankAccountId) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          [{ bankAccountId: tx.bankAccountId, delta: tx.amount }],
          updateBankAccount,
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete vendor entry.');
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
      {actionError && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {actionError}
        </div>
      )}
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
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 w-full xl:w-auto min-w-0">
          <div className="relative w-full sm:w-60 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search vendor, bill no, ref..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={selectedVendorId}
            onChange={(e) => setSelectedVendorId(e.target.value)}
            aria-label="Filter by vendor"
            className="w-full sm:w-auto sm:max-w-[260px] min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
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
          {!readOnly && (
            <>
              <button
                type="button"
                onClick={openNewVendor}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Vendor</span>
              </button>
              <button
                type="button"
                onClick={() => openNewTx('Purchase')}
                disabled={vendors.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 disabled:opacity-40 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Purchase Entry</span>
              </button>
              <button
                type="button"
                onClick={() => openNewTx('Payment')}
                disabled={vendors.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 disabled:opacity-40 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Record Payment</span>
              </button>
            </>
          )}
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
                    {readOnly
                      ? 'No vendors added yet.'
                      : 'No vendors added yet. Click “Add Vendor” to create a supplier account.'}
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
                      <div className="mt-1">
                        <OperatorBadges
                          names={s.vendor.operatorNames}
                          canEdit={!readOnly}
                          onClick={() =>
                            setAssignTarget({
                              collection: 'vendors',
                              id: s.vendor.id,
                              label: s.vendor.vendorName,
                              operatorIds: s.vendor.operatorIds,
                              operatorNames: s.vendor.operatorNames,
                            })
                          }
                        />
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
                      <div>{formatCurrency(s.remainingBalance, currency)}</div>
                      {(() => {
                        const vStat = vendorSettlement.byVendorId.get(s.vendor.id)?.status;
                        if (!vStat || vStat === 'No Dues') return null;
                        return (
                          <span
                            className={`inline-block mt-0.5 text-[10px] font-sans font-semibold px-1.5 py-0.5 rounded border ${
                              vStat === 'Paid'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : vStat === 'Part Paid'
                                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}
                          >
                            {vStat}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {!readOnly && (
                          <>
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
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleExportVendorPdf(s.vendor.id)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                          title="Export vendor PDF statement"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                        </button>
                        {!readOnly && (
                          <>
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
                          </>
                        )}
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
                <th className="py-2.5 px-3 whitespace-nowrap">Date &amp; Type</th>
                <th className="py-2.5 px-3">Vendor / Bill &amp; WO</th>
                <th className="py-2.5 px-3">Description &amp; Mode</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Amount</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Payment (−)</th>
                {!readOnly && <th className="py-2.5 px-3 text-right whitespace-nowrap">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 5 : 6} className="py-10 px-4 text-center text-sm text-slate-500">
                    No purchase or payment entries recorded for this selection.
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2.5 px-3 whitespace-nowrap align-top">
                      <div className="font-mono text-slate-700 tabular-nums">{tx.txDate}</div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span
                          className={`font-semibold ${
                            tx.txType === 'Purchase' ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {tx.txType}
                        </span>
                        {tx.txType === 'Purchase' && (() => {
                          const pInfo = vendorSettlement.byPurchaseTxId.get(tx.id);
                          if (!pInfo) return null;
                          return (
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                                pInfo.status === 'Paid'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : pInfo.status === 'Part Paid'
                                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {pInfo.status}
                            </span>
                          );
                        })()}
                      </div>
                      {tx.txType === 'Purchase' && (() => {
                        const pInfo = vendorSettlement.byPurchaseTxId.get(tx.id);
                        if (!pInfo || pInfo.status !== 'Part Paid') return null;
                        return (
                          <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                            Paid {formatCurrency(pInfo.paidAmount, currency)} · Due{' '}
                            {formatCurrency(pInfo.dueAmount, currency)}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-2.5 px-3 align-top min-w-[160px]">
                      <div className="font-medium text-slate-900 text-sm leading-snug">
                        {tx.vendorName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                        {tx.referenceNo}
                        {tx.workOrderNo ? (
                          <span className="text-blue-700"> · {tx.workOrderNo}</span>
                        ) : null}
                      </div>
                      <div className="mt-1">
                        <OperatorBadges
                          names={tx.operatorNames}
                          canEdit={!readOnly}
                          onClick={() =>
                            setAssignTarget({
                              collection: 'vendor-transactions',
                              id: tx.id,
                              label: tx.referenceNo || tx.vendorName,
                              operatorIds: tx.operatorIds,
                              operatorNames: tx.operatorNames,
                            })
                          }
                        />
                      </div>
                    </td>
                    <td className="py-2.5 px-3 align-top max-w-[220px]">
                      <div className="text-slate-700 line-clamp-2">{tx.description || '—'}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {tx.paymentMode}
                        {tx.bankAccountName ? (
                          <span className="text-blue-700"> · {tx.bankAccountName}</span>
                        ) : tx.projectExpenseId ? (
                          <span className="text-emerald-700 font-medium">
                            {tx.txType === 'Payment'
                              ? ' · Via Project Expense (No duplicate bank debit)'
                              : ' · Via Project Expense'}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 font-semibold whitespace-nowrap align-top">
                      {tx.txType === 'Purchase' ? formatCurrency(tx.amount, currency) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-semibold whitespace-nowrap align-top">
                      {tx.txType === 'Payment' ? formatCurrency(tx.amount, currency) : '—'}
                    </td>
                    {!readOnly && (
                      <td className="py-2.5 px-3 text-right whitespace-nowrap align-top">
                        <div className="inline-flex items-center gap-0.5">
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
                            onClick={() => handleDeleteTx(tx)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                            title="Delete entry"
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
            {filteredTransactions.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                  <td colSpan={3} className="py-2.5 px-3">
                    Totals ({filteredTransactions.length} Entries)
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatCurrency(txTotals.totalPurchased, currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                    {formatCurrency(txTotals.totalPaid, currency)}
                  </td>
                  {!readOnly && <td className="py-2.5 px-3" />}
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

          <OperatorMultiSelect
            operators={operators}
            selectedIds={vendorForm.operatorIds}
            onChange={(operatorIds, operatorNames) =>
              setVendorForm((prev) => ({ ...prev, operatorIds, operatorNames }))
            }
            loading={operatorsLoading}
            disabled={saving}
          />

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
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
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
            ? 'Enter Total Bill Value to auto-calculate Base Value, GST 18%, and Round Off.'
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
                onChange={(e) => {
                  const nextVendorId = e.target.value;
                  if (txForm.txType === 'Payment') {
                    const nextDue = getEffectiveDueForVendor(nextVendorId, editingTx);
                    if (nextDue > 0 && paymentOption === 'FULL') {
                      setTxForm({ ...txForm, vendorId: nextVendorId, amount: String(nextDue) });
                    } else if (nextDue <= 0) {
                      setPaymentOption('PART');
                      setTxForm({ ...txForm, vendorId: nextVendorId, amount: '' });
                    } else {
                      setTxForm({ ...txForm, vendorId: nextVendorId });
                    }
                  } else {
                    setTxForm({ ...txForm, vendorId: nextVendorId });
                  }
                }}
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
                onChange={(e) => {
                  const nextType = e.target.value as VendorTxType;
                  if (nextType === 'Payment') {
                    const due = getEffectiveDueForVendor(txForm.vendorId, editingTx);
                    setPaymentOption(due > 0 ? 'FULL' : 'PART');
                    setTxForm({
                      ...txForm,
                      txType: nextType,
                      paymentMode: 'Bank Transfer',
                      bankAccountId: txForm.bankAccountId || (activeBankAccounts[0]?.id ?? ''),
                      amount: due > 0 ? String(due) : '',
                    });
                  } else {
                    setTxForm({
                      ...txForm,
                      txType: nextType,
                      paymentMode: 'Credit',
                      bankAccountId: '',
                      amount: '',
                    });
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Purchase">Purchase Entry (Increases Balance)</option>
                <option value="Payment">Payment Done (Reduces Balance)</option>
              </select>
            </div>
          </div>

          {txForm.txType === 'Payment' && (
            <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-md p-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700">Payment Option</span>
                <div className="inline-flex items-center p-0.5 bg-slate-200/80 rounded-md self-start sm:self-auto">
                  <button
                    type="button"
                    disabled={effectiveVendorDue <= 0}
                    onClick={() => {
                      setPaymentOption('FULL');
                      setTxForm({ ...txForm, amount: String(effectiveVendorDue) });
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
                      paymentOption === 'FULL' && effectiveVendorDue > 0
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Full Payment
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentOption('PART');
                      if (effectiveVendorDue > 0 && enteredPaymentAmount === effectiveVendorDue) {
                        setTxForm({ ...txForm, amount: String(round2(effectiveVendorDue * 0.5)) });
                      }
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded cursor-pointer transition-colors ${
                      paymentOption === 'PART' || effectiveVendorDue <= 0
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Part Payment
                  </button>
                </div>
              </div>

              {(paymentOption === 'PART' || effectiveVendorDue <= 0) && effectiveVendorDue > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] text-slate-500">Quick fill:</span>
                  {[0.25, 0.5, 0.75].map((pct) => {
                    const presetAmt = round2(effectiveVendorDue * pct);
                    const isSelected = Math.abs(enteredPaymentAmount - presetAmt) <= 0.01;
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setTxForm({ ...txForm, amount: String(presetAmt) })}
                        className={`px-2.5 py-1 text-[11px] font-mono font-medium rounded border cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-blue-700 border-blue-700 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {Math.round(pct * 100)}% ({formatCurrency(presetAmt, currency)})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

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
                {txForm.txType === 'Purchase'
                  ? 'Total Bill Value *'
                  : isLockedFullPayment
                    ? 'Full Amount *'
                    : 'Part Amount *'}
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                readOnly={isLockedFullPayment}
                value={txForm.amount}
                onChange={(e) => setTxForm({ ...txForm, amount: e.target.value })}
                className={`w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md ${
                  isLockedFullPayment ? 'bg-slate-100 text-slate-700 cursor-not-allowed' : ''
                }`}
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
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
              <div>
                <div className="text-[11px] text-slate-500">Base Value (Excl. GST)</div>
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
                <div className="text-[11px] text-slate-500">Round Off</div>
                <div className="text-sm font-mono tabular-nums font-medium text-slate-600 mt-0.5">
                  {purchasePreview.roundOffDelta === 0
                    ? formatCurrency(0, currency)
                    : `${purchasePreview.roundOffDelta > 0 ? '+' : '−'}${formatCurrency(Math.abs(purchasePreview.roundOffDelta), currency)}`}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Total Bill (Rounded)</div>
                <div className="text-sm font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                  {formatCurrency(purchasePreview.totalAmount, currency)}
                </div>
              </div>
            </div>
          )}

          {txForm.txType === 'Payment' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
              <div>
                <div className="text-[11px] text-slate-500">Remaining Due</div>
                <div className="text-sm font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                  {formatCurrency(effectiveVendorDue, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">This Payment</div>
                <div className="text-sm font-mono tabular-nums font-medium text-emerald-700 mt-0.5">
                  {formatCurrency(enteredPaymentAmount, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">
                  {balanceAfterPayment < 0 ? 'Advance / Overpaid' : 'Balance After Payment'}
                </div>
                <div
                  className={`text-sm font-mono tabular-nums font-bold mt-0.5 ${
                    balanceAfterPayment < 0
                      ? 'text-amber-700'
                      : balanceAfterPayment > 0
                        ? 'text-red-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {formatCurrency(Math.abs(balanceAfterPayment), currency)}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className={txForm.txType === 'Payment' ? 'sm:col-span-2' : ''}>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Client Name{txForm.txType === 'Payment' ? ' *' : ''}
              </label>
              <select
                required={txForm.txType === 'Payment'}
                value={txForm.workOrderNo}
                onChange={(e) => setTxForm({ ...txForm, workOrderNo: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">
                  {txForm.txType === 'Payment' ? 'Select Client Name' : 'General / Unallocated'}
                </option>
                {workOrders.map((w) => (
                  <option key={w.id} value={w.workOrderNo}>
                    {w.clientName || w.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {txForm.txType === 'Payment' ? 'Payment Mode *' : 'Terms / Mode *'}
              </label>
              {txForm.txType === 'Payment' ? (
                <select
                  required
                  value={txForm.paymentMode}
                  onChange={(e) => setTxForm({ ...txForm, paymentMode: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {BLUEPRINT_LIMITS.LabourPayment.paymentModes.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                  {txForm.paymentMode &&
                    !(BLUEPRINT_LIMITS.LabourPayment.paymentModes as readonly string[]).includes(
                      txForm.paymentMode,
                    ) && (
                      <option value={txForm.paymentMode}>{txForm.paymentMode}</option>
                    )}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.VendorTransaction.paymentMode.maxLength}
                  value={txForm.paymentMode}
                  onChange={(e) => setTxForm({ ...txForm, paymentMode: e.target.value })}
                  placeholder="Credit, Bank Transfer, IMPS, UPI, Cheque"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              )}
            </div>
            {txForm.txType === 'Payment' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Bank Account
                </label>
                {editingTx?.projectExpenseId ? (
                  <div className="px-3 py-2 text-xs border border-emerald-200 rounded-md bg-emerald-50 text-emerald-800">
                    Managed via Project Expense (Bank Account already debited once in Project Expenses).
                  </div>
                ) : (
                  <select
                    value={txForm.bankAccountId}
                    onChange={(e) => setTxForm({ ...txForm, bankAccountId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">None (No Bank Deduction)</option>
                    {activeBankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {buildBankAccountLabel(b)} — {formatCurrency(b.openingBalance, currency)}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description / Items</label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.VendorTransaction.description.maxLength}
              value={txForm.description}
              onChange={(e) => setTxForm({ ...txForm, description: e.target.value })}
              placeholder={
                txForm.txType === 'Payment'
                  ? paymentOption === 'PART'
                    ? 'e.g., Part payment against bill (auto-filled if left blank)'
                    : 'e.g., Full settlement (auto-filled if left blank)'
                  : ''
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <OperatorMultiSelect
            operators={operators}
            selectedIds={txForm.operatorIds}
            onChange={(operatorIds, operatorNames) =>
              setTxForm((prev) => ({ ...prev, operatorIds, operatorNames }))
            }
            loading={operatorsLoading}
            disabled={saving}
          />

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
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Entry'}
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
