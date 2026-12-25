import * as XLSX from 'xlsx';
import { formatDisplayDate, todayIsoDate } from './format';
import { BLUEPRINT_LIMITS } from './validation';
import { computeSdWithdrawalReminder } from './sdReminder';
import type { GstSummaryData, GstTdsSummaryData } from './gstSummary';
import type { IncomeTaxSummaryData, LabourCessSummaryData } from './taxCessSummary';
import type {
  BankAccountExportRow,
  BankStatementExportRow,
  EarnestMoney,
  FirmDocument,
  InventoryItem,
  Invoice,
  LabourPayment,
  Loan,
  LoanExpense,
  ProjectBill,
  ProjectExpense,
  PurchaseOrder,
  SecurityDeposit,
  VendorBalanceSummary,
  VendorTransaction,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';

function saveWorkbook(sheets: { name: string; rows: (string | number)[][] }[], filename: string): void {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    const colWidths = (s.rows[0] ?? []).map((_, colIdx) => {
      const maxLen = s.rows.reduce((max, row) => {
        const val = row[colIdx];
        const len = val === undefined || val === null ? 0 : String(val).length;
        return Math.max(max, len);
      }, 10);
      return { wch: Math.min(42, maxLen + 4) };
    });
    ws['!cols'] = colWidths;
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  XLSX.writeFile(wb, filename);
}

export function exportSecurityDepositsExcel(
  workspace: WorkspaceProfile | null,
  entries: SecurityDeposit[],
  invoices: Invoice[] = [],
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const totalBill = entries.reduce((s, e) => s + e.totalBillValue, 0);
  const totalSecurity = entries.reduce((s, e) => s + e.securityAmount, 0);

  const rows: (string | number)[][] = [
    [
      'Work Order No',
      'P.O. Number',
      'Circle Name',
      'Name of Sub-Division',
      'Date of Commencement',
      'Date of Completion (Invoice/SD)',
      'Withdrawal Due Date',
      'C.B No',
      'CB Date',
      'MB Page No',
      `Total Bill Value of Work (${currency})`,
      `10% Security Amount (${currency})`,
      'Status',
      'Remarks',
    ],
    ...entries.map((e) => {
      const rem = computeSdWithdrawalReminder(e, invoices);
      return [
        e.workOrderNo || '-',
        e.poNumber || '-',
        rem.circleName || '-',
        e.subDivisionName || '-',
        e.commencementDate || '-',
        rem.completionDate || '-',
        rem.dueDate || '-',
        e.cbNo || '-',
        e.cbDate || '-',
        e.mbPageNo || '-',
        e.totalBillValue,
        e.securityAmount,
        e.status,
        e.remarks || '',
      ];
    }),
    ['TOTAL', '', '', `${entries.length} Entries`, '', '', '', '', '', '', totalBill, totalSecurity, '', ''],
  ];

  saveWorkbook(
    [{ name: 'SD Money', rows }],
    `security-money-deposit-${todayIsoDate()}.xlsx`,
  );
}

export function exportWorkOrdersAndPosExcel(
  workspace: WorkspaceProfile | null,
  workOrders: WorkOrder[],
  purchaseOrders: PurchaseOrder[],
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const woRows: (string | number)[][] = [
    [
      'Work Order No',
      'Work Order Date',
      'P.O. No',
      'P.O. Date',
      'Title',
      'Client',
      'Start Date',
      'Target Date',
      'Status',
      `Contract Value (${currency})`,
      'Notes',
    ],
    ...workOrders.map((w) => [
      w.workOrderNo,
      w.workOrderDate || w.startDate,
      w.poNumber || '-',
      w.poDate || '-',
      w.title,
      w.clientName,
      w.startDate,
      w.targetDate,
      w.status,
      w.contractValue,
      w.notes,
    ]),
  ];

  const sheets: { name: string; rows: (string | number)[][] }[] = [
    { name: 'Work Orders', rows: woRows },
  ];

  if (purchaseOrders.length > 0) {
    const poRows: (string | number)[][] = [
      ['P.O. Number', 'P.O. Date', 'Work Order No', 'Description', 'Status', `P.O. Amount (${currency})`],
      ...purchaseOrders.map((p) => [
        p.poNumber,
        p.poDate,
        p.workOrderNo,
        p.description,
        p.status,
        p.poAmount,
      ]),
    ];
    sheets.push({ name: 'Purchase Orders', rows: poRows });
  }

  saveWorkbook(sheets, `work-orders-${todayIsoDate()}.xlsx`);
}

export function exportEarnestMoneyExcel(
  workspace: WorkspaceProfile | null,
  entries: EarnestMoney[],
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const rows: (string | number)[][] = [
    [
      'Work Order No',
      'Instrument No',
      'Deposit Date',
      `Deposited (${currency})`,
      'Withdrawal Date',
      `Withdrawn (${currency})`,
      `Remaining Held (${currency})`,
      'Status',
      'Remarks',
    ],
    ...entries.map((e) => [
      e.workOrderNo,
      e.instrumentNo,
      e.depositDate,
      e.depositedAmount,
      e.withdrawalDate || '-',
      e.withdrawnAmount,
      e.depositedAmount - e.withdrawnAmount,
      e.status,
      e.remarks,
    ]),
  ];
  saveWorkbook([{ name: 'Earnest Money (EMD)', rows }], `earnest-money-${todayIsoDate()}.xlsx`);
}

export function exportInventoryExcel(
  workspace: WorkspaceProfile | null,
  items: InventoryItem[],
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const rows: (string | number)[][] = [
    [
      'SKU',
      'Material Name',
      'Category',
      'Work Order No',
      'Quantity',
      'Unit',
      'Min Threshold',
      'Condition',
      `Unit Cost (${currency})`,
      `Total Value (${currency})`,
      'Last Updated',
    ],
    ...items.map((i) => [
      i.sku,
      i.name,
      i.category,
      i.workOrderNo || 'General',
      i.quantity,
      i.unit,
      i.minThreshold,
      i.quantity <= 0 ? 'Out of Stock' : i.quantity <= i.minThreshold ? 'Low Stock' : 'Nominal',
      i.unitCost,
      i.quantity * i.unitCost,
      i.lastUpdatedDate,
    ]),
  ];
  saveWorkbook([{ name: 'Inventory', rows }], `inventory-${todayIsoDate()}.xlsx`);
}

export function exportLabourPaymentsExcel(
  workspace: WorkspaceProfile | null,
  payments: LabourPayment[],
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const totalAmt = payments.reduce((s, p) => s + p.totalAmount, 0);
  const totalInit = payments.reduce((s, p) => s + p.initialPaid, 0);
  const totalBalPaid = payments.reduce((s, p) => s + p.balancePaidAmount, 0);
  const totalAmount = payments.reduce((s, p) => s + p.netPaid, 0);
  const totalBal = payments.reduce((s, p) => s + p.balanceAmount, 0);
  const rows: (string | number)[][] = [
    [
      'Work Order No',
      'Worker',
      'Trade',
      `Total Amount (${currency})`,
      '1st Payment Date',
      '1st Voucher No',
      `1st Amount Paid (${currency})`,
      'Balance Payment Dates',
      'Balance Voucher Nos',
      'Balance Installments Breakdown',
      `Total Balance Paid (${currency})`,
      `Total Paid (${currency})`,
      `Remaining Balance (${currency})`,
      'Payment Mode',
    ],
    ...payments.map((p) => [
      p.workOrderNo,
      p.workerName,
      p.trade,
      p.totalAmount,
      p.paymentDate,
      p.voucherNo || '-',
      p.initialPaid,
      p.balancePayments.length > 0
        ? p.balancePayments.map((bp) => bp.paymentDate || '-').join(', ')
        : '-',
      p.balancePayments.length > 0
        ? p.balancePayments.map((bp) => bp.voucherNo || '-').join(', ')
        : '-',
      p.balancePayments.length > 0
        ? p.balancePayments
            .map((bp) => `${bp.paymentDate || '-'} (${bp.voucherNo || '-'}): ${bp.amount}`)
            .join('; ')
        : '-',
      p.balancePaidAmount,
      p.netPaid,
      p.balanceAmount,
      p.paymentMode,
    ]),
    [
      'TOTAL',
      `${payments.length} Entries`,
      '',
      totalAmt,
      '',
      '',
      totalInit,
      '',
      '',
      '',
      totalBalPaid,
      totalAmount,
      totalBal,
      '',
    ],
  ];
  saveWorkbook([{ name: 'Labour Payments', rows }], `labour-payments-${todayIsoDate()}.xlsx`);
}

export function exportVendorLedgerExcel(
  workspace: WorkspaceProfile | null,
  summaries: VendorBalanceSummary[],
  transactions: VendorTransaction[],
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const sumRows: (string | number)[][] = [
    [
      'Vendor Name',
      'Category',
      'Contact Person',
      'GST / Tax ID',
      `Opening Balance (${currency})`,
      `Base Value (${currency})`,
      `GST 18% (${currency})`,
      `Total Amount (${currency})`,
      `Payments Done (${currency})`,
      `Remaining Balance (${currency})`,
    ],
    ...summaries.map((s) => [
      s.vendor.vendorName,
      s.vendor.category,
      s.vendor.contactPerson,
      s.vendor.gstOrTaxId,
      s.vendor.openingBalance,
      s.totalBasePurchased,
      s.totalGstAmount,
      s.totalPurchased,
      s.totalPaid,
      s.remainingBalance,
    ]),
  ];

  const txRows: (string | number)[][] = [
    [
      'Date',
      'Vendor Name',
      'Entry Type',
      'Bill / Ref No',
      'Work Order No',
      'Mode',
      `Base Value (${currency})`,
      `GST 18% (${currency})`,
      `Total Amount (${currency})`,
      `Payment Amount (${currency})`,
      'Description',
    ],
    ...transactions.map((t) => [
      t.txDate,
      t.vendorName,
      t.txType,
      t.referenceNo,
      t.workOrderNo || '-',
      t.paymentMode,
      t.txType === 'Purchase' ? t.baseAmount : 0,
      t.txType === 'Purchase' ? t.gstAmount : 0,
      t.txType === 'Purchase' ? t.amount : 0,
      t.txType === 'Payment' ? t.amount : 0,
      t.description,
    ]),
  ];

  saveWorkbook(
    [
      { name: 'Vendor Balances', rows: sumRows },
      { name: 'Vendor Transactions', rows: txRows },
    ],
    `vendor-ledger-${todayIsoDate()}.xlsx`,
  );
}

function resolveExpenseClientName(expense: ProjectExpense, workOrders: WorkOrder[]): string {
  if (expense.workOrderId) {
    const byId = workOrders.find((w) => w.id === expense.workOrderId);
    if (byId) return byId.clientName || byId.title || byId.workOrderNo;
  }
  if (expense.workOrderNo) {
    const byNo = workOrders.find((w) => w.workOrderNo === expense.workOrderNo);
    if (byNo) return byNo.clientName || byNo.title || byNo.workOrderNo;
    return expense.workOrderNo;
  }
  return 'General';
}

export function exportProjectExpensesExcel(
  workspace: WorkspaceProfile | null,
  expenses: ProjectExpense[],
  workOrders: WorkOrder[] = [],
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const total = expenses.reduce((s, e) => s + e.amount, 0);
  const rows: (string | number)[][] = [
    [
      'Expense Date',
      'Client Name',
      'Category',
      'Title / Particulars',
      'Paid To',
      `Amount (${currency})`,
      'Payment Mode',
      'Status',
      'Voucher No',
      'Remarks',
    ],
    ...expenses.map((e) => [
      e.expenseDate,
      resolveExpenseClientName(e, workOrders),
      e.category,
      e.title,
      e.paidTo || '-',
      e.amount,
      e.paymentMode,
      e.status === 'Unpaid' ? 'Unpaid' : 'Paid',
      e.voucherNo || '-',
      e.remarks || '',
    ]),
    ['TOTAL', `${expenses.length} Entries`, '', '', '', total, '', '', '', ''],
  ];
  saveWorkbook([{ name: 'Project Expenses', rows }], `project-expenses-${todayIsoDate()}.xlsx`);
}

export function exportLoansExcel(
  workspace: WorkspaceProfile | null,
  loans: Loan[],
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const totalLoan = loans.reduce((s, l) => s + l.loanAmount, 0);
  const totalPaid = loans.reduce((s, l) => s + l.paidAmount, 0);
  const totalRemaining = totalLoan - totalPaid;

  const rows: (string | number)[][] = [
    [
      'Loan Date',
      'Name of Borrower',
      'Payment Type',
      `Loan Amount (${currency})`,
      'Repayment Dates',
      'Payment Modes',
      'Repayments Breakdown',
      `Total Paid Back (${currency})`,
      `Remaining Balance (${currency})`,
      'Payment Details',
      'Status',
    ],
    ...loans.map((l) => [
      l.loanDate,
      l.borrowerName,
      l.status === 'Paid' || (l.loanAmount > 0 && l.paidAmount >= l.loanAmount)
        ? 'Full Payment'
        : l.paidAmount > 0 || l.status === 'Partially Paid'
          ? 'Part Payment'
          : 'Unpaid',
      l.loanAmount,
      l.repayments.length > 0 ? l.repayments.map((r) => r.paidDate).join(', ') : '-',
      l.repayments.length > 0 ? l.repayments.map((r) => r.paymentMode).join(', ') : '-',
      l.repayments.length > 0
        ? l.repayments.map((r) => `${r.paidDate} (${r.paymentMode}): ${r.amount}`).join('; ')
        : '-',
      l.paidAmount,
      l.loanAmount - l.paidAmount,
      l.paymentDetails || '',
      l.status,
    ]),
    ['TOTAL', `${loans.length} Loans`, '', totalLoan, '', '', '', totalPaid, totalRemaining, '', ''],
  ];
  saveWorkbook([{ name: 'Loans Register', rows }], `loans-register-${todayIsoDate()}.xlsx`);
}

function computeLoanExpenseRunningBalances(
  loans: Loan[],
  allExpenses: LoanExpense[],
): Map<string, number> {
  const loanById = new Map<string, Loan>();
  for (const l of loans) loanById.set(l.id, l);

  const grouped = new Map<string, LoanExpense[]>();
  for (const exp of allExpenses) {
    const list = grouped.get(exp.loanId) ?? [];
    list.push(exp);
    grouped.set(exp.loanId, list);
  }

  const map = new Map<string, number>();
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
}

export function exportLoanExpensesExcel(
  workspace: WorkspaceProfile | null,
  loans: Loan[],
  expenses: LoanExpense[],
  allExpensesForBalance: LoanExpense[] = expenses,
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const loanById = new Map<string, Loan>();
  for (const l of loans) loanById.set(l.id, l);

  const runningBalances = computeLoanExpenseRunningBalances(loans, allExpensesForBalance);
  const sortedExpenses = [...expenses].sort((a, b) => {
    const dCmp = b.expenseDate.localeCompare(a.expenseDate);
    return dCmp !== 0 ? dCmp : b.id.localeCompare(a.id);
  });

  const totalSpent =
    Math.round(sortedExpenses.reduce((s, e) => s + e.amount, 0) * 100) / 100;

  // Sheet 1: Detailed Entries
  const detailRows: (string | number)[][] = [
    [
      'Expense Date',
      'Loan / Borrower',
      `Loan Amount (${currency})`,
      'Client Name',
      'Payment Type',
      'Expense Title / Particulars',
      'Payment Mode',
      'Remarks',
      `Amount Spent (${currency})`,
      `Remaining Balance (${currency})`,
    ],
    ...sortedExpenses.map((e) => [
      e.expenseDate,
      e.borrowerName,
      loanById.get(e.loanId)?.loanAmount ?? 0,
      e.clientName,
      e.expenseType,
      e.title || e.expenseType || '-',
      e.paymentMode,
      e.remarks || '',
      e.amount,
      runningBalances.get(e.id) ?? 0,
    ]),
    ['TOTAL', `${sortedExpenses.length} Entries`, '', '', '', '', '', '', totalSpent, ''],
  ];

  // Sheet 2: Summary by Loan
  const statsByLoan = new Map<string, { count: number; spent: number }>();
  for (const e of sortedExpenses) {
    const prev = statsByLoan.get(e.loanId) ?? { count: 0, spent: 0 };
    prev.count += 1;
    prev.spent = Math.round((prev.spent + e.amount) * 100) / 100;
    statsByLoan.set(e.loanId, prev);
  }
  const allSpentByLoan = new Map<string, number>();
  for (const e of allExpensesForBalance) {
    allSpentByLoan.set(
      e.loanId,
      Math.round(((allSpentByLoan.get(e.loanId) ?? 0) + e.amount) * 100) / 100,
    );
  }

  const loanSummaryList = loans.map((l) => {
    const st = statsByLoan.get(l.id) ?? { count: 0, spent: 0 };
    const totalSpentOnLoan = allSpentByLoan.get(l.id) ?? 0;
    const remaining = Math.round((l.loanAmount - totalSpentOnLoan) * 100) / 100;
    return { loan: l, count: st.count, scopedSpent: st.spent, totalSpentOnLoan, remaining };
  });
  const totalPool =
    Math.round(loanSummaryList.reduce((s, x) => s + x.loan.loanAmount, 0) * 100) / 100;
  const totalAllSpentOnPool =
    Math.round(loanSummaryList.reduce((s, x) => s + x.totalSpentOnLoan, 0) * 100) / 100;
  const totalRemainingPool = Math.round((totalPool - totalAllSpentOnPool) * 100) / 100;

  const loanSummaryRows: (string | number)[][] = [
    [
      'Loan / Borrower',
      'Loan Date',
      `Loan Amount (${currency})`,
      'Expenses Count',
      `Total Spent (${currency})`,
      `Remaining Balance (${currency})`,
      'Loan Status',
    ],
    ...loanSummaryList.map((x) => [
      x.loan.borrowerName,
      x.loan.loanDate,
      x.loan.loanAmount,
      x.count,
      x.scopedSpent,
      x.remaining,
      x.loan.status,
    ]),
    [
      'TOTAL',
      `${loanSummaryList.length} Loans`,
      totalPool,
      sortedExpenses.length,
      totalSpent,
      totalRemainingPool,
      '',
    ],
  ];

  // Sheet 3: Summary by Payment Type
  const statsByType = new Map<string, { count: number; spent: number }>();
  for (const e of sortedExpenses) {
    const prev = statsByType.get(e.expenseType) ?? { count: 0, spent: 0 };
    prev.count += 1;
    prev.spent = Math.round((prev.spent + e.amount) * 100) / 100;
    statsByType.set(e.expenseType, prev);
  }
  const typeRows: (string | number)[][] = [
    ['Payment Type', 'Entries', `Total Spent (${currency})`],
    ...Array.from(statsByType.entries())
      .sort((a, b) => b[1].spent - a[1].spent)
      .map(([type, st]) => [type, st.count, st.spent]),
    ['TOTAL', sortedExpenses.length, totalSpent],
  ];

  saveWorkbook(
    [
      { name: 'Loan Expenses', rows: detailRows },
      { name: 'Summary by Loan', rows: loanSummaryRows },
      { name: 'Summary by Type', rows: typeRows },
    ],
    `loan-expenses-${todayIsoDate()}.xlsx`,
  );
}

export function exportBorrowerDetailExcel(
  workspace: WorkspaceProfile | null,
  borrowerName: string,
  borrowerLoans: Loan[],
  borrowerExpenses: LoanExpense[],
  allExpensesForBalance: LoanExpense[] = borrowerExpenses,
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const runningBalances = computeLoanExpenseRunningBalances(
    borrowerLoans,
    allExpensesForBalance,
  );
  const spentByLoan = new Map<string, number>();
  for (const exp of allExpensesForBalance) {
    spentByLoan.set(
      exp.loanId,
      Math.round(((spentByLoan.get(exp.loanId) ?? 0) + exp.amount) * 100) / 100,
    );
  }

  const sortedLoans = [...borrowerLoans].sort((a, b) =>
    b.loanDate.localeCompare(a.loanDate),
  );
  const sortedExpenses = [...borrowerExpenses].sort((a, b) => {
    const dCmp = b.expenseDate.localeCompare(a.expenseDate);
    return dCmp !== 0 ? dCmp : b.id.localeCompare(a.id);
  });

  const receiveDates = Array.from(new Set(sortedLoans.map((l) => l.loanDate))).sort();
  const totalLoanAmount =
    Math.round(sortedLoans.reduce((s, l) => s + l.loanAmount, 0) * 100) / 100;
  const totalPaidBack =
    Math.round(sortedLoans.reduce((s, l) => s + l.paidAmount, 0) * 100) / 100;
  const repaymentDue =
    Math.round(Math.max(0, totalLoanAmount - totalPaidBack) * 100) / 100;
  const totalSpendAmount =
    Math.round(sortedExpenses.reduce((s, e) => s + e.amount, 0) * 100) / 100;
  const remainingBalance =
    Math.round((totalLoanAmount - totalSpendAmount) * 100) / 100;

  const getPaymentTypeLabel = (loan: Loan) => {
    if (loan.repayments.length === 0) return 'Unpaid';
    return loan.paidAmount >= loan.loanAmount ? 'Full Payment' : 'Part Payment';
  };

  const byPaymentType = new Map<string, { count: number; amount: number }>();
  const byMode = new Map<string, number>();
  for (const exp of sortedExpenses) {
    const prev = byPaymentType.get(exp.expenseType) ?? { count: 0, amount: 0 };
    prev.count += 1;
    prev.amount = Math.round((prev.amount + exp.amount) * 100) / 100;
    byPaymentType.set(exp.expenseType, prev);

    const modeKey = exp.paymentMode || 'Cash';
    byMode.set(
      modeKey,
      Math.round(((byMode.get(modeKey) ?? 0) + exp.amount) * 100) / 100,
    );
  }

  const summaryRows: (string | number)[][] = [
    ['Borrower Detail Summary', borrowerName],
    ['Loan Receive Date(s)', receiveDates.join(', ') || '-'],
    [`Total Loan Amount (${currency})`, totalLoanAmount],
    [`Total Spend Amount (${currency})`, totalSpendAmount],
    [`Remaining Balance (${currency})`, remainingBalance],
    [`Total Paid Back (${currency})`, totalPaidBack],
    [`Repayment Due (${currency})`, repaymentDue],
    ['Total Loans', sortedLoans.length],
    ['Total Spend Entries', sortedExpenses.length],
    [],
    ['LOAN RECORDS & PAYMENT TYPES'],
    [
      'Loan Receive Date',
      `Loan Amount (${currency})`,
      'Receive Mode',
      'Bank Account',
      'Payment Type',
      `Spend Amount (${currency})`,
      `Remaining Balance (${currency})`,
      `Paid Back (${currency})`,
      'Status',
    ],
    ...sortedLoans.map((loan) => {
      const spent = spentByLoan.get(loan.id) ?? 0;
      const spendRem = Math.round((loan.loanAmount - spent) * 100) / 100;
      return [
        loan.loanDate,
        loan.loanAmount,
        loan.paymentMode || 'Bank Transfer',
        loan.bankAccountName || '-',
        getPaymentTypeLabel(loan),
        spent,
        spendRem,
        loan.paidAmount,
        loan.status,
      ];
    }),
    [],
    ['SPEND BY PAYMENT TYPES'],
    ['Payment Type', 'Entries', `Spend Amount (${currency})`],
    ...Array.from(byPaymentType.entries())
      .sort((a, b) => b[1].amount - a[1].amount)
      .map(([type, info]) => [type, info.count, info.amount]),
    [],
    ['SPEND BY PAYMENT MODES'],
    ['Payment Mode', `Spend Amount (${currency})`],
    ...Array.from(byMode.entries()).map(([mode, amount]) => [mode, amount]),
  ];

  const spendHistoryRows: (string | number)[][] = [
    [
      'Spend Date',
      'Client Name',
      'Payment Type',
      'Particulars',
      'Paid To',
      'Payment Mode',
      'Bank Account',
      'Remarks',
      `Spend Amount (${currency})`,
      `Remaining Balance (${currency})`,
    ],
    ...sortedExpenses.map((exp) => [
      exp.expenseDate,
      exp.clientName,
      exp.expenseType,
      exp.title || exp.expenseType,
      exp.paidTo || '-',
      exp.paymentMode,
      exp.bankAccountName || '-',
      exp.remarks || '',
      exp.amount,
      runningBalances.get(exp.id) ?? 0,
    ]),
    [
      'TOTAL',
      `${sortedExpenses.length} Entries`,
      '',
      '',
      '',
      '',
      '',
      '',
      totalSpendAmount,
      remainingBalance,
    ],
  ];

  const safeBorrower =
    borrowerName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'borrower';

  saveWorkbook(
    [
      { name: 'Detailed Spend History', rows: spendHistoryRows },
      { name: 'Borrower Summary & Loans', rows: summaryRows },
    ],
    `borrower-detail-${safeBorrower}-${todayIsoDate()}.xlsx`,
  );
}

export function exportFirmDocumentsExcel(
  _workspace: WorkspaceProfile | null,
  docs: FirmDocument[],
): void {
  const rows: (string | number)[][] = [
    [
      'Document Type',
      'Holder / Title',
      'Document / Certificate No.',
      'Issuing Authority',
      'Issue Date',
      'Expiry Date',
      'File Name',
      'File Type',
      'Remarks',
    ],
    ...docs.map((d) => [
      d.documentType,
      d.documentTitle || '-',
      d.documentNumber,
      d.issuingAuthority || '-',
      d.issueDate || '-',
      (BLUEPRINT_LIMITS.FirmDocument.noExpiryTypes as readonly string[]).includes(d.documentType) ||
      !d.expiryDate
        ? 'No Expiry'
        : d.expiryDate,
      d.fileName,
      d.fileType,
      d.remarks || '',
    ]),
  ];
  saveWorkbook([{ name: 'Official Documents', rows }], `firm-official-documents-${todayIsoDate()}.xlsx`);
}

export function exportExecutiveFinancialExcel(params: {
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  purchaseOrders: PurchaseOrder[];
  earnestMoney: EarnestMoney[];
  securityDeposits: SecurityDeposit[];
  inventoryItems: InventoryItem[];
  labourPayments: LabourPayment[];
  vendorSummaries: VendorBalanceSummary[];
  vendorTransactions: VendorTransaction[];
  projectExpenses?: ProjectExpense[];
  loans?: Loan[];
}): void {
  const currency = params.workspace?.currencyCode ?? 'INR';
  const projectExpenses = params.projectExpenses ?? [];
  const loans = params.loans ?? [];
  const summaryRows: (string | number)[][] = [
    ['Company', params.workspace?.companyName || 'Shiv Enterprise ERP'],
    ['Generated Date', todayIsoDate()],
    ['Currency', currency],
    [],
    ['Metric', 'Count', `Value (${currency})`],
    ['Work Orders Contract Value', params.workOrders.length, params.workOrders.reduce((s, w) => s + w.contractValue, 0)],
    ['Purchase Orders Issued', params.purchaseOrders.length, params.purchaseOrders.reduce((s, p) => s + p.poAmount, 0)],
    ['Earnest Money Held', params.earnestMoney.length, params.earnestMoney.reduce((s, e) => s + (e.depositedAmount - e.withdrawnAmount), 0)],
    ['SD Money Held', params.securityDeposits.length, params.securityDeposits.filter((e) => e.status === 'Held').reduce((s, e) => s + e.securityAmount, 0)],
    ['Inventory Valuation', params.inventoryItems.length, params.inventoryItems.reduce((s, i) => s + i.quantity * i.unitCost, 0)],
    ['Total Labour Paid', params.labourPayments.length, params.labourPayments.reduce((s, l) => s + l.netPaid, 0)],
    ['Project Expenses', projectExpenses.length, projectExpenses.reduce((s, e) => s + e.amount, 0)],
    ['Loans Outstanding', loans.length, loans.reduce((s, l) => s + (l.loanAmount - l.paidAmount), 0)],
    ['Vendor Remaining Payable', params.vendorSummaries.length, params.vendorSummaries.reduce((s, v) => s + v.remainingBalance, 0)],
  ];

  saveWorkbook(
    [
      { name: 'Executive Summary', rows: summaryRows },
      {
        name: 'Work Orders',
        rows: [
          ['Work Order No', 'Work Order Date', 'P.O. No', 'P.O. Date', 'Title', 'Client', 'Start', 'Target', 'Status', `Contract Value (${currency})`],
          ...params.workOrders.map((w) => [
            w.workOrderNo,
            w.workOrderDate || w.startDate,
            w.poNumber || '-',
            w.poDate || '-',
            w.title,
            w.clientName,
            w.startDate,
            w.targetDate,
            w.status,
            w.contractValue,
          ]),
        ],
      },
      {
        name: 'Purchase Orders',
        rows: [
          ['P.O. Number', 'P.O. Date', 'Work Order No', 'Status', `Amount (${currency})`, 'Description'],
          ...params.purchaseOrders.map((p) => [p.poNumber, p.poDate, p.workOrderNo, p.status, p.poAmount, p.description]),
        ],
      },
      {
        name: 'Earnest Money',
        rows: [
          ['Work Order No', 'Instrument', 'Deposit Date', 'Deposited', 'Withdrawal Date', 'Withdrawn', 'Held', 'Status'],
          ...params.earnestMoney.map((e) => [e.workOrderNo, e.instrumentNo, e.depositDate, e.depositedAmount, e.withdrawalDate || '-', e.withdrawnAmount, e.depositedAmount - e.withdrawnAmount, e.status]),
        ],
      },
      {
        name: 'SD Money',
        rows: [
          ['Work Order No', 'P.O. Number', 'Circle Name', 'Name of Sub-Division', 'Date of Commencement', 'Date of Completion', 'C.B No', 'CB Date', 'MB Page No', 'Total Bill Value', '10% Security Amount', 'Status'],
          ...params.securityDeposits.map((s) => [s.workOrderNo || '-', s.poNumber || '-', s.circleName || '-', s.subDivisionName || '-', s.commencementDate || '-', s.completionDate || '-', s.cbNo || '-', s.cbDate || '-', s.mbPageNo || '-', s.totalBillValue, s.securityAmount, s.status]),
        ],
      },
      {
        name: 'Inventory',
        rows: [
          ['SKU', 'Name', 'Category', 'WO Ref', 'Qty', 'Unit', 'Min', 'Unit Cost', 'Value'],
          ...params.inventoryItems.map((i) => [i.sku, i.name, i.category, i.workOrderNo || '-', i.quantity, i.unit, i.minThreshold, i.unitCost, i.quantity * i.unitCost]),
        ],
      },
      {
        name: 'Labour Payments',
        rows: [
          [
            'WO No',
            'Worker',
            'Trade',
            `Total Amount (${currency})`,
            '1st Payment Date',
            '1st Voucher No',
            `1st Amount Paid (${currency})`,
            'Balance Payment Dates',
            'Balance Voucher Nos',
            'Balance Installments Breakdown',
            `Balance Paid Amount (${currency})`,
            `Total Paid (${currency})`,
            `Balance (${currency})`,
            'Mode',
          ],
          ...params.labourPayments.map((l) => [
            l.workOrderNo,
            l.workerName,
            l.trade,
            l.totalAmount,
            l.paymentDate,
            l.voucherNo || '-',
            l.initialPaid,
            l.balancePayments.length > 0
              ? l.balancePayments.map((bp) => bp.paymentDate || '-').join(', ')
              : '-',
            l.balancePayments.length > 0
              ? l.balancePayments.map((bp) => bp.voucherNo || '-').join(', ')
              : '-',
            l.balancePayments.length > 0
              ? l.balancePayments
                  .map((bp) => `${bp.paymentDate || '-'} (${bp.voucherNo || '-'}): ${bp.amount}`)
                  .join('; ')
              : '-',
            l.balancePaidAmount,
            l.netPaid,
            l.balanceAmount,
            l.paymentMode,
          ]),
        ],
      },
      {
        name: 'Project Expenses',
        rows: [
          ['Expense Date', 'Client Name', 'Category', 'Title', 'Paid To', `Amount (${currency})`, 'Payment Mode', 'Status', 'Voucher No', 'Remarks'],
          ...projectExpenses.map((e) => [e.expenseDate, resolveExpenseClientName(e, params.workOrders), e.category, e.title, e.paidTo || '-', e.amount, e.paymentMode, e.status === 'Unpaid' ? 'Unpaid' : 'Paid', e.voucherNo || '-', e.remarks || '']),
        ],
      },
      {
        name: 'Loans Register',
        rows: [
          [
            'Loan Date',
            'Name of Borrower',
            'Payment Type',
            `Loan Amount (${currency})`,
            'Repayment Dates',
            'Payment Modes',
            'Repayments Breakdown',
            `Paid Amount (${currency})`,
            `Remaining (${currency})`,
            'Payment Details',
            'Status',
          ],
          ...loans.map((l) => [
            l.loanDate,
            l.borrowerName,
            l.status === 'Paid' || (l.loanAmount > 0 && l.paidAmount >= l.loanAmount)
              ? 'Full Payment'
              : l.paidAmount > 0 || l.status === 'Partially Paid'
                ? 'Part Payment'
                : 'Unpaid',
            l.loanAmount,
            l.repayments.length > 0 ? l.repayments.map((r) => r.paidDate).join(', ') : '-',
            l.repayments.length > 0 ? l.repayments.map((r) => r.paymentMode).join(', ') : '-',
            l.repayments.length > 0
              ? l.repayments.map((r) => `${r.paidDate} (${r.paymentMode}): ${r.amount}`).join('; ')
              : '-',
            l.paidAmount,
            l.loanAmount - l.paidAmount,
            l.paymentDetails || '',
            l.status,
          ]),
        ],
      },
      {
        name: 'Vendor Balances',
        rows: [
          ['Vendor', 'Opening', 'Base Value', 'GST 18%', 'Total Amount', 'Payments', 'Remaining'],
          ...params.vendorSummaries.map((v) => [
            v.vendor.vendorName,
            v.vendor.openingBalance,
            v.totalBasePurchased,
            v.totalGstAmount,
            v.totalPurchased,
            v.totalPaid,
            v.remainingBalance,
          ]),
        ],
      },
    ],
    `executive-financial-audit-${todayIsoDate()}.xlsx`,
  );
}

export function exportInvoicesExcel(
  workspace: WorkspaceProfile | null,
  invoices: Invoice[],
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const totalTaxable = invoices.reduce((s, i) => s + i.totalTaxableAmount, 0);
  const totalCgst = invoices.reduce((s, i) => s + i.totalCgstAmount, 0);
  const totalSgst = invoices.reduce((s, i) => s + i.totalSgstAmount, 0);
  const totalVal = invoices.reduce((s, i) => s + i.totalInvoiceValue, 0);
  const totalRounded = invoices.reduce((s, i) => s + i.roundedOffTotal, 0);

  const summaryRows: (string | number)[][] = [
    [
      'Invoice No',
      'Invoice Date',
      'Status',
      'Work Order No',
      'P.O. No',
      'P.O. Date',
      'Buyer Order No',
      'Buyer Order Date',
      'M.B No',
      'Page No',
      'Receipt Voucher No',
      'Receipt Voucher Date',
      'Date of Completion',
      'Supplier Name',
      'Supplier GSTIN',
      'Billed To Name',
      'Billed To Address',
      'Billed To GSTIN',
      'Billed To PAN',
      `Taxable Amount (${currency})`,
      `CGST (${currency})`,
      `SGST (${currency})`,
      `Invoice Value (${currency})`,
      `Rounded Off (${currency})`,
      'Amount In Words',
      'Bank Name',
      'Bank A/C No',
      'Bank IFSC',
    ],
    ...invoices.map((inv) => [
      inv.invoiceNo,
      formatDisplayDate(inv.invoiceDate),
      inv.status,
      inv.workOrderNo || '-',
      inv.poNo || '-',
      formatDisplayDate(inv.poDate),
      inv.buyersOrderNo || '-',
      formatDisplayDate(inv.buyersOrderDate),
      inv.mbNo || '-',
      inv.pageNo || '-',
      inv.receiptVoucherNo || '-',
      formatDisplayDate(inv.receiptVoucherDate),
      formatDisplayDate(inv.dateOfCompletion),
      inv.supplierName,
      inv.supplierGstin,
      inv.billedToName,
      inv.billedToAddress.replace(/\n/g, ', '),
      inv.billedToGstin,
      inv.billedToPan,
      inv.totalTaxableAmount,
      inv.totalCgstAmount,
      inv.totalSgstAmount,
      inv.totalInvoiceValue,
      inv.roundedOffTotal,
      inv.amountInWords,
      inv.bankName,
      inv.bankAccountNo,
      inv.bankIfsc,
    ]),
    [
      'TOTAL',
      '',
      '',
      `${invoices.length} Invoices`,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      totalTaxable,
      totalCgst,
      totalSgst,
      totalVal,
      totalRounded,
      '',
      '',
      '',
      '',
    ],
  ];

  const itemRows: (string | number)[][] = [
    [
      'Invoice No',
      'Invoice Date',
      'Sl. No',
      'Description of Services',
      'SAC',
      `Taxable Amount (${currency})`,
      'CGST Rate (%)',
      `CGST Amount (${currency})`,
      'SGST Rate (%)',
      `SGST Amount (${currency})`,
      `Line Total (${currency})`,
    ],
    ...invoices.flatMap((inv) =>
      inv.items.map((item, idx) => [
        inv.invoiceNo,
        formatDisplayDate(inv.invoiceDate),
        idx + 1,
        item.description,
        item.sac,
        item.taxableAmount,
        item.cgstRate,
        item.cgstAmount,
        item.sgstRate,
        item.sgstAmount,
        item.lineTotal,
      ]),
    ),
  ];

  saveWorkbook(
    [
      { name: 'APDCL Invoices', rows: summaryRows },
      { name: 'Invoice Line Items', rows: itemRows },
    ],
    `tax-invoices-${todayIsoDate()}.xlsx`,
  );
}

export function exportGstReportExcel(
  workspace: WorkspaceProfile | null,
  summary: GstSummaryData,
  gstTdsSummary?: GstTdsSummaryData,
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const { totals } = summary;

  const projectRows: (string | number)[][] = [
    [
      'Project / Work Order No',
      'Project Title',
      'Client',
      `Input Base Value (${currency})`,
      `Input GST 18% (${currency})`,
      `Input Total (${currency})`,
      `Output Taxable (${currency})`,
      `Output CGST (${currency})`,
      `Output SGST (${currency})`,
      `Total Output GST (${currency})`,
      `Output Total (${currency})`,
      `Net GST Out - In (${currency})`,
      `GST Paid (${currency})`,
      `Balance Due (${currency})`,
    ],
    ...summary.rows.map((r) => [
      r.workOrderNo,
      r.projectTitle,
      r.clientName || '-',
      r.inputBase,
      r.inputGst,
      r.inputTotal,
      r.outputTaxable,
      r.outputCgst,
      r.outputSgst,
      r.outputGst,
      r.outputTotal,
      r.netGst,
      r.gstPaid,
      r.gstBalanceDue,
    ]),
    [
      'TOTAL',
      '',
      '',
      totals.inputBase,
      totals.inputGst,
      totals.inputTotal,
      totals.outputTaxable,
      totals.outputCgst,
      totals.outputSgst,
      totals.outputGst,
      totals.outputTotal,
      totals.netGst,
      totals.gstPaid,
      totals.gstBalanceDue,
    ],
  ];

  const paymentRows: (string | number)[][] = [
    [
      'Payment Date',
      'Challan / Ref No',
      'Work Order No',
      'Payment Mode',
      `Amount Paid (${currency})`,
      'Remarks',
    ],
    ...summary.gstPayments.map((p) => [
      p.paymentDate,
      p.challanNo,
      p.workOrderNo || 'Unallocated',
      p.paymentMode,
      p.amount,
      p.remarks,
    ]),
  ];

  const outputRows: (string | number)[][] = [
    [
      'Invoice Date',
      'Invoice No',
      'Work Order No',
      'Billed To',
      'Client GSTIN',
      'Status',
      `Taxable Amount (${currency})`,
      `CGST (${currency})`,
      `SGST (${currency})`,
      `Output GST (${currency})`,
      `Invoice Total (${currency})`,
    ],
    ...summary.outputInvoices.map((inv) => [
      inv.invoiceDate,
      inv.invoiceNo,
      inv.workOrderNo || 'Unallocated',
      inv.billedToName,
      inv.billedToGstin || '-',
      inv.status,
      inv.totalTaxableAmount,
      inv.totalCgstAmount,
      inv.totalSgstAmount,
      inv.totalCgstAmount + inv.totalSgstAmount,
      inv.totalInvoiceValue,
    ]),
  ];

  const inputRows: (string | number)[][] = [
    [
      'Date',
      'Bill / Ref No',
      'Work Order No',
      'Vendor',
      'Description',
      `Base Value (${currency})`,
      `Input GST 18% (${currency})`,
      `Total Amount (${currency})`,
    ],
    ...summary.inputPurchases.map((tx) => [
      tx.txDate,
      tx.referenceNo,
      tx.workOrderNo || 'Unallocated',
      tx.vendorName,
      tx.description,
      tx.baseAmount,
      tx.gstAmount,
      tx.amount,
    ]),
  ];

  const sheets: { name: string; rows: (string | number)[][] }[] = [
    { name: 'Project GST Summary', rows: projectRows },
    { name: 'GST Payments', rows: paymentRows },
    { name: 'Output GST Invoices', rows: outputRows },
    { name: 'Input GST Purchases', rows: inputRows },
  ];

  if (gstTdsSummary) {
    const tdsTotals = gstTdsSummary.totals;
    const tdsInvoiceRows: (string | number)[][] = [
      [
        'Invoice Date',
        'Invoice No',
        'Work Order No',
        'Client / Billed To',
        'Status',
        `Taxable Amount (${currency})`,
        `1% CGST (${currency})`,
        `1% SGST (${currency})`,
        `Total 2% GST TDS (${currency})`,
        `Received in GST Portal (${currency})`,
        `Pending in GST Portal (${currency})`,
        'GST Portal Received Date(s)',
      ],
      ...gstTdsSummary.invoiceRows.map((row) => [
        row.invoice.invoiceDate,
        row.invoice.invoiceNo,
        row.invoice.workOrderNo || 'Unallocated',
        row.clientName || row.invoice.billedToName || '-',
        row.invoice.status,
        row.taxableAmount,
        row.cgstTds1Pct,
        row.sgstTds1Pct,
        row.totalTds2Pct,
        row.receivedTotal,
        row.pendingTotal,
        row.receipts.length > 0 ? row.receipts.map((r) => r.receivedDate).join(', ') : 'Pending',
      ]),
      [
        'TOTAL',
        `${tdsTotals.invoiceCount} Invoices`,
        '',
        '',
        '',
        tdsTotals.taxableAmount,
        tdsTotals.cgstTds1Pct,
        tdsTotals.sgstTds1Pct,
        tdsTotals.totalTds2Pct,
        tdsTotals.receivedTotal,
        tdsTotals.pendingTotal,
        '',
      ],
    ];
    sheets.push({ name: 'APDCL 1% CGST & SGST', rows: tdsInvoiceRows });

    const tdsReceiptRows: (string | number)[][] = [
      [
        'Received Date (GST Portal)',
        'Portal Ref / ARN',
        'Invoice No',
        'Work Order No',
        `1% CGST Received (${currency})`,
        `1% SGST Received (${currency})`,
        `Total Received (${currency})`,
        'Remarks',
      ],
      ...gstTdsSummary.receipts.map((r) => [
        r.receivedDate,
        r.portalReferenceNo || '-',
        r.invoiceNo || '-',
        r.workOrderNo || 'General / Unallocated',
        r.cgstTdsAmount,
        r.sgstTdsAmount,
        r.amount,
        r.remarks || '',
      ]),
      [
        'TOTAL',
        `${tdsTotals.receiptCount} Receipts`,
        '',
        '',
        tdsTotals.receivedCgst,
        tdsTotals.receivedSgst,
        tdsTotals.receivedTotal,
        '',
      ],
    ];
    sheets.push({ name: 'GST Portal Receipts', rows: tdsReceiptRows });
  }

  saveWorkbook(sheets, `gst-summary-${todayIsoDate()}.xlsx`);
}

export function exportIncomeTaxReportExcel(
  workspace: WorkspaceProfile | null,
  summary: IncomeTaxSummaryData,
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const { totals } = summary;

  const projectRows: (string | number)[][] = [
    [
      'Project / Work Order No',
      'Project Title',
      'Client',
      'Invoices',
      `Invoice Taxable Value (${currency})`,
      `Invoice 2% I.T (${currency})`,
      `TDS Recorded (${currency})`,
      `Challan / Tax Paid (${currency})`,
      `Refund Received (${currency})`,
      `Net Tax Accounted (${currency})`,
      `Pending 2% I.T Entry (${currency})`,
    ],
    ...summary.rows.map((r) => [
      r.workOrderNo,
      r.projectTitle,
      r.clientName || '-',
      r.invoiceCount,
      r.taxableValue,
      r.invoiceTds2Pct,
      r.recordedTds,
      r.challanPaid,
      r.refundReceived,
      r.netTaxAccounted,
      r.pendingTdsToRecord,
    ]),
    [
      'TOTAL',
      '',
      '',
      totals.invoiceCount,
      totals.taxableValue,
      totals.invoiceTds2Pct,
      totals.recordedTds,
      totals.challanPaid,
      totals.refundReceived,
      totals.netTaxAccounted,
      totals.pendingTdsToRecord,
    ],
  ];

  const recordRows: (string | number)[][] = [
    [
      'Record Date',
      'Financial Year',
      'Entry Type',
      'Work Order No',
      'Challan / Cert No',
      'PAN / TAN',
      `Taxable Value (${currency})`,
      `Amount (${currency})`,
      'Payment Mode',
      'Bank Account',
      'Remarks',
    ],
    ...summary.records.map((rec) => [
      rec.recordDate,
      rec.financialYear || '-',
      rec.recordType,
      rec.workOrderNo || 'General / Unallocated',
      rec.challanOrCertNo,
      rec.panOrTan || '-',
      rec.taxableValue,
      rec.amount,
      rec.recordType === 'TDS Deducted (Invoice)' ? 'Deducted at Source' : rec.paymentMode,
      rec.bankAccountName || '-',
      rec.remarks,
    ]),
  ];

  const invoiceRows: (string | number)[][] = [
    [
      'Invoice Date',
      'FY',
      'Invoice No',
      'Work Order No',
      'Client / Billed To',
      'Status',
      `Taxable Amount (${currency})`,
      `2% Income Tax (${currency})`,
      `Invoice Total (${currency})`,
    ],
    ...summary.invoiceRows.map((row) => [
      row.invoice.invoiceDate,
      row.financialYear || '-',
      row.invoice.invoiceNo,
      row.invoice.workOrderNo || 'Unallocated',
      row.clientName || row.invoice.billedToName || '-',
      row.invoice.status,
      row.taxableAmount,
      row.incomeTax2Pct,
      row.invoiceTotal,
    ]),
  ];

  saveWorkbook(
    [
      { name: 'Project Income Tax', rows: projectRows },
      { name: 'Income Tax Records', rows: recordRows },
      { name: 'Invoice 2% IT Auto', rows: invoiceRows },
    ],
    `income-tax-summary-${todayIsoDate()}.xlsx`,
  );
}

export function exportLabourCessReportExcel(
  workspace: WorkspaceProfile | null,
  summary: LabourCessSummaryData,
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const { totals } = summary;

  const projectRows: (string | number)[][] = [
    [
      'Project / Work Order No',
      'Project Title',
      'Client',
      'Invoices',
      `Gross Bill Value (${currency})`,
      `Invoice 1% L. Cess (${currency})`,
      `Cess Deducted Logged (${currency})`,
      `Challan / Dept Deposit (${currency})`,
      `Adjustment / Refund (${currency})`,
      `Net Cess Accounted (${currency})`,
      `Pending 1% Cess Entry (${currency})`,
    ],
    ...summary.rows.map((r) => [
      r.workOrderNo,
      r.projectTitle,
      r.clientName || '-',
      r.invoiceCount,
      r.grossBillValue,
      r.invoiceCess1Pct,
      r.recordedCess,
      r.challanDeposited,
      r.refundReceived,
      r.netCessAccounted,
      r.pendingCessToRecord,
    ]),
    [
      'TOTAL',
      '',
      '',
      totals.invoiceCount,
      totals.grossBillValue,
      totals.invoiceCess1Pct,
      totals.recordedCess,
      totals.challanDeposited,
      totals.refundReceived,
      totals.netCessAccounted,
      totals.pendingCessToRecord,
    ],
  ];

  const recordRows: (string | number)[][] = [
    [
      'Record Date',
      'Financial Year',
      'Entry Type',
      'Work Order No',
      'Challan / Ref No',
      'Department / Board',
      `Gross Bill Value (${currency})`,
      `Cess Amount (${currency})`,
      'Payment Mode',
      'Bank Account',
      'Remarks',
    ],
    ...summary.records.map((rec) => [
      rec.recordDate,
      rec.financialYear || '-',
      rec.recordType,
      rec.workOrderNo || 'General / Unallocated',
      rec.challanOrRefNo,
      rec.departmentName || '-',
      rec.grossBillValue,
      rec.amount,
      rec.recordType === 'Cess Deducted (Invoice)' ? 'Deducted at Source' : rec.paymentMode,
      rec.bankAccountName || '-',
      rec.remarks,
    ]),
  ];

  const invoiceRows: (string | number)[][] = [
    [
      'Invoice Date',
      'FY',
      'Invoice No',
      'Work Order No',
      'Client / Billed To',
      'Status',
      `Gross Invoice Total (${currency})`,
      `1% Labour Cess (${currency})`,
    ],
    ...summary.invoiceRows.map((row) => [
      row.invoice.invoiceDate,
      row.financialYear || '-',
      row.invoice.invoiceNo,
      row.invoice.workOrderNo || 'Unallocated',
      row.clientName || row.invoice.billedToName || '-',
      row.invoice.status,
      row.invoiceTotal,
      row.labourCess1Pct,
    ]),
  ];

  saveWorkbook(
    [
      { name: 'Project Labour Cess', rows: projectRows },
      { name: 'Labour Cess Records', rows: recordRows },
      { name: 'Invoice 1% Cess Auto', rows: invoiceRows },
    ],
    `labour-cess-summary-${todayIsoDate()}.xlsx`,
  );
}

export function exportProjectBillsExcel(
  _workspace: WorkspaceProfile | null,
  bills: ProjectBill[],
  workOrderDisplayMap?: Record<string, string>,
): void {
  const registerRows: (string | number)[][] = [
    [
      'Bill No',
      'Work Order No',
      'P.O. No',
      'Name of Work',
      'Book No',
      'Page No',
      'Line Items',
      'Sub Total (INR)',
      'CGST (INR)',
      'SGST (INR)',
      'Total Amt. (INR)',
      'SAY Rounded (INR)',
    ],
    ...bills.map((b) => [
      b.billNo,
      workOrderDisplayMap?.[b.id] || b.workOrderNo,
      b.poNo,
      b.nameOfWork,
      b.bookNo,
      b.pageNo,
      b.items.length,
      b.subTotal,
      b.cgstAmount,
      b.sgstAmount,
      b.totalAmount,
      b.roundedOffTotal,
    ]),
  ];

  const itemRows: (string | number)[][] = [
    [
      'Bill No',
      'Sl No.',
      'Description of Work',
      'Book No',
      'Page No',
      'Unit',
      'Qty',
      'Supply Unit Price',
      'Supply Total Amt.',
      'Erection Unit Price',
      'Erection Total Amt.',
      'Total',
    ],
    ...bills.flatMap((b) =>
      b.items.map((it) => [
        b.billNo,
        it.slNo,
        it.description,
        it.bookNo || b.bookNo,
        it.pageNo || b.pageNo,
        it.unit,
        it.qty,
        it.supplyUnitPrice,
        it.supplyTotalAmount,
        it.erectionUnitPrice,
        it.erectionTotalAmount,
        it.totalAmount,
      ]),
    ),
  ];

  saveWorkbook(
    [
      { name: 'Bills Register', rows: registerRows },
      { name: 'Bill Line Items', rows: itemRows },
    ],
    `project-bills-${todayIsoDate()}.xlsx`,
  );
}

export function exportBankAccountsExcel(
  workspace: WorkspaceProfile | null,
  accounts: BankAccountExportRow[],
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const totalBalance = accounts.reduce((s, a) => s + (Number(a.balance) || 0), 0);
  const activeBalance = accounts
    .filter((a) => a.status === 'Active')
    .reduce((s, a) => s + (Number(a.balance) || 0), 0);

  const rows: (string | number)[][] = [
    [
      'Bank Name',
      'Branch',
      'Account Holder Name',
      'Account Number',
      'IFSC Code',
      'Account Type',
      'UPI ID',
      'Status',
      `Balance (${currency})`,
      'Remarks',
    ],
    ...accounts.map((a) => [
      a.bankName,
      a.branchName || '-',
      a.accountHolderName,
      a.accountNumber,
      a.ifscCode,
      a.accountType,
      a.upiId || '-',
      a.status,
      Number(a.balance) || 0,
      a.remarks || '',
    ]),
    [
      'TOTAL',
      '',
      `${accounts.length} Accounts (Active: ${activeBalance.toFixed(2)})`,
      '',
      '',
      '',
      '',
      '',
      Math.round(totalBalance * 100) / 100,
      '',
    ],
  ];

  saveWorkbook([{ name: 'Bank Accounts', rows }], `bank-accounts-${todayIsoDate()}.xlsx`);
}

export function exportBankStatementExcel(
  workspace: WorkspaceProfile | null,
  entries: BankStatementExportRow[],
  summary?: {
    totalCredit: number;
    totalDebit: number;
    netMovement: number;
  },
): void {
  const currency = workspace?.currencyCode ?? 'INR';
  const totalDebit =
    summary?.totalDebit ??
    Math.round(entries.filter((r) => r.txType === 'Debit').reduce((s, r) => s + r.amount, 0) * 100) /
      100;
  const totalCredit =
    summary?.totalCredit ??
    Math.round(entries.filter((r) => r.txType === 'Credit').reduce((s, r) => s + r.amount, 0) * 100) /
      100;
  const netMovement = summary?.netMovement ?? Math.round((totalCredit - totalDebit) * 100) / 100;

  const rows: (string | number)[][] = [
    [
      'Date',
      'Bank Account',
      'Source',
      'Particulars',
      'Client Name',
      'Payment Mode',
      'Reference No',
      'Operators',
      `Debit (${currency})`,
      `Credit (${currency})`,
      `Balance After (${currency})`,
    ],
    ...entries.map((r) => [
      r.date || '-',
      r.bankAccountName,
      r.source,
      r.particulars || '-',
      r.clientName || '-',
      r.paymentMode || '-',
      r.referenceNo || '-',
      Array.isArray(r.operatorNames) && r.operatorNames.length > 0
        ? r.operatorNames.join(', ')
        : '-',
      r.txType === 'Debit' ? r.amount : '',
      r.txType === 'Credit' ? r.amount : '',
      typeof r.balanceAfter === 'number' ? r.balanceAfter : '',
    ]),
    [
      'TOTAL',
      '',
      `${entries.length} Transactions`,
      `Net Movement: ${netMovement >= 0 ? '+' : '-'}${Math.abs(netMovement).toFixed(2)}`,
      '',
      '',
      '',
      '',
      totalDebit,
      totalCredit,
      '',
    ],
  ];

  saveWorkbook([{ name: 'Bank Statement', rows }], `bank-statement-${todayIsoDate()}.xlsx`);
}



