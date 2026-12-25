import React, { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import {
  createLabourPayment,
  deleteLabourPayment,
  updateBankAccount,
  updateLabourPayment,
} from '../lib/firestoreService';
import { applyBankBalanceAdjustments, buildBankAccountLabel, type BankBalanceDelta } from '../lib/bankBalance';
import { exportLabourPaymentsExcel } from '../lib/excelExport';
import { formatCurrency, todayIsoDate } from '../lib/format';
import { exportLabourPaymentsPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS, round2 } from '../lib/validation';
import type { WorkspaceMember } from '../types/domain';
import type {
  BalancePaymentEntry,
  BankAccount,
  CurrencyCode,
  LabourPayment,
  PaymentMode,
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

interface LabourPaymentsViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  labourPayments: LabourPayment[];
  bankAccounts: BankAccount[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

interface BalancePaymentDraft {
  amount: string;
  paymentDate: string;
  voucherNo: string;
  paymentMode: PaymentMode;
  bankAccountId: string;
}

export function LabourPaymentsView({
  uid,
  workspace,
  workOrders,
  labourPayments,
  bankAccounts,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: LabourPaymentsViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [woFilter, setWoFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LabourPayment | null>(null);
  const [form, setForm] = useState({
    workOrderId: '',
    workerName: '',
    trade: 'Mason',
    paymentDate: todayIsoDate(),
    totalAmount: '',
    initialPaid: '',
    balancePayments: [] as BalancePaymentDraft[],
    paymentMode: 'Bank Transfer' as PaymentMode,
    bankAccountId: '',
    voucherNo: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Dedicated + Pay modal (Full vs Part Payment)
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<LabourPayment | null>(null);
  const [paymentOption, setPaymentOption] = useState<'FULL' | 'PART'>('FULL');
  const [payForm, setPayForm] = useState({
    paymentDate: todayIsoDate(),
    amount: '',
    voucherNo: '',
    paymentMode: 'Bank Transfer' as PaymentMode,
    bankAccountId: '',
  });
  const [paySaving, setPaySaving] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts],
  );

  const collectLabourBankDeltas = (
    initialPaid: number,
    topBankId: string | undefined,
    balancePayments: { amount: number; bankAccountId?: string }[],
    sign: 1 | -1,
  ): BankBalanceDelta[] => {
    const deltas: BankBalanceDelta[] = [];
    if (initialPaid > 0 && topBankId) {
      deltas.push({ bankAccountId: topBankId, delta: sign * initialPaid });
    }
    for (const bp of balancePayments) {
      if (bp.amount > 0 && bp.bankAccountId) {
        deltas.push({ bankAccountId: bp.bankAccountId, delta: sign * bp.amount });
      }
    }
    return deltas;
  };

  const { totalBalancePaid, totalPaid, remainingBalance } = useMemo(() => {
    const tot = Number(form.totalAmount || 0);
    const init = Number(form.initialPaid || 0);
    const balSum = form.balancePayments.reduce((s, bp) => s + Number(bp.amount || 0), 0);
    const balRounded = Math.round(balSum * 100) / 100;
    const paid = Math.round((init + balRounded) * 100) / 100;
    const rem = Math.max(0, Math.round((tot - paid) * 100) / 100);
    return { totalBalancePaid: balRounded, totalPaid: paid, remainingBalance: rem };
  }, [form.totalAmount, form.initialPaid, form.balancePayments]);

  const workOrderById = useMemo(() => {
    const map = new Map<string, WorkOrder>();
    for (const w of workOrders) {
      map.set(w.id, w);
    }
    return map;
  }, [workOrders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return labourPayments
      .filter((p) => {
        if (woFilter !== 'ALL' && p.workOrderNo !== woFilter) return false;
        if (fromDate && p.paymentDate < fromDate) return false;
        if (toDate && p.paymentDate > toDate) return false;
        if (!q) return true;
        const clientName = workOrderById.get(p.workOrderId)?.clientName ?? '';
        return (
          p.workerName.toLowerCase().includes(q) ||
          p.trade.toLowerCase().includes(q) ||
          p.workOrderNo.toLowerCase().includes(q) ||
          clientName.toLowerCase().includes(q) ||
          p.voucherNo.toLowerCase().includes(q) ||
          p.balanceVoucherNo.toLowerCase().includes(q) ||
          p.balancePayments.some(
            (bp) => bp.voucherNo.toLowerCase().includes(q) || bp.paymentDate.includes(q),
          ) ||
          (p.operatorNames ?? []).some((n) => n.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
  }, [labourPayments, workOrderById, search, woFilter, fromDate, toDate]);

  const totals = useMemo(() => {
    return {
      totalAmount: filtered.reduce((s, p) => s + p.totalAmount, 0),
      netPaid: filtered.reduce((s, p) => s + p.netPaid, 0),
      balanceAmount: filtered.reduce((s, p) => s + p.balanceAmount, 0),
    };
  }, [filtered]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      workOrderId: workOrders[0]?.id ?? '',
      workerName: '',
      trade: 'Mason',
      paymentDate: todayIsoDate(),
      totalAmount: '',
      initialPaid: '0',
      balancePayments: [],
      paymentMode: 'Bank Transfer',
      bankAccountId: activeBankAccounts[0]?.id ?? '',
      voucherNo: `LAB-${String(labourPayments.length + 101)}`,
      operatorIds: [],
      operatorNames: [],
    });
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (p: LabourPayment) => {
    setEditing(p);
    setForm({
      workOrderId: p.workOrderId,
      workerName: p.workerName,
      trade: p.trade,
      paymentDate: p.paymentDate,
      totalAmount: String(p.totalAmount),
      initialPaid: String(p.initialPaid),
      balancePayments: p.balancePayments.map((bp) => ({
        amount: String(bp.amount),
        paymentDate: bp.paymentDate,
        voucherNo: bp.voucherNo,
        paymentMode: bp.paymentMode || p.paymentMode || 'Bank Transfer',
        bankAccountId: bp.bankAccountId || '',
      })),
      paymentMode: p.paymentMode,
      bankAccountId: p.bankAccountId || '',
      voucherNo: p.voucherNo,
      operatorIds: Array.isArray(p.operatorIds) ? p.operatorIds : [],
      operatorNames: Array.isArray(p.operatorNames) ? p.operatorNames : [],
    });
    setError(null);
    setModalOpen(true);
  };

  const payDue = payTarget ? round2(Math.max(0, payTarget.balanceAmount)) : 0;
  const enteredPayAmount = round2(Math.max(0, Number(payForm.amount || 0)));
  const balanceAfterPay = round2(payDue - enteredPayAmount);
  const isLockedFullPay = paymentOption === 'FULL' && payDue > 0;
  const reachedMaxInstallments = Boolean(
    payTarget &&
      payTarget.balancePayments.length >= BLUEPRINT_LIMITS.LabourPayment.maxBalancePayments,
  );

  const openPayModal = (p: LabourPayment) => {
    const due = round2(Math.max(0, p.balanceAmount));
    const nextIdx = p.balancePayments.length + 1;
    const baseVoucher = p.voucherNo.trim() || `LAB-${p.id.slice(-4)}`;
    setPayTarget(p);
    setPaymentOption(due > 0 ? 'FULL' : 'PART');
    setPayForm({
      paymentDate: todayIsoDate(),
      amount: due > 0 ? String(due) : '',
      voucherNo: `${baseVoucher}-P${nextIdx}`,
      paymentMode: p.paymentMode || 'Bank Transfer',
      bankAccountId: p.bankAccountId || activeBankAccounts[0]?.id || '',
    });
    setPayError(null);
    setPayModalOpen(true);
  };

  const handleSavePartPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setPayError(null);

    if (payTarget.balancePayments.length >= BLUEPRINT_LIMITS.LabourPayment.maxBalancePayments) {
      setPayError(
        `Maximum of ${BLUEPRINT_LIMITS.LabourPayment.maxBalancePayments} part payments allowed for a single labour entry.`,
      );
      return;
    }

    const rawAmt = round2(Number(payForm.amount || 0));
    if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
      setPayError('Payment amount must be greater than zero.');
      return;
    }
    if (rawAmt > payDue + 0.009) {
      setPayError('Payment amount cannot exceed the remaining balance due.');
      return;
    }
    if (!payForm.paymentDate) {
      setPayError('Payment Date is required.');
      return;
    }

    const selectedBank = payForm.bankAccountId
      ? bankAccounts.find((b) => b.id === payForm.bankAccountId)
      : undefined;
    const paidAmt = Math.min(payDue, rawAmt);
    const nextEntry: BalancePaymentEntry = {
      amount: paidAmt,
      paymentDate: payForm.paymentDate,
      voucherNo: payForm.voucherNo.trim(),
      paymentMode: payForm.paymentMode,
      bankAccountId: selectedBank ? selectedBank.id : '',
      bankAccountName: selectedBank ? buildBankAccountLabel(selectedBank) : '',
    };

    const nextPayments: BalancePaymentEntry[] = [
      ...payTarget.balancePayments,
      nextEntry,
    ];
    const balancePaidSum = round2(nextPayments.reduce((s, bp) => s + bp.amount, 0));
    const balancePaymentDate = nextPayments[nextPayments.length - 1].paymentDate;
    const balanceVoucherNo = nextPayments
      .map((bp) => bp.voucherNo)
      .filter(Boolean)
      .join(', ')
      .slice(0, BLUEPRINT_LIMITS.LabourPayment.balanceVoucherNo.maxLength);
    const nextNetPaid = round2(payTarget.initialPaid + balancePaidSum);
    const nextBalanceAmount = Math.max(0, round2(payTarget.totalAmount - nextNetPaid));

    setPaySaving(true);
    try {
      await applyBankBalanceAdjustments(
        bankAccounts,
        nextEntry.bankAccountId
          ? [{ bankAccountId: nextEntry.bankAccountId, delta: -paidAmt }]
          : [],
        updateBankAccount,
      );
      await updateLabourPayment(payTarget.id, {
        workerName: payTarget.workerName,
        trade: payTarget.trade,
        paymentDate: payTarget.paymentDate,
        daysWorked: payTarget.daysWorked,
        dailyRate: payTarget.dailyRate,
        deductions: payTarget.deductions,
        totalAmount: payTarget.totalAmount,
        initialPaid: payTarget.initialPaid,
        balancePaidAmount: balancePaidSum,
        balancePaymentDate,
        balanceVoucherNo,
        balancePayments: nextPayments,
        netPaid: nextNetPaid,
        balanceAmount: nextBalanceAmount,
        paymentMode: payTarget.paymentMode,
        bankAccountId: payTarget.bankAccountId ?? '',
        bankAccountName: payTarget.bankAccountName ?? '',
        voucherNo: payTarget.voucherNo,
      });
      setPayModalOpen(false);
      setPayTarget(null);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setPaySaving(false);
    }
  };

  const updateBalancePaymentRow = (
    index: number,
    patch: Partial<BalancePaymentDraft>,
  ) => {
    setForm((prev) => ({
      ...prev,
      balancePayments: prev.balancePayments.map((row, idx) =>
        idx === index ? { ...row, ...patch } : row,
      ),
    }));
  };

  const removeBalancePaymentRow = (index: number) => {
    setForm((prev) => ({
      ...prev,
      balancePayments: prev.balancePayments.filter((_, idx) => idx !== index),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const wo = workOrders.find((w) => w.id === form.workOrderId);
    if (!wo && !editing) {
      setError('Please select a Client / Work Order first.');
      return;
    }
    if (!form.workerName.trim() || !form.paymentDate) {
      setError('Worker Name and Payment Date are required.');
      return;
    }

    const totalAmount = Number(form.totalAmount || 0);
    const initialPaid = Math.max(0, Number(form.initialPaid || 0));
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      setError('Total Amount must be greater than zero.');
      return;
    }

    const parsedBalancePayments: BalancePaymentEntry[] = [];
    for (let i = 0; i < form.balancePayments.length; i += 1) {
      const row = form.balancePayments[i];
      const amt = Number(row.amount || 0);
      if (!Number.isFinite(amt) || amt <= 0) {
        setError(`Part Payment #${i + 1}: Amount must be greater than zero.`);
        return;
      }
      if (!row.paymentDate) {
        setError(`Part Payment #${i + 1}: Payment Date is required.`);
        return;
      }
      const rowBank = row.bankAccountId
        ? bankAccounts.find((b) => b.id === row.bankAccountId)
        : undefined;
      parsedBalancePayments.push({
        amount: Math.round(amt * 100) / 100,
        paymentDate: row.paymentDate,
        voucherNo: row.voucherNo.trim(),
        paymentMode: row.paymentMode,
        bankAccountId: rowBank ? rowBank.id : '',
        bankAccountName: rowBank ? buildBankAccountLabel(rowBank) : '',
      });
    }

    const balancePaidSum = Math.round(
      parsedBalancePayments.reduce((s, bp) => s + bp.amount, 0) * 100,
    ) / 100;
    if (initialPaid + balancePaidSum > totalAmount + 0.001) {
      setError('Total Amount Paid cannot exceed Total Amount.');
      return;
    }

    const balancePaymentDate =
      parsedBalancePayments.length > 0
        ? parsedBalancePayments[parsedBalancePayments.length - 1].paymentDate
        : '';
    const balanceVoucherNo = parsedBalancePayments
      .map((bp) => bp.voucherNo)
      .filter(Boolean)
      .join(', ')
      .slice(0, BLUEPRINT_LIMITS.LabourPayment.balanceVoucherNo.maxLength);

    const topBank = form.bankAccountId
      ? bankAccounts.find((b) => b.id === form.bankAccountId)
      : undefined;
    const topBankId = topBank ? topBank.id : '';
    const topBankName = topBank ? buildBankAccountLabel(topBank) : '';

    const oldDeltas = editing
      ? collectLabourBankDeltas(editing.initialPaid, editing.bankAccountId, editing.balancePayments, 1)
      : [];
    const newDeltas = collectLabourBankDeltas(initialPaid, topBankId, parsedBalancePayments, -1);

    setSaving(true);
    try {
      await applyBankBalanceAdjustments(
        bankAccounts,
        [...oldDeltas, ...newDeltas],
        updateBankAccount,
      );
      if (editing) {
        await updateLabourPayment(editing.id, {
          workerName: form.workerName,
          trade: form.trade,
          paymentDate: form.paymentDate,
          daysWorked: 0,
          dailyRate: 0,
          deductions: 0,
          totalAmount,
          initialPaid,
          balancePaidAmount: balancePaidSum,
          balancePaymentDate,
          balanceVoucherNo,
          balancePayments: parsedBalancePayments,
          netPaid: totalPaid,
          balanceAmount: remainingBalance,
          paymentMode: form.paymentMode,
          bankAccountId: topBankId,
          bankAccountName: topBankName,
          voucherNo: form.voucherNo,
          operatorIds: form.operatorIds,
          operatorNames: form.operatorNames,
        });
      } else if (wo) {
        await createLabourPayment(uid, {
          workOrderId: wo.id,
          workOrderNo: wo.workOrderNo,
          workerName: form.workerName,
          trade: form.trade,
          paymentDate: form.paymentDate,
          daysWorked: 0,
          dailyRate: 0,
          deductions: 0,
          totalAmount,
          initialPaid,
          balancePaidAmount: balancePaidSum,
          balancePaymentDate,
          balanceVoucherNo,
          balancePayments: parsedBalancePayments,
          netPaid: totalPaid,
          balanceAmount: remainingBalance,
          paymentMode: form.paymentMode,
          bankAccountId: topBankId,
          bankAccountName: topBankName,
          voucherNo: form.voucherNo,
          operatorIds: form.operatorIds,
          operatorNames: form.operatorNames,
        });
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save labour payment.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLabour = async (p: LabourPayment) => {
    setActionError(null);
    const refunds = collectLabourBankDeltas(p.initialPaid, p.bankAccountId, p.balancePayments, 1);
    try {
      await deleteLabourPayment(p.id);
      if (refunds.length > 0) {
        await applyBankBalanceAdjustments(bankAccounts, refunds, updateBankAccount);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete labour payment.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Labour Amount</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(totals.totalAmount, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Amount Paid</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatCurrency(totals.netPaid, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Remaining Balance Amount</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              totals.balanceAmount > 0 ? 'text-red-700' : 'text-blue-700'
            }`}
          >
            {formatCurrency(totals.balanceAmount, currency)}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 w-full xl:w-auto min-w-0">
          <div className="relative w-full sm:w-56 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search worker, trade, voucher..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>
          <select
            value={woFilter}
            onChange={(e) => setWoFilter(e.target.value)}
            aria-label="Filter by Work Order"
            className="w-full sm:w-auto sm:max-w-[240px] min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Work Orders</option>
            {workOrders.map((w) => (
              <option key={w.id} value={w.workOrderNo}>
                {w.workOrderNo}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 sm:flex items-center gap-2 text-xs text-slate-600 w-full sm:w-auto min-w-0">
            <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-1.5 min-w-0">
              <span className="shrink-0">From</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full min-w-0 px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </label>
            <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-1.5 min-w-0">
              <span className="shrink-0">To</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full min-w-0 px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => exportLabourPaymentsExcel(workspace, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => exportLabourPaymentsPdf(workspace, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={openCreate}
              disabled={workOrders.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 disabled:opacity-40 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record Labour Payment</span>
            </button>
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
                <th className="py-3 px-4 whitespace-nowrap">Work Order</th>
                <th className="py-3 px-4">Worker & Trade</th>
                <th className="py-3 px-4 whitespace-nowrap">Part Payments (Date / Voucher)</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Amount</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Paid</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Balance Amount</th>
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 6 : 7} className="py-12 px-4 text-center text-slate-500">
                    No labour payment entries match this filter.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70 transition-colors align-top">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-blue-700 whitespace-nowrap">
                      {p.workOrderNo}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{p.workerName}</div>
                      <div className="text-xs text-slate-500">
                        {p.trade} · {p.paymentMode}
                        {p.bankAccountName ? (
                          <span className="text-blue-700"> · {p.bankAccountName}</span>
                        ) : null}
                      </div>
                      <div className="mt-1">
                        <OperatorBadges
                          names={p.operatorNames}
                          canEdit={!readOnly}
                          onClick={() =>
                            setAssignTarget({
                              collection: 'labour-payments',
                              id: p.id,
                              label: p.workerName || p.workOrderNo,
                              operatorIds: p.operatorIds,
                              operatorNames: p.operatorNames,
                            })
                          }
                        />
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {p.balancePayments.length > 0 || p.initialPaid > 0 ? (
                        <div className="space-y-1.5">
                          {p.initialPaid > 0 && (
                            <div className="text-xs font-mono text-slate-600 tabular-nums">
                              Prior paid: {formatCurrency(p.initialPaid, currency)}
                            </div>
                          )}
                          {p.balancePayments.map((bp, idx) => (
                            <div key={`${p.id}-bp-${idx}`}>
                              <div className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                                {formatCurrency(bp.amount, currency)}
                              </div>
                              <div className="font-mono text-xs text-slate-500 tabular-nums">
                                {bp.paymentDate || '—'}
                                {bp.voucherNo ? ` · ${bp.voucherNo}` : ''}
                                {bp.bankAccountName ? (
                                  <span className="font-sans text-blue-700"> · {bp.bankAccountName}</span>
                                ) : null}
                              </div>
                            </div>
                          ))}
                          {p.balancePayments.length > 1 && (
                            <div className="pt-1 border-t border-slate-200 font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                              Bal. Paid: {formatCurrency(p.balancePaidAmount, currency)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {formatCurrency(p.totalAmount, currency)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                      {formatCurrency(p.netPaid, currency)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                        p.balanceAmount > 0 ? 'text-red-700' : 'text-slate-600'
                      }`}
                    >
                      {formatCurrency(p.balanceAmount, currency)}
                    </td>
                    {!readOnly && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {p.balanceAmount > 0 && (
                            <button
                              type="button"
                              onClick={() => openPayModal(p)}
                              className="px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                            >
                              + Pay
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                            title="Edit labour payment"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteLabour(p)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                            title="Delete payment"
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
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Labour Payment' : 'Record Labour Payment'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Client Name *</label>
              <select
                required
                disabled={Boolean(editing)}
                value={form.workOrderId}
                onChange={(e) => setForm({ ...form, workOrderId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
              >
                {workOrders.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.clientName || w.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Payment Date *</label>
              <input
                type="date"
                required
                value={form.paymentDate}
                onChange={(e) => setForm({ ...form, paymentDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Worker *</label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.LabourPayment.workerName.maxLength}
                value={form.workerName}
                onChange={(e) => setForm({ ...form, workerName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Trade / Role *</label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.LabourPayment.trade.maxLength}
                value={form.trade}
                onChange={(e) => setForm({ ...form, trade: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Total Amount *
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={form.totalAmount}
                onChange={(e) => setForm({ ...form, totalAmount: e.target.value })}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Balance Amount
              </label>
              <input
                type="text"
                readOnly
                value={formatCurrency(remainingBalance, currency)}
                className={`w-full px-3 py-2 text-sm font-mono font-semibold bg-slate-50 border border-slate-300 rounded-md ${
                  remainingBalance > 0 ? 'text-red-700' : 'text-slate-900'
                }`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Payment Mode *</label>
              <select
                value={form.paymentMode}
                onChange={(e) => setForm({ ...form, paymentMode: e.target.value as PaymentMode })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.LabourPayment.paymentModes.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bank Account</label>
              <select
                value={form.bankAccountId}
                onChange={(e) => setForm({ ...form, bankAccountId: e.target.value })}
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
            <label className="block text-xs font-medium text-slate-700 mb-1">Voucher No</label>
            <input
              type="text"
              maxLength={BLUEPRINT_LIMITS.LabourPayment.voucherNo.maxLength}
              value={form.voucherNo}
              onChange={(e) => setForm({ ...form, voucherNo: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  Part Payment History
                </div>
                <div className="text-[11px] font-mono text-slate-600 tabular-nums mt-0.5">
                  Part Paid:{' '}
                  <span className="font-semibold text-emerald-700">
                    {formatCurrency(totalBalancePaid, currency)}
                  </span>
                  {' · '}
                  Total Paid:{' '}
                  <span className="font-semibold text-slate-900">
                    {formatCurrency(totalPaid, currency)}
                  </span>
                </div>
              </div>
              {editing && remainingBalance > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const target = editing;
                    setModalOpen(false);
                    openPayModal(target);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-black hover:bg-red-600 text-white text-xs font-medium rounded-md transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Pay</span>
                </button>
              )}
            </div>

            {form.balancePayments.length === 0 ? (
              <p className="text-xs text-slate-500">
                No part payments recorded yet. Save this entry and use the <strong>+ Pay</strong>{' '}
                option on the row to record full or part payments with 25% / 50% / 75% quick-fill presets.
              </p>
            ) : (
              <div className="space-y-2.5">
                {form.balancePayments.map((bp, idx) => (
                  <div
                    key={`bp-row-${idx}`}
                    className="bg-white border border-slate-200 rounded-md p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-600">
                        Part Payment #{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeBalancePaymentRow(idx)}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-red-700 cursor-pointer"
                        title="Remove installment"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Amount *
                        </label>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          required
                          value={bp.amount}
                          onChange={(e) =>
                            updateBalancePaymentRow(idx, { amount: e.target.value })
                          }
                          placeholder="0.00"
                          className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Paid Date *
                        </label>
                        <input
                          type="date"
                          required
                          value={bp.paymentDate}
                          onChange={(e) =>
                            updateBalancePaymentRow(idx, { paymentDate: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Voucher No
                        </label>
                        <input
                          type="text"
                          maxLength={BLUEPRINT_LIMITS.LabourPayment.balanceVoucherNo.maxLength}
                          value={bp.voucherNo}
                          onChange={(e) =>
                            updateBalancePaymentRow(idx, { voucherNo: e.target.value })
                          }
                          placeholder="e.g. LAB-BAL-101"
                          className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Payment Mode
                        </label>
                        <select
                          value={bp.paymentMode}
                          onChange={(e) =>
                            updateBalancePaymentRow(idx, {
                              paymentMode: e.target.value as PaymentMode,
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                        >
                          {BLUEPRINT_LIMITS.LabourPayment.paymentModes.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Bank Account
                        </label>
                        <select
                          value={bp.bankAccountId}
                          onChange={(e) =>
                            updateBalancePaymentRow(idx, { bankAccountId: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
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
                  </div>
                ))}
              </div>
            )}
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
              {saving ? 'Saving...' : 'Save Labour Payment'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Dedicated + Pay Modal (Full / Part Payment) */}
      <Modal
        open={payModalOpen}
        onClose={() => {
          setPayModalOpen(false);
          setPayTarget(null);
        }}
        title={payTarget ? `Record Payment — ${payTarget.workerName}` : 'Record Labour Payment'}
        subtitle={
          payTarget
            ? `${payTarget.workOrderNo} · ${payTarget.trade} · Mode: ${payTarget.paymentMode}`
            : 'Choose full or part payment to reduce remaining labour balance.'
        }
      >
        {payTarget && (
          <form onSubmit={handleSavePartPayment} className="space-y-4">
            {payError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                {payError}
              </div>
            )}

            {reachedMaxInstallments && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-800">
                Maximum of {BLUEPRINT_LIMITS.LabourPayment.maxBalancePayments} part payments reached
                for this entry. Edit an existing part payment instead.
              </div>
            )}

            <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-md p-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700">Payment Option</span>
                <div className="inline-flex items-center p-0.5 bg-slate-200/80 rounded-md self-start sm:self-auto">
                  <button
                    type="button"
                    disabled={payDue <= 0}
                    onClick={() => {
                      setPaymentOption('FULL');
                      setPayForm({ ...payForm, amount: String(payDue) });
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
                      paymentOption === 'FULL' && payDue > 0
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
                      if (payDue > 0 && enteredPayAmount === payDue) {
                        setPayForm({ ...payForm, amount: String(round2(payDue * 0.5)) });
                      }
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded cursor-pointer transition-colors ${
                      paymentOption === 'PART' || payDue <= 0
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Part Payment
                  </button>
                </div>
              </div>

              {(paymentOption === 'PART' || payDue <= 0) && payDue > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] text-slate-500">Quick fill:</span>
                  {[0.25, 0.5, 0.75].map((pct) => {
                    const presetAmt = round2(payDue * pct);
                    const isSelected = Math.abs(enteredPayAmount - presetAmt) <= 0.01;
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setPayForm({ ...payForm, amount: String(presetAmt) })}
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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
                  {isLockedFullPay ? 'Full Amount *' : 'Part Amount *'}
                </label>
                <input
                  type="number"
                  min="0.01"
                  max={payDue > 0 ? payDue : undefined}
                  step="0.01"
                  required
                  readOnly={isLockedFullPay}
                  value={payForm.amount}
                  onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                  placeholder="0.00"
                  className={`w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md ${
                    isLockedFullPay ? 'bg-slate-100 text-slate-700 cursor-not-allowed' : ''
                  }`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Voucher No
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.LabourPayment.balanceVoucherNo.maxLength}
                  value={payForm.voucherNo}
                  onChange={(e) => setPayForm({ ...payForm, voucherNo: e.target.value })}
                  placeholder="e.g. LAB-P1"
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
                  {BLUEPRINT_LIMITS.LabourPayment.paymentModes.map((m) => (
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
              <div>
                <div className="text-[11px] text-slate-500">Remaining Due</div>
                <div className="text-sm font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                  {formatCurrency(payDue, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">This Payment</div>
                <div className="text-sm font-mono tabular-nums font-medium text-emerald-700 mt-0.5">
                  {formatCurrency(enteredPayAmount, currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">
                  {balanceAfterPay < 0 ? 'Exceeds Balance' : 'Balance After Payment'}
                </div>
                <div
                  className={`text-sm font-mono tabular-nums font-bold mt-0.5 ${
                    balanceAfterPay < 0
                      ? 'text-amber-700'
                      : balanceAfterPay > 0
                        ? 'text-red-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {formatCurrency(Math.abs(balanceAfterPay), currency)}
                </div>
              </div>
            </div>

            <div className="text-[11px] text-slate-500">
              Total Labour: <span className="font-mono">{formatCurrency(payTarget.totalAmount, currency)}</span>
              {' · '}
              Paid So Far: <span className="font-mono text-emerald-700">{formatCurrency(payTarget.netPaid, currency)}</span>
              {payTarget.balancePayments.length > 0
                ? ` (${payTarget.balancePayments.length} prior part payment${payTarget.balancePayments.length > 1 ? 's' : ''})`
                : ''}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setPayModalOpen(false);
                  setPayTarget(null);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={paySaving || reachedMaxInstallments || enteredPayAmount <= 0 || balanceAfterPay < -0.009}
                className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
              >
                {paySaving ? 'Saving...' : 'Record Payment'}
              </button>
            </div>
          </form>
        )}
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
