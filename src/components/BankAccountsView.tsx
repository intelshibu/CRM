import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Calendar,
  Check,
  Copy,
  CreditCard,
  FileDown,
  FileSpreadsheet,
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import { listWorkspaceMembers, type AppUser } from '../lib/authSession';
import {
  createBankAccount,
  createBankTransaction,
  deleteBankAccount,
  deleteBankTransaction,
  updateBankAccount,
} from '../lib/firestoreService';
import { applyBankBalanceAdjustments, buildBankAccountLabel } from '../lib/bankBalance';
import {
  computeOperatorScopedBankSummary,
  matchesOperatorBankTransaction,
} from '../lib/clientAccess';
import { exportBankAccountsExcel, exportBankStatementExcel } from '../lib/excelExport';
import { exportBankAccountsPdf, exportBankStatementPdf } from '../lib/pdfExport';
import { formatCurrency, todayIsoDate } from '../lib/format';
import {
  BLUEPRINT_LIMITS,
  getIncomeTaxBankDelta,
  getLabourCessBankDelta,
  round2,
} from '../lib/validation';
import type {
  BankAccount,
  BankAccountStatus,
  BankAccountType,
  BankTransaction,
  BankTxType,
  GstPayment,
  IncomeTaxRecord,
  Invoice,
  LabourCessRecord,
  LabourPayment,
  Loan,
  LoanExpense,
  PaymentMode,
  PettyCashEntry,
  ProjectExpense,
  VendorTransaction,
  WorkOrder,
  WorkspaceMember,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';

interface BankAccountsViewProps {
  uid: string;
  currentUser?: AppUser | null;
  workspace: WorkspaceProfile | null;
  workOrders?: WorkOrder[];
  bankAccounts: BankAccount[];
  bankTransactions?: BankTransaction[];
  invoices?: Invoice[];
  vendorTransactions?: VendorTransaction[];
  labourPayments?: LabourPayment[];
  gstPayments?: GstPayment[];
  incomeTaxRecords?: IncomeTaxRecord[];
  labourCessRecords?: LabourCessRecord[];
  projectExpenses?: ProjectExpense[];
  pettyCashEntries?: PettyCashEntry[];
  loans?: Loan[];
  loanExpenses?: LoanExpense[];
  isOperator?: boolean;
  readOnly?: boolean;
}

interface StatementRow {
  id: string;
  date: string;
  bankAccountId: string;
  bankAccountName: string;
  txType: BankTxType;
  amount: number;
  source: string;
  particulars: string;
  clientName: string;
  paymentMode: string;
  referenceNo: string;
  manualTx?: BankTransaction;
  balanceAfter?: number;
}

interface BankAccountFormState {
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  branchName: string;
  accountType: BankAccountType;
  openingBalance: string;
  upiId: string;
  status: BankAccountStatus;
  remarks: string;
}

const EMPTY_FORM: BankAccountFormState = {
  bankName: '',
  accountHolderName: 'M/S Shiv Enterprise',
  accountNumber: '',
  ifscCode: '',
  branchName: '',
  accountType: 'Current',
  openingBalance: '',
  upiId: '',
  status: 'Active',
  remarks: '',
};

export function BankAccountsView({
  uid,
  currentUser = null,
  workspace,
  workOrders = [],
  bankAccounts,
  bankTransactions = [],
  invoices = [],
  vendorTransactions = [],
  labourPayments = [],
  gstPayments = [],
  incomeTaxRecords = [],
  labourCessRecords = [],
  projectExpenses = [],
  pettyCashEntries = [],
  loans = [],
  loanExpenses = [],
  isOperator = false,
  readOnly = false,
}: BankAccountsViewProps) {
  const currency = workspace?.currencyCode ?? 'INR';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | BankAccountStatus>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | BankAccountType>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BankAccount | null>(null);
  const [form, setForm] = useState<BankAccountFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<BankAccount | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [adjustTarget, setAdjustTarget] = useState<BankAccount | null>(null);
  const [adjustMode, setAdjustMode] = useState<'CREDIT' | 'DEBIT'>('CREDIT');
  const [adjustDate, setAdjustDate] = useState<string>(todayIsoDate());
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustPaymentMode, setAdjustPaymentMode] = useState<PaymentMode>('Bank Transfer');
  const [adjustRefNo, setAdjustRefNo] = useState('');
  const [adjustDescription, setAdjustDescription] = useState('');
  const [adjustOperatorIds, setAdjustOperatorIds] = useState<string[]>([]);
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  const [operators, setOperators] = useState<WorkspaceMember[]>([]);
  const [operatorsLoading, setOperatorsLoading] = useState(false);
  const [operatorsError, setOperatorsError] = useState<string | null>(null);

  const [stmtAccountFilter, setStmtAccountFilter] = useState('ALL');
  const [stmtTypeFilter, setStmtTypeFilter] = useState<'ALL' | BankTxType>('ALL');
  const [stmtFromDate, setStmtFromDate] = useState('');
  const [stmtToDate, setStmtToDate] = useState('');
  const [stmtSearch, setStmtSearch] = useState('');
  const [deletingTxId, setDeletingTxId] = useState<string | null>(null);
  const [stmtError, setStmtError] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (readOnly || !currentUser || currentUser.role !== 'Administrator') {
      setOperators([]);
      return;
    }
    let active = true;
    setOperatorsLoading(true);
    setOperatorsError(null);
    listWorkspaceMembers(currentUser, workspace?.ownerPhotoDataUrl || '')
      .then((list) => {
        if (!active) return;
        setOperators(list.filter((m) => m.role === 'Operator'));
      })
      .catch((err) => {
        if (!active) return;
        setOperatorsError(
          err instanceof Error ? err.message : 'Unable to load operators list.',
        );
      })
      .finally(() => {
        if (active) setOperatorsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [readOnly, currentUser, workspace?.ownerPhotoDataUrl]);

  const bankNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of bankAccounts) {
      map.set(acc.id, buildBankAccountLabel(acc));
    }
    return map;
  }, [bankAccounts]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...bankAccounts]
      .filter((acc) => {
        if (statusFilter !== 'ALL' && acc.status !== statusFilter) return false;
        if (typeFilter !== 'ALL' && acc.accountType !== typeFilter) return false;
        if (!q) return true;
        return (
          acc.bankName.toLowerCase().includes(q) ||
          acc.accountHolderName.toLowerCase().includes(q) ||
          acc.accountNumber.toLowerCase().includes(q) ||
          acc.ifscCode.toLowerCase().includes(q) ||
          acc.branchName.toLowerCase().includes(q) ||
          acc.upiId.toLowerCase().includes(q) ||
          acc.remarks.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'Active' ? -1 : 1;
        return a.bankName.localeCompare(b.bankName);
      });
  }, [bankAccounts, search, statusFilter, typeFilter]);

  const visibleBankTransactions = useMemo(() => {
    if (!isOperator) return bankTransactions;
    if (!currentUser) return [];
    const operatorIdentity = {
      uid: currentUser.uid,
      fullName: currentUser.fullName,
    };
    return bankTransactions.filter((tx) =>
      matchesOperatorBankTransaction(tx, operatorIdentity),
    );
  }, [bankTransactions, isOperator, currentUser]);

  const operatorScoped = useMemo(
    () =>
      computeOperatorScopedBankSummary({
        bankAccounts,
        bankTransactions: visibleBankTransactions,
        loans,
        loanExpenses,
        projectExpenses,
        labourPayments,
        vendorTransactions,
        gstPayments,
        incomeTaxRecords,
        labourCessRecords,
        pettyCashEntries,
      }),
    [
      bankAccounts,
      visibleBankTransactions,
      loans,
      loanExpenses,
      projectExpenses,
      labourPayments,
      vendorTransactions,
      gstPayments,
      incomeTaxRecords,
      labourCessRecords,
      pettyCashEntries,
    ],
  );

  const getDisplayBalance = (acc: BankAccount) =>
    isOperator ? (operatorScoped.balanceByBankId.get(acc.id) ?? 0) : Number(acc.openingBalance || 0);

  const summary = useMemo(() => {
    let activeCount = 0;
    let inactiveCount = 0;
    let activeBalance = 0;
    for (const acc of bankAccounts) {
      if (acc.status === 'Active') {
        activeCount += 1;
        activeBalance += isOperator
          ? (operatorScoped.balanceByBankId.get(acc.id) ?? 0)
          : Number(acc.openingBalance || 0);
      } else {
        inactiveCount += 1;
      }
    }
    return {
      total: bankAccounts.length,
      activeCount,
      inactiveCount,
      activeBalance: Math.round(activeBalance * 100) / 100,
    };
  }, [bankAccounts, isOperator, operatorScoped]);

  // Combined bank statement built from manual Credit/Debit entries + linked ERP entries
  const statementRows = useMemo<StatementRow[]>(() => {
    const rows: StatementRow[] = [];
    const resolveName = (id: string, fallback?: string) =>
      bankNameById.get(id) || (fallback || '').trim() || 'Bank Account';
    const loanExpenseProjectIds = new Set<string>(
      loanExpenses.map((le) => le.projectExpenseId || '').filter(Boolean),
    );
    const workOrderById = new Map<string, WorkOrder>();
    const workOrderByNo = new Map<string, WorkOrder>();
    for (const wo of workOrders) {
      workOrderById.set(wo.id, wo);
      if (wo.workOrderNo) {
        workOrderByNo.set(wo.workOrderNo.trim().toLowerCase(), wo);
      }
    }
    const resolveClientName = (workOrderId?: string, workOrderNo?: string, fallback?: string): string => {
      const byId = workOrderId ? workOrderById.get(workOrderId) : undefined;
      if (byId) return (byId.clientName || byId.title || byId.workOrderNo || '').trim();
      const trimmedNo = String(workOrderNo ?? '').trim();
      if (trimmedNo) {
        const byNo = workOrderByNo.get(trimmedNo.toLowerCase());
        if (byNo) return (byNo.clientName || byNo.title || byNo.workOrderNo || '').trim();
      }
      return String(fallback ?? '').trim();
    };
    const projectExpById = new Map<string, ProjectExpense>();
    for (const exp of projectExpenses) {
      projectExpById.set(exp.id, exp);
    }

    // 1. Manual Credit / Debit entries recorded directly in Bank Accounts
    // Admin sees all; Operators only see entries explicitly assigned to them
    for (const tx of visibleBankTransactions) {
      if (!tx.bankAccountId) continue;
      rows.push({
        id: `manual-${tx.id}`,
        date: tx.txDate || '',
        bankAccountId: tx.bankAccountId,
        bankAccountName: resolveName(tx.bankAccountId, tx.bankAccountName),
        txType: tx.txType === 'Debit' ? 'Debit' : 'Credit',
        amount: round2(Number(tx.amount) || 0),
        source: tx.txType === 'Credit' ? 'Manual Credit' : 'Manual Debit',
        particulars: tx.description || (tx.txType === 'Credit' ? 'Manual bank credit' : 'Manual bank debit'),
        clientName: '',
        paymentMode: tx.paymentMode || 'Bank Transfer',
        referenceNo: tx.referenceNo || '',
        manualTx: tx,
        balanceAfter: round2(Number(tx.balanceAfter) || 0),
      });
    }

    // 2. APDCL Invoices — GST Released into bank (Admin only)
    if (!isOperator) {
      for (const inv of invoices) {
        if (inv.gstHoldStatus === 'Released' && inv.gstReleasedBankAccountId) {
          const amt = round2(Number(inv.gstHoldAmount || (inv.totalCgstAmount + inv.totalSgstAmount)) || 0);
          if (amt <= 0) continue;
          rows.push({
            id: `inv-gst-${inv.id}`,
            date: inv.gstReleasedDate || inv.invoiceDate || '',
            bankAccountId: inv.gstReleasedBankAccountId,
            bankAccountName: resolveName(inv.gstReleasedBankAccountId, inv.gstReleasedBankName),
            txType: 'Credit',
            amount: amt,
            source: 'Invoice GST Release',
            particulars: `${inv.billedToName || 'Client'} · ${inv.invoiceNo}${inv.workOrderNo ? ` (${inv.workOrderNo})` : ''}`,
            clientName: resolveClientName(inv.workOrderId, inv.workOrderNo, inv.billedToName),
            paymentMode: 'Bank Transfer',
            referenceNo: inv.invoiceNo || '',
          });
        }
      }
    }

    // 3. Vendor Payments paid from bank (Debit — skip if already debited by a Paid ProjectExpense)
    const paidProjExpOnBank = new Set<string>(
      projectExpenses
        .filter(
          (pe) =>
            pe.status === 'Paid' &&
            Boolean(pe.bankAccountId) &&
            !(isOperator && (pe.loanId || loanExpenseProjectIds.has(pe.id))),
        )
        .map((pe) => `${pe.id}::${pe.bankAccountId}`),
    );
    for (const vtx of vendorTransactions) {
      if (vtx.txType === 'Payment' && vtx.bankAccountId && Number(vtx.amount) > 0) {
        if (
          isOperator &&
          vtx.projectExpenseId &&
          paidProjExpOnBank.has(`${vtx.projectExpenseId}::${vtx.bankAccountId}`)
        ) {
          continue;
        }
        const linkedExp = vtx.projectExpenseId ? projectExpById.get(vtx.projectExpenseId) : undefined;
        rows.push({
          id: `vendor-${vtx.id}`,
          date: vtx.txDate || '',
          bankAccountId: vtx.bankAccountId,
          bankAccountName: resolveName(vtx.bankAccountId, vtx.bankAccountName),
          txType: 'Debit',
          amount: round2(Number(vtx.amount) || 0),
          source: 'Vendor Payment',
          particulars: `${vtx.vendorName || 'Vendor'}${vtx.description ? ` — ${vtx.description}` : ''}`,
          clientName: resolveClientName(linkedExp?.workOrderId, linkedExp?.workOrderNo || vtx.workOrderNo),
          paymentMode: vtx.paymentMode || 'Bank Transfer',
          referenceNo: vtx.referenceNo || '',
        });
      }
    }

    // 4. Labour Payments (initial paid + balance installments) paid from bank (Debit)
    for (const lp of labourPayments) {
      const lpClientName = resolveClientName(lp.workOrderId, lp.workOrderNo);
      const initialAmt = round2(Number(lp.initialPaid) || 0);
      if (lp.bankAccountId && initialAmt > 0) {
        rows.push({
          id: `lab-init-${lp.id}`,
          date: lp.paymentDate || '',
          bankAccountId: lp.bankAccountId,
          bankAccountName: resolveName(lp.bankAccountId, lp.bankAccountName),
          txType: 'Debit',
          amount: initialAmt,
          source: 'Labour Payment',
          particulars: `${lp.workerName || 'Worker'}${lp.trade ? ` (${lp.trade})` : ''}${lp.workOrderNo ? ` · ${lp.workOrderNo}` : ''}`,
          clientName: lpClientName,
          paymentMode: lp.paymentMode || 'Bank Transfer',
          referenceNo: lp.voucherNo || '',
        });
      }
      if (Array.isArray(lp.balancePayments)) {
        lp.balancePayments.forEach((bp, idx) => {
          const bpAmt = round2(Number(bp.amount) || 0);
          if (!bp.bankAccountId || bpAmt <= 0) return;
          rows.push({
            id: `lab-bp-${lp.id}-${idx}`,
            date: bp.paymentDate || lp.paymentDate || '',
            bankAccountId: bp.bankAccountId,
            bankAccountName: resolveName(bp.bankAccountId, bp.bankAccountName),
            txType: 'Debit',
            amount: bpAmt,
            source: 'Labour Balance Paid',
            particulars: `${lp.workerName || 'Worker'}${lp.workOrderNo ? ` · ${lp.workOrderNo}` : ''}`,
            clientName: lpClientName,
            paymentMode: bp.paymentMode || lp.paymentMode || 'Bank Transfer',
            referenceNo: bp.voucherNo || '',
          });
        });
      }
    }

    // 5. GST Challan Payments (Debit)
    for (const gp of gstPayments) {
      const amt = round2(Number(gp.amount) || 0);
      if (!gp.bankAccountId || amt <= 0) continue;
      rows.push({
        id: `gst-${gp.id}`,
        date: gp.paymentDate || '',
        bankAccountId: gp.bankAccountId,
        bankAccountName: resolveName(gp.bankAccountId, gp.bankAccountName),
        txType: 'Debit',
        amount: amt,
        source: 'GST Payment',
        particulars: `${gp.workOrderNo || 'GST Challan'}${gp.remarks ? ` — ${gp.remarks}` : ''}`,
        clientName: resolveClientName(gp.workOrderId, gp.workOrderNo),
        paymentMode: gp.paymentMode || 'Bank Transfer',
        referenceNo: gp.challanNo || '',
      });
    }

    // 5b. Income Tax Challans & Refunds
    for (const it of incomeTaxRecords) {
      const delta = getIncomeTaxBankDelta({
        recordType: it.recordType,
        bankAccountId: it.bankAccountId,
        amount: it.amount,
      });
      if (!it.bankAccountId || delta === 0) continue;
      rows.push({
        id: `it-${it.id}`,
        date: it.recordDate || '',
        bankAccountId: it.bankAccountId,
        bankAccountName: resolveName(it.bankAccountId, it.bankAccountName),
        txType: delta > 0 ? 'Credit' : 'Debit',
        amount: round2(Math.abs(delta)),
        source: delta > 0 ? 'Income Tax Refund' : 'Income Tax Challan',
        particulars: `${it.recordType}${it.workOrderNo ? ` · ${it.workOrderNo}` : ''}${it.financialYear ? ` (FY ${it.financialYear})` : ''}${it.remarks ? ` — ${it.remarks}` : ''}`,
        clientName: resolveClientName(it.workOrderId, it.workOrderNo),
        paymentMode: it.paymentMode || 'Bank Transfer',
        referenceNo: it.challanOrCertNo || '',
      });
    }

    // 5c. Labour Cess Deposits & Refunds
    for (const lc of labourCessRecords) {
      const delta = getLabourCessBankDelta({
        recordType: lc.recordType,
        bankAccountId: lc.bankAccountId,
        amount: lc.amount,
      });
      if (!lc.bankAccountId || delta === 0) continue;
      rows.push({
        id: `lc-${lc.id}`,
        date: lc.recordDate || '',
        bankAccountId: lc.bankAccountId,
        bankAccountName: resolveName(lc.bankAccountId, lc.bankAccountName),
        txType: delta > 0 ? 'Credit' : 'Debit',
        amount: round2(Math.abs(delta)),
        source: delta > 0 ? 'Labour Cess Refund' : 'Labour Cess Deposit',
        particulars: `${lc.recordType}${lc.workOrderNo ? ` · ${lc.workOrderNo}` : ''}${lc.departmentName ? ` (${lc.departmentName})` : ''}${lc.remarks ? ` — ${lc.remarks}` : ''}`,
        clientName: resolveClientName(lc.workOrderId, lc.workOrderNo),
        paymentMode: lc.paymentMode || 'Bank Transfer',
        referenceNo: lc.challanOrRefNo || '',
      });
    }

    // 6. Project Expenses paid from bank (Debit)
    for (const exp of projectExpenses) {
      const amt = round2(Number(exp.amount) || 0);
      if (exp.status === 'Paid' && exp.bankAccountId && amt > 0) {
        rows.push({
          id: `exp-${exp.id}`,
          date: exp.expenseDate || '',
          bankAccountId: exp.bankAccountId,
          bankAccountName: resolveName(exp.bankAccountId, exp.bankAccountName),
          txType: 'Debit',
          amount: amt,
          source: 'Project Expense',
          particulars: `${exp.title || exp.category}${exp.paidTo ? ` · ${exp.paidTo}` : ''}${exp.workOrderNo ? ` (${exp.workOrderNo})` : ''}`,
          clientName: resolveClientName(exp.workOrderId, exp.workOrderNo, exp.borrowerName),
          paymentMode: exp.paymentMode || 'Bank Transfer',
          referenceNo: exp.voucherNo || '',
        });
      }
    }

    // 7. Daily Expenses (and legacy Cash In entries) paid from bank
    for (const pc of pettyCashEntries) {
      if (isOperator && (pc.loanId || loanExpenseProjectIds.has(pc.id))) continue;
      const amt = round2(Number(pc.amount) || 0);
      if (pc.bankAccountId && amt > 0) {
        rows.push({
          id: `pc-${pc.id}`,
          date: pc.entryDate || '',
          bankAccountId: pc.bankAccountId,
          bankAccountName: resolveName(pc.bankAccountId, pc.bankAccountName),
          txType: 'Debit',
          amount: amt,
          source: pc.entryType === 'Cash Out' ? 'Daily Expense' : 'Cash Funded',
          particulars: `${pc.title || pc.category}${pc.partyName ? ` · ${pc.partyName}` : ''}`,
          clientName: (pc.borrowerName || '').trim(),
          paymentMode: pc.entryType === 'Cash Out' ? 'Bank Transfer' : 'Cash',
          referenceNo: pc.voucherNo || '',
        });
      }
    }

    // 8. Loans received into bank (Credit) & Repayments from bank (Debit — Admin only)
    for (const loan of loans) {
      const loanAmt = round2(Number(loan.loanAmount) || 0);
      if (loan.bankAccountId && loanAmt > 0) {
        rows.push({
          id: `loan-in-${loan.id}`,
          date: loan.loanDate || '',
          bankAccountId: loan.bankAccountId,
          bankAccountName: resolveName(loan.bankAccountId, loan.bankAccountName),
          txType: 'Credit',
          amount: loanAmt,
          source: 'Loan Received',
          particulars: `${loan.borrowerName || 'Borrower'}${loan.paymentDetails ? ` — ${loan.paymentDetails}` : ''}`,
          clientName: (loan.borrowerName || '').trim(),
          paymentMode: loan.paymentMode || 'Bank Transfer',
          referenceNo: loan.customFieldValue || '',
        });
      }
      if (!isOperator && Array.isArray(loan.repayments)) {
        loan.repayments.forEach((rep, idx) => {
          const repAmt = round2(Number(rep.amount) || 0);
          if (!rep.bankAccountId || repAmt <= 0) return;
          rows.push({
            id: `loan-rep-${loan.id}-${idx}`,
            date: rep.paidDate || loan.paidDate || '',
            bankAccountId: rep.bankAccountId,
            bankAccountName: resolveName(rep.bankAccountId, rep.bankAccountName),
            txType: 'Debit',
            amount: repAmt,
            source: 'Loan Repayment',
            particulars: `${loan.borrowerName || 'Borrower'}`,
            clientName: (loan.borrowerName || '').trim(),
            paymentMode: rep.paymentMode || 'Bank Transfer',
            referenceNo: loan.customFieldValue || '',
          });
        });
      }
    }

    // 9. Loan Expenses paid from bank (Debit — skip if already mirrored as Paid Project Expense)
    for (const le of loanExpenses) {
      const amt = round2(Number(le.amount) || 0);
      if (!le.bankAccountId || le.status === 'Unpaid' || amt <= 0) continue;
      if (le.projectExpenseId) {
        const linkedExp = projectExpById.get(le.projectExpenseId);
        if (linkedExp && linkedExp.status === 'Paid' && linkedExp.bankAccountId === le.bankAccountId) {
          continue;
        }
      }
      rows.push({
        id: `lexp-${le.id}`,
        date: le.expenseDate || '',
        bankAccountId: le.bankAccountId,
        bankAccountName: resolveName(le.bankAccountId, le.bankAccountName),
        txType: 'Debit',
        amount: amt,
        source: 'Loan Expense',
        particulars: `${le.borrowerName || 'Borrower'} · ${le.title || le.expenseType}${le.paidTo ? ` (${le.paidTo})` : ''}`,
        clientName: (le.clientName || '').trim() || resolveClientName(le.workOrderId, le.workOrderNo, le.borrowerName),
        paymentMode: le.paymentMode || 'Bank Transfer',
        referenceNo: le.workOrderNo || '',
      });
    }

    return rows.sort((a, b) => {
      const cmp = (b.date || '').localeCompare(a.date || '');
      if (cmp !== 0) return cmp;
      return b.id.localeCompare(a.id);
    });
  }, [
    bankNameById,
    workOrders,
    visibleBankTransactions,
    invoices,
    vendorTransactions,
    labourPayments,
    gstPayments,
    incomeTaxRecords,
    labourCessRecords,
    projectExpenses,
    pettyCashEntries,
    loans,
    loanExpenses,
    isOperator,
  ]);

  const filteredStatement = useMemo(() => {
    const q = stmtSearch.trim().toLowerCase();
    return statementRows.filter((row) => {
      if (stmtAccountFilter !== 'ALL' && row.bankAccountId !== stmtAccountFilter) return false;
      if (stmtTypeFilter !== 'ALL' && row.txType !== stmtTypeFilter) return false;
      if (stmtFromDate && (!row.date || row.date < stmtFromDate)) return false;
      if (stmtToDate && (!row.date || row.date > stmtToDate)) return false;
      if (!q) return true;
      return (
        row.bankAccountName.toLowerCase().includes(q) ||
        row.source.toLowerCase().includes(q) ||
        row.particulars.toLowerCase().includes(q) ||
        row.clientName.toLowerCase().includes(q) ||
        row.paymentMode.toLowerCase().includes(q) ||
        row.referenceNo.toLowerCase().includes(q) ||
        row.date.includes(q)
      );
    });
  }, [statementRows, stmtAccountFilter, stmtTypeFilter, stmtFromDate, stmtToDate, stmtSearch]);

  const stmtTotals = useMemo(() => {
    let totalCredit = 0;
    let totalDebit = 0;
    for (const row of filteredStatement) {
      if (row.txType === 'Credit') totalCredit += row.amount;
      else totalDebit += row.amount;
    }
    totalCredit = round2(totalCredit);
    totalDebit = round2(totalDebit);
    return {
      totalCredit,
      totalDebit,
      netMovement: round2(totalCredit - totalDebit),
      count: filteredStatement.length,
    };
  }, [filteredStatement]);

  const selectedStmtAccount = useMemo(
    () => (stmtAccountFilter === 'ALL' ? null : bankAccounts.find((b) => b.id === stmtAccountFilter) ?? null),
    [stmtAccountFilter, bankAccounts],
  );

  const openCreateModal = () => {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      accountHolderName: workspace?.companyName || 'M/S Shiv Enterprise',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (acc: BankAccount) => {
    setEditing(acc);
    setForm({
      bankName: acc.bankName,
      accountHolderName: acc.accountHolderName,
      accountNumber: acc.accountNumber,
      ifscCode: acc.ifscCode,
      branchName: acc.branchName,
      accountType: acc.accountType,
      openingBalance: String(acc.openingBalance ?? 0),
      upiId: acc.upiId,
      status: acc.status,
      remarks: acc.remarks,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const bankName = form.bankName.trim();
    const accountHolderName = form.accountHolderName.trim();
    const accountNumber = form.accountNumber.trim();
    const ifscCode = form.ifscCode.trim().toUpperCase();
    const openingBalance = Number(form.openingBalance || 0);

    if (!bankName) {
      setFormError('Bank Name is required.');
      return;
    }
    if (!accountHolderName) {
      setFormError('Account Holder Name is required.');
      return;
    }
    if (!accountNumber) {
      setFormError('Account Number is required.');
      return;
    }
    if (ifscCode.length < BLUEPRINT_LIMITS.BankAccount.ifscCode.minLength) {
      setFormError('Please enter a valid IFSC Code.');
      return;
    }
    if (!Number.isFinite(openingBalance) || openingBalance < 0) {
      setFormError('Opening / Current Balance must be zero or greater.');
      return;
    }

    const payload: Omit<BankAccount, 'id' | 'ownerId'> = {
      bankName,
      accountHolderName,
      accountNumber,
      ifscCode,
      branchName: form.branchName.trim(),
      accountType: form.accountType,
      openingBalance: Math.round(openingBalance * 100) / 100,
      upiId: form.upiId.trim(),
      status: form.status,
      remarks: form.remarks.trim(),
    };

    setSaving(true);
    try {
      if (editing) {
        await updateBankAccount(editing.id, payload);
      } else {
        await createBankAccount(uid, payload);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save bank account.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteBankAccount(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete bank account.');
    } finally {
      setDeleting(false);
    }
  };

  const openAdjustModal = (acc: BankAccount, mode: 'CREDIT' | 'DEBIT') => {
    setAdjustTarget(acc);
    setAdjustMode(mode);
    setAdjustDate(todayIsoDate());
    setAdjustAmount('');
    setAdjustPaymentMode('Bank Transfer');
    setAdjustRefNo('');
    setAdjustDescription('');
    setAdjustOperatorIds([]);
    setAdjustError(null);
  };

  const toggleAdjustOperator = (operatorId: string) => {
    setAdjustOperatorIds((prev) =>
      prev.includes(operatorId)
        ? prev.filter((id) => id !== operatorId)
        : [...prev, operatorId],
    );
  };

  const handleConfirmAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setAdjustError(null);
    const amt = round2(Number(adjustAmount || 0));
    if (!adjustDate) {
      setAdjustError('Transaction Date is required.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setAdjustError('Amount must be greater than zero.');
      return;
    }
    const delta = adjustMode === 'CREDIT' ? amt : -amt;
    const currentBal = Number(adjustTarget.openingBalance) || 0;
    const nextBal = Math.max(0, round2(currentBal + delta));
    const selectedOperators = operators.filter((op) => adjustOperatorIds.includes(op.id));
    setAdjustSaving(true);
    try {
      await applyBankBalanceAdjustments(
        bankAccounts,
        [{ bankAccountId: adjustTarget.id, delta }],
        updateBankAccount,
      );
      await createBankTransaction(uid, {
        bankAccountId: adjustTarget.id,
        bankAccountName: buildBankAccountLabel(adjustTarget),
        txDate: adjustDate,
        txType: adjustMode === 'CREDIT' ? 'Credit' : 'Debit',
        amount: amt,
        paymentMode: adjustPaymentMode,
        referenceNo: adjustRefNo.trim(),
        description: adjustDescription.trim(),
        balanceAfter: nextBal,
        operatorIds: selectedOperators.map((op) => op.id),
        operatorNames: selectedOperators.map((op) => op.name),
      });
      setAdjustTarget(null);
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : 'Failed to update bank balance.');
    } finally {
      setAdjustSaving(false);
    }
  };

  const handleDeleteManualTx = async (tx: BankTransaction) => {
    setStmtError(null);
    setDeletingTxId(tx.id);
    try {
      const reverseDelta = tx.txType === 'Credit' ? -tx.amount : tx.amount;
      await applyBankBalanceAdjustments(
        bankAccounts,
        [{ bankAccountId: tx.bankAccountId, delta: reverseDelta }],
        updateBankAccount,
        { allowFloorZero: true },
      );
      await deleteBankTransaction(tx.id);
    } catch (err) {
      setStmtError(err instanceof Error ? err.message : 'Failed to reverse bank transaction.');
    } finally {
      setDeletingTxId(null);
    }
  };

  const buildAccountExportRows = () =>
    filtered.map((acc) => ({
      bankName: acc.bankName,
      branchName: acc.branchName,
      accountHolderName: acc.accountHolderName,
      accountNumber: acc.accountNumber,
      ifscCode: acc.ifscCode,
      accountType: acc.accountType,
      upiId: acc.upiId,
      status: acc.status,
      balance: getDisplayBalance(acc),
      remarks: acc.remarks,
    }));

  const handleExportAccountsExcel = () => {
    exportBankAccountsExcel(workspace, buildAccountExportRows());
  };

  const handleExportAccountsPdf = () => {
    const parts: string[] = [`${filtered.length} ${filtered.length === 1 ? 'account' : 'accounts'}`];
    if (typeFilter !== 'ALL') parts.push(`Type: ${typeFilter}`);
    if (statusFilter !== 'ALL') parts.push(`Status: ${statusFilter}`);
    if (search.trim()) parts.push(`Search: "${search.trim()}"`);
    void exportBankAccountsPdf(workspace, buildAccountExportRows(), parts.join(' · '));
  };

  const buildStatementExportRows = () =>
    filteredStatement.map((row) => ({
      date: row.date,
      bankAccountName: row.bankAccountName,
      source: row.source,
      particulars: row.particulars,
      clientName: row.clientName,
      paymentMode: row.paymentMode,
      referenceNo: row.referenceNo,
      txType: row.txType,
      amount: row.amount,
      balanceAfter: !isOperator ? row.balanceAfter : undefined,
      operatorNames: !isOperator ? row.manualTx?.operatorNames : undefined,
    }));

  const handleExportStatementExcel = () => {
    exportBankStatementExcel(workspace, buildStatementExportRows(), stmtTotals);
  };

  const handleExportStatementPdf = () => {
    const parts: string[] = [
      `${filteredStatement.length} ${filteredStatement.length === 1 ? 'transaction' : 'transactions'}`,
    ];
    if (selectedStmtAccount) {
      parts.push(`Account: ${buildBankAccountLabel(selectedStmtAccount)}`);
    } else {
      parts.push('All Bank Accounts');
    }
    if (stmtTypeFilter !== 'ALL') parts.push(`Type: ${stmtTypeFilter}`);
    if (stmtFromDate || stmtToDate) {
      parts.push(`Date: ${stmtFromDate || 'Start'} to ${stmtToDate || 'Today'}`);
    }
    if (stmtSearch.trim()) parts.push(`Search: "${stmtSearch.trim()}"`);
    void exportBankStatementPdf(workspace, buildStatementExportRows(), {
      subtitle: parts.join(' · '),
      totalCredit: stmtTotals.totalCredit,
      totalDebit: stmtTotals.totalDebit,
      netMovement: stmtTotals.netMovement,
      selectedAccountLabel: selectedStmtAccount ? buildBankAccountLabel(selectedStmtAccount) : undefined,
      selectedAccountBalance: selectedStmtAccount ? getDisplayBalance(selectedStmtAccount) : undefined,
    });
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Summary Strip */}
      {isOperator ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Scoped Bank Balance</span>
              <Wallet className="w-4 h-4 text-slate-400" />
            </div>
            <div
              className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                summary.activeBalance < 0 ? 'text-red-700' : 'text-blue-700'
              }`}
            >
              {formatCurrency(summary.activeBalance, currency)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Loans, assigned client expenses &amp; operator bank entries across {summary.activeCount} active{' '}
              {summary.activeCount === 1 ? 'account' : 'accounts'}
            </div>
            {operatorScoped.manualBankNetDelta !== 0 && (
              <div className="text-[11px] font-mono text-slate-600 mt-1">
                Direct Credit/Debit:{' '}
                <span
                  className={
                    operatorScoped.manualBankNetDelta >= 0
                      ? 'text-emerald-700 font-semibold'
                      : 'text-red-700 font-semibold'
                  }
                >
                  {operatorScoped.manualBankNetDelta >= 0 ? '+' : '−'}
                  {formatCurrency(Math.abs(operatorScoped.manualBankNetDelta), currency)}
                </span>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4 min-w-0">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Remaining Balance by Borrower</span>
              <Building2 className="w-4 h-4 text-slate-400" />
            </div>
            <div
              className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                operatorScoped.totalRemainingByBorrower < 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {formatCurrency(operatorScoped.totalRemainingByBorrower, currency)}
            </div>
            {operatorScoped.remainingByBorrower.length > 0 ? (
              <div className="mt-1.5 space-y-1 max-h-20 overflow-y-auto pr-1">
                {operatorScoped.remainingByBorrower.map((item) => (
                  <div
                    key={item.borrowerName.toLowerCase()}
                    className="flex items-center justify-between gap-2 text-[11px] min-w-0"
                  >
                    <span className="text-slate-600 truncate" title={item.borrowerName}>
                      {item.borrowerName}
                    </span>
                    <span
                      className={`font-mono font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                        item.remaining < 0 ? 'text-red-700' : 'text-slate-800'
                      }`}
                    >
                      {formatCurrency(item.remaining, currency)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-slate-500 mt-0.5">No borrower loans assigned</div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Assigned Client Expenses</span>
              <CreditCard className="w-4 h-4 text-slate-400" />
            </div>
            <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1">
              {formatCurrency(operatorScoped.totalClientExpenses, currency)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Project, Labour, Vendor, GST &amp; Loan Expenses
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Total Bank Accounts</span>
              <Building2 className="w-4 h-4 text-slate-400" />
            </div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {summary.total}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {summary.activeCount} active
              {summary.inactiveCount > 0 ? ` · ${summary.inactiveCount} inactive` : ''}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Total Active Balance</span>
              <Wallet className="w-4 h-4 text-slate-400" />
            </div>
            <div className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-1">
              {formatCurrency(summary.activeBalance, currency)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Sum of balances across active accounts
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Active Accounts</span>
              <CreditCard className="w-4 h-4 text-slate-400" />
            </div>
            <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
              {summary.activeCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Ready for billing & transactions
            </div>
          </div>
        </div>
      )}

      {/* Filter & Action Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <div className="relative w-full sm:w-64 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bank, holder, account, IFSC..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'ALL' | BankAccountType)}
            aria-label="Filter by account type"
            className="w-full sm:w-auto min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Types</option>
            {BLUEPRINT_LIMITS.BankAccount.accountTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | BankAccountStatus)}
            aria-label="Filter by account status"
            className="w-full sm:w-auto min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Status</option>
            {BLUEPRINT_LIMITS.BankAccount.statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportAccountsExcel}
            disabled={filtered.length === 0}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={handleExportAccountsPdf}
            disabled={filtered.length === 0}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileDown className="w-3.5 h-3.5 text-slate-700" />
            <span>Export PDF</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Bank Account</span>
            </button>
          )}
        </div>
      </div>

      {/* Accounts Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">Bank & Branch</th>
                <th className="py-3 px-4">Account Holder</th>
                <th className="py-3 px-4 whitespace-nowrap">Account Number</th>
                <th className="py-3 px-4 whitespace-nowrap">IFSC Code</th>
                <th className="py-3 px-4 whitespace-nowrap">Type</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Balance</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                {!readOnly && (
                  <th className="py-3 px-4 whitespace-nowrap">Credit / Debit</th>
                )}
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 7 : 9} className="py-10 px-4 text-center text-slate-500">
                    {bankAccounts.length === 0
                      ? readOnly
                        ? 'No bank accounts recorded yet.'
                        : 'No bank accounts added yet. Click "+ Add Bank Account" to add one.'
                      : 'No bank accounts match your current search or filters.'}
                  </td>
                </tr>
              ) : (
                filtered.map((acc) => {
                  const acctCopyKey = `acct-${acc.id}`;
                  const ifscCopyKey = `ifsc-${acc.id}`;
                  return (
                    <tr key={acc.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{acc.bankName}</div>
                        {acc.branchName && (
                          <div className="text-xs text-slate-500 mt-0.5">{acc.branchName}</div>
                        )}
                        {acc.remarks && (
                          <div className="text-[11px] text-slate-400 mt-0.5 max-w-xs truncate" title={acc.remarks}>
                            {acc.remarks}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-800">{acc.accountHolderName}</div>
                        {acc.upiId && (
                          <div className="text-xs text-slate-500 font-mono mt-0.5">{acc.upiId}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 font-mono tabular-nums text-slate-900">
                          <span>{acc.accountNumber}</span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(acc.accountNumber, acctCopyKey)}
                            className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
                            title="Copy Account Number"
                            aria-label={`Copy account number for ${acc.bankName}`}
                          >
                            {copiedKey === acctCopyKey ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 font-mono tabular-nums text-slate-700">
                          <span>{acc.ifscCode}</span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(acc.ifscCode, ifscCopyKey)}
                            className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
                            title="Copy IFSC Code"
                            aria-label={`Copy IFSC code for ${acc.bankName}`}
                          >
                            {copiedKey === ifscCopyKey ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-700">
                        {acc.accountType}
                      </td>
                      <td
                        className={`py-3 px-4 text-right whitespace-nowrap font-mono tabular-nums font-semibold ${
                          getDisplayBalance(acc) < 0 ? 'text-red-700' : 'text-slate-900'
                        }`}
                      >
                        {formatCurrency(getDisplayBalance(acc), currency)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                        <span
                          className={
                            acc.status === 'Active' ? 'text-emerald-700' : 'text-slate-500'
                          }
                        >
                          {acc.status}
                        </span>
                      </td>
                      {!readOnly && (
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openAdjustModal(acc, 'CREDIT')}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded transition-colors cursor-pointer"
                              title="Record Credit entry"
                              aria-label={`Credit to ${acc.bankName}`}
                            >
                              <ArrowDownLeft className="w-3 h-3" />
                              <span>Credit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openAdjustModal(acc, 'DEBIT')}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded transition-colors cursor-pointer"
                              title="Record Debit entry"
                              aria-label={`Debit from ${acc.bankName}`}
                            >
                              <ArrowUpRight className="w-3 h-3" />
                              <span>Debit</span>
                            </button>
                          </div>
                        </td>
                      )}
                      {!readOnly && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(acc)}
                              className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                              title="Edit bank account"
                              aria-label={`Edit ${acc.bankName}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTarget(acc);
                              }}
                              className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                              title="Delete bank account"
                              aria-label={`Delete ${acc.bankName}`}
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

      {/* Bank Statement / Transaction Details Section */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <FileText className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Bank Statement — Credit &amp; Debit Transactions
              </h3>
              <p className="text-xs text-slate-500">
                Combined view of manual Credit/Debit entries and linked payments or receipts by date
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-48">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={stmtSearch}
                onChange={(e) => setStmtSearch(e.target.value)}
                placeholder="Search details, ref..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
              />
            </div>

            <select
              value={stmtAccountFilter}
              onChange={(e) => setStmtAccountFilter(e.target.value)}
              aria-label="Filter statement by bank account"
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
            >
              <option value="ALL">All Bank Accounts</option>
              {bankAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {buildBankAccountLabel(acc)}
                </option>
              ))}
            </select>

            <select
              value={stmtTypeFilter}
              onChange={(e) => setStmtTypeFilter(e.target.value as 'ALL' | BankTxType)}
              aria-label="Filter statement by type"
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
            >
              <option value="ALL">Credit &amp; Debit</option>
              <option value="Credit">Credit Only (+)</option>
              <option value="Debit">Debit Only (−)</option>
            </select>

            <div className="inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="date"
                value={stmtFromDate}
                onChange={(e) => setStmtFromDate(e.target.value)}
                aria-label="Statement from date"
                className="px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={stmtToDate}
                onChange={(e) => setStmtToDate(e.target.value)}
                aria-label="Statement to date"
                className="px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
              />
            </div>

            {(stmtFromDate || stmtToDate || stmtAccountFilter !== 'ALL' || stmtTypeFilter !== 'ALL' || stmtSearch) && (
              <button
                type="button"
                onClick={() => {
                  setStmtFromDate('');
                  setStmtToDate('');
                  setStmtAccountFilter('ALL');
                  setStmtTypeFilter('ALL');
                  setStmtSearch('');
                }}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
              >
                Clear
              </button>
            )}

            <button
              type="button"
              onClick={handleExportStatementExcel}
              disabled={filteredStatement.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Export Excel</span>
            </button>
            <button
              type="button"
              onClick={handleExportStatementPdf}
              disabled={filteredStatement.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileDown className="w-3.5 h-3.5 text-slate-700" />
              <span>Export PDF</span>
            </button>
          </div>
        </div>

        {/* Statement Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 px-4 sm:px-5 py-3 bg-slate-50/70 border-b border-slate-200">
          <div>
            <div className="text-[11px] text-slate-500">Total Credit (+)</div>
            <div className="text-sm font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
              {formatCurrency(stmtTotals.totalCredit, currency)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Total Debit (−)</div>
            <div className="text-sm font-bold font-mono tabular-nums text-red-700 mt-0.5">
              {formatCurrency(stmtTotals.totalDebit, currency)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Net Movement (Cr − Dr)</div>
            <div
              className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
                stmtTotals.netMovement >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {stmtTotals.netMovement >= 0 ? '+' : '−'}
              {formatCurrency(Math.abs(stmtTotals.netMovement), currency)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">
              {selectedStmtAccount ? 'Current Balance' : 'Transactions Shown'}
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {selectedStmtAccount
                ? formatCurrency(getDisplayBalance(selectedStmtAccount), currency)
                : stmtTotals.count}
            </div>
          </div>
        </div>

        {stmtError && (
          <div className="mx-4 sm:mx-5 mt-3 p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
            {stmtError}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-3.5 whitespace-nowrap">Date</th>
                <th className="py-2.5 px-3.5 whitespace-nowrap">Bank Account</th>
                <th className="py-2.5 px-3.5">Particulars &amp; Source</th>
                <th className="py-2.5 px-3.5 whitespace-nowrap">Client Name</th>
                <th className="py-2.5 px-3.5 whitespace-nowrap">Mode / Ref</th>
                <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Debit (−)</th>
                <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Credit (+)</th>
                {!readOnly && <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredStatement.length === 0 ? (
                <tr>
                  <td
                    colSpan={readOnly ? 7 : 8}
                    className="py-10 px-4 text-center text-sm text-slate-500"
                  >
                    No bank transactions found for the selected filters or date range.
                  </td>
                </tr>
              ) : (
                filteredStatement.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-2.5 px-3.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {row.date || '—'}
                    </td>
                    <td className="py-2.5 px-3.5 font-medium text-slate-900 whitespace-nowrap">
                      {row.bankAccountName}
                    </td>
                    <td className="py-2.5 px-3.5 max-w-[300px]">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                            row.txType === 'Credit'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-red-50 text-red-700 border-red-200'
                          }`}
                        >
                          {row.source}
                        </span>
                        {!isOperator && row.manualTx && typeof row.balanceAfter === 'number' && (
                          <span className="text-[10px] font-mono text-slate-500">
                            Bal: {formatCurrency(row.balanceAfter, currency)}
                          </span>
                        )}
                        {!isOperator &&
                          row.manualTx?.operatorNames &&
                          row.manualTx.operatorNames.length > 0 && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                              Operator: {row.manualTx.operatorNames.join(', ')}
                            </span>
                          )}
                      </div>
                      <div className="text-slate-700 mt-0.5 leading-snug">
                        {row.particulars || '—'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3.5 text-slate-700 max-w-[200px]">
                      {row.clientName || '—'}
                    </td>
                    <td className="py-2.5 px-3.5 whitespace-nowrap">
                      <div className="text-slate-700">{row.paymentMode}</div>
                      {row.referenceNo && (
                        <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                          {row.referenceNo}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-semibold text-red-700 whitespace-nowrap">
                      {row.txType === 'Debit' ? formatCurrency(row.amount, currency) : '—'}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                      {row.txType === 'Credit' ? formatCurrency(row.amount, currency) : '—'}
                    </td>
                    {!readOnly && (
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                        {row.manualTx ? (
                          <button
                            type="button"
                            disabled={deletingTxId === row.manualTx.id}
                            onClick={() => void handleDeleteManualTx(row.manualTx!)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer disabled:opacity-40"
                            title="Delete manual entry & reverse balance"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400">Linked</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
            {filteredStatement.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                  <td colSpan={5} className="py-2.5 px-3.5">
                    Statement Totals ({filteredStatement.length} Transactions)
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                    {formatCurrency(stmtTotals.totalDebit, currency)}
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                    {formatCurrency(stmtTotals.totalCredit, currency)}
                  </td>
                  {!readOnly && <td className="py-2.5 px-3.5" />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Add / Edit Bank Account Modal */}
      <Modal
        open={modalOpen}
        title={editing ? 'Edit Bank Account' : 'Add Bank Account'}
        subtitle="Store your firm's bank account details, IFSC code, and balance."
        onClose={() => !saving && setModalOpen(false)}
        maxWidth="max-w-2xl"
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
                Bank Name *
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.BankAccount.bankName.maxLength}
                value={form.bankName}
                onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                placeholder="e.g. Punjab National Bank"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Account Holder Name *
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.BankAccount.accountHolderName.maxLength}
                value={form.accountHolderName}
                onChange={(e) => setForm({ ...form, accountHolderName: e.target.value })}
                placeholder="e.g. M/S Shiv Enterprise"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Account Number *
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.BankAccount.accountNumber.maxLength}
                value={form.accountNumber}
                onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
                placeholder="e.g. 0853050021641"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                IFSC Code *
              </label>
              <input
                type="text"
                required
                minLength={BLUEPRINT_LIMITS.BankAccount.ifscCode.minLength}
                maxLength={BLUEPRINT_LIMITS.BankAccount.ifscCode.maxLength}
                value={form.ifscCode}
                onChange={(e) => setForm({ ...form, ifscCode: e.target.value.toUpperCase() })}
                placeholder="e.g. PUNB0085320"
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Branch Name
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.BankAccount.branchName.maxLength}
                value={form.branchName}
                onChange={(e) => setForm({ ...form, branchName: e.target.value })}
                placeholder="e.g. Ulubari Branch, Guwahati"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Account Type *
              </label>
              <select
                value={form.accountType}
                onChange={(e) =>
                  setForm({ ...form, accountType: e.target.value as BankAccountType })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.BankAccount.accountTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Balance ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.openingBalance}
                onChange={(e) => setForm({ ...form, openingBalance: e.target.value })}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                UPI ID (Optional)
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.BankAccount.upiId.maxLength}
                value={form.upiId}
                onChange={(e) => setForm({ ...form, upiId: e.target.value })}
                placeholder="e.g. shiv@upi"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Status *
              </label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as BankAccountStatus })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.BankAccount.statuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Remarks / Notes
            </label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.BankAccount.remarks.maxLength}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              placeholder="Optional notes (e.g. primary billing account, OD limit details...)"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={saving}
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-black hover:bg-red-600 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Saving...' : editing ? 'Save Bank Account' : 'Add Bank Account'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        title="Delete Bank Account"
        subtitle="This action cannot be undone."
        onClose={() => !deleting && setDeleteTarget(null)}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          {deleteError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {deleteError}
            </div>
          )}
          <p className="text-sm text-slate-700">
            Remove{' '}
            <span className="font-semibold text-slate-900">{deleteTarget?.bankName}</span>{' '}
            (<span className="font-mono">{deleteTarget?.accountNumber}</span>)?
          </p>
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="px-4 py-2 text-xs font-semibold text-white bg-black hover:bg-red-600 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              {deleting ? 'Deleting...' : 'Delete Account'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Manual Credit / Debit Entry Modal */}
      <Modal
        open={Boolean(adjustTarget)}
        title={adjustMode === 'CREDIT' ? 'Credit Entry' : 'Debit Entry'}
        subtitle={
          adjustTarget
            ? `${buildBankAccountLabel(adjustTarget)} · Current Balance: ${formatCurrency(adjustTarget.openingBalance, currency)}`
            : ''
        }
        onClose={() => !adjustSaving && setAdjustTarget(null)}
        maxWidth="max-w-md"
      >
        {adjustTarget && (
          <form onSubmit={handleConfirmAdjust} className="space-y-4">
            {adjustError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                {adjustError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Transaction Type *
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAdjustMode('CREDIT');
                    setAdjustError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                    adjustMode === 'CREDIT'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <ArrowDownLeft className="w-3.5 h-3.5" />
                  <span>Credit (+)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdjustMode('DEBIT');
                    setAdjustError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                    adjustMode === 'DEBIT'
                      ? 'bg-red-600 text-white border-red-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>Debit (−)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Transaction Date *
                </label>
                <input
                  type="date"
                  required
                  value={adjustDate}
                  onChange={(e) => setAdjustDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Amount ({currency}) *
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  autoFocus
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Mode
                </label>
                <select
                  value={adjustPaymentMode}
                  onChange={(e) => setAdjustPaymentMode(e.target.value as PaymentMode)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {BLUEPRINT_LIMITS.BankTransaction.paymentModes.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reference / Cheque No
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.BankTransaction.referenceNo.maxLength}
                  value={adjustRefNo}
                  onChange={(e) => setAdjustRefNo(e.target.value)}
                  placeholder="Optional UTR / Ref"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Particulars / Description
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.BankTransaction.description.maxLength}
                value={adjustDescription}
                onChange={(e) => setAdjustDescription(e.target.value)}
                placeholder={
                  adjustMode === 'CREDIT'
                    ? 'e.g. Client receipt, cash banked, bank interest...'
                    : 'e.g. Bank charges, NEFT transfer, self cheque...'
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <Users className="w-3.5 h-3.5 text-slate-500" />
                  <span>Select Operator (Visibility)</span>
                </label>
                {adjustOperatorIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAdjustOperatorIds([])}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Clear selection
                  </button>
                )}
              </div>

              {operatorsLoading ? (
                <div className="text-xs text-slate-500 py-1">Loading operators...</div>
              ) : operatorsError ? (
                <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                  {operatorsError}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setAdjustOperatorIds([])}
                    aria-pressed={adjustOperatorIds.length === 0}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                      adjustOperatorIds.length === 0
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {adjustOperatorIds.length === 0 && <Check className="w-3 h-3" />}
                    <span>None (Admin Only)</span>
                  </button>

                  {operators.map((op) => {
                    const selected = adjustOperatorIds.includes(op.id);
                    return (
                      <button
                        key={op.id}
                        type="button"
                        onClick={() => toggleAdjustOperator(op.id)}
                        aria-pressed={selected}
                        title={op.email ? `${op.name} (${op.email})` : op.name}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {selected && <Check className="w-3 h-3" />}
                        <span>{op.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <p className="text-[11px] text-slate-500 mt-1.5">
                {operators.length === 0 && !operatorsLoading
                  ? 'No operators added yet. Entry will be visible to Admin only.'
                  : adjustOperatorIds.length === 0
                    ? 'Admin only — hidden from all operator accounts.'
                    : `Only the selected operator${adjustOperatorIds.length === 1 ? '' : 's'} will see this ${adjustMode === 'CREDIT' ? 'credited' : 'debited'} balance.`}
              </p>
            </div>

            {(() => {
              const currentBal = Number(adjustTarget.openingBalance) || 0;
              const enteredAmt = Math.max(0, round2(Number(adjustAmount || 0) || 0));
              const nextBal =
                adjustMode === 'CREDIT'
                  ? round2(currentBal + enteredAmt)
                  : round2(currentBal - enteredAmt);
              const isOverdraft = nextBal < -0.005;
              return (
                <div className="grid grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
                  <div>
                    <div className="text-[11px] text-slate-500">Current Balance</div>
                    <div className="text-sm font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                      {formatCurrency(currentBal, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">
                      {adjustMode === 'CREDIT' ? 'Credit (+)' : 'Debit (−)'}
                    </div>
                    <div
                      className={`text-sm font-mono tabular-nums font-medium mt-0.5 ${
                        adjustMode === 'CREDIT' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {adjustMode === 'CREDIT' ? '+' : '−'}
                      {formatCurrency(enteredAmt, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">New Balance</div>
                    <div
                      className={`text-sm font-mono tabular-nums font-bold mt-0.5 ${
                        isOverdraft ? 'text-red-700' : 'text-slate-900'
                      }`}
                    >
                      {formatCurrency(nextBal, currency)}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={adjustSaving}
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={adjustSaving}
                className={`px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 rounded-md transition-colors cursor-pointer ${
                  adjustMode === 'CREDIT'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-black hover:bg-red-600'
                }`}
              >
                {adjustSaving
                  ? 'Saving...'
                  : adjustMode === 'CREDIT'
                    ? 'Confirm Credit'
                    : 'Confirm Debit'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
