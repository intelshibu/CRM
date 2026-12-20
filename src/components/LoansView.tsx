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
  X,
} from 'lucide-react';
import {
  createLoan,
  deleteLoan,
  recordLoanPayment,
  updateLoan,
} from '../lib/firestoreService';
import { formatCurrency, todayIsoDate } from '../lib/format';
import { exportLoansExcel } from '../lib/excelExport';
import { exportLoansPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type {
  CurrencyCode,
  Loan,
  LoanRepaymentEntry,
  LoanStatus,
  PaymentMode,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';

interface LoansViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  loans: Loan[];
}

interface RepaymentDraft {
  amount: string;
  paidDate: string;
  paymentMode: PaymentMode;
}

type LoanPaymentKind = 'none' | 'part' | 'full';
type InstallmentPaymentKind = 'full' | 'part';

export function getLoanPaymentTypeLabel(loan: Pick<Loan, 'loanAmount' | 'paidAmount' | 'status'>): string {
  if (loan.status === 'Paid' || (loan.loanAmount > 0 && loan.paidAmount >= loan.loanAmount)) {
    return 'Full Payment';
  }
  if (loan.paidAmount > 0 || loan.status === 'Partially Paid') {
    return 'Part Payment';
  }
  return 'Unpaid';
}

export function LoansView({ uid, workspace, loans }: LoansViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingLoan, setEditingLoan] = useState<Loan | null>(null);
  const [loanPaymentKind, setLoanPaymentKind] = useState<LoanPaymentKind>('none');
  const [form, setForm] = useState({
    borrowerName: '',
    loanAmount: '',
    loanDate: todayIsoDate(),
    repayments: [] as RepaymentDraft[],
    paymentDetails: '',
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [paymentLoan, setPaymentLoan] = useState<Loan | null>(null);
  const [installmentKind, setInstallmentKind] = useState<InstallmentPaymentKind>('full');
  const [paymentForm, setPaymentForm] = useState({
    amount: '',
    paidDate: todayIsoDate(),
    paymentMode: 'Bank Transfer' as PaymentMode,
    paymentDetails: '',
  });

  const { formPaidTotal, formRemaining } = useMemo(() => {
    const loanAmt = Number(form.loanAmount || 0);
    const paidSum =
      Math.round(
        form.repayments.reduce((s, r) => s + Number(r.amount || 0), 0) * 100,
      ) / 100;
    const rem = Math.max(0, Math.round((loanAmt - paidSum) * 100) / 100);
    return { formPaidTotal: paidSum, formRemaining: rem };
  }, [form.loanAmount, form.repayments]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return loans
      .filter((l) => {
        if (statusFilter !== 'ALL' && l.status !== statusFilter) return false;
        if (!q) return true;
        const paymentTypeLabel = getLoanPaymentTypeLabel(l).toLowerCase();
        return (
          l.borrowerName.toLowerCase().includes(q) ||
          paymentTypeLabel.includes(q) ||
          l.paymentDetails.toLowerCase().includes(q) ||
          l.repayments.some(
            (r) =>
              r.paymentMode.toLowerCase().includes(q) || r.paidDate.includes(q),
          )
        );
      })
      .sort((a, b) => b.loanDate.localeCompare(a.loanDate));
  }, [loans, search, statusFilter]);

  const totals = useMemo(() => {
    const loanTotal = filtered.reduce((s, l) => s + l.loanAmount, 0);
    const paidTotal = filtered.reduce((s, l) => s + l.paidAmount, 0);
    return {
      loanTotal,
      paidTotal,
      remainingTotal: loanTotal - paidTotal,
    };
  }, [filtered]);

  const openCreateModal = () => {
    setEditingLoan(null);
    setLoanPaymentKind('none');
    setForm({
      borrowerName: '',
      loanAmount: '',
      loanDate: todayIsoDate(),
      repayments: [],
      paymentDetails: '',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (loan: Loan) => {
    setEditingLoan(loan);
    const initialKind: LoanPaymentKind =
      loan.repayments.length === 0
        ? 'none'
        : loan.paidAmount >= loan.loanAmount
          ? 'full'
          : 'part';
    setLoanPaymentKind(initialKind);
    setForm({
      borrowerName: loan.borrowerName,
      loanAmount: String(loan.loanAmount),
      loanDate: loan.loanDate,
      repayments: loan.repayments.map((r) => ({
        amount: String(r.amount),
        paidDate: r.paidDate,
        paymentMode: r.paymentMode,
      })),
      paymentDetails: loan.paymentDetails,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSelectLoanPaymentKind = (kind: LoanPaymentKind) => {
    setLoanPaymentKind(kind);
    if (kind === 'none') {
      setForm((prev) => ({ ...prev, repayments: [] }));
      return;
    }
    if (kind === 'full') {
      const fullAmt = Number(form.loanAmount || 0);
      setForm((prev) => ({
        ...prev,
        repayments: [
          {
            amount: fullAmt > 0 ? String(fullAmt) : '',
            paidDate: prev.repayments[0]?.paidDate || todayIsoDate(),
            paymentMode: prev.repayments[0]?.paymentMode || 'Bank Transfer',
          },
        ],
      }));
      return;
    }
    // Part payment
    setForm((prev) => {
      if (prev.repayments.length === 0) {
        return {
          ...prev,
          repayments: [
            {
              amount: '',
              paidDate: todayIsoDate(),
              paymentMode: 'Bank Transfer',
            },
          ],
        };
      }
      return prev;
    });
  };

  const handleLoanAmountChange = (nextLoanAmount: string) => {
    setForm((prev) => {
      if (loanPaymentKind === 'full') {
        const parsed = Number(nextLoanAmount || 0);
        return {
          ...prev,
          loanAmount: nextLoanAmount,
          repayments: [
            {
              amount: parsed > 0 ? String(parsed) : '',
              paidDate: prev.repayments[0]?.paidDate || todayIsoDate(),
              paymentMode: prev.repayments[0]?.paymentMode || 'Bank Transfer',
            },
          ],
        };
      }
      return { ...prev, loanAmount: nextLoanAmount };
    });
  };

  const addRepaymentRow = () => {
    if (form.repayments.length >= BLUEPRINT_LIMITS.Loan.maxRepayments) return;
    setLoanPaymentKind('part');
    setForm((prev) => ({
      ...prev,
      repayments: [
        ...prev.repayments,
        {
          amount: '',
          paidDate: todayIsoDate(),
          paymentMode: 'Bank Transfer',
        },
      ],
    }));
  };

  const updateRepaymentRow = (index: number, patch: Partial<RepaymentDraft>) => {
    setForm((prev) => ({
      ...prev,
      repayments: prev.repayments.map((row, idx) =>
        idx === index ? { ...row, ...patch } : row,
      ),
    }));
  };

  const removeRepaymentRow = (index: number) => {
    setForm((prev) => {
      const next = prev.repayments.filter((_, idx) => idx !== index);
      if (next.length === 0) {
        setLoanPaymentKind('none');
      }
      return { ...prev, repayments: next };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const loanAmount = Number(form.loanAmount || 0);
    if (!form.borrowerName.trim()) {
      setFormError('Name of Borrower is required.');
      return;
    }
    if (!Number.isFinite(loanAmount) || loanAmount <= 0) {
      setFormError('Loan amount must be greater than zero.');
      return;
    }

    const parsedRepayments: LoanRepaymentEntry[] = [];
    for (let i = 0; i < form.repayments.length; i += 1) {
      const row = form.repayments[i];
      const amt = Number(row.amount || 0);
      if (!Number.isFinite(amt) || amt <= 0) {
        setFormError(`Repayment #${i + 1}: Amount Paid Back must be greater than zero.`);
        return;
      }
      if (!row.paidDate) {
        setFormError(`Repayment #${i + 1}: Date Loan Amount Paid is required.`);
        return;
      }
      parsedRepayments.push({
        amount: Math.round(amt * 100) / 100,
        paidDate: row.paidDate,
        paymentMode: row.paymentMode,
      });
    }

    const paidAmount =
      Math.round(
        parsedRepayments.reduce((s, r) => s + r.amount, 0) * 100,
      ) / 100;
    if (paidAmount > loanAmount + 0.001) {
      setFormError('Total Amount Paid Back cannot exceed total loan amount.');
      return;
    }
    if (loanPaymentKind === 'part' && paidAmount >= loanAmount - 0.001 && parsedRepayments.length > 0) {
      setFormError(
        'Part Payment total must be less than the Loan Amount, or switch to Full Payment.',
      );
      return;
    }

    const derivedStatus: LoanStatus =
      paidAmount <= 0 ? 'Pending' : paidAmount >= loanAmount ? 'Paid' : 'Partially Paid';
    const latestPaidDate =
      parsedRepayments.length > 0 ? parsedRepayments[parsedRepayments.length - 1].paidDate : '';
    const latestMode: PaymentMode =
      parsedRepayments.length > 0
        ? parsedRepayments[parsedRepayments.length - 1].paymentMode
        : 'Bank Transfer';

    const payload = {
      borrowerName: form.borrowerName,
      loanAmount,
      loanDate: form.loanDate,
      customFieldLabel: '',
      customFieldValue: '',
      paidAmount,
      paidDate: latestPaidDate,
      paymentMode: latestMode,
      repayments: parsedRepayments,
      paymentDetails: form.paymentDetails,
      status: derivedStatus,
    };

    setSaving(true);
    try {
      if (editingLoan) {
        await updateLoan(editingLoan.id, payload);
      } else {
        await createLoan(uid, payload);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save loan record.');
    } finally {
      setSaving(false);
    }
  };

  const openPaymentModal = (loan: Loan) => {
    const remaining = Math.max(0, Math.round((loan.loanAmount - loan.paidAmount) * 100) / 100);
    setPaymentLoan(loan);
    setInstallmentKind('full');
    setPaymentForm({
      amount: remaining > 0 ? String(remaining) : '',
      paidDate: todayIsoDate(),
      paymentMode: loan.paymentMode || 'Bank Transfer',
      paymentDetails: loan.paymentDetails,
    });
    setFormError(null);
  };

  const handleInstallmentKindChange = (kind: InstallmentPaymentKind) => {
    if (!paymentLoan) return;
    const remaining = Math.max(
      0,
      Math.round((paymentLoan.loanAmount - paymentLoan.paidAmount) * 100) / 100,
    );
    setInstallmentKind(kind);
    setFormError(null);
    setPaymentForm((prev) => ({
      ...prev,
      amount: kind === 'full' ? (remaining > 0 ? String(remaining) : '') : '',
    }));
  };

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentLoan) return;
    setFormError(null);

    if (paymentLoan.repayments.length >= BLUEPRINT_LIMITS.Loan.maxRepayments) {
      setFormError(
        `Maximum of ${BLUEPRINT_LIMITS.Loan.maxRepayments} repayment entries reached for this loan.`,
      );
      return;
    }

    const amount = Number(paymentForm.amount || 0);
    const remaining = Math.max(
      0,
      Math.round((paymentLoan.loanAmount - paymentLoan.paidAmount) * 100) / 100,
    );
    if (!Number.isFinite(amount) || amount <= 0) {
      setFormError('Amount Paid Back must be greater than zero.');
      return;
    }
    if (amount > remaining + 0.001) {
      setFormError(
        `Amount Paid Back cannot exceed remaining balance (${formatCurrency(remaining, currency)}).`,
      );
      return;
    }
    if (!paymentForm.paidDate) {
      setFormError('Date Loan Amount Paid is required.');
      return;
    }

    const nextRepayments: LoanRepaymentEntry[] = [
      ...paymentLoan.repayments,
      {
        amount: Math.round(amount * 100) / 100,
        paidDate: paymentForm.paidDate,
        paymentMode: paymentForm.paymentMode,
      },
    ];

    setSaving(true);
    try {
      await recordLoanPayment(paymentLoan.id, paymentLoan.loanAmount, {
        repayments: nextRepayments,
        paymentDetails: paymentForm.paymentDetails,
      });
      setPaymentLoan(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to record loan payment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Loan Amount</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(totals.loanTotal, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Amount Paid Back</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatCurrency(totals.paidTotal, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Remaining Loan Balance</div>
          <div className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {formatCurrency(totals.remainingTotal, currency)}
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
              placeholder="Search borrower, payment type, mode..."
              className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md w-64"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter loan status"
            className="px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            {BLUEPRINT_LIMITS.Loan.statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => exportLoansExcel(workspace, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => exportLoansPdf(workspace, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Record Loan</span>
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Loan Date</th>
                <th className="py-3 px-4">Name of Borrower</th>
                <th className="py-3 px-4 whitespace-nowrap">Payment Type</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Loan Amount</th>
                <th className="py-3 px-4">Repayments (Amount, Date & Mode)</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Paid Back</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Balance</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 px-4 text-center text-slate-500">
                    No loan entries found. Click "Record Loan" to add a borrower and repayment schedule.
                  </td>
                </tr>
              ) : (
                filtered.map((loan) => {
                  const balance = Math.max(0, Math.round((loan.loanAmount - loan.paidAmount) * 100) / 100);
                  const isPaid = loan.status === 'Paid';
                  const paymentTypeLabel = getLoanPaymentTypeLabel(loan);
                  return (
                    <tr key={loan.id} className="hover:bg-slate-50/70 transition-colors align-top">
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {loan.loanDate}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">
                        {loan.borrowerName}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            paymentTypeLabel === 'Full Payment'
                              ? 'text-emerald-700'
                              : paymentTypeLabel === 'Part Payment'
                                ? 'text-blue-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {paymentTypeLabel}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrency(loan.loanAmount, currency)}
                      </td>
                      <td className="py-3 px-4">
                        {loan.repayments.length > 0 ? (
                          <div className="space-y-1.5">
                            {loan.repayments.map((rep, idx) => (
                              <div key={`${loan.id}-rep-${idx}`} className="whitespace-nowrap">
                                <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                                  {formatCurrency(rep.amount, currency)}
                                </span>
                                <span className="font-mono text-xs text-slate-500 tabular-nums">
                                  {' · '}
                                  {rep.paidDate}
                                  {' · '}
                                  {rep.paymentMode}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-xs text-slate-400">Not paid yet</div>
                        )}
                        {loan.paymentDetails && (
                          <div className="text-xs text-slate-500 mt-1 max-w-xs">
                            {loan.paymentDetails}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                        {formatCurrency(loan.paidAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrency(balance, currency)}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            loan.status === 'Paid'
                              ? 'text-emerald-700'
                              : loan.status === 'Partially Paid'
                                ? 'text-blue-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {isPaid && <Lock className="w-3 h-3" />}
                          {loan.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {!isPaid && (
                            <>
                              <button
                                type="button"
                                onClick={() => openPaymentModal(loan)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Add Repayment</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditModal(loan)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                                title="Edit loan"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteLoan(loan.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                            title="Delete loan"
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

      {/* Create / Edit Loan Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingLoan ? `Edit Loan — ${editingLoan.borrowerName}` : 'Record Loan Entry'}
        subtitle="Enter borrower name, loan amount, date, and select Full Payment or Part Payment."
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Name of Borrower *
            </label>
            <input
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.Loan.borrowerName.maxLength}
              value={form.borrowerName}
              onChange={(e) => setForm({ ...form, borrowerName: e.target.value })}
              placeholder="Borrower full name or firm"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Loan Amount *
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={form.loanAmount}
                onChange={(e) => handleLoanAmountChange(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Loan Date *
              </label>
              <input
                type="date"
                required
                value={form.loanDate}
                onChange={(e) => setForm({ ...form, loanDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          {/* Full Payment / Part Payment Section */}
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  Repayment Option
                </div>
                <div className="text-[11px] font-mono text-slate-600 tabular-nums mt-0.5">
                  Paid Back: <span className="font-semibold text-emerald-700">{formatCurrency(formPaidTotal, currency)}</span>
                  {' · '}
                  Balance: <span className="font-semibold text-slate-900">{formatCurrency(formRemaining, currency)}</span>
                </div>
              </div>
              {loanPaymentKind === 'part' && (
                <button
                  type="button"
                  onClick={addRepaymentRow}
                  disabled={form.repayments.length >= BLUEPRINT_LIMITS.Loan.maxRepayments}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-40 border border-slate-300 text-slate-800 text-xs font-medium rounded-md cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Part Payment</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleSelectLoanPaymentKind('none')}
                className={`px-3 py-2 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                  loanPaymentKind === 'none'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                No Payment Yet
              </button>
              <button
                type="button"
                onClick={() => handleSelectLoanPaymentKind('part')}
                className={`px-3 py-2 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                  loanPaymentKind === 'part'
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                Part Payment
              </button>
              <button
                type="button"
                onClick={() => handleSelectLoanPaymentKind('full')}
                className={`px-3 py-2 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                  loanPaymentKind === 'full'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                Full Payment
              </button>
            </div>

            {loanPaymentKind === 'none' ? (
              <p className="text-xs text-slate-500">
                No payment recorded yet. Select Part Payment or Full Payment above if any amount has been repaid.
              </p>
            ) : (
              <div className="space-y-2.5">
                {form.repayments.map((rep, idx) => (
                  <div
                    key={`loan-rep-row-${idx}`}
                    className="bg-white border border-slate-200 rounded-md p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-600">
                        {loanPaymentKind === 'full'
                          ? 'Full Payment Settlement'
                          : `Part Payment #${idx + 1}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeRepaymentRow(idx)}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-red-700 cursor-pointer"
                        title="Remove repayment entry"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Amount Paid Back *
                        </label>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          required
                          readOnly={loanPaymentKind === 'full'}
                          value={rep.amount}
                          onChange={(e) =>
                            updateRepaymentRow(idx, { amount: e.target.value })
                          }
                          placeholder="0.00"
                          className={`w-full px-2.5 py-1.5 text-sm font-mono border border-slate-300 rounded-md ${
                            loanPaymentKind === 'full' ? 'bg-slate-100 text-slate-700' : 'bg-white'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Date Loan Amount Paid *
                        </label>
                        <input
                          type="date"
                          required
                          value={rep.paidDate}
                          onChange={(e) =>
                            updateRepaymentRow(idx, { paidDate: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Payment Mode *
                        </label>
                        <select
                          value={rep.paymentMode}
                          onChange={(e) =>
                            updateRepaymentRow(idx, {
                              paymentMode: e.target.value as PaymentMode,
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                        >
                          {BLUEPRINT_LIMITS.Loan.paymentModes.map((mode) => (
                            <option key={mode} value={mode}>
                              {mode}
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

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Payment Details / Reference Notes
            </label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.Loan.paymentDetails.maxLength}
              value={form.paymentDetails}
              onChange={(e) => setForm({ ...form, paymentDetails: e.target.value })}
              placeholder="UTR / Cheque number, bank reference, or repayment remarks..."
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
              {saving ? 'Saving...' : editingLoan ? 'Save Changes' : 'Save Loan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Repayment Installment Modal */}
      <Modal
        open={Boolean(paymentLoan)}
        onClose={() => setPaymentLoan(null)}
        title={`Add Repayment — ${paymentLoan?.borrowerName ?? ''}`}
        subtitle={`Loan Amount: ${
          paymentLoan ? formatCurrency(paymentLoan.loanAmount, currency) : ''
        } · Already Paid: ${
          paymentLoan ? formatCurrency(paymentLoan.paidAmount, currency) : ''
        } · Balance: ${
          paymentLoan
            ? formatCurrency(
                Math.max(0, paymentLoan.loanAmount - paymentLoan.paidAmount),
                currency,
              )
            : ''
        }`}
      >
        <form onSubmit={handlePaymentSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {formError}
            </div>
          )}

          {paymentLoan && paymentLoan.repayments.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-1">
              <div className="text-[11px] font-semibold text-slate-600">
                Previous Repayments ({paymentLoan.repayments.length})
              </div>
              <div className="space-y-0.5">
                {paymentLoan.repayments.map((rep, idx) => (
                  <div
                    key={`prev-rep-${idx}`}
                    className="text-xs font-mono text-slate-700 tabular-nums"
                  >
                    {formatCurrency(rep.amount, currency)} · {rep.paidDate} · {rep.paymentMode}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="text-xs font-medium text-slate-700 mb-1.5">Payment Type *</div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleInstallmentKindChange('full')}
                className={`px-3 py-2 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                  installmentKind === 'full'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Full Payment
              </button>
              <button
                type="button"
                onClick={() => handleInstallmentKindChange('part')}
                className={`px-3 py-2 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                  installmentKind === 'part'
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Part Payment
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Amount Paid Back *
              </label>
              <input
                type="number"
                min="0.01"
                max={
                  paymentLoan
                    ? Math.max(0, paymentLoan.loanAmount - paymentLoan.paidAmount)
                    : undefined
                }
                step="0.01"
                required
                readOnly={installmentKind === 'full'}
                value={paymentForm.amount}
                onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })}
                placeholder={installmentKind === 'part' ? 'Enter part amount' : ''}
                className={`w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md ${
                  installmentKind === 'full' ? 'bg-slate-100 text-slate-700' : 'bg-white'
                }`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Date Loan Amount Paid *
              </label>
              <input
                type="date"
                required
                value={paymentForm.paidDate}
                onChange={(e) => setPaymentForm({ ...paymentForm, paidDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Payment Mode *
              </label>
              <select
                value={paymentForm.paymentMode}
                onChange={(e) =>
                  setPaymentForm({ ...paymentForm, paymentMode: e.target.value as PaymentMode })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.Loan.paymentModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Payment Details (UTR / Cheque / Remarks)
            </label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.Loan.paymentDetails.maxLength}
              value={paymentForm.paymentDetails}
              onChange={(e) => setPaymentForm({ ...paymentForm, paymentDetails: e.target.value })}
              placeholder="Transaction reference, bank details, or receipt notes..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setPaymentLoan(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              {saving ? 'Updating...' : 'Confirm Repayment'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

