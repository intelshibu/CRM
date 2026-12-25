import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  FileDown,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  ReceiptIndianRupee,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  createLoan,
  createLoanExpense,
  createProjectExpense,
  createVendorTransaction,
  deleteLoan,
  deleteLoanExpense,
  deleteProjectExpense,
  deleteVendorTransaction,
  recordLoanPayment,
  updateBankAccount,
  updateCustomLoanClientNames,
  updateLoan,
  updateLoanExpense,
  updateProjectExpense,
  updateVendorTransaction,
} from '../lib/firestoreService';
import { normalizeCustomLoanClientNames } from '../lib/clientAccess';
import { applyBankBalanceAdjustments, buildBankAccountLabel, type BankBalanceDelta } from '../lib/bankBalance';
import { formatCurrency, todayIsoDate } from '../lib/format';
import {
  exportBorrowerDetailExcel,
  exportLoanExpensesExcel,
  exportLoansExcel,
} from '../lib/excelExport';
import {
  exportBorrowerDetailPdf,
  exportLoanExpensesPdf,
  exportLoansPdf,
} from '../lib/pdfExport';
import {
  BLUEPRINT_LIMITS,
  clampString,
  computeVendorPurchaseFromTotal,
  suggestNextProjectExpenseVoucherNo,
} from '../lib/validation';
import type {
  BankAccount,
  CurrencyCode,
  Loan,
  LoanExpense,
  LoanExpenseStatus,
  LoanExpenseType,
  LoanRepaymentEntry,
  LoanStatus,
  PaymentMode,
  ProjectExpense,
  ProjectExpenseStatus,
  ProjectExpenseVendorAllocation,
  Vendor,
  VendorTransaction,
  WorkOrder,
  WorkspaceMember,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';
import {
  AssignOperatorsModal,
  OperatorBadges,
  OperatorMultiSelect,
  resolveOperatorSelection,
  type AssignOperatorsTarget,
} from './OperatorMultiSelect';

interface LoansViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  loans: Loan[];
  loanExpenses: LoanExpense[];
  projectExpenses: ProjectExpense[];
  vendors?: Vendor[];
  vendorTransactions?: VendorTransaction[];
  bankAccounts: BankAccount[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

interface RepaymentDraft {
  amount: string;
  paidDate: string;
  paymentMode: PaymentMode;
  bankAccountId: string;
}

type LoanPaymentKind = 'none' | 'part' | 'full';
type InstallmentPaymentKind = 'full' | 'part';

function getLegacyLoanExpenseVoucherNo(loanExpenseId: string): string {
  return `LE-${loanExpenseId}`.slice(0, BLUEPRINT_LIMITS.ProjectExpense.voucherNo.maxLength);
}

function findLinkedProjectExpense(
  exp: Pick<LoanExpense, 'id' | 'projectExpenseId'>,
  projectExpenses: ProjectExpense[],
): ProjectExpense | undefined {
  if (exp.projectExpenseId) {
    const byId = projectExpenses.find((p) => p.id === exp.projectExpenseId);
    if (byId) return byId;
  }
  const legacyVoucher = getLegacyLoanExpenseVoucherNo(exp.id);
  return projectExpenses.find((p) => p.voucherNo === legacyVoucher);
}

function mapLoanExpenseTypeToProjectCategory(type: LoanExpenseType): string {
  switch (type) {
    case 'Material Purchase':
      return 'Material Purchase';
    case 'Transportation':
    case 'Vehicle Fare':
    case 'Hydra Fare':
    case 'Fuel':
      return 'Site Fuel & Transport';
    case 'Labour Payment':
      return 'Subcontractor';
    case 'EMD':
      return 'Testing & Permits';
    case 'Food':
    case 'Personal Expenses':
    case 'Estamp':
    case 'Affidavit':
    case 'Notary':
    case 'Official Expense':
    case 'Treasury Challan':
      return 'Office & Admin';
    default:
      return 'Miscellaneous';
  }
}

export function getLoanPaymentTypeLabel(loan: Pick<Loan, 'loanAmount' | 'paidAmount' | 'status'>): string {
  if (loan.status === 'Paid' || (loan.loanAmount > 0 && loan.paidAmount >= loan.loanAmount)) {
    return 'Full Payment';
  }
  if (loan.paidAmount > 0 || loan.status === 'Partially Paid') {
    return 'Part Payment';
  }
  return 'Unpaid';
}

export function LoansView({
  uid,
  workspace,
  workOrders,
  loans,
  loanExpenses,
  projectExpenses,
  vendors = [],
  vendorTransactions = [],
  bankAccounts,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: LoansViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [borrowerFilter, setBorrowerFilter] = useState<string>('ALL');
  const [loanActionError, setLoanActionError] = useState<string | null>(null);
  const [expActionError, setExpActionError] = useState<string | null>(null);

  const [expSearch, setExpSearch] = useState('');
  const [expLoanFilter, setExpLoanFilter] = useState<string>('ALL');
  const [expClientFilter, setExpClientFilter] = useState<string>('ALL');
  const [expTypeFilter, setExpTypeFilter] = useState<string>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingLoan, setEditingLoan] = useState<Loan | null>(null);
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);
  const [loanPaymentKind, setLoanPaymentKind] = useState<LoanPaymentKind>('none');
  const [form, setForm] = useState({
    borrowerName: '',
    loanAmount: '',
    loanDate: todayIsoDate(),
    paymentMode: 'Bank Transfer' as PaymentMode,
    bankAccountId: '',
    repayments: [] as RepaymentDraft[],
    paymentDetails: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [paymentLoan, setPaymentLoan] = useState<Loan | null>(null);
  const [installmentKind, setInstallmentKind] = useState<InstallmentPaymentKind>('full');
  const [paymentForm, setPaymentForm] = useState({
    amount: '',
    paidDate: todayIsoDate(),
    paymentMode: 'Bank Transfer' as PaymentMode,
    bankAccountId: '',
    paymentDetails: '',
  });

  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<LoanExpense | null>(null);
  const [expenseForm, setExpenseForm] = useState({
    loanId: '',
    workOrderId: '',
    expenseDate: todayIsoDate(),
    expenseType: BLUEPRINT_LIMITS.LoanExpense.expenseTypes[0] as LoanExpenseType,
    title: '',
    paidTo: '',
    vendorId: '',
    status: 'Paid' as LoanExpenseStatus,
    amount: '',
    paymentMode: 'Bank Transfer' as PaymentMode,
    bankAccountId: '',
    remarks: '',
  });
  const [expenseError, setExpenseError] = useState<string | null>(null);
  const [manageCustomClients, setManageCustomClients] = useState(false);
  const [newCustomClientName, setNewCustomClientName] = useState('');
  const [customClientSaving, setCustomClientSaving] = useState(false);
  const [customClientError, setCustomClientError] = useState<string | null>(null);

  const customLoanClientNames = useMemo(
    () => normalizeCustomLoanClientNames(workspace?.customLoanClientNames),
    [workspace?.customLoanClientNames],
  );

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts],
  );

  const sortedVendors = useMemo(
    () => [...vendors].sort((a, b) => a.vendorName.localeCompare(b.vendorName)),
    [vendors],
  );

  const selectedExpenseVendorObj = useMemo(
    () =>
      expenseForm.vendorId
        ? vendors.find((v) => v.id === expenseForm.vendorId) ?? null
        : null,
    [vendors, expenseForm.vendorId],
  );

  const expenseVendorPurchasePreview = useMemo(() => {
    if (!selectedExpenseVendorObj) return null;
    const amt = Number(expenseForm.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) return null;
    return computeVendorPurchaseFromTotal(amt);
  }, [selectedExpenseVendorObj, expenseForm.amount]);

  const collectRepaymentBankDeltas = (
    repayments: { amount: number; bankAccountId?: string }[],
    sign: 1 | -1,
  ): BankBalanceDelta[] => {
    const deltas: BankBalanceDelta[] = [];
    for (const r of repayments) {
      if (r.amount > 0 && r.bankAccountId) {
        deltas.push({ bankAccountId: r.bankAccountId, delta: sign * r.amount });
      }
    }
    return deltas;
  };

  const { formPaidTotal, formRemaining } = useMemo(() => {
    const loanAmt = Number(form.loanAmount || 0);
    const paidSum =
      Math.round(
        form.repayments.reduce((s, r) => s + Number(r.amount || 0), 0) * 100,
      ) / 100;
    const rem = Math.max(0, Math.round((loanAmt - paidSum) * 100) / 100);
    return { formPaidTotal: paidSum, formRemaining: rem };
  }, [form.loanAmount, form.repayments]);

  const uniqueBorrowers = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of loans) {
      const label = l.borrowerName.trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (!map.has(key)) map.set(key, label);
    }
    return Array.from(map.entries())
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [loans]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return loans
      .filter((l) => {
        if (statusFilter !== 'ALL' && l.status !== statusFilter) return false;
        if (borrowerFilter !== 'ALL' && l.borrowerName.trim().toLowerCase() !== borrowerFilter) {
          return false;
        }
        if (!q) return true;
        const paymentTypeLabel = getLoanPaymentTypeLabel(l).toLowerCase();
        return (
          l.borrowerName.toLowerCase().includes(q) ||
          paymentTypeLabel.includes(q) ||
          l.paymentDetails.toLowerCase().includes(q) ||
          (l.operatorNames ?? []).some((n) => n.toLowerCase().includes(q)) ||
          l.repayments.some(
            (r) =>
              r.paymentMode.toLowerCase().includes(q) || r.paidDate.includes(q),
          )
        );
      })
      .sort((a, b) => b.loanDate.localeCompare(a.loanDate));
  }, [loans, search, statusFilter, borrowerFilter]);

  const totals = useMemo(() => {
    const loanTotal = filtered.reduce((s, l) => s + l.loanAmount, 0);
    const paidTotal = filtered.reduce((s, l) => s + l.paidAmount, 0);
    return {
      loanTotal,
      paidTotal,
      remainingTotal: loanTotal - paidTotal,
    };
  }, [filtered]);

  const loanById = useMemo(() => {
    const map = new Map<string, Loan>();
    for (const l of loans) map.set(l.id, l);
    return map;
  }, [loans]);

  const expenseStatsByLoan = useMemo(() => {
    const map = new Map<
      string,
      {
        count: number;
        totalSpent: number;
        byType: Partial<Record<LoanExpenseType, number>>;
      }
    >();
    for (const exp of loanExpenses) {
      const prev = map.get(exp.loanId) ?? { count: 0, totalSpent: 0, byType: {} };
      prev.count += 1;
      prev.totalSpent = Math.round((prev.totalSpent + exp.amount) * 100) / 100;
      prev.byType[exp.expenseType] =
        Math.round(((prev.byType[exp.expenseType] ?? 0) + exp.amount) * 100) / 100;
      map.set(exp.loanId, prev);
    }
    return map;
  }, [loanExpenses]);

  const runningBalanceByExpenseId = useMemo(() => {
    const map = new Map<string, number>();
    const grouped = new Map<string, LoanExpense[]>();
    for (const exp of loanExpenses) {
      const list = grouped.get(exp.loanId) ?? [];
      list.push(exp);
      grouped.set(exp.loanId, list);
    }
    for (const [loanId, list] of grouped.entries()) {
      const loanAmt = loanById.get(loanId)?.loanAmount ?? 0;
      const asc = [...list].sort((a, b) => {
        const dCmp = a.expenseDate.localeCompare(b.expenseDate);
        return dCmp !== 0 ? dCmp : a.id.localeCompare(b.id);
      });
      let spentSoFar = 0;
      for (const exp of asc) {
        spentSoFar = Math.round((spentSoFar + exp.amount) * 100) / 100;
        map.set(exp.id, Math.round((loanAmt - spentSoFar) * 100) / 100);
      }
    }
    return map;
  }, [loanExpenses, loanById]);

  const uniqueExpenseClients = useMemo(() => {
    const set = new Set<string>();
    for (const w of workOrders) {
      const name = (w.clientName || w.title).trim();
      if (name) set.add(name);
    }
    for (const e of loanExpenses) {
      if (e.clientName.trim()) set.add(e.clientName.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [workOrders, loanExpenses]);

  const filteredExpenses = useMemo(() => {
    const q = expSearch.trim().toLowerCase();
    return loanExpenses
      .filter((exp) => {
        if (
          borrowerFilter !== 'ALL' &&
          exp.borrowerName.trim().toLowerCase() !== borrowerFilter
        ) {
          return false;
        }
        if (expLoanFilter !== 'ALL' && exp.loanId !== expLoanFilter) return false;
        if (expClientFilter !== 'ALL' && exp.clientName !== expClientFilter) return false;
        if (expTypeFilter !== 'ALL' && exp.expenseType !== expTypeFilter) return false;
        if (!q) return true;
        return (
          exp.borrowerName.toLowerCase().includes(q) ||
          exp.clientName.toLowerCase().includes(q) ||
          exp.expenseType.toLowerCase().includes(q) ||
          (exp.title ?? '').toLowerCase().includes(q) ||
          (exp.paidTo ?? '').toLowerCase().includes(q) ||
          exp.paymentMode.toLowerCase().includes(q) ||
          exp.remarks.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const dCmp = b.expenseDate.localeCompare(a.expenseDate);
        return dCmp !== 0 ? dCmp : b.id.localeCompare(a.id);
      });
  }, [loanExpenses, borrowerFilter, expSearch, expLoanFilter, expClientFilter, expTypeFilter]);

  const expenseTotals = useMemo(() => {
    const relevantLoans = loans.filter((l) => {
      if (borrowerFilter !== 'ALL' && l.borrowerName.trim().toLowerCase() !== borrowerFilter) {
        return false;
      }
      if (expLoanFilter !== 'ALL' && l.id !== expLoanFilter) return false;
      return true;
    });
    const totalLoanPool = relevantLoans.reduce((s, l) => s + l.loanAmount, 0);
    const spentOnPool = relevantLoans.reduce(
      (s, l) => s + (expenseStatsByLoan.get(l.id)?.totalSpent ?? 0),
      0,
    );
    const filteredSpent = filteredExpenses.reduce((s, e) => s + e.amount, 0);
    return {
      totalLoanPool: Math.round(totalLoanPool * 100) / 100,
      spentOnPool: Math.round(spentOnPool * 100) / 100,
      remainingPool: Math.round((totalLoanPool - spentOnPool) * 100) / 100,
      filteredSpent: Math.round(filteredSpent * 100) / 100,
    };
  }, [loans, borrowerFilter, expLoanFilter, expenseStatsByLoan, filteredExpenses]);

  const remainingByBorrower = useMemo(() => {
    const relevantLoans = loans.filter((l) => {
      if (borrowerFilter !== 'ALL' && l.borrowerName.trim().toLowerCase() !== borrowerFilter) {
        return false;
      }
      if (expLoanFilter !== 'ALL' && l.id !== expLoanFilter) return false;
      return true;
    });
    const map = new Map<string, { borrowerName: string; remaining: number }>();
    for (const l of relevantLoans) {
      const spent = expenseStatsByLoan.get(l.id)?.totalSpent ?? 0;
      const rem = Math.round((l.loanAmount - spent) * 100) / 100;
      const key = l.borrowerName.trim().toLowerCase() || l.id;
      const existing = map.get(key);
      if (existing) {
        existing.remaining = Math.round((existing.remaining + rem) * 100) / 100;
      } else {
        map.set(key, {
          borrowerName: l.borrowerName.trim() || 'Unnamed Borrower',
          remaining: rem,
        });
      }
    }
    return Array.from(map.values());
  }, [loans, borrowerFilter, expLoanFilter, expenseStatsByLoan]);

  const selectedBorrowerDetail = useMemo(() => {
    if (borrowerFilter === 'ALL') return null;
    const borrowerLoans = loans
      .filter((l) => l.borrowerName.trim().toLowerCase() === borrowerFilter)
      .sort((a, b) => b.loanDate.localeCompare(a.loanDate));
    if (borrowerLoans.length === 0) return null;
    const borrowerName = borrowerLoans[0].borrowerName.trim();
    const loanIds = new Set(borrowerLoans.map((l) => l.id));
    const expenses = loanExpenses
      .filter(
        (exp) =>
          loanIds.has(exp.loanId) ||
          exp.borrowerName.trim().toLowerCase() === borrowerFilter,
      )
      .sort((a, b) => {
        const dCmp = b.expenseDate.localeCompare(a.expenseDate);
        return dCmp !== 0 ? dCmp : b.id.localeCompare(a.id);
      });

    const totalLoanAmount =
      Math.round(borrowerLoans.reduce((s, l) => s + l.loanAmount, 0) * 100) / 100;
    const totalPaidBack =
      Math.round(borrowerLoans.reduce((s, l) => s + l.paidAmount, 0) * 100) / 100;
    const repaymentRemaining =
      Math.round(Math.max(0, totalLoanAmount - totalPaidBack) * 100) / 100;
    const totalSpendAmount =
      Math.round(expenses.reduce((s, e) => s + e.amount, 0) * 100) / 100;
    const remainingBalance =
      Math.round((totalLoanAmount - totalSpendAmount) * 100) / 100;

    const spendByPaymentTypeMap = new Map<
      string,
      { type: string; amount: number; count: number }
    >();
    const spendByModeMap = new Map<string, number>();
    for (const exp of expenses) {
      const prev = spendByPaymentTypeMap.get(exp.expenseType) ?? {
        type: exp.expenseType,
        amount: 0,
        count: 0,
      };
      prev.amount = Math.round((prev.amount + exp.amount) * 100) / 100;
      prev.count += 1;
      spendByPaymentTypeMap.set(exp.expenseType, prev);

      const modeKey = exp.paymentMode || 'Cash';
      spendByModeMap.set(modeKey, Math.round(((spendByModeMap.get(modeKey) ?? 0) + exp.amount) * 100) / 100);
    }

    const receiveDates = Array.from(new Set(borrowerLoans.map((l) => l.loanDate))).sort();

    return {
      borrowerName,
      loans: borrowerLoans,
      expenses,
      receiveDates,
      totalLoanAmount,
      totalPaidBack,
      repaymentRemaining,
      totalSpendAmount,
      remainingBalance,
      spendByPaymentType: Array.from(spendByPaymentTypeMap.values()).sort(
        (a, b) => b.amount - a.amount,
      ),
      spendByMode: Array.from(spendByModeMap.entries()).map(([mode, amount]) => ({
        mode,
        amount,
      })),
    };
  }, [borrowerFilter, loans, loanExpenses]);

  const selectedExpenseLoan = loanById.get(expenseForm.loanId) ?? null;
  const isSelectedExpenseLoanCash = Boolean(
    selectedExpenseLoan && !selectedExpenseLoan.bankAccountId,
  );
  const expenseLoanSpentExcludingEditing = useMemo(() => {
    if (!expenseForm.loanId) return 0;
    let sum = 0;
    for (const exp of loanExpenses) {
      if (exp.loanId !== expenseForm.loanId) continue;
      if (editingExpense && exp.id === editingExpense.id) continue;
      sum += exp.amount;
    }
    return Math.round(sum * 100) / 100;
  }, [loanExpenses, expenseForm.loanId, editingExpense]);

  const availableForSelectedLoan = selectedExpenseLoan
    ? Math.max(
        0,
        Math.round((selectedExpenseLoan.loanAmount - expenseLoanSpentExcludingEditing) * 100) / 100,
      )
    : 0;
  const previewRemainingAfterExpense = selectedExpenseLoan
    ? Math.round(
        (selectedExpenseLoan.loanAmount -
          expenseLoanSpentExcludingEditing -
          Number(expenseForm.amount || 0)) *
          100,
      ) / 100
    : 0;

  const openCreateModal = () => {
    setEditingLoan(null);
    setLoanPaymentKind('none');
    setForm({
      borrowerName: '',
      loanAmount: '',
      loanDate: todayIsoDate(),
      paymentMode: 'Bank Transfer',
      bankAccountId: activeBankAccounts[0]?.id ?? '',
      repayments: [],
      paymentDetails: '',
      operatorIds: [],
      operatorNames: [],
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
      paymentMode: loan.paymentMode || 'Bank Transfer',
      bankAccountId: loan.bankAccountId || '',
      repayments: loan.repayments.map((r) => ({
        amount: String(r.amount),
        paidDate: r.paidDate,
        paymentMode: r.paymentMode,
        bankAccountId: r.bankAccountId || '',
      })),
      paymentDetails: loan.paymentDetails,
      operatorIds: loan.operatorIds ?? [],
      operatorNames: loan.operatorNames ?? [],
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
            bankAccountId:
              prev.repayments[0]?.bankAccountId ?? (activeBankAccounts[0]?.id ?? ''),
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
              bankAccountId: activeBankAccounts[0]?.id ?? '',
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
              bankAccountId:
                prev.repayments[0]?.bankAccountId ?? (activeBankAccounts[0]?.id ?? ''),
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
          bankAccountId: activeBankAccounts[0]?.id ?? '',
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
      const rowBank = row.bankAccountId
        ? bankAccounts.find((b) => b.id === row.bankAccountId)
        : undefined;
      parsedRepayments.push({
        amount: Math.round(amt * 100) / 100,
        paidDate: row.paidDate,
        paymentMode: row.paymentMode,
        bankAccountId: rowBank ? rowBank.id : '',
        bankAccountName: rowBank ? buildBankAccountLabel(rowBank) : '',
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

    const selectedBank = form.bankAccountId
      ? bankAccounts.find((b) => b.id === form.bankAccountId)
      : undefined;
    const loanBankAccountId = selectedBank ? selectedBank.id : '';
    const loanBankAccountName = selectedBank ? buildBankAccountLabel(selectedBank) : '';

    const resolvedOperators = resolveOperatorSelection(
      operators,
      form.operatorIds,
      form.operatorNames,
    );

    const payload = {
      borrowerName: form.borrowerName,
      loanAmount,
      loanDate: form.loanDate,
      customFieldLabel: '',
      customFieldValue: '',
      paidAmount,
      paidDate: latestPaidDate,
      paymentMode: form.paymentMode,
      bankAccountId: loanBankAccountId,
      bankAccountName: loanBankAccountName,
      repayments: parsedRepayments,
      paymentDetails: form.paymentDetails,
      status: derivedStatus,
      operatorIds: resolvedOperators.operatorIds,
      operatorNames: resolvedOperators.operatorNames,
    };

    const oldLoanReceiptDelta =
      editingLoan?.bankAccountId && editingLoan.loanAmount > 0
        ? [{ bankAccountId: editingLoan.bankAccountId, delta: -editingLoan.loanAmount }]
        : [];
    const newLoanReceiptDelta =
      loanBankAccountId && loanAmount > 0
        ? [{ bankAccountId: loanBankAccountId, delta: loanAmount }]
        : [];

    const expensesToClearBank =
      editingLoan && !loanBankAccountId
        ? loanExpenses.filter((exp) => exp.loanId === editingLoan.id && Boolean(exp.bankAccountId))
        : [];
    const clearedExpenseRefundDeltas: BankBalanceDelta[] = expensesToClearBank
      .filter(
        (exp) =>
          exp.amount > 0 &&
          exp.status !== 'Unpaid' &&
          !exp.projectExpenseId?.startsWith('ptc_'),
      )
      .map((exp) => ({ bankAccountId: exp.bankAccountId!, delta: exp.amount }));

    const oldDeltas = editingLoan ? collectRepaymentBankDeltas(editingLoan.repayments, 1) : [];
    const newDeltas = collectRepaymentBankDeltas(parsedRepayments, -1);
    const allBankDeltas = [
      ...oldLoanReceiptDelta,
      ...newLoanReceiptDelta,
      ...oldDeltas,
      ...newDeltas,
      ...clearedExpenseRefundDeltas,
    ];
    const hasLoanReceiptDebit = oldLoanReceiptDelta.length > 0;

    setSaving(true);
    try {
      // Save the loan record first so any validation/permission error never mutates bank balances.
      if (editingLoan) {
        await updateLoan(editingLoan.id, payload);
      } else {
        await createLoan(uid, payload);
      }
      for (const exp of expensesToClearBank) {
        await updateLoanExpense(exp.id, {
          loanId: exp.loanId,
          borrowerName: form.borrowerName,
          workOrderId: exp.workOrderId,
          workOrderNo: exp.workOrderNo,
          clientName: exp.clientName,
          expenseDate: exp.expenseDate,
          expenseType: exp.expenseType,
          title: exp.title ?? exp.expenseType,
          paidTo: exp.paidTo ?? '',
          projectExpenseId: exp.projectExpenseId ?? '',
          vendorId: exp.vendorId ?? '',
          vendorName: exp.vendorName ?? '',
          status: exp.status === 'Unpaid' ? 'Unpaid' : 'Paid',
          amount: exp.amount,
          paymentMode: exp.paymentMode,
          bankAccountId: '',
          bankAccountName: '',
          remarks: exp.remarks,
        });
        const linkedProj = findLinkedProjectExpense(exp, projectExpenses);
        if (linkedProj && linkedProj.bankAccountId) {
          await updateProjectExpense(linkedProj.id, {
            workOrderId: linkedProj.workOrderId,
            workOrderNo: linkedProj.workOrderNo,
            expenseDate: linkedProj.expenseDate,
            category: linkedProj.category,
            title: linkedProj.title,
            paidTo: linkedProj.paidTo,
            amount: linkedProj.amount,
            paymentMode: linkedProj.paymentMode,
            bankAccountId: '',
            bankAccountName: '',
            loanId: linkedProj.loanId ?? exp.loanId,
            borrowerName: form.borrowerName,
            vendorAllocations: linkedProj.vendorAllocations ?? [],
            status: 'Unpaid',
            voucherNo: linkedProj.voucherNo,
            remarks: linkedProj.remarks,
          });
        }
      }
      if (allBankDeltas.length > 0) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          allBankDeltas,
          updateBankAccount,
          hasLoanReceiptDebit ? { allowFloorZero: true } : undefined,
        );
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save loan record.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLoan = async (loan: Loan) => {
    setLoanActionError(null);
    const linkedExpenses = loanExpenses.filter((exp) => exp.loanId === loan.id);
    const repaymentRefunds = collectRepaymentBankDeltas(loan.repayments, 1);
    const expenseRefunds: BankBalanceDelta[] = linkedExpenses
      .filter((exp) => exp.amount > 0 && exp.status !== 'Unpaid' && Boolean(exp.bankAccountId))
      .map((exp) => ({ bankAccountId: exp.bankAccountId!, delta: exp.amount }));
    const loanReceiptRefund =
      loan.bankAccountId && loan.loanAmount > 0
        ? [{ bankAccountId: loan.bankAccountId, delta: -loan.loanAmount }]
        : [];
    const allDeltas = [...loanReceiptRefund, ...repaymentRefunds, ...expenseRefunds];
    try {
      const deletedProjIds = new Set<string>();
      const deletedVendorTxIds = new Set<string>();
      for (const exp of linkedExpenses) {
        const linkedProj = findLinkedProjectExpense(exp, projectExpenses);
        const matchKeys = new Set<string>([exp.id]);
        if (linkedProj) matchKeys.add(linkedProj.id);
        for (const vtx of vendorTransactions) {
          if (vtx.projectExpenseId && matchKeys.has(vtx.projectExpenseId) && !deletedVendorTxIds.has(vtx.id)) {
            deletedVendorTxIds.add(vtx.id);
            await deleteVendorTransaction(vtx.id);
          }
        }
        if (linkedProj && !deletedProjIds.has(linkedProj.id)) {
          deletedProjIds.add(linkedProj.id);
          await deleteProjectExpense(linkedProj.id);
        }
        await deleteLoanExpense(exp.id);
      }
      await deleteLoan(loan.id);
      if (allDeltas.length > 0) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          allDeltas,
          updateBankAccount,
          { allowFloorZero: true },
        );
      }
    } catch (err) {
      setLoanActionError(err instanceof Error ? err.message : 'Failed to delete loan record.');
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
      bankAccountId: activeBankAccounts[0]?.id ?? '',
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

    const roundedAmt = Math.round(amount * 100) / 100;
    const selectedBank = paymentForm.bankAccountId
      ? bankAccounts.find((b) => b.id === paymentForm.bankAccountId)
      : undefined;
    const nextEntry: LoanRepaymentEntry = {
      amount: roundedAmt,
      paidDate: paymentForm.paidDate,
      paymentMode: paymentForm.paymentMode,
      bankAccountId: selectedBank ? selectedBank.id : '',
      bankAccountName: selectedBank ? buildBankAccountLabel(selectedBank) : '',
    };

    const nextRepayments: LoanRepaymentEntry[] = [
      ...paymentLoan.repayments,
      nextEntry,
    ];

    if (nextEntry.bankAccountId) {
      if (!selectedBank) {
        setFormError('Selected bank account was not found. Please select an active bank account.');
        return;
      }
      const available = Number(selectedBank.openingBalance) || 0;
      if (available - roundedAmt < -0.005) {
        setFormError(
          `Insufficient balance in ${buildBankAccountLabel(selectedBank)}. Available: ${available.toFixed(2)}, Required deduction: ${roundedAmt.toFixed(2)}.`,
        );
        return;
      }
    }

    setSaving(true);
    try {
      await recordLoanPayment(paymentLoan.id, paymentLoan.loanAmount, {
        repayments: nextRepayments,
        paymentDetails: paymentForm.paymentDetails,
      });
      if (nextEntry.bankAccountId) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          [{ bankAccountId: nextEntry.bankAccountId, delta: -roundedAmt }],
          updateBankAccount,
        );
      }
      setPaymentLoan(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to record loan payment.');
    } finally {
      setSaving(false);
    }
  };

  const NO_CLIENT_VALUE = '__NONE__';
  const PERSONAL_CLIENT_VALUE = '__PERSONAL__';
  const CUSTOM_CLIENT_PREFIX = '__CUSTOM__:';

  const handleAddCustomClientName = async () => {
    setCustomClientError(null);
    const trimmed = newCustomClientName
      .trim()
      .slice(0, BLUEPRINT_LIMITS.WorkspaceProfile.customLoanClientNameMaxLength);
    if (!trimmed) {
      setCustomClientError('Enter a client name first.');
      return;
    }
    const lower = trimmed.toLowerCase();
    if (lower === 'none' || lower === 'personal') {
      setCustomClientError('"None" and "Personal" are already built-in options.');
      return;
    }
    if (customLoanClientNames.some((n) => n.toLowerCase() === lower)) {
      const existing = customLoanClientNames.find((n) => n.toLowerCase() === lower)!;
      setExpenseForm((prev) => ({
        ...prev,
        workOrderId: `${CUSTOM_CLIENT_PREFIX}${existing}`,
      }));
      setNewCustomClientName('');
      return;
    }
    if (customLoanClientNames.length >= BLUEPRINT_LIMITS.WorkspaceProfile.maxCustomLoanClientNames) {
      setCustomClientError(
        `Maximum of ${BLUEPRINT_LIMITS.WorkspaceProfile.maxCustomLoanClientNames} custom names allowed.`,
      );
      return;
    }
    const nextNames = normalizeCustomLoanClientNames([...customLoanClientNames, trimmed]);
    setCustomClientSaving(true);
    try {
      await updateCustomLoanClientNames(uid, Boolean(workspace), nextNames);
      setExpenseForm((prev) => ({
        ...prev,
        workOrderId: `${CUSTOM_CLIENT_PREFIX}${trimmed}`,
      }));
      setNewCustomClientName('');
    } catch (err) {
      setCustomClientError(err instanceof Error ? err.message : 'Unable to save client name.');
    } finally {
      setCustomClientSaving(false);
    }
  };

  const handleDeleteCustomClientName = async (nameToDelete: string) => {
    setCustomClientError(null);
    const nextNames = customLoanClientNames.filter(
      (n) => n.toLowerCase() !== nameToDelete.toLowerCase(),
    );
    setCustomClientSaving(true);
    try {
      await updateCustomLoanClientNames(uid, Boolean(workspace), nextNames);
      if (expenseForm.workOrderId === `${CUSTOM_CLIENT_PREFIX}${nameToDelete}`) {
        setExpenseForm((prev) => ({ ...prev, workOrderId: '' }));
      }
    } catch (err) {
      setCustomClientError(err instanceof Error ? err.message : 'Unable to delete client name.');
    } finally {
      setCustomClientSaving(false);
    }
  };

  const openCreateExpenseModal = (presetLoanId?: string) => {
    setEditingExpense(null);
    const initialLoanId =
      presetLoanId || (expLoanFilter !== 'ALL' ? expLoanFilter : loans[0]?.id ?? '');
    const initialLoan = loanById.get(initialLoanId) ?? null;
    const isInitialLoanCash = Boolean(initialLoan && !initialLoan.bankAccountId);
    const initialLinkedBankId =
      initialLoan?.bankAccountId &&
      activeBankAccounts.some((b) => b.id === initialLoan.bankAccountId)
        ? initialLoan.bankAccountId
        : (activeBankAccounts[0]?.id ?? '');
    setExpenseForm({
      loanId: initialLoanId,
      workOrderId: '',
      expenseDate: todayIsoDate(),
      expenseType: BLUEPRINT_LIMITS.LoanExpense.expenseTypes[0],
      title: '',
      paidTo: '',
      vendorId: '',
      status: 'Paid',
      amount: '',
      paymentMode: 'Bank Transfer',
      bankAccountId: isInitialLoanCash ? '' : initialLinkedBankId,
      remarks: '',
    });
    setExpenseError(null);
    setExpenseModalOpen(true);
  };

  const openEditExpenseModal = (exp: LoanExpense) => {
    setEditingExpense(exp);
    const normalizedClientName = exp.clientName.trim().toLowerCase();
    const isPersonalClient = !exp.workOrderId && normalizedClientName === 'personal';
    const isNoClient =
      !exp.workOrderId &&
      (normalizedClientName === 'none' ||
        normalizedClientName === 'petty cash' ||
        normalizedClientName === 'daily expenses');
    const isCustomClient =
      !exp.workOrderId &&
      !isPersonalClient &&
      !isNoClient &&
      Boolean(exp.clientName.trim());
    const skipProjectExpense = isNoClient || isPersonalClient || isCustomClient;
    const matchedWo = skipProjectExpense
      ? undefined
      : workOrders.find((w) => w.id === exp.workOrderId) ||
        workOrders.find((w) => (w.clientName || w.title) === exp.clientName);
    const linkedProj = findLinkedProjectExpense(exp, projectExpenses);
    const matchKeys = new Set<string>([exp.id]);
    if (linkedProj) matchKeys.add(linkedProj.id);
    const linkedVendorId =
      exp.vendorId ||
      linkedProj?.vendorAllocations?.[0]?.vendorId ||
      vendorTransactions.find(
        (t) => t.projectExpenseId && matchKeys.has(t.projectExpenseId) && t.txType === 'Purchase',
      )?.vendorId ||
      vendorTransactions.find((t) => t.projectExpenseId && matchKeys.has(t.projectExpenseId))
        ?.vendorId ||
      '';
    const linkedLoan = loanById.get(exp.loanId) ?? null;
    const isLinkedLoanCash = Boolean(linkedLoan && !linkedLoan.bankAccountId);
    setExpenseForm({
      loanId: exp.loanId,
      workOrderId: isPersonalClient
        ? PERSONAL_CLIENT_VALUE
        : isNoClient
          ? NO_CLIENT_VALUE
          : isCustomClient
            ? `${CUSTOM_CLIENT_PREFIX}${exp.clientName.trim()}`
            : (matchedWo?.id ?? exp.workOrderId),
      expenseDate: exp.expenseDate,
      expenseType: exp.expenseType,
      title: exp.title || exp.expenseType,
      paidTo: exp.paidTo || '',
      vendorId: linkedVendorId,
      status:
        exp.status === 'Unpaid'
          ? 'Unpaid'
          : linkedProj?.status === 'Unpaid'
            ? 'Unpaid'
            : 'Paid',
      amount: String(exp.amount),
      paymentMode: exp.paymentMode,
      bankAccountId: isLinkedLoanCash ? '' : (exp.bankAccountId || ''),
      remarks: exp.remarks,
    });
    setExpenseError(null);
    setExpenseModalOpen(true);
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setExpenseError(null);

    const loan = loans.find((l) => l.id === expenseForm.loanId);
    if (!loan) {
      setExpenseError('Please select a Loan / Borrower.');
      return;
    }
    const isNoClient = expenseForm.workOrderId === NO_CLIENT_VALUE;
    const isPersonalClient = expenseForm.workOrderId === PERSONAL_CLIENT_VALUE;
    const isCustomClient = expenseForm.workOrderId.startsWith(CUSTOM_CLIENT_PREFIX);
    const customClientLabel = isCustomClient
      ? expenseForm.workOrderId.slice(CUSTOM_CLIENT_PREFIX.length).trim()
      : '';
    const skipProjectExpense = isNoClient || isPersonalClient || isCustomClient;
    const wo = skipProjectExpense
      ? undefined
      : workOrders.find((w) => w.id === expenseForm.workOrderId);
    if (!skipProjectExpense && !wo) {
      setExpenseError('Client Name is required.');
      return;
    }
    if (!expenseForm.expenseDate) {
      setExpenseError('Expense Date is required.');
      return;
    }
    const title = expenseForm.title.trim().slice(0, BLUEPRINT_LIMITS.LoanExpense.title.maxLength);
    if (!title) {
      setExpenseError('Expense Title / Particulars is required.');
      return;
    }
    const paidTo = expenseForm.paidTo.trim().slice(0, BLUEPRINT_LIMITS.LoanExpense.paidTo.maxLength);
    const amount = Math.round(Number(expenseForm.amount || 0) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      setExpenseError('Expense Amount must be greater than zero.');
      return;
    }
    const otherSpent = Math.round(
      loanExpenses
        .filter((x) => x.loanId === loan.id && (!editingExpense || x.id !== editingExpense.id))
        .reduce((s, x) => s + x.amount, 0) * 100,
    ) / 100;
    const remaining = Math.round((loan.loanAmount - otherSpent) * 100) / 100;
    if (amount > remaining + 0.001) {
      setExpenseError(
        `Expense amount cannot exceed the remaining loan balance (${formatCurrency(Math.max(0, remaining), currency)}).`,
      );
      return;
    }

    const isCashLoan = !loan.bankAccountId;
    const selectedBank =
      !isCashLoan && expenseForm.bankAccountId
        ? bankAccounts.find((b) => b.id === expenseForm.bankAccountId)
        : undefined;
    const bankAccountId = selectedBank ? selectedBank.id : '';
    const bankAccountName = selectedBank ? buildBankAccountLabel(selectedBank) : '';

    const expenseStatus: LoanExpenseStatus =
      expenseForm.vendorId && expenseForm.status === 'Unpaid' ? 'Unpaid' : 'Paid';
    const oldPaid =
      editingExpense?.bankAccountId && editingExpense.status !== 'Unpaid'
        ? editingExpense.amount
        : 0;
    const newPaid = bankAccountId && expenseStatus === 'Paid' ? amount : 0;
    const netByBank = new Map<string, number>();
    if (editingExpense?.bankAccountId && oldPaid > 0) {
      netByBank.set(editingExpense.bankAccountId, (netByBank.get(editingExpense.bankAccountId) ?? 0) + oldPaid);
    }
    if (bankAccountId && newPaid > 0) {
      netByBank.set(bankAccountId, (netByBank.get(bankAccountId) ?? 0) - newPaid);
    }
    for (const [bId, delta] of netByBank.entries()) {
      if (delta >= -0.005) continue;
      const acct = bankAccounts.find((b) => b.id === bId);
      if (!acct) {
        setExpenseError('Selected bank account was not found. Please select an active bank account.');
        return;
      }
      const available = Number(acct.openingBalance) || 0;
      if (available + delta < -0.005) {
        setExpenseError(
          `Insufficient balance in ${buildBankAccountLabel(acct)}. Available: ${available.toFixed(2)}, Required deduction: ${Math.abs(delta).toFixed(2)}.`,
        );
        return;
      }
    }

    const selectedVendor = expenseForm.vendorId
      ? vendors.find((v) => v.id === expenseForm.vendorId)
      : undefined;
    if (expenseForm.vendorId && !selectedVendor) {
      setExpenseError('Selected vendor was not found. Please pick a valid vendor or None.');
      return;
    }
    const purchaseBreakdown = selectedVendor ? computeVendorPurchaseFromTotal(amount) : null;
    const selectedVendorAllocs: ProjectExpenseVendorAllocation[] =
      selectedVendor && purchaseBreakdown
        ? [
            {
              vendorId: selectedVendor.id,
              vendorName: selectedVendor.vendorName,
              amount: purchaseBreakdown.totalAmount,
            },
          ]
        : [];

    const existingLinkedProj = editingExpense
      ? findLinkedProjectExpense(editingExpense, projectExpenses)
      : undefined;

    setSaving(true);
    let createdProjIdForRollback: string | null = null;
    try {
      // Sync to Project Expenses only when a real Client Name is selected (never for None or Personal).
      let nextProjectExpenseId = '';
      let linkedVoucherNo = '';
      if (!skipProjectExpense && wo) {
        const projStatus: ProjectExpenseStatus = expenseStatus;
        const existingVoucher = (existingLinkedProj?.voucherNo ?? '').trim();
        const isLegacyVoucher = /^LE-\d+$/i.test(existingVoucher) || /^LE-lnx_/i.test(existingVoucher);
        const voucherNo =
          existingVoucher && !isLegacyVoucher
            ? existingVoucher
            : suggestNextProjectExpenseVoucherNo(projectExpenses);
        linkedVoucherNo = voucherNo;
        const projPayload = {
          workOrderId: wo.id,
          workOrderNo: wo.workOrderNo,
          expenseDate: expenseForm.expenseDate,
          category: mapLoanExpenseTypeToProjectCategory(expenseForm.expenseType),
          title,
          paidTo,
          amount,
          paymentMode: expenseForm.paymentMode,
          bankAccountId,
          bankAccountName,
          loanId: loan.id,
          borrowerName: loan.borrowerName,
          vendorAllocations: selectedVendorAllocs,
          status: projStatus,
          voucherNo,
          remarks: expenseForm.remarks.trim(),
        };
        if (existingLinkedProj) {
          await updateProjectExpense(existingLinkedProj.id, projPayload);
          nextProjectExpenseId = existingLinkedProj.id;
        } else {
          nextProjectExpenseId = await createProjectExpense(uid, projPayload);
          createdProjIdForRollback = nextProjectExpenseId;
        }
      }

      const payload = {
        loanId: loan.id,
        borrowerName: loan.borrowerName,
        workOrderId: skipProjectExpense ? '' : wo!.id,
        workOrderNo: skipProjectExpense ? '' : wo!.workOrderNo,
        clientName: isPersonalClient
          ? 'Personal'
          : isNoClient
            ? 'None'
            : isCustomClient
              ? customClientLabel
              : (wo!.clientName || wo!.title),
        expenseDate: expenseForm.expenseDate,
        expenseType: expenseForm.expenseType,
        title,
        paidTo,
        projectExpenseId: nextProjectExpenseId,
        vendorId: selectedVendor ? selectedVendor.id : '',
        vendorName: selectedVendor ? selectedVendor.vendorName : '',
        status: expenseStatus,
        amount,
        paymentMode: expenseForm.paymentMode,
        bankAccountId,
        bankAccountName,
        remarks: expenseForm.remarks.trim(),
      };

      let savedLoanExpenseId: string;
      if (editingExpense) {
        await updateLoanExpense(editingExpense.id, payload);
        savedLoanExpenseId = editingExpense.id;
      } else {
        savedLoanExpenseId = await createLoanExpense(uid, payload);
      }
      createdProjIdForRollback = null;

      // Sync Vendor Ledger Purchase + Payment (Paid) when a Vendor Name is selected.
      // CRITICAL: Keep bankAccountId empty ('') on synced VendorTransaction rows so
      // Bank Accounts are NEVER double-debited.
      const vendorLinkKey = nextProjectExpenseId || savedLoanExpenseId;
      const oldMatchKeys = new Set<string>([vendorLinkKey]);
      if (editingExpense) oldMatchKeys.add(editingExpense.id);
      if (existingLinkedProj) oldMatchKeys.add(existingLinkedProj.id);
      const existingLinkedVendorTxs = editingExpense
        ? vendorTransactions.filter(
            (t) => t.projectExpenseId && oldMatchKeys.has(t.projectExpenseId),
          )
        : [];
      const claimedTxIds = new Set<string>();

      if (selectedVendor && purchaseBreakdown) {
        const baseRef = (
          linkedVoucherNo || `LE-${savedLoanExpenseId.slice(-8).toUpperCase()}`
        ).trim();
        const purchaseRefNo = clampString(
          baseRef,
          BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength,
        );
        const paymentRefNo = clampString(
          `PAY-${baseRef}`,
          BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength,
        );
        const syncedPaymentMode = clampString(
          expenseForm.paymentMode || 'Cash',
          BLUEPRINT_LIMITS.VendorTransaction.paymentMode.maxLength,
        );
        const purchaseDescription = clampString(
          `Purchase via Loan Expense (${loan.borrowerName}): ${title}`,
          BLUEPRINT_LIMITS.VendorTransaction.description.maxLength,
        );
        const paymentDescription = clampString(
          `Paid via Loan Expense (${loan.borrowerName}): ${title}${bankAccountName ? ` (${bankAccountName})` : ''}`,
          BLUEPRINT_LIMITS.VendorTransaction.description.maxLength,
        );
        const woNo = skipProjectExpense ? '' : wo!.workOrderNo;

        const matchedPurchase = existingLinkedVendorTxs.find(
          (t) =>
            t.txType === 'Purchase' &&
            t.vendorId === selectedVendor.id &&
            !claimedTxIds.has(t.id),
        );
        if (matchedPurchase) {
          claimedTxIds.add(matchedPurchase.id);
          await updateVendorTransaction(matchedPurchase.id, {
            workOrderNo: woNo,
            txType: 'Purchase',
            txDate: expenseForm.expenseDate,
            amount: purchaseBreakdown.totalAmount,
            baseAmount: purchaseBreakdown.baseAmount,
            gstAmount: purchaseBreakdown.gstAmount,
            referenceNo: purchaseRefNo,
            paymentMode: syncedPaymentMode,
            bankAccountId: '',
            bankAccountName: '',
            projectExpenseId: vendorLinkKey,
            description: purchaseDescription,
          });
        } else {
          await createVendorTransaction(uid, {
            vendorId: selectedVendor.id,
            vendorName: selectedVendor.vendorName,
            workOrderNo: woNo,
            txType: 'Purchase',
            txDate: expenseForm.expenseDate,
            amount: purchaseBreakdown.totalAmount,
            baseAmount: purchaseBreakdown.baseAmount,
            gstAmount: purchaseBreakdown.gstAmount,
            referenceNo: purchaseRefNo,
            paymentMode: syncedPaymentMode,
            bankAccountId: '',
            bankAccountName: '',
            projectExpenseId: vendorLinkKey,
            description: purchaseDescription,
          });
        }

        if (expenseStatus === 'Paid') {
          const matchedPayment = existingLinkedVendorTxs.find(
            (t) =>
              t.txType === 'Payment' &&
              t.vendorId === selectedVendor.id &&
              !claimedTxIds.has(t.id),
          );
          if (matchedPayment) {
            claimedTxIds.add(matchedPayment.id);
            await updateVendorTransaction(matchedPayment.id, {
              workOrderNo: woNo,
              txType: 'Payment',
              txDate: expenseForm.expenseDate,
              amount: purchaseBreakdown.totalAmount,
              baseAmount: 0,
              gstAmount: 0,
              referenceNo: paymentRefNo,
              paymentMode: syncedPaymentMode,
              bankAccountId: '',
              bankAccountName: '',
              projectExpenseId: vendorLinkKey,
              description: paymentDescription,
            });
          } else {
            await createVendorTransaction(uid, {
              vendorId: selectedVendor.id,
              vendorName: selectedVendor.vendorName,
              workOrderNo: woNo,
              txType: 'Payment',
              txDate: expenseForm.expenseDate,
              amount: purchaseBreakdown.totalAmount,
              baseAmount: 0,
              gstAmount: 0,
              referenceNo: paymentRefNo,
              paymentMode: syncedPaymentMode,
              bankAccountId: '',
              bankAccountName: '',
              projectExpenseId: vendorLinkKey,
              description: paymentDescription,
            });
          }
        }
      }

      for (const oldTx of existingLinkedVendorTxs) {
        if (!claimedTxIds.has(oldTx.id)) {
          await deleteVendorTransaction(oldTx.id);
        }
      }

      if (skipProjectExpense && existingLinkedProj) {
        await deleteProjectExpense(existingLinkedProj.id);
      }

      if (netByBank.size > 0) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          [
            { bankAccountId: editingExpense?.bankAccountId || '', delta: oldPaid },
            { bankAccountId, delta: -newPaid },
          ],
          updateBankAccount,
        );
      }

      setExpenseModalOpen(false);
    } catch (err) {
      if (createdProjIdForRollback) {
        try {
          await deleteProjectExpense(createdProjIdForRollback);
        } catch {
          // Best-effort cleanup if creating the loan expense failed after creating the mirrored row.
        }
      }
      setExpenseError(err instanceof Error ? err.message : 'Failed to save loan expense.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLoanExpense = async (exp: LoanExpense) => {
    setExpActionError(null);
    try {
      await deleteLoanExpense(exp.id);
      const existingLinkedProj = findLinkedProjectExpense(exp, projectExpenses);
      const matchKeys = new Set<string>([exp.id]);
      if (existingLinkedProj) matchKeys.add(existingLinkedProj.id);
      const linkedVendorTxs = vendorTransactions.filter(
        (t) => t.projectExpenseId && matchKeys.has(t.projectExpenseId),
      );
      for (const vtx of linkedVendorTxs) {
        await deleteVendorTransaction(vtx.id);
      }
      if (existingLinkedProj) {
        await deleteProjectExpense(existingLinkedProj.id);
      }
      const isSyncedFromPettyCash = Boolean(exp.projectExpenseId?.startsWith('ptc_'));
      if (exp.amount > 0 && exp.status !== 'Unpaid' && exp.bankAccountId && !isSyncedFromPettyCash) {
        await applyBankBalanceAdjustments(
          bankAccounts,
          [{ bankAccountId: exp.bankAccountId, delta: exp.amount }],
          updateBankAccount,
        );
      }
    } catch (err) {
      setExpActionError(err instanceof Error ? err.message : 'Failed to delete loan expense.');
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
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 w-full xl:w-auto min-w-0">
          <div className="relative w-full sm:w-64 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search borrower, payment type, mode..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter loan status"
            className="w-full sm:w-auto min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Status</option>
            {BLUEPRINT_LIMITS.Loan.statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            value={borrowerFilter}
            onChange={(e) => setBorrowerFilter(e.target.value)}
            aria-label="Select Borrower Name"
            className="w-full sm:w-auto sm:max-w-[240px] min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Borrowers</option>
            {uniqueBorrowers.map((b) => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full xl:w-auto xl:shrink-0">
          <button
            type="button"
            onClick={() => exportLoansExcel(workspace, filtered)}
            disabled={filtered.length === 0}
            className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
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
          {!readOnly && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record Loan</span>
            </button>
          )}
        </div>
      </div>

      {loanActionError && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {loanActionError}
        </div>
      )}

      {/* Selected Borrower Detail View */}
      {selectedBorrowerDetail && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Borrower Detail View — {selectedBorrowerDetail.borrowerName}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {selectedBorrowerDetail.loans.length} loan
                {selectedBorrowerDetail.loans.length === 1 ? '' : 's'} ·{' '}
                {selectedBorrowerDetail.expenses.length} spend entr
                {selectedBorrowerDetail.expenses.length === 1 ? 'y' : 'ies'} · Loan Receive Date
                {selectedBorrowerDetail.receiveDates.length > 1 ? 's' : ''}:{' '}
                <span className="font-mono text-slate-700">
                  {selectedBorrowerDetail.receiveDates.join(', ')}
                </span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  exportBorrowerDetailExcel(
                    workspace,
                    selectedBorrowerDetail.borrowerName,
                    selectedBorrowerDetail.loans,
                    selectedBorrowerDetail.expenses,
                    loanExpenses,
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                <span>Export Excel</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void exportBorrowerDetailPdf(
                    workspace,
                    selectedBorrowerDetail.borrowerName,
                    selectedBorrowerDetail.loans,
                    selectedBorrowerDetail.expenses,
                    loanExpenses,
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Export PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setBorrowerFilter('ALL')}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
              >
                Show All Borrowers
              </button>
            </div>
          </div>

          {/* Key Figures */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 p-4 sm:p-5 border-b border-slate-100">
            <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
              <div className="text-[11px] font-medium text-slate-500">
                Loan Receive Date &amp; Amount
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                {formatCurrency(selectedBorrowerDetail.totalLoanAmount, currency)}
              </div>
              <div className="text-[11px] font-mono text-slate-600 mt-1">
                Received: {selectedBorrowerDetail.receiveDates.join(', ')}
              </div>
            </div>

            <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Total Spend Amount</div>
              <div className="text-lg font-bold font-mono tabular-nums text-red-700 mt-1">
                {formatCurrency(selectedBorrowerDetail.totalSpendAmount, currency)}
              </div>
              <div className="text-[11px] text-slate-600 mt-1">
                Across {selectedBorrowerDetail.expenses.length} expense
                {selectedBorrowerDetail.expenses.length === 1 ? '' : 's'}
              </div>
            </div>

            <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
              <div className="text-[11px] font-medium text-slate-500">
                Remaining Balance (After Spend)
              </div>
              <div
                className={`text-lg font-bold font-mono tabular-nums mt-1 ${
                  selectedBorrowerDetail.remainingBalance < 0
                    ? 'text-red-700'
                    : 'text-blue-700'
                }`}
              >
                {formatCurrency(selectedBorrowerDetail.remainingBalance, currency)}
              </div>
              <div className="text-[11px] text-slate-600 mt-1">
                Loan Amount − Spend Amount
              </div>
            </div>

            <div className="bg-slate-50/80 border border-slate-200 rounded-md p-3.5">
              <div className="text-[11px] font-medium text-slate-500">
                Repayment &amp; Paid Back
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-1">
                {formatCurrency(selectedBorrowerDetail.totalPaidBack, currency)}
              </div>
              <div className="text-[11px] text-slate-600 mt-1">
                Repayment Due:{' '}
                <span className="font-mono font-semibold text-slate-800">
                  {formatCurrency(selectedBorrowerDetail.repaymentRemaining, currency)}
                </span>
              </div>
            </div>
          </div>

          {/* Loan Entries & Payment Types Breakdown */}
          <div className="p-4 sm:p-5 space-y-5">
            <div>
              <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wide mb-2.5">
                Loan Records &amp; Payment Types
              </h4>
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-medium text-slate-600">
                      <th className="py-2 px-3 whitespace-nowrap">Loan Receive Date</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Loan Amount</th>
                      <th className="py-2 px-3 whitespace-nowrap">Receive Mode &amp; Bank</th>
                      <th className="py-2 px-3 whitespace-nowrap">Payment Type</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Spend Amount</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Remaining Balance</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Paid Back</th>
                      <th className="py-2 px-3 whitespace-nowrap">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedBorrowerDetail.loans.map((loan) => {
                      const spent = expenseStatsByLoan.get(loan.id)?.totalSpent ?? 0;
                      const spendRem = Math.round((loan.loanAmount - spent) * 100) / 100;
                      const pType = getLoanPaymentTypeLabel(loan);
                      return (
                        <tr key={`detail-${loan.id}`} className="hover:bg-slate-50/60">
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {loan.loanDate}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            {formatCurrency(loan.loanAmount, currency)}
                          </td>
                          <td className="py-2 px-3 text-slate-700">
                            <div>{loan.paymentMode || 'Bank Transfer'}</div>
                            {loan.bankAccountName && (
                              <div className="text-[11px] text-blue-700">
                                {loan.bankAccountName}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-medium">
                            <span
                              className={
                                pType === 'Full Payment'
                                  ? 'text-emerald-700'
                                  : pType === 'Part Payment'
                                    ? 'text-blue-700'
                                    : 'text-slate-600'
                              }
                            >
                              {pType}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-red-700 font-semibold whitespace-nowrap">
                            {formatCurrency(spent, currency)}
                          </td>
                          <td
                            className={`py-2 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                              spendRem < 0 ? 'text-red-700' : 'text-blue-700'
                            }`}
                          >
                            {formatCurrency(spendRem, currency)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                            {formatCurrency(loan.paidAmount, currency)}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-medium">
                            <span
                              className={
                                loan.status === 'Paid'
                                  ? 'text-emerald-700'
                                  : loan.status === 'Partially Paid'
                                    ? 'text-blue-700'
                                    : 'text-amber-700'
                              }
                            >
                              {loan.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {selectedBorrowerDetail.spendByPaymentType.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="border border-slate-200 rounded-md p-3.5">
                  <h4 className="text-xs font-semibold text-slate-800 mb-2">
                    Spend by Payment Types
                  </h4>
                  <div className="space-y-1.5 text-xs">
                    {selectedBorrowerDetail.spendByPaymentType.map((item) => (
                      <div
                        key={item.type}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="text-slate-700">
                          {item.type} ({item.count})
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {formatCurrency(item.amount, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-md p-3.5">
                  <h4 className="text-xs font-semibold text-slate-800 mb-2">
                    Spend by Payment Modes
                  </h4>
                  <div className="space-y-1.5 text-xs">
                    {selectedBorrowerDetail.spendByMode.map((item) => (
                      <div
                        key={item.mode}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="text-slate-700">{item.mode}</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {formatCurrency(item.amount, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div>
              <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wide mb-2.5">
                Detailed Spend History ({selectedBorrowerDetail.expenses.length})
              </h4>
              {selectedBorrowerDetail.expenses.length === 0 ? (
                <div className="text-xs text-slate-500 border border-slate-200 rounded-md px-3 py-4 text-center">
                  No expenses recorded for {selectedBorrowerDetail.borrowerName} yet.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 font-medium text-slate-600">
                        <th className="py-2 px-3 whitespace-nowrap">Spend Date</th>
                        <th className="py-2 px-3 whitespace-nowrap">Client Name</th>
                        <th className="py-2 px-3 whitespace-nowrap">Payment Type</th>
                        <th className="py-2 px-3">Particulars &amp; Mode</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Spend Amount</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Remaining Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedBorrowerDetail.expenses.map((exp) => {
                        const remBal = runningBalanceByExpenseId.get(exp.id) ?? 0;
                        return (
                          <tr key={`detail-exp-${exp.id}`} className="hover:bg-slate-50/60">
                            <td className="py-2 px-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {exp.expenseDate}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-800">
                              {exp.clientName}
                            </td>
                            <td className="py-2 px-3 text-slate-700 whitespace-nowrap">
                              {exp.expenseType}
                            </td>
                            <td className="py-2 px-3 text-slate-700">
                              <div className="font-medium text-slate-900">
                                {exp.title || exp.expenseType}
                              </div>
                              <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                                <span>
                                  {exp.paymentMode}
                                  {exp.bankAccountName ? ` · ${exp.bankAccountName}` : ''}
                                  {exp.paidTo ? ` · Paid to: ${exp.paidTo}` : ''}
                                </span>
                                <span
                                  className={`inline-flex items-center text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                                    exp.status === 'Unpaid'
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  }`}
                                >
                                  {exp.status === 'Unpaid' ? 'Unpaid' : 'Paid'}
                                </span>
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-red-700 whitespace-nowrap">
                              {formatCurrency(exp.amount, currency)}
                            </td>
                            <td
                              className={`py-2 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                remBal < 0 ? 'text-red-700' : 'text-blue-700'
                              }`}
                            >
                              {formatCurrency(remBal, currency)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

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
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 8 : 9} className="py-12 px-4 text-center text-slate-500">
                    {readOnly
                      ? 'No loan entries found.'
                      : 'No loan entries found. Click "Record Loan" to add a borrower and repayment schedule.'}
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
                          <div>{loan.borrowerName}</div>
                          <div className="text-[11px] text-slate-500 font-normal">
                            {loan.paymentMode || 'Bank Transfer'}
                            {loan.bankAccountName ? ` · ${loan.bankAccountName}` : ''}
                          </div>
                          <div className="mt-1">
                            <OperatorBadges
                              names={loan.operatorNames}
                              canEdit={!readOnly}
                              onClick={() =>
                                setAssignTarget({
                                  collection: 'loans',
                                  id: loan.id,
                                  label: `${loan.borrowerName} (${loan.loanDate})`,
                                  operatorIds: loan.operatorIds,
                                  operatorNames: loan.operatorNames,
                                })
                              }
                            />
                          </div>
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
                                      {rep.bankAccountName ? (
                                        <span className="font-sans text-blue-700"> · {rep.bankAccountName}</span>
                                      ) : null}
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
                          {!readOnly && (
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openCreateExpenseModal(loan.id)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50 rounded transition-colors cursor-pointer whitespace-nowrap"
                                  title="Record expense from this Loan Amount"
                                >
                                  <ReceiptIndianRupee className="w-3.5 h-3.5" />
                                  <span>Expense</span>
                                </button>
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
                                  onClick={() => handleDeleteLoan(loan)}
                                  className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                                  title="Delete loan"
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

      {/* Loan Amount Expense Tracker Section */}
      {!selectedBorrowerDetail && (
        <div className="space-y-4 pt-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Expenses from Loan Amount
            </h2>
            <p className="text-xs text-slate-500">
              Track transportation, material purchase, fares, labour, EMD, fuel, food, personal, and misc expenses spent from each loan amount with live remaining balance.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const relevantLoans =
                  expLoanFilter === 'ALL' ? loans : loans.filter((l) => l.id === expLoanFilter);
                exportLoanExpensesExcel(workspace, relevantLoans, filteredExpenses, loanExpenses);
              }}
              disabled={filteredExpenses.length === 0 && loans.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Export Excel</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const relevantLoans =
                  expLoanFilter === 'ALL' ? loans : loans.filter((l) => l.id === expLoanFilter);
                const filterParts = [
                  expLoanFilter === 'ALL'
                    ? 'All Loans'
                    : `Loan: ${loanById.get(expLoanFilter)?.borrowerName ?? ''}`,
                  expClientFilter === 'ALL' ? 'All Clients' : `Client: ${expClientFilter}`,
                  expTypeFilter === 'ALL' ? 'All Types' : `Type: ${expTypeFilter}`,
                ];
                exportLoanExpensesPdf(
                  workspace,
                  relevantLoans,
                  filteredExpenses,
                  filterParts.join(' · '),
                  loanExpenses,
                );
              }}
              disabled={filteredExpenses.length === 0 && loans.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>Export PDF</span>
            </button>
            {!readOnly && (
              <button
                type="button"
                onClick={() => openCreateExpenseModal()}
                disabled={loans.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 disabled:opacity-40 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Record Loan Expense</span>
              </button>
            )}
          </div>
        </div>

        {/* Expense Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">
              {expLoanFilter === 'ALL' ? 'Total Loan Amount Pool' : 'Selected Loan Amount'}
            </div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {formatCurrency(expenseTotals.totalLoanPool, currency)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">
              Total Expenses Spent
              {expenseTotals.filteredSpent !== expenseTotals.spentOnPool
                ? ` (Filtered: ${formatCurrency(expenseTotals.filteredSpent, currency)})`
                : ''}
            </div>
            <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1">
              {formatCurrency(expenseTotals.spentOnPool, currency)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs text-slate-500">Remaining Balance After Expenses</div>
            <div
              className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                expenseTotals.remainingPool < 0 ? 'text-red-700' : 'text-blue-700'
              }`}
            >
              {formatCurrency(expenseTotals.remainingPool, currency)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4 min-w-0">
            <div className="text-xs text-slate-500">Remaining Balance by Borrower</div>
            {remainingByBorrower.length === 0 ? (
              <div className="text-xs text-slate-400 mt-2">No loans recorded yet.</div>
            ) : (
              <div className="mt-2 space-y-1.5 max-h-28 overflow-y-auto pr-1">
                {remainingByBorrower.map((item) => (
                  <div
                    key={item.borrowerName.toLowerCase()}
                    className="flex items-center justify-between gap-2 text-xs min-w-0"
                  >
                    <span
                      className="text-slate-700 font-medium truncate"
                      title={item.borrowerName}
                    >
                      {item.borrowerName}
                    </span>
                    <span
                      className={`font-mono font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                        item.remaining < 0 ? 'text-red-700' : 'text-blue-700'
                      }`}
                    >
                      {formatCurrency(item.remaining, currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Expense Filter Toolbar */}
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="relative w-full sm:w-60 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={expSearch}
              onChange={(e) => setExpSearch(e.target.value)}
              placeholder="Search borrower, client, type..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={expLoanFilter}
            onChange={(e) => setExpLoanFilter(e.target.value)}
            aria-label="Filter expenses by Loan"
            className="w-full sm:w-auto sm:max-w-[240px] min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Loans</option>
            {loans.map((l) => (
              <option key={l.id} value={l.id}>
                {l.borrowerName} ({formatCurrency(l.loanAmount, currency)})
              </option>
            ))}
          </select>

          <select
            value={expClientFilter}
            onChange={(e) => setExpClientFilter(e.target.value)}
            aria-label="Filter expenses by Client Name"
            className="w-full sm:w-auto sm:max-w-[240px] min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Clients</option>
            {uniqueExpenseClients.map((client) => (
              <option key={client} value={client}>
                {client}
              </option>
            ))}
          </select>

          <select
            value={expTypeFilter}
            onChange={(e) => setExpTypeFilter(e.target.value)}
            aria-label="Filter expenses by Payment Type"
            className="w-full sm:w-auto min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Payment Types</option>
            {BLUEPRINT_LIMITS.LoanExpense.expenseTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        {expActionError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
            {expActionError}
          </div>
        )}

        {/* Expense Table */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">Date</th>
                  <th className="py-3 px-4">Loan / Borrower</th>
                  <th className="py-3 px-4">Client Name</th>
                  <th className="py-3 px-4 whitespace-nowrap">Payment Type</th>
                  <th className="py-3 px-4">Mode & Bank / Details</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Amount Spent</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Remaining Balance</th>
                  {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={readOnly ? 7 : 8} className="py-10 px-4 text-center text-slate-500">
                      {loans.length === 0
                        ? readOnly
                          ? 'No loan expenses recorded yet.'
                          : 'Record a loan above first to start tracking expenses from the Loan Amount.'
                        : readOnly
                          ? 'No loan expenses recorded yet.'
                          : 'No loan expenses recorded yet. Click "Record Loan Expense" to log an expense.'}
                    </td>
                  </tr>
                ) : (
                  filteredExpenses.map((exp) => {
                    const remBalance = runningBalanceByExpenseId.get(exp.id) ?? 0;
                    const linkedLoanAmt = loanById.get(exp.loanId)?.loanAmount ?? 0;
                    return (
                      <tr key={exp.id} className="hover:bg-slate-50/70 transition-colors align-top">
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                          {exp.expenseDate}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{exp.borrowerName}</div>
                          {linkedLoanAmt > 0 && (
                            <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                              Loan: {formatCurrency(linkedLoanAmt, currency)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-800 font-medium">
                          {exp.clientName}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                          <div>{exp.expenseType}</div>
                          {exp.title && (
                            <div className="text-[11px] font-normal text-slate-600 max-w-[200px] truncate">
                              {exp.title}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-medium text-slate-800">
                              {exp.paymentMode}
                            </span>
                            <span
                              className={`inline-flex items-center text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                                exp.status === 'Unpaid'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}
                            >
                              {exp.status === 'Unpaid' ? 'Unpaid' : 'Paid'}
                            </span>
                          </div>
                          {exp.vendorName && (
                            <div
                              className={`inline-flex items-center gap-1 mt-0.5 text-[11px] font-medium px-1.5 py-0.5 rounded border ${
                                exp.status === 'Unpaid'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}
                            >
                              Vendor: {exp.vendorName} ({exp.status === 'Unpaid' ? 'Unpaid Purchase' : 'Paid'})
                            </div>
                          )}
                          {exp.paidTo && (
                            <div className="text-[11px] text-slate-600">Paid to: {exp.paidTo}</div>
                          )}
                          {exp.bankAccountName && (
                            <div className="text-[11px] text-blue-700">{exp.bankAccountName}</div>
                          )}
                          {exp.remarks && (
                            <div className="text-xs text-slate-500 max-w-xs truncate">
                              {exp.remarks}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-red-700 whitespace-nowrap">
                          {formatCurrency(exp.amount, currency)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                            remBalance < 0 ? 'text-red-700' : 'text-blue-700'
                          }`}
                        >
                          {formatCurrency(remBalance, currency)}
                        </td>
                        {!readOnly && (
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditExpenseModal(exp)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                                title="Edit loan expense"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteLoanExpense(exp)}
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                                title="Delete loan expense"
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
      </div>
      )}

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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Payment Mode (Loan Received) *
              </label>
              <select
                value={form.paymentMode}
                onChange={(e) => setForm({ ...form, paymentMode: e.target.value as PaymentMode })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.Loan.paymentModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bank Account (Credit Loan Received)
              </label>
              <select
                value={form.bankAccountId}
                onChange={(e) => setForm({ ...form, bankAccountId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">None (Cash / No Bank Credit)</option>
                {activeBankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {buildBankAccountLabel(b)} — {formatCurrency(b.openingBalance, currency)}
                  </option>
                ))}
                {editingLoan?.bankAccountId &&
                  !activeBankAccounts.some((b) => b.id === editingLoan.bankAccountId) &&
                  (() => {
                    const linkedInactive = bankAccounts.find(
                      (b) => b.id === editingLoan.bankAccountId,
                    );
                    if (!linkedInactive) return null;
                    return (
                      <option key={linkedInactive.id} value={linkedInactive.id}>
                        {buildBankAccountLabel(linkedInactive)} (Inactive) —{' '}
                        {formatCurrency(linkedInactive.openingBalance, currency)}
                      </option>
                    );
                  })()}
              </select>
              {(() => {
                const parsedAmt = Number(form.loanAmount || 0);
                const prevBankId = editingLoan?.bankAccountId || '';
                const prevAmt = editingLoan?.loanAmount || 0;
                const nextBankId = form.bankAccountId || '';
                const linkedBankExpCount =
                  editingLoan && !nextBankId
                    ? loanExpenses.filter(
                        (exp) => exp.loanId === editingLoan.id && Boolean(exp.bankAccountId),
                      ).length
                    : 0;
                if (prevBankId && !nextBankId && prevAmt > 0) {
                  const prevBank = bankAccounts.find((b) => b.id === prevBankId);
                  return (
                    <div className="mt-1 space-y-0.5 text-[11px] text-amber-700">
                      <p>
                        Saving will debit {formatCurrency(prevAmt, currency)} from{' '}
                        {prevBank ? buildBankAccountLabel(prevBank) : 'the previously linked bank'}.
                      </p>
                      {linkedBankExpCount > 0 && (
                        <p>
                          Will also set {linkedBankExpCount} linked loan{' '}
                          {linkedBankExpCount === 1 ? 'expense' : 'expenses'} Bank Account to None
                          and refund the bank deduction.
                        </p>
                      )}
                    </div>
                  );
                }
                if (!prevBankId && !nextBankId && linkedBankExpCount > 0) {
                  return (
                    <p className="mt-1 text-[11px] text-amber-700">
                      Saving will set {linkedBankExpCount} linked loan{' '}
                      {linkedBankExpCount === 1 ? 'expense' : 'expenses'} Bank Account to None and
                      refund the bank deduction.
                    </p>
                  );
                }
                if (!prevBankId && nextBankId && parsedAmt > 0) {
                  const nextBank = bankAccounts.find((b) => b.id === nextBankId);
                  return (
                    <p className="mt-1 text-[11px] text-emerald-700">
                      Saving will credit {formatCurrency(parsedAmt, currency)} to{' '}
                      {nextBank ? buildBankAccountLabel(nextBank) : 'selected bank'}.
                    </p>
                  );
                }
                if (prevBankId && nextBankId && prevBankId !== nextBankId && parsedAmt > 0) {
                  const prevBank = bankAccounts.find((b) => b.id === prevBankId);
                  const nextBank = bankAccounts.find((b) => b.id === nextBankId);
                  return (
                    <p className="mt-1 text-[11px] text-blue-700">
                      Will debit {formatCurrency(prevAmt, currency)} from{' '}
                      {prevBank ? buildBankAccountLabel(prevBank) : 'old bank'} and credit{' '}
                      {formatCurrency(parsedAmt, currency)} to{' '}
                      {nextBank ? buildBankAccountLabel(nextBank) : 'new bank'}.
                    </p>
                  );
                }
                return null;
              })()}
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
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-black hover:bg-red-600 disabled:opacity-40 text-white text-xs font-medium rounded-md transition-colors cursor-pointer"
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
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Bank Account
                        </label>
                        <select
                          value={rep.bankAccountId}
                          onChange={(e) =>
                            updateRepaymentRow(idx, { bankAccountId: e.target.value })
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

          <OperatorMultiSelect
            operators={operators}
            selectedIds={form.operatorIds}
            onChange={(ids, names) =>
              setForm((prev) => ({
                ...prev,
                operatorIds: ids,
                operatorNames: names,
              }))
            }
            loading={operatorsLoading}
            disabled={saving}
            helperText="Selected operators can view this loan and its expenses. Leave empty for default access."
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
                    {rep.bankAccountName ? ` · ${rep.bankAccountName}` : ''}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bank Account
              </label>
              <select
                value={paymentForm.bankAccountId}
                onChange={(e) =>
                  setPaymentForm({ ...paymentForm, bankAccountId: e.target.value })
                }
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
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Updating...' : 'Confirm Repayment'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Record / Edit Loan Expense Modal */}
      <Modal
        open={expenseModalOpen}
        onClose={() => setExpenseModalOpen(false)}
        title={
          editingExpense
            ? `Edit Loan Expense — ${editingExpense.borrowerName}`
            : 'Record Expense from Loan Amount'
        }
        subtitle="Track expenses paid out of a Loan Amount with client name, payment type, and remaining balance."
      >
        <form onSubmit={handleSaveExpense} className="space-y-4">
          {expenseError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {expenseError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Loan / Borrower *
              </label>
              <select
                required
                value={expenseForm.loanId}
                onChange={(e) => {
                  const nextLoanId = e.target.value;
                  const nextLoan = loanById.get(nextLoanId) ?? null;
                  const nextIsCashLoan = Boolean(nextLoan && !nextLoan.bankAccountId);
                  const nextLinkedBankId =
                    nextLoan?.bankAccountId &&
                    activeBankAccounts.some((b) => b.id === nextLoan.bankAccountId)
                      ? nextLoan.bankAccountId
                      : null;
                  setExpenseForm((prev) => ({
                    ...prev,
                    loanId: nextLoanId,
                    bankAccountId: nextIsCashLoan
                      ? ''
                      : (nextLinkedBankId ?? prev.bankAccountId),
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select Loan</option>
                {loans.map((l) => {
                  const spent =
                    expenseStatsByLoan.get(l.id)?.totalSpent ?? 0;
                  const rem = Math.max(0, Math.round((l.loanAmount - spent) * 100) / 100);
                  return (
                    <option key={l.id} value={l.id}>
                      {l.borrowerName} — {formatCurrency(rem, currency)} left
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-medium text-slate-700">
                  Client Name *
                </label>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      setManageCustomClients((prev) => !prev);
                      setCustomClientError(null);
                    }}
                    className="text-[11px] font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                  >
                    {manageCustomClients ? 'Done' : '+ Add / Delete Custom'}
                  </button>
                )}
              </div>
              <select
                required
                value={expenseForm.workOrderId}
                onChange={(e) => setExpenseForm({ ...expenseForm, workOrderId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select Client Name</option>
                <option value={NO_CLIENT_VALUE}>None</option>
                <option value={PERSONAL_CLIENT_VALUE}>Personal</option>
                {customLoanClientNames.length > 0 && (
                  <optgroup label="Custom Names">
                    {customLoanClientNames.map((name) => (
                      <option key={`custom-${name}`} value={`${CUSTOM_CLIENT_PREFIX}${name}`}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {expenseForm.workOrderId.startsWith(CUSTOM_CLIENT_PREFIX) &&
                  !customLoanClientNames.includes(
                    expenseForm.workOrderId.slice(CUSTOM_CLIENT_PREFIX.length),
                  ) && (
                    <option value={expenseForm.workOrderId}>
                      {expenseForm.workOrderId.slice(CUSTOM_CLIENT_PREFIX.length)}
                    </option>
                  )}
                {workOrders.length > 0 && (
                  <optgroup label="Work Orders / Projects">
                    {workOrders.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.clientName || w.title}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>

              {manageCustomClients && !readOnly && (
                <div className="mt-2 p-2.5 bg-slate-50 border border-slate-200 rounded-md space-y-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      maxLength={BLUEPRINT_LIMITS.WorkspaceProfile.customLoanClientNameMaxLength}
                      value={newCustomClientName}
                      onChange={(e) => setNewCustomClientName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddCustomClientName();
                        }
                      }}
                      placeholder="New client name..."
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                    <button
                      type="button"
                      disabled={customClientSaving}
                      onClick={() => void handleAddCustomClientName()}
                      className="px-2.5 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md cursor-pointer shrink-0"
                    >
                      Add
                    </button>
                  </div>
                  {customClientError && (
                    <p className="text-[11px] text-red-600">{customClientError}</p>
                  )}
                  {customLoanClientNames.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                      {customLoanClientNames.map((name) => (
                        <span
                          key={name}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-300 text-[11px] text-slate-700"
                        >
                          <span>{name}</span>
                          <button
                            type="button"
                            disabled={customClientSaving}
                            onClick={() => void handleDeleteCustomClientName(name)}
                            className="text-slate-400 hover:text-red-600 cursor-pointer"
                            title={`Delete "${name}"`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      No custom client names added yet.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Expense Date *
              </label>
              <input
                type="date"
                required
                value={expenseForm.expenseDate}
                onChange={(e) => setExpenseForm({ ...expenseForm, expenseDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Type of Payment *
              </label>
              <select
                required
                value={expenseForm.expenseType}
                onChange={(e) =>
                  setExpenseForm({
                    ...expenseForm,
                    expenseType: e.target.value as LoanExpenseType,
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.LoanExpense.expenseTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Expense Title / Particulars *
            </label>
            <input
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.LoanExpense.title.maxLength}
              value={expenseForm.title}
              onChange={(e) => setExpenseForm({ ...expenseForm, title: e.target.value })}
              placeholder="e.g., Crane Hire, Diesel Fuel, Testing Lab Fee"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Paid To
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.LoanExpense.paidTo.maxLength}
                value={expenseForm.paidTo}
                onChange={(e) => setExpenseForm({ ...expenseForm, paidTo: e.target.value })}
                placeholder="Party / Agency / Person name"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Expense Amount *
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={expenseForm.amount}
                onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className={expenseForm.vendorId ? 'grid grid-cols-1 sm:grid-cols-3 gap-4' : ''}>
            <div className={expenseForm.vendorId ? 'sm:col-span-2' : ''}>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Vendor Name (Optional — Reflects in Vendor Ledger)
              </label>
              <select
                value={expenseForm.vendorId}
                onChange={(e) => {
                  const nextVendorId = e.target.value;
                  setExpenseForm((prev) => ({
                    ...prev,
                    vendorId: nextVendorId,
                    status: nextVendorId ? prev.status : 'Paid',
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">None</option>
                {sortedVendors.map((vendor) => (
                  <option key={vendor.id} value={vendor.id}>
                    {vendor.vendorName}
                  </option>
                ))}
              </select>
            </div>

            {expenseForm.vendorId && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Status *
                </label>
                <select
                  required
                  value={expenseForm.status}
                  onChange={(e) =>
                    setExpenseForm({
                      ...expenseForm,
                      status: e.target.value as LoanExpenseStatus,
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="Paid">Paid</option>
                  <option value="Unpaid">Unpaid</option>
                </select>
              </div>
            )}
          </div>
          {selectedExpenseVendorObj ? (
            <div
              className={`-mt-2 text-[11px] rounded border px-2.5 py-1.5 ${
                expenseForm.status === 'Paid'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              {expenseVendorPurchasePreview ? (
                expenseForm.status === 'Paid' ? (
                  <>
                    A <span className="font-semibold">Purchase + Payment</span> entry for{' '}
                    <span className="font-semibold">{selectedExpenseVendorObj.vendorName}</span>{' '}
                    (Total:{' '}
                    <span className="font-mono font-semibold">
                      {formatCurrency(expenseVendorPurchasePreview.totalAmount, currency)}
                    </span>
                    , Base: {formatCurrency(expenseVendorPurchasePreview.baseAmount, currency)}, GST 18%:{' '}
                    {formatCurrency(expenseVendorPurchasePreview.gstAmount, currency)}) will be recorded
                    in Vendor Ledger as <span className="font-semibold">Paid</span> without
                    double-debiting Bank Accounts.
                  </>
                ) : (
                  <>
                    A <span className="font-semibold">Purchase</span> entry only for{' '}
                    <span className="font-semibold">{selectedExpenseVendorObj.vendorName}</span>{' '}
                    (Total:{' '}
                    <span className="font-mono font-semibold">
                      {formatCurrency(expenseVendorPurchasePreview.totalAmount, currency)}
                    </span>
                    , Base: {formatCurrency(expenseVendorPurchasePreview.baseAmount, currency)}, GST 18%:{' '}
                    {formatCurrency(expenseVendorPurchasePreview.gstAmount, currency)}) will be recorded
                    in Vendor Ledger as <span className="font-semibold">Unpaid</span>.
                  </>
                )
              ) : (
                <>
                  Enter an Expense Amount above to record a{' '}
                  <span className="font-semibold">
                    {expenseForm.status === 'Paid' ? 'Purchase + Payment (Paid)' : 'Purchase (Unpaid)'}
                  </span>{' '}
                  entry for <span className="font-semibold">{selectedExpenseVendorObj.vendorName}</span>{' '}
                  in Vendor Ledger.
                </>
              )}
            </div>
          ) : (
            <p className="-mt-2 text-[11px] text-slate-500">
              Optional. Select a vendor to record a Purchase entry in Vendor Ledger (also marked Paid by default).
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Payment Mode *
              </label>
              <select
                required
                value={expenseForm.paymentMode}
                onChange={(e) =>
                  setExpenseForm({
                    ...expenseForm,
                    paymentMode: e.target.value as PaymentMode,
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.LoanExpense.paymentModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bank Account
              </label>
              <select
                value={isSelectedExpenseLoanCash ? '' : expenseForm.bankAccountId}
                disabled={isSelectedExpenseLoanCash}
                onChange={(e) =>
                  setExpenseForm({ ...expenseForm, bankAccountId: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
              >
                <option value="">
                  {isSelectedExpenseLoanCash
                    ? 'None (Loan Received in Cash — No Bank Deduction)'
                    : 'None (No Bank Deduction)'}
                </option>
                {activeBankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {buildBankAccountLabel(b)} — {formatCurrency(b.openingBalance, currency)}
                  </option>
                ))}
              </select>
              {isSelectedExpenseLoanCash ? (
                <p className="mt-1 text-[11px] text-amber-700">
                  Loan was received in Cash (Bank Account: None). Amount will not be deducted from any Bank Account.
                </p>
              ) : expenseForm.vendorId && expenseForm.status === 'Unpaid' && expenseForm.bankAccountId ? (
                <p className="mt-1 text-[11px] text-amber-700">
                  Marked as Unpaid — amount will not be deducted from Bank Account yet.
                </p>
              ) : null}
              {expenseForm.workOrderId &&
              expenseForm.workOrderId !== NO_CLIENT_VALUE &&
              expenseForm.workOrderId !== PERSONAL_CLIENT_VALUE &&
              !expenseForm.workOrderId.startsWith(CUSTOM_CLIENT_PREFIX) ? (
                <p className="mt-1 text-[11px] text-emerald-700">
                  Will also reflect in Project Expenses as {expenseForm.vendorId ? expenseForm.status : 'Paid'}.
                </p>
              ) : expenseForm.workOrderId.startsWith(CUSTOM_CLIENT_PREFIX) ? (
                <p className="mt-1 text-[11px] text-slate-500">
                  Not added to Project Expenses for custom client names.
                </p>
              ) : expenseForm.workOrderId === PERSONAL_CLIENT_VALUE ? (
                <p className="mt-1 text-[11px] text-slate-500">
                  Not added to Project Expenses when Client Name is Personal.
                </p>
              ) : expenseForm.workOrderId === NO_CLIENT_VALUE ? (
                <p className="mt-1 text-[11px] text-slate-500">
                  Not added to Project Expenses when Client Name is None.
                </p>
              ) : null}
            </div>
          </div>

          {selectedExpenseLoan && (
            <div className="bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5 text-xs grid grid-cols-3 gap-2">
              <div>
                <div className="text-slate-500">Loan Amount</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {formatCurrency(selectedExpenseLoan.loanAmount, currency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Available Balance</div>
                <div className="font-mono font-semibold text-emerald-700 tabular-nums mt-0.5">
                  {formatCurrency(availableForSelectedLoan, currency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Remaining After</div>
                <div
                  className={`font-mono font-semibold tabular-nums mt-0.5 ${
                    previewRemainingAfterExpense < 0 ? 'text-red-700' : 'text-blue-700'
                  }`}
                >
                  {formatCurrency(previewRemainingAfterExpense, currency)}
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Details / Remarks
            </label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.LoanExpense.remarks.maxLength}
              value={expenseForm.remarks}
              onChange={(e) => setExpenseForm({ ...expenseForm, remarks: e.target.value })}
              placeholder="Optional bill no, material description, vehicle/hydra details..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setExpenseModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Saving...' : editingExpense ? 'Save Changes' : 'Save Loan Expense'}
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

