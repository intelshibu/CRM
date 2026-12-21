import jsPDF, { GState } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDisplayDate, formatPdfCurrency, formatNumber, numberToIndianRupeesWords, todayIsoDate } from './format';
import { BLUEPRINT_LIMITS } from './validation';
import { computeSdWithdrawalReminder } from './sdReminder';
import type { GstSummaryData } from './gstSummary';
import type {
  CurrencyCode,
  EarnestMoney,
  FirmDocument,
  InventoryItem,
  Invoice,
  LabourPayment,
  Loan,
  LoanExpense,
  ProjectExpense,
  PurchaseOrder,
  SecurityDeposit,
  VendorBalanceSummary,
  VendorTransaction,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';

interface ReportMeta {
  workspace: WorkspaceProfile | null;
  reportTitle: string;
  subtitle?: string;
}

function createReportDoc(meta: ReportMeta): { doc: jsPDF; currency: CurrencyCode; startY: number } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const currency = meta.workspace?.currencyCode ?? 'INR';
  const companyName = meta.workspace?.companyName || 'Shiv Enterprise ERP';
  const companyAddress = meta.workspace?.companyAddress || '';

  // Top Header Band
  doc.setFillColor(15, 23, 42); // Slate 900
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 78, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(companyName, 40, 32);

  if (companyAddress) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(203, 213, 225);
    doc.text(companyAddress, 40, 48);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`Generated: ${todayIsoDate()}`, doc.internal.pageSize.getWidth() - 40, 32, {
    align: 'right',
  });
  doc.text(`Currency: ${currency}`, doc.internal.pageSize.getWidth() - 40, 48, {
    align: 'right',
  });

  // Report Title
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(meta.reportTitle, 40, 108);

  if (meta.subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(meta.subtitle, 40, 124);
  }

  return { doc, currency, startY: meta.subtitle ? 140 : 126 };
}

function addPageNumbers(doc: jsPDF): void {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 40, pageHeight - 22, { align: 'right' });
    doc.text('Shiv Enterprise ERP — Financial & Operations Report', 40, pageHeight - 22);
  }
}

function getLastY(doc: jsPDF, fallback: number): number {
  const withTable = doc as jsPDF & { lastAutoTable?: { finalY: number } };
  return (withTable.lastAutoTable?.finalY ?? fallback) + 22;
}

export function exportWorkOrdersAndPosPdf(
  workspace: WorkspaceProfile | null,
  workOrders: WorkOrder[],
  purchaseOrders: PurchaseOrder[],
  subtitle?: string,
): void {
  const poCount = workOrders.filter((w) => Boolean(w.poNumber)).length + purchaseOrders.length;
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'Work Orders & P.O. Register',
    subtitle: subtitle || `Total Work Orders: ${workOrders.length} · P.O. References: ${poCount}`,
  });

  const totalContract = workOrders.reduce((s, w) => s + w.contractValue, 0);

  autoTable(doc, {
    startY,
    head: [['WO No', 'WO Date', 'P.O. No', 'P.O. Date', 'Project Title', 'Client', 'Status', 'Contract Value']],
    body: [
      ...workOrders.map((w) => [
        w.workOrderNo,
        w.workOrderDate || w.startDate,
        w.poNumber || '-',
        w.poDate || '-',
        w.title,
        w.clientName,
        w.status,
        formatPdfCurrency(w.contractValue, currency),
      ]),
      ['TOTAL', `${workOrders.length} WOs`, '', '', '', '', '', formatPdfCurrency(totalContract, currency)],
    ],
    styles: { fontSize: 7.5, cellPadding: 4.5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: { 7: { halign: 'right' } },
  });

  if (purchaseOrders.length > 0) {
    const totalPo = purchaseOrders.reduce((s, p) => s + p.poAmount, 0);
    const poStartY = getLastY(doc, startY + 80);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Additional Purchase Orders (P.O. Number & Date Ledger)', 40, poStartY);

    autoTable(doc, {
      startY: poStartY + 10,
      head: [['P.O. Number', 'P.O. Date', 'Work Order No', 'Description', 'Status', 'P.O. Amount']],
      body: [
        ...purchaseOrders.map((p) => [
          p.poNumber,
          p.poDate,
          p.workOrderNo,
          p.description || '-',
          p.status,
          formatPdfCurrency(p.poAmount, currency),
        ]),
        ['TOTAL', `${purchaseOrders.length} POs`, '', '', '', formatPdfCurrency(totalPo, currency)],
      ],
      styles: { fontSize: 8.5, cellPadding: 5 },
      headStyles: { fillColor: [29, 78, 216], textColor: 255 },
      columnStyles: { 5: { halign: 'right' } },
    });
  }

  addPageNumbers(doc);
  doc.save(`work-orders-${todayIsoDate()}.pdf`);
}

export function exportEarnestMoneyPdf(
  workspace: WorkspaceProfile | null,
  entries: EarnestMoney[],
  subtitle?: string,
): void {
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'Earnest Money (EMD) Deposit & Withdrawal Report',
    subtitle: subtitle || `Total Entries: ${entries.length}`,
  });

  const totalDep = entries.reduce((s, e) => s + e.depositedAmount, 0);
  const totalWithdrawn = entries.reduce((s, e) => s + e.withdrawnAmount, 0);
  const totalHeld = totalDep - totalWithdrawn;

  autoTable(doc, {
    startY,
    head: [
      [
        'Work Order No',
        'Instrument No',
        'Deposit Date',
        'Deposited',
        'Withdrawal Date',
        'Withdrawn',
        'Balance Held',
        'Status',
      ],
    ],
    body: [
      ...entries.map((e) => [
        e.workOrderNo,
        e.instrumentNo,
        e.depositDate,
        formatPdfCurrency(e.depositedAmount, currency),
        e.withdrawalDate || '-',
        formatPdfCurrency(e.withdrawnAmount, currency),
        formatPdfCurrency(e.depositedAmount - e.withdrawnAmount, currency),
        e.status,
      ]),
      [
        'TOTAL',
        '',
        '',
        formatPdfCurrency(totalDep, currency),
        '',
        formatPdfCurrency(totalWithdrawn, currency),
        formatPdfCurrency(totalHeld, currency),
        '',
      ],
    ],
    styles: { fontSize: 8, cellPadding: 5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: {
      3: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`earnest-money-report-${todayIsoDate()}.pdf`);
}

export function exportSecurityDepositsPdf(
  workspace: WorkspaceProfile | null,
  entries: SecurityDeposit[],
  subtitle?: string,
  invoices: Invoice[] = [],
): void {
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'SD Money Register',
    subtitle: subtitle || `Total SD Money Entries: ${entries.length}`,
  });

  const totalBill = entries.reduce((s, e) => s + e.totalBillValue, 0);
  const totalSecurity = entries.reduce((s, e) => s + e.securityAmount, 0);

  autoTable(doc, {
    startY,
    head: [
      [
        'Work Order / P.O.',
        'Circle',
        'Name of Sub-Division',
        'Completion / Due Date',
        'C.B No & Date',
        'MB Page No',
        'Total Bill Value',
        '10% Security Amt',
        'Status',
      ],
    ],
    body: [
      ...entries.map((e) => {
        const rem = computeSdWithdrawalReminder(e, invoices);
        return [
          `${e.workOrderNo || '-'} / ${e.poNumber || '-'}`,
          rem.circleName || '-',
          e.subDivisionName || '-',
          `${rem.completionDate || '-'}\nDue: ${rem.dueDate || '-'}`,
          `${e.cbNo || '-'} (${e.cbDate || '-'})`,
          e.mbPageNo || '-',
          formatPdfCurrency(e.totalBillValue, currency),
          formatPdfCurrency(e.securityAmount, currency),
          e.status,
        ];
      }),
      [
        'TOTAL',
        '',
        `${entries.length} Entries`,
        '',
        '',
        '',
        formatPdfCurrency(totalBill, currency),
        formatPdfCurrency(totalSecurity, currency),
        '',
      ],
    ],
    styles: { fontSize: 7.5, cellPadding: 4.5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: {
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`security-money-deposit-report-${todayIsoDate()}.pdf`);
}

export function exportInventoryPdf(
  workspace: WorkspaceProfile | null,
  items: InventoryItem[],
  subtitle?: string,
): void {
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'Inventory Monitoring & Valuation Report',
    subtitle: subtitle || `Tracked SKUs: ${items.length}`,
  });

  const totalVal = items.reduce((s, i) => s + i.quantity * i.unitCost, 0);

  autoTable(doc, {
    startY,
    head: [['SKU', 'Material Name', 'Category', 'WO Ref', 'Qty', 'Min', 'Status', 'Unit Cost', 'Total Value']],
    body: [
      ...items.map((i) => {
        const status = i.quantity <= 0 ? 'Out of Stock' : i.quantity <= i.minThreshold ? 'Low Stock' : 'Nominal';
        return [
          i.sku,
          i.name,
          i.category,
          i.workOrderNo || '-',
          `${formatNumber(i.quantity)} ${i.unit}`,
          `${formatNumber(i.minThreshold)}`,
          status,
          formatPdfCurrency(i.unitCost, currency),
          formatPdfCurrency(i.quantity * i.unitCost, currency),
        ];
      }),
      ['TOTAL', `${items.length} Items`, '', '', '', '', '', '', formatPdfCurrency(totalVal, currency)],
    ],
    styles: { fontSize: 8, cellPadding: 4.5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`inventory-monitoring-${todayIsoDate()}.pdf`);
}

export function exportLabourPaymentsPdf(
  workspace: WorkspaceProfile | null,
  payments: LabourPayment[],
  subtitle?: string,
): void {
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'Labour Payment Disbursement Register',
    subtitle: subtitle || `Total Payment Entries: ${payments.length}`,
  });

  const totalAmt = payments.reduce((s, p) => s + p.totalAmount, 0);
  const totalInit = payments.reduce((s, p) => s + p.initialPaid, 0);
  const totalBalPaid = payments.reduce((s, p) => s + p.balancePaidAmount, 0);
  const totalNet = payments.reduce((s, p) => s + p.netPaid, 0);
  const totalBal = payments.reduce((s, p) => s + p.balanceAmount, 0);

  autoTable(doc, {
    startY,
    head: [
      [
        'WO No',
        'Worker',
        'Total Amt',
        '1st Paid (Date / Vch)',
        'Bal. Paid (Date / Vch)',
        'Total Paid',
        'Balance',
        'Mode',
      ],
    ],
    body: [
      ...payments.map((p) => [
        p.workOrderNo,
        `${p.workerName} (${p.trade})`,
        formatPdfCurrency(p.totalAmount, currency),
        `${formatPdfCurrency(p.initialPaid, currency)}\n${p.paymentDate}${p.voucherNo ? ` / ${p.voucherNo}` : ''}`,
        p.balancePayments.length > 0
          ? p.balancePayments
              .map(
                (bp) =>
                  `${formatPdfCurrency(bp.amount, currency)} (${bp.paymentDate || '-'}${bp.voucherNo ? ` / ${bp.voucherNo}` : ''})`,
              )
              .join('\n')
          : '-',
        formatPdfCurrency(p.netPaid, currency),
        formatPdfCurrency(p.balanceAmount, currency),
        p.paymentMode,
      ]),
      [
        'TOTAL',
        `${payments.length} Entries`,
        formatPdfCurrency(totalAmt, currency),
        formatPdfCurrency(totalInit, currency),
        formatPdfCurrency(totalBalPaid, currency),
        formatPdfCurrency(totalNet, currency),
        formatPdfCurrency(totalBal, currency),
        '',
      ],
    ],
    styles: { fontSize: 7.2, cellPadding: 4 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: {
      2: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`labour-payments-${todayIsoDate()}.pdf`);
}

export function exportVendorLedgerPdf(
  workspace: WorkspaceProfile | null,
  summaries: VendorBalanceSummary[],
  transactions: VendorTransaction[],
  selectedVendorName?: string,
): void {
  const title = selectedVendorName
    ? `Vendor Ledger Statement — ${selectedVendorName}`
    : 'Vendor Purchases, Payments & Remaining Balance Report';

  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: title,
    subtitle: `Vendors Included: ${summaries.length} · Transactions: ${transactions.length}`,
  });

  const totOpening = summaries.reduce((s, v) => s + v.vendor.openingBalance, 0);
  const totBase = summaries.reduce((s, v) => s + v.totalBasePurchased, 0);
  const totGst = summaries.reduce((s, v) => s + v.totalGstAmount, 0);
  const totPurchased = summaries.reduce((s, v) => s + v.totalPurchased, 0);
  const totPaid = summaries.reduce((s, v) => s + v.totalPaid, 0);
  const totRemaining = summaries.reduce((s, v) => s + v.remainingBalance, 0);

  autoTable(doc, {
    startY,
    head: [
      ['Vendor Name', 'Category', 'Opening Bal.', 'Base Value', 'GST 18%', 'Total Amount', 'Payments Done', 'Remaining Bal.'],
    ],
    body: [
      ...summaries.map((s) => [
        s.vendor.vendorName,
        s.vendor.category,
        formatPdfCurrency(s.vendor.openingBalance, currency),
        formatPdfCurrency(s.totalBasePurchased, currency),
        formatPdfCurrency(s.totalGstAmount, currency),
        formatPdfCurrency(s.totalPurchased, currency),
        formatPdfCurrency(s.totalPaid, currency),
        formatPdfCurrency(s.remainingBalance, currency),
      ]),
      [
        'TOTAL',
        '',
        formatPdfCurrency(totOpening, currency),
        formatPdfCurrency(totBase, currency),
        formatPdfCurrency(totGst, currency),
        formatPdfCurrency(totPurchased, currency),
        formatPdfCurrency(totPaid, currency),
        formatPdfCurrency(totRemaining, currency),
      ],
    ],
    styles: { fontSize: 7.5, cellPadding: 4 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
  });

  const txStartY = getLastY(doc, startY + 80);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Chronological Purchase & Payment Entries', 40, txStartY);

  const sortedTx = [...transactions].sort((a, b) => a.txDate.localeCompare(b.txDate));

  autoTable(doc, {
    startY: txStartY + 10,
    head: [
      ['Date', 'Vendor', 'Type', 'Ref / Bill No', 'WO Ref', 'Base Value', 'GST 18%', 'Total Amt (+)', 'Payment (-)'],
    ],
    body: sortedTx.map((t) => [
      t.txDate,
      t.vendorName,
      t.txType,
      t.referenceNo,
      t.workOrderNo || '-',
      t.txType === 'Purchase' ? formatPdfCurrency(t.baseAmount, currency) : '-',
      t.txType === 'Purchase' ? formatPdfCurrency(t.gstAmount, currency) : '-',
      t.txType === 'Purchase' ? formatPdfCurrency(t.amount, currency) : '-',
      t.txType === 'Payment' ? formatPdfCurrency(t.amount, currency) : '-',
    ]),
    styles: { fontSize: 7.2, cellPadding: 4 },
    headStyles: { fillColor: [29, 78, 216], textColor: 255 },
    columnStyles: {
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  const slug = selectedVendorName ? selectedVendorName.toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'all-vendors';
  doc.save(`vendor-ledger-${slug}-${todayIsoDate()}.pdf`);
}

export function exportProjectExpensesPdf(
  workspace: WorkspaceProfile | null,
  expenses: ProjectExpense[],
  subtitle?: string,
): void {
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'Project Expense Register',
    subtitle: subtitle || `Total Expense Entries: ${expenses.length}`,
  });

  const totalAmount = expenses.reduce((s, e) => s + e.amount, 0);

  autoTable(doc, {
    startY,
    head: [['Date', 'Work Order', 'Category', 'Expense Title', 'Paid To', 'Mode', 'Voucher No', 'Amount']],
    body: [
      ...expenses.map((e) => [
        e.expenseDate,
        e.workOrderNo || 'General',
        e.category,
        e.title,
        e.paidTo || '-',
        e.paymentMode,
        e.voucherNo || '-',
        formatPdfCurrency(e.amount, currency),
      ]),
      ['TOTAL', '', '', `${expenses.length} Entries`, '', '', '', formatPdfCurrency(totalAmount, currency)],
    ],
    styles: { fontSize: 7.5, cellPadding: 4.5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: { 7: { halign: 'right' } },
  });

  addPageNumbers(doc);
  doc.save(`project-expenses-${todayIsoDate()}.pdf`);
}

export function exportLoansPdf(
  workspace: WorkspaceProfile | null,
  loans: Loan[],
  subtitle?: string,
): void {
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'Loan & Repayment Register',
    subtitle: subtitle || `Total Loan Entries: ${loans.length}`,
  });

  const totalLoan = loans.reduce((s, l) => s + l.loanAmount, 0);
  const totalPaid = loans.reduce((s, l) => s + l.paidAmount, 0);
  const totalRemaining = totalLoan - totalPaid;

  autoTable(doc, {
    startY,
    head: [
      [
        'Loan Date',
        'Borrower Name',
        'Payment Type',
        'Loan Amount',
        'Repayments (Amt / Date / Mode)',
        'Total Paid',
        'Balance',
        'Payment Details',
        'Status',
      ],
    ],
    body: [
      ...loans.map((l) => [
        l.loanDate,
        l.borrowerName,
        l.status === 'Paid' || (l.loanAmount > 0 && l.paidAmount >= l.loanAmount)
          ? 'Full Payment'
          : l.paidAmount > 0 || l.status === 'Partially Paid'
            ? 'Part Payment'
            : 'Unpaid',
        formatPdfCurrency(l.loanAmount, currency),
        l.repayments.length > 0
          ? l.repayments
              .map(
                (r) =>
                  `${formatPdfCurrency(r.amount, currency)} (${r.paidDate} / ${r.paymentMode})`,
              )
              .join('\n')
          : '-',
        formatPdfCurrency(l.paidAmount, currency),
        formatPdfCurrency(l.loanAmount - l.paidAmount, currency),
        l.paymentDetails || '-',
        l.status,
      ]),
      [
        'TOTAL',
        `${loans.length} Loans`,
        '',
        formatPdfCurrency(totalLoan, currency),
        '',
        formatPdfCurrency(totalPaid, currency),
        formatPdfCurrency(totalRemaining, currency),
        '',
        '',
      ],
    ],
    styles: { fontSize: 7.5, cellPadding: 4.5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: {
      3: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`loans-register-${todayIsoDate()}.pdf`);
}

export function exportLoanExpensesPdf(
  workspace: WorkspaceProfile | null,
  loans: Loan[],
  expenses: LoanExpense[],
  subtitle?: string,
  allExpensesForBalance: LoanExpense[] = expenses,
): void {
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'Expenses from Loan Amount Report',
    subtitle: subtitle || `Total Loan Expense Entries: ${expenses.length}`,
  });

  const loanById = new Map<string, Loan>();
  for (const l of loans) loanById.set(l.id, l);

  // Compute running balance per loan chronologically across all expenses
  const grouped = new Map<string, LoanExpense[]>();
  for (const exp of allExpensesForBalance) {
    const list = grouped.get(exp.loanId) ?? [];
    list.push(exp);
    grouped.set(exp.loanId, list);
  }
  const runningBalances = new Map<string, number>();
  const allSpentByLoan = new Map<string, number>();
  for (const [loanId, list] of grouped.entries()) {
    const loanAmt = loanById.get(loanId)?.loanAmount ?? 0;
    const asc = [...list].sort((a, b) => {
      const dCmp = a.expenseDate.localeCompare(b.expenseDate);
      return dCmp !== 0 ? dCmp : a.id.localeCompare(b.id);
    });
    let spentSoFar = 0;
    for (const exp of asc) {
      spentSoFar = Math.round((spentSoFar + exp.amount) * 100) / 100;
      runningBalances.set(exp.id, Math.round((loanAmt - spentSoFar) * 100) / 100);
    }
    allSpentByLoan.set(loanId, spentSoFar);
  }

  const sortedExpenses = [...expenses].sort((a, b) => {
    const dCmp = b.expenseDate.localeCompare(a.expenseDate);
    return dCmp !== 0 ? dCmp : b.id.localeCompare(a.id);
  });

  const scopedSpent =
    Math.round(sortedExpenses.reduce((s, e) => s + e.amount, 0) * 100) / 100;
  const totalLoanPool =
    Math.round(loans.reduce((s, l) => s + l.loanAmount, 0) * 100) / 100;
  const totalSpentOnPool =
    Math.round(loans.reduce((s, l) => s + (allSpentByLoan.get(l.id) ?? 0), 0) * 100) / 100;
  const remainingPool = Math.round((totalLoanPool - totalSpentOnPool) * 100) / 100;

  // KPI Overview Table
  autoTable(doc, {
    startY,
    head: [['Total Loan Pool', 'Total Spent (All)', 'Filtered Spent', 'Remaining Balance', 'Entries']],
    body: [
      [
        formatPdfCurrency(totalLoanPool, currency),
        formatPdfCurrency(totalSpentOnPool, currency),
        formatPdfCurrency(scopedSpent, currency),
        formatPdfCurrency(remainingPool, currency),
        String(sortedExpenses.length),
      ],
    ],
    styles: { fontSize: 8.5, cellPadding: 6, halign: 'center' },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, halign: 'center' },
  });

  let y = getLastY(doc, startY + 50);

  // 1. Summary by Loan
  if (loans.length > 0) {
    const statsByLoan = new Map<string, { count: number; spent: number }>();
    for (const e of sortedExpenses) {
      const prev = statsByLoan.get(e.loanId) ?? { count: 0, spent: 0 };
      prev.count += 1;
      prev.spent = Math.round((prev.spent + e.amount) * 100) / 100;
      statsByLoan.set(e.loanId, prev);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text('1. Summary by Loan', 40, y);
    autoTable(doc, {
      startY: y + 8,
      head: [['Loan / Borrower', 'Loan Date', 'Loan Amount', 'Entries', 'Spent', 'Remaining', 'Status']],
      body: [
        ...loans.map((l) => {
          const st = statsByLoan.get(l.id) ?? { count: 0, spent: 0 };
          const rem = Math.round((l.loanAmount - (allSpentByLoan.get(l.id) ?? 0)) * 100) / 100;
          return [
            l.borrowerName,
            l.loanDate,
            formatPdfCurrency(l.loanAmount, currency),
            String(st.count),
            formatPdfCurrency(st.spent, currency),
            formatPdfCurrency(rem, currency),
            l.status,
          ];
        }),
        [
          'TOTAL',
          `${loans.length} Loans`,
          formatPdfCurrency(totalLoanPool, currency),
          String(sortedExpenses.length),
          formatPdfCurrency(scopedSpent, currency),
          formatPdfCurrency(remainingPool, currency),
          '',
        ],
      ],
      styles: { fontSize: 7.5, cellPadding: 4.5 },
      headStyles: { fillColor: [15, 23, 42], textColor: 255 },
      columnStyles: {
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
      },
    });
    y = getLastY(doc, y + 60);
  }

  // 2. Breakdown by Payment Type
  if (sortedExpenses.length > 0) {
    const statsByType = new Map<string, { count: number; spent: number }>();
    for (const e of sortedExpenses) {
      const prev = statsByType.get(e.expenseType) ?? { count: 0, spent: 0 };
      prev.count += 1;
      prev.spent = Math.round((prev.spent + e.amount) * 100) / 100;
      statsByType.set(e.expenseType, prev);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text('2. Breakdown by Payment Type', 40, y);
    autoTable(doc, {
      startY: y + 8,
      head: [['Payment Type', 'Entries', 'Total Spent']],
      body: [
        ...Array.from(statsByType.entries())
          .sort((a, b) => b[1].spent - a[1].spent)
          .map(([type, st]) => [type, String(st.count), formatPdfCurrency(st.spent, currency)]),
        ['TOTAL', String(sortedExpenses.length), formatPdfCurrency(scopedSpent, currency)],
      ],
      styles: { fontSize: 7.5, cellPadding: 4.5 },
      headStyles: { fillColor: [30, 41, 59], textColor: 255 },
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
      },
    });
    y = getLastY(doc, y + 60);
  }

  // 3. Detailed Entries
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('3. Loan Expense Entries', 40, y);
  autoTable(doc, {
    startY: y + 8,
    head: [
      [
        'Date',
        'Borrower',
        'Client Name',
        'Payment Type',
        'Mode',
        'Remarks',
        'Amount Spent',
        'Remaining Bal.',
      ],
    ],
    body:
      sortedExpenses.length === 0
        ? [['No loan expense entries match the selected scope.', '', '', '', '', '', '', '']]
        : [
            ...sortedExpenses.map((e) => [
              e.expenseDate,
              e.borrowerName,
              e.clientName,
              e.expenseType,
              e.paymentMode,
              e.remarks || '-',
              formatPdfCurrency(e.amount, currency),
              formatPdfCurrency(runningBalances.get(e.id) ?? 0, currency),
            ]),
            [
              'TOTAL',
              `${sortedExpenses.length} Entries`,
              '',
              '',
              '',
              '',
              formatPdfCurrency(scopedSpent, currency),
              '',
            ],
          ],
    styles: { fontSize: 7.2, cellPadding: 4 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: {
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`loan-expenses-${todayIsoDate()}.pdf`);
}

export function exportFirmDocumentsPdf(
  workspace: WorkspaceProfile | null,
  docs: FirmDocument[],
  subtitle?: string,
): void {
  const { doc, startY } = createReportDoc({
    workspace,
    reportTitle: 'Firm Official Documents & Licenses Register',
    subtitle: subtitle || `Total Documents Recorded: ${docs.length}`,
  });

  autoTable(doc, {
    startY,
    head: [
      [
        'Document Type',
        'Holder / Title',
        'Document / License No.',
        'Authority',
        'Issue Date',
        'Expiry Date',
        'File Name',
      ],
    ],
    body: [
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
      ]),
    ],
    styles: { fontSize: 7.5, cellPadding: 4.5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
  });

  addPageNumbers(doc);
  doc.save(`firm-official-documents-${todayIsoDate()}.pdf`);
}

export function exportExecutiveFinancialPdf(params: {
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  purchaseOrders: PurchaseOrder[];
  earnestMoney: EarnestMoney[];
  securityDeposits?: SecurityDeposit[];
  inventoryItems: InventoryItem[];
  labourPayments: LabourPayment[];
  vendorSummaries: VendorBalanceSummary[];
  vendorTransactions: VendorTransaction[];
  projectExpenses?: ProjectExpense[];
  loans?: Loan[];
  subtitle?: string;
}): void {
  const securityDeposits = params.securityDeposits ?? [];
  const projectExpenses = params.projectExpenses ?? [];
  const loans = params.loans ?? [];
  const { doc, currency, startY } = createReportDoc({
    workspace: params.workspace,
    reportTitle: 'Executive Financial Tracking & Operations Audit Report',
    subtitle:
      params.subtitle ||
      'Consolidated Work Orders, EMD, SD Money, Inventory, Labour, Vendors, Expenses & Loans',
  });

  const totalContract = params.workOrders.reduce((s, w) => s + w.contractValue, 0);
  const totalPo = params.purchaseOrders.reduce((s, p) => s + p.poAmount, 0);
  const totalEmdDep = params.earnestMoney.reduce((s, e) => s + e.depositedAmount, 0);
  const totalEmdWithdrawn = params.earnestMoney.reduce((s, e) => s + e.withdrawnAmount, 0);
  const totalEmdHeld = totalEmdDep - totalEmdWithdrawn;
  const totalSdTotal = securityDeposits.reduce((s, e) => s + e.securityAmount, 0);
  const totalSdReleased = securityDeposits
    .filter((e) => e.status === 'Released')
    .reduce((s, e) => s + e.securityAmount, 0);
  const totalSdHeld = securityDeposits
    .filter((e) => e.status === 'Held')
    .reduce((s, e) => s + e.securityAmount, 0);
  const totalInvValue = params.inventoryItems.reduce((s, i) => s + i.quantity * i.unitCost, 0);
  const lowStockCount = params.inventoryItems.filter((i) => i.quantity <= i.minThreshold).length;
  const totalLabourPaid = params.labourPayments.reduce((s, l) => s + l.netPaid, 0);
  const totalVendorPurchased = params.vendorSummaries.reduce((s, v) => s + v.totalPurchased, 0);
  const totalVendorPaid = params.vendorSummaries.reduce((s, v) => s + v.totalPaid, 0);
  const totalVendorDue = params.vendorSummaries.reduce((s, v) => s + v.remainingBalance, 0);
  const totalProjectExpenses = projectExpenses.reduce((s, e) => s + e.amount, 0);
  const totalLoanAmount = loans.reduce((s, l) => s + l.loanAmount, 0);
  const totalLoanPaid = loans.reduce((s, l) => s + l.paidAmount, 0);
  const totalLoanRemaining = totalLoanAmount - totalLoanPaid;

  autoTable(doc, {
    startY,
    head: [['Financial & Operational Metric', 'Count / Volume', 'Financial Value']],
    body: [
      ['Active & Total Work Orders Contract Value', `${params.workOrders.length} Work Orders`, formatPdfCurrency(totalContract, currency)],
      ['Issued Purchase Orders (P.O.)', `${params.purchaseOrders.length} POs`, formatPdfCurrency(totalPo, currency)],
      ['Earnest Money Deposited / Held', `${params.earnestMoney.length} Instruments (Withdrawn: ${formatPdfCurrency(totalEmdWithdrawn, currency)})`, formatPdfCurrency(totalEmdHeld, currency)],
      ['SD Money Held', `${securityDeposits.length} Entries (Total: ${formatPdfCurrency(totalSdTotal, currency)} · Released: ${formatPdfCurrency(totalSdReleased, currency)})`, formatPdfCurrency(totalSdHeld, currency)],
      ['Site Inventory Valuation', `${params.inventoryItems.length} SKUs (${lowStockCount} Low Stock)`, formatPdfCurrency(totalInvValue, currency)],
      ['Total Labour Wages Paid', `${params.labourPayments.length} Disbursements`, formatPdfCurrency(totalLabourPaid, currency)],
      ['Project Expenses Logged', `${projectExpenses.length} Entries`, formatPdfCurrency(totalProjectExpenses, currency)],
      ['Loans Outstanding (Total - Paid)', `${loans.length} Loans (Paid: ${formatPdfCurrency(totalLoanPaid, currency)})`, formatPdfCurrency(totalLoanRemaining, currency)],
      ['Total Vendor Purchases Billed', `${params.vendorSummaries.length} Vendors`, formatPdfCurrency(totalVendorPurchased, currency)],
      ['Total Payments Done to Vendors', `${params.vendorTransactions.filter((t) => t.txType === 'Payment').length} Payments`, formatPdfCurrency(totalVendorPaid, currency)],
      ['Net Remaining Balance Due to Vendors', 'Outstanding Payable', formatPdfCurrency(totalVendorDue, currency)],
    ],
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: { 2: { halign: 'right' } },
  });

  // Section 2: Work Orders & P.O.
  let y = getLastY(doc, startY + 180);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('1. Work Orders & P.O. Details', 40, y);
  autoTable(doc, {
    startY: y + 8,
    head: [['WO No', 'WO Date', 'P.O. No', 'P.O. Date', 'Title', 'Client', 'Status', 'Contract Value']],
    body: params.workOrders.map((w) => [
      w.workOrderNo,
      w.workOrderDate || w.startDate,
      w.poNumber || '-',
      w.poDate || '-',
      w.title,
      w.clientName,
      w.status,
      formatPdfCurrency(w.contractValue, currency),
    ]),
    styles: { fontSize: 7.5, cellPadding: 4 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    columnStyles: { 7: { halign: 'right' } },
  });

  y = getLastY(doc, y + 60);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('2. Earnest Money Withdrawals Against Work Orders', 40, y);
  autoTable(doc, {
    startY: y + 8,
    head: [['WO No', 'Instrument', 'Deposited (Date)', 'Withdrawn (Date)', 'Held Balance', 'Status']],
    body: params.earnestMoney.map((e) => [
      e.workOrderNo,
      e.instrumentNo,
      `${formatPdfCurrency(e.depositedAmount, currency)} (${e.depositDate})`,
      `${formatPdfCurrency(e.withdrawnAmount, currency)} (${e.withdrawalDate || '-'})`,
      formatPdfCurrency(e.depositedAmount - e.withdrawnAmount, currency),
      e.status,
    ]),
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    columnStyles: { 4: { halign: 'right' } },
  });

  y = getLastY(doc, y + 60);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('3. Vendor Accounts & Remaining Balances', 40, y);
  autoTable(doc, {
    startY: y + 8,
    head: [['Vendor', 'Opening Bal.', 'Base Value', 'GST 18%', 'Total Amount', 'Payments Done', 'Remaining Bal.']],
    body: params.vendorSummaries.map((s) => [
      s.vendor.vendorName,
      formatPdfCurrency(s.vendor.openingBalance, currency),
      formatPdfCurrency(s.totalBasePurchased, currency),
      formatPdfCurrency(s.totalGstAmount, currency),
      formatPdfCurrency(s.totalPurchased, currency),
      formatPdfCurrency(s.totalPaid, currency),
      formatPdfCurrency(s.remainingBalance, currency),
    ]),
    styles: { fontSize: 7.5, cellPadding: 4 },
    headStyles: { fillColor: [29, 78, 216], textColor: 255 },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  y = getLastY(doc, y + 60);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('4. SD Money (Work Order & P.O. Linked)', 40, y);
  autoTable(doc, {
    startY: y + 8,
    head: [['WO / P.O.', 'Circle', 'Sub-Division', 'Start / End', 'C.B No (Date) / MB', 'Bill Value', '10% Security', 'Status']],
    body: securityDeposits.map((s) => [
      `${s.workOrderNo || '-'} / ${s.poNumber || '-'}`,
      s.circleName || '-',
      s.subDivisionName || '-',
      `${s.commencementDate || '-'} / ${s.completionDate || '-'}`,
      `${s.cbNo || '-'} (${s.cbDate || '-'}) / ${s.mbPageNo || '-'}`,
      formatPdfCurrency(s.totalBillValue, currency),
      formatPdfCurrency(s.securityAmount, currency),
      s.status,
    ]),
    styles: { fontSize: 7.5, cellPadding: 4 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right' } },
  });

  y = getLastY(doc, y + 60);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('5. Labour Payments Summary', 40, y);
  autoTable(doc, {
    startY: y + 8,
    head: [['WO No', 'Worker', 'Total Amt', '1st Paid (Date / Vch)', 'Bal. Paid (Date / Vch)', 'Total Paid', 'Balance']],
    body: params.labourPayments.map((l) => [
      l.workOrderNo,
      `${l.workerName} (${l.trade})`,
      formatPdfCurrency(l.totalAmount, currency),
      `${formatPdfCurrency(l.initialPaid, currency)} (${l.paymentDate}${l.voucherNo ? ` / ${l.voucherNo}` : ''})`,
      l.balancePayments.length > 0
        ? l.balancePayments
            .map(
              (bp) =>
                `${formatPdfCurrency(bp.amount, currency)} (${bp.paymentDate || '-'}${bp.voucherNo ? ` / ${bp.voucherNo}` : ''})`,
            )
            .join('\n')
        : '-',
      formatPdfCurrency(l.netPaid, currency),
      formatPdfCurrency(l.balanceAmount, currency),
    ]),
    styles: { fontSize: 7.2, cellPadding: 4 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    columnStyles: { 2: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
  });

  if (projectExpenses.length > 0) {
    y = getLastY(doc, y + 60);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('6. Project Expenses', 40, y);
    autoTable(doc, {
      startY: y + 8,
      head: [['Date', 'WO No', 'Category', 'Title', 'Paid To', 'Mode', 'Amount']],
      body: projectExpenses.map((e) => [
        e.expenseDate,
        e.workOrderNo || 'General',
        e.category,
        e.title,
        e.paidTo || '-',
        e.paymentMode,
        formatPdfCurrency(e.amount, currency),
      ]),
      styles: { fontSize: 7.5, cellPadding: 4 },
      headStyles: { fillColor: [30, 41, 59], textColor: 255 },
      columnStyles: { 6: { halign: 'right' } },
    });
  }

  if (loans.length > 0) {
    y = getLastY(doc, y + 60);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('7. Loans & Repayments', 40, y);
    autoTable(doc, {
      startY: y + 8,
      head: [['Loan Date', 'Borrower', 'Payment Type', 'Loan Amount', 'Repayments (Amt / Date / Mode)', 'Total Paid', 'Balance', 'Status']],
      body: loans.map((l) => [
        l.loanDate,
        l.borrowerName,
        l.status === 'Paid' || (l.loanAmount > 0 && l.paidAmount >= l.loanAmount)
          ? 'Full Payment'
          : l.paidAmount > 0 || l.status === 'Partially Paid'
            ? 'Part Payment'
            : 'Unpaid',
        formatPdfCurrency(l.loanAmount, currency),
        l.repayments.length > 0
          ? l.repayments
              .map(
                (r) =>
                  `${formatPdfCurrency(r.amount, currency)} (${r.paidDate} / ${r.paymentMode})`,
              )
              .join('\n')
          : '-',
        formatPdfCurrency(l.paidAmount, currency),
        formatPdfCurrency(l.loanAmount - l.paidAmount, currency),
        l.status,
      ]),
      styles: { fontSize: 7.2, cellPadding: 4 },
      headStyles: { fillColor: [30, 41, 59], textColor: 255 },
      columnStyles: { 3: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
    });
  }

  addPageNumbers(doc);
  doc.save(`executive-financial-audit-${todayIsoDate()}.pdf`);
}

function formatInrPlain(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `Rs. ${new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe)}`;
}

function formatRateLabel(rates: number[]): string {
  const unique = Array.from(new Set(rates.map((r) => Number(r.toFixed(2)))));
  if (unique.length === 1) return `${unique[0]}%`;
  return 'Mixed';
}

const INVOICE_LOGO_URL = '/assets/aistudio/logo_png_976eda32.png';
let cachedInvoiceLogoDataUrl: string | null = null;

async function loadInvoiceLogoDataUrl(): Promise<string | null> {
  if (cachedInvoiceLogoDataUrl) return cachedInvoiceLogoDataUrl;
  try {
    const res = await fetch(INVOICE_LOGO_URL);
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Failed to read logo'));
      reader.readAsDataURL(blob);
    });
    // Render onto an offscreen canvas with white backdrop so jsPDF draws cleanly
    const cleanDataUrl = await new Promise<string>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        const scale = Math.min(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
    cachedInvoiceLogoDataUrl = cleanDataUrl;
    return cleanDataUrl;
  } catch {
    return null;
  }
}

export async function exportTaxInvoicePdf(invoice: Invoice): Promise<void> {
  const logoDataUrl = await loadInvoiceLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth(); // 595.28
  const pageHeight = doc.internal.pageSize.getHeight(); // 841.89
  const margin = 28;
  const contentW = pageWidth - margin * 2; // 539.28
  const leftW = 216;
  const rightW = contentW - leftW; // 323.28
  const midX = margin + leftW;
  const rightValX = midX + 124;
  const padX = 5.5;

  const NAVY: [number, number, number] = [15, 23, 42];
  const SLATE_TEXT: [number, number, number] = [51, 65, 85];
  const CRIMSON: [number, number, number] = [185, 28, 28];
  const BORDER: [number, number, number] = [30, 41, 59];
  const TINT_HEADER: [number, number, number] = [241, 245, 249];
  const TINT_LABEL: [number, number, number] = [248, 250, 252];
  const TINT_TOTAL: [number, number, number] = [226, 232, 240];

  const drawBoxText = (
    text: string,
    x: number,
    y: number,
    maxW: number,
    opts?: {
      bold?: boolean;
      italic?: boolean;
      size?: number;
      align?: 'left' | 'center' | 'right';
      color?: [number, number, number];
    },
  ) => {
    const style =
      opts?.bold && opts?.italic
        ? 'bolditalic'
        : opts?.bold
          ? 'bold'
          : opts?.italic
            ? 'italic'
            : 'normal';
    doc.setFont('helvetica', style);
    doc.setFontSize(opts?.size ?? 8);
    const [r, g, b] = opts?.color ?? [15, 23, 42];
    doc.setTextColor(r, g, b);
    doc.text(text, x, y, { maxWidth: maxW, align: opts?.align ?? 'left' });
  };

  // Top decorative brand accent bar
  doc.setFillColor(...CRIMSON);
  doc.rect(margin, 16, 130, 3.5, 'F');
  doc.setFillColor(...NAVY);
  doc.rect(margin + 130, 16, contentW - 130, 3.5, 'F');

  // Branded Letterhead: Logo at top-left + firm details
  const lhTop = 24;
  const logoSize = 68;
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', margin + 2, lhTop + 4, logoSize, logoSize);
  }

  const textX = margin + logoSize + 14;
  const maxHeaderW = margin + contentW - textX;

  // Line 1: M/S Shiv Enterprise
  drawBoxText('M/S Shiv Enterprise', textX, lhTop + 17, maxHeaderW, {
    bold: true,
    size: 14.5,
    color: NAVY,
  });

  // Line 2: Barthakur Mill Road, Ulubari, Guwahati - 781007
  drawBoxText('Barthakur Mill Road, Ulubari, Guwahati - 781007', textX, lhTop + 31, maxHeaderW, {
    bold: false,
    size: 8.8,
    color: SLATE_TEXT,
  });

  // Line 3: Govt Reg Electrical Contractor and Supplier
  drawBoxText('Govt Reg Electrical Contractor and Supplier', textX, lhTop + 44, maxHeaderW, {
    bold: true,
    size: 9.2,
    color: CRIMSON,
  });

  // Line 4: GSTIN No : 18ASKPM4238N1Z4
  drawBoxText('GSTIN No : 18ASKPM4238N1Z4', textX, lhTop + 57, maxHeaderW, {
    bold: true,
    size: 8.6,
    color: NAVY,
  });

  // Line 5: Phone No : 9864602637 | Email : hello@shiventerprise.org
  drawBoxText(
    'Phone No : 9864602637   |   Email : hello@shiventerprise.org',
    textX,
    lhTop + 70,
    maxHeaderW,
    { bold: false, size: 8.3, color: SLATE_TEXT },
  );

  // Elegant double rule beneath letterhead
  doc.setFillColor(...NAVY);
  doc.rect(margin, 104, contentW, 1.5, 'F');
  doc.setFillColor(...CRIMSON);
  doc.rect(margin, 107, contentW, 0.75, 'F');

  // TAX INVOICE Title Bar attached flush to main invoice grid
  const titleBarY = 115;
  const titleBarH = 22;
  doc.setFillColor(...TINT_HEADER);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.75);
  doc.rect(margin, titleBarY, contentW, titleBarH, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(...NAVY);
  doc.text('TAX INVOICE', pageWidth / 2, titleBarY + 14.8, { align: 'center' });
  const titleW = doc.getTextWidth('TAX INVOICE');
  doc.setDrawColor(...NAVY);
  doc.setLineWidth(0.8);
  doc.line(pageWidth / 2 - titleW / 2, titleBarY + 17, pageWidth / 2 + titleW / 2, titleBarY + 17);

  // Main Metadata Grid (exact sample PDF fields)
  const topY = titleBarY + titleBarH;
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.7);

  const leftRow = (
    text: string,
    bold = false,
    size = 7.8,
    fill?: [number, number, number],
    center = false,
  ): {
    lines: string[];
    h: number;
    bold: boolean;
    size: number;
    fill?: [number, number, number];
    center?: boolean;
  } => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(text, leftW - padX * 2) as string[];
    const lineH = size + 3;
    return { lines, h: Math.max(15.5, lines.length * lineH + 5), bold, size, fill, center };
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  const addrLeftLines = invoice.billedToAddress
    ? (doc.splitTextToSize(invoice.billedToAddress, leftW - padX * 2) as string[])
    : ['-'];

  const supplierRows = [
    leftRow(`Name: ${invoice.supplierName}`, true, 8.1),
    leftRow(`Address: ${invoice.supplierAddress || '-'}`, true, 7.5),
    leftRow(`GSTIN: ${invoice.supplierGstin || '-'}`, true, 7.7),
    leftRow(`PAN: ${invoice.supplierPan || '-'}`, true, 7.7),
    { lines: [] as string[], h: 16, bold: true, size: 7.6, isStateSplit: true as const },
    leftRow(`Contact No: ${invoice.supplierContact || '-'}`, true, 7.7),
  ];

  const buyerRows = [
    leftRow('Billed to:', true, 7.6, TINT_LABEL),
    leftRow(invoice.billedToName || '-', true, 8),
    {
      lines: addrLeftLines,
      h: Math.max(28, addrLeftLines.length * 10.5 + 7),
      bold: true,
      size: 7.6,
    },
    leftRow(`GSTIN No : ${invoice.billedToGstin || '-'}`, true, 7.6),
    leftRow(`PAN No: ${invoice.billedToPan || '-'}`, true, 7.6),
  ];

  const orderText = `Buyer's Order No: ${invoice.buyersOrderNo || '-'}`;
  const orderDateText = invoice.buyersOrderDate
    ? `Dated :- ${formatDisplayDate(invoice.buyersOrderDate)}`
    : 'Dated :- -';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  const orderLines = doc.splitTextToSize(orderText, rightW - padX * 2) as string[];
  const orderRowH = Math.max(30, (orderLines.length + 1) * 10 + 8);

  const rightPairs: {
    label: string;
    value: string;
    h: number;
    boldVal?: boolean;
    isOrder?: boolean;
    valColor?: [number, number, number];
  }[] = [
    { label: 'Invoice No:', value: invoice.invoiceNo, h: 16.5, boldVal: true, valColor: NAVY },
    {
      label: 'Invoice Date:',
      value: formatDisplayDate(invoice.invoiceDate),
      h: 16.5,
      boldVal: true,
    },
    { label: orderText, value: orderDateText, h: orderRowH, isOrder: true },
    { label: 'M.B No:', value: invoice.mbNo || '', h: 16.5, boldVal: true },
    { label: 'Page No:', value: invoice.pageNo || '', h: 16, boldVal: true },
    { label: 'Receipt Voucher No:', value: invoice.receiptVoucherNo || '', h: 16, boldVal: true },
    {
      label: 'Receipt Voucher Date:',
      value: invoice.receiptVoucherDate ? formatDisplayDate(invoice.receiptVoucherDate) : '',
      h: 16,
      boldVal: true,
    },
    {
      label: 'Date of Completion:',
      value: invoice.dateOfCompletion ? formatDisplayDate(invoice.dateOfCompletion) : '',
      h: 22,
      boldVal: true,
    },
    { label: 'P.O No:', value: invoice.poNo || '', h: 17, boldVal: true },
    {
      label: 'P.O Date:',
      value: invoice.poDate ? formatDisplayDate(invoice.poDate) : '',
      h: 17,
      boldVal: true,
    },
  ];

  const leftTotalH =
    supplierRows.reduce((s, r) => s + r.h, 0) + buyerRows.reduce((s, r) => s + r.h, 0);
  const rightTotalH = rightPairs.reduce((s, r) => s + r.h, 0);
  const headerBlockH = Math.max(leftTotalH, rightTotalH);

  // Subtle fill on right label column
  doc.setFillColor(...TINT_LABEL);
  let shadeY = topY;
  const rightScale = headerBlockH / rightTotalH;
  rightPairs.forEach((pair) => {
    const rh = pair.h * rightScale;
    if (!pair.isOrder) {
      doc.rect(midX, shadeY, rightValX - midX, rh, 'F');
    }
    shadeY += rh;
  });

  // Left rows with optional tint fills
  const leftScale = headerBlockH / leftTotalH;
  let curLY = topY;
  supplierRows.forEach((row) => {
    const rh = row.h * leftScale;
    if ('isStateSplit' in row && row.isStateSplit) {
      const splitX = margin + Math.round(leftW * 0.5);
      doc.line(splitX, curLY, splitX, curLY + rh);
      drawBoxText(
        `State: ${invoice.supplierState || '-'}`,
        margin + padX,
        curLY + rh / 2 + 2.5,
        splitX - margin - padX * 2,
        { bold: true, size: 7.5, color: NAVY },
      );
      drawBoxText(
        `State Code: ${invoice.supplierStateCode || '-'}`,
        splitX + padX,
        curLY + rh / 2 + 2.5,
        midX - splitX - padX * 2,
        { bold: true, size: 7.5, color: NAVY },
      );
    } else {
      doc.setFont('helvetica', row.bold ? 'bold' : 'normal');
      doc.setFontSize(row.size);
      doc.setTextColor(...NAVY);
      const textH = row.lines.length * (row.size + 2.5);
      const startTextY = curLY + Math.max(10, (rh - textH) / 2 + row.size - 0.5);
      doc.text(row.lines, margin + padX, startTextY, { lineHeightFactor: 1.25 });
    }
    curLY += rh;
    doc.setDrawColor(...BORDER);
    doc.line(margin, curLY, midX, curLY);
  });

  buyerRows.forEach((row, idx) => {
    const rh = row.h * leftScale;
    if ('fill' in row && row.fill) {
      doc.setFillColor(...row.fill);
      doc.rect(margin, curLY, leftW, rh, 'F');
    }
    doc.setFont('helvetica', row.bold ? 'bold' : 'normal');
    doc.setFontSize(row.size);
    doc.setTextColor(...NAVY);
    const textH = row.lines.length * (row.size + 2.5);
    const startTextY = curLY + Math.max(10, (rh - textH) / 2 + row.size - 0.5);
    if ('center' in row && row.center) {
      doc.text(row.lines, margin + leftW / 2, startTextY, {
        lineHeightFactor: 1.25,
        align: 'center',
      });
    } else {
      doc.text(row.lines, margin + padX, startTextY, { lineHeightFactor: 1.25 });
    }
    curLY += rh;
    if (idx < buyerRows.length - 1) {
      doc.setDrawColor(...BORDER);
      doc.line(margin, curLY, midX, curLY);
    }
  });

  let curRY = topY;
  rightPairs.forEach((pair, idx) => {
    const rh = pair.h * rightScale;
    if (pair.isOrder) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(...NAVY);
      doc.text(orderLines, midX + padX, curRY + 11, { lineHeightFactor: 1.25 });
      doc.text(pair.value, midX + padX, curRY + rh - 6);
    } else {
      doc.setDrawColor(...BORDER);
      doc.line(rightValX, curRY, rightValX, curRY + rh);
      drawBoxText(pair.label, midX + padX, curRY + rh / 2 + 2.5, rightValX - midX - padX * 2, {
        bold: false,
        size: 7.5,
        color: SLATE_TEXT,
      });
      drawBoxText(
        pair.value,
        rightValX + padX,
        curRY + rh / 2 + 2.5,
        margin + contentW - rightValX - padX * 2,
        { bold: Boolean(pair.boldVal), size: 7.7, color: pair.valColor ?? NAVY },
      );
    }
    curRY += rh;
    if (idx < rightPairs.length - 1) {
      doc.setDrawColor(...BORDER);
      doc.line(midX, curRY, margin + contentW, curRY);
    }
  });

  // Outer frame & middle divider drawn last for razor-sharp corners
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.75);
  doc.rect(margin, topY, contentW, headerBlockH);
  doc.line(midX, topY, midX, topY + headerBlockH);

  // Service Line Items Table (exact 9 columns matching sample PDF)
  const tableStartY = topY + headerBlockH;
  const bodyRows = invoice.items.map((item, idx) => [
    String(idx + 1),
    item.description,
    item.sac || '-',
    formatInrPlain(item.taxableAmount),
    `${item.cgstRate}%`,
    formatInrPlain(item.cgstAmount),
    `${item.sgstRate}%`,
    formatInrPlain(item.sgstAmount),
    formatInrPlain(item.lineTotal),
  ]);

  autoTable(doc, {
    startY: tableStartY,
    margin: { left: margin, right: margin },
    tableWidth: contentW,
    theme: 'grid',
    head: [
      [
        'Sl.No',
        'Description of Services',
        'SAC',
        'Taxable\nAmount (Rs)',
        'CGST\nRate (%)',
        'CGST\nAmount',
        'SGST\nRate (%)',
        'SGST\nAmount',
        'Total',
      ],
    ],
    body: bodyRows,
    styles: {
      font: 'helvetica',
      fontSize: 7.2,
      textColor: [15, 23, 42],
      lineColor: BORDER,
      lineWidth: 0.7,
      cellPadding: 6,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: TINT_HEADER,
      textColor: NAVY,
      fontStyle: 'bold',
      halign: 'center',
      valign: 'middle',
      fontSize: 7.2,
      minCellHeight: 28,
    },
    bodyStyles: {
      minCellHeight: 34,
    },
    columnStyles: {
      0: { cellWidth: 26, halign: 'center', valign: 'middle' },
      1: { cellWidth: 140.28, halign: 'left', valign: 'middle' },
      2: { cellWidth: 42, halign: 'center', valign: 'middle' },
      3: { cellWidth: 69, halign: 'right', valign: 'middle' },
      4: { cellWidth: 38, halign: 'center', valign: 'middle' },
      5: { cellWidth: 57, halign: 'right', valign: 'middle' },
      6: { cellWidth: 38, halign: 'center', valign: 'middle' },
      7: { cellWidth: 57, halign: 'right', valign: 'middle' },
      8: { cellWidth: 72, halign: 'right', valign: 'middle', fontStyle: 'bold' },
    },
  });

  const afterTableY =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ??
    tableStartY + 220;

  // Totals & Bank Account Block aligned flush with midX
  const rowH = [26, 16.5, 16.5, 16.5, 17.5, 21]; // total = 114
  const totalSumH = rowH.reduce((a, b) => a + b, 0);
  let sumY = afterTableY;
  if (sumY + totalSumH + 100 > pageHeight - 36) {
    doc.addPage();
    sumY = 36;
  }

  const words = invoice.amountInWords || numberToIndianRupeesWords(invoice.roundedOffTotal);
  const cgstLabel = formatRateLabel(invoice.items.map((i) => i.cgstRate));
  const sgstLabel = formatRateLabel(invoice.items.map((i) => i.sgstRate));

  const wordsColW = leftW; // 216pt — aligns seamlessly with upper grid divider!
  const labelColW = 198.28;
  const valColX = margin + wordsColW + labelColW;
  const valColW = contentW - wordsColW - labelColW; // 125pt

  // Fill TOTAL label cell and Rounded Off row subtly
  doc.setFillColor(...TINT_LABEL);
  doc.rect(margin + wordsColW, sumY, rightW, rowH[0], 'F');
  doc.setFillColor(...TINT_TOTAL);
  doc.rect(margin + wordsColW, sumY + totalSumH - rowH[5], rightW, rowH[5], 'F');

  // Subtle fill on "Bank Account Details:" bar
  const bankTopY = sumY + 46;
  const bankRowsH = (totalSumH - 46) / 4;
  doc.setFillColor(...TINT_HEADER);
  doc.rect(margin, bankTopY, wordsColW, bankRowsH, 'F');

  // Grid lines
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.75);
  doc.rect(margin, sumY, contentW, totalSumH);
  doc.line(margin + wordsColW, sumY, margin + wordsColW, sumY + totalSumH);
  doc.line(valColX, sumY + rowH[0], valColX, sumY + totalSumH);

  let ry = sumY;
  for (let i = 0; i < rowH.length - 1; i++) {
    ry += rowH[i];
    doc.line(margin + wordsColW, ry, margin + contentW, ry);
  }
  doc.line(margin, bankTopY, margin + wordsColW, bankTopY);
  for (let i = 1; i < 4; i++) {
    doc.line(margin, bankTopY + bankRowsH * i, margin + wordsColW, bankTopY + bankRowsH * i);
  }

  // Left: Total Invoice Amount In Words
  drawBoxText('Total Invoice Amount (In Words) :', margin + padX, sumY + 11, wordsColW - padX * 2, {
    bold: false,
    size: 7.4,
    color: SLATE_TEXT,
  });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...NAVY);
  const wordLines = doc.splitTextToSize(words, wordsColW - padX * 2) as string[];
  doc.text(wordLines, margin + padX, sumY + 21.5, { lineHeightFactor: 1.25 });

  // Left: Bank Account Details
  const bankEntries = [
    'Bank Account Details:',
    `Bank Name: ${invoice.bankName || '-'}`,
    `Bank A/C No: ${invoice.bankAccountNo || '-'}`,
    `Bank IFSC: ${invoice.bankIfsc || '-'}`,
  ];
  bankEntries.forEach((line, idx) => {
    drawBoxText(
      line,
      margin + padX,
      bankTopY + bankRowsH * idx + bankRowsH / 2 + 2.5,
      wordsColW - padX * 2,
      { bold: true, size: idx === 0 ? 7.6 : 7.4, color: NAVY },
    );
  });

  // Right: Totals
  drawBoxText(
    'TOTAL',
    margin + wordsColW + labelColW / 2,
    sumY + rowH[0] / 2 + 3,
    labelColW - 8,
    { bold: true, size: 8.8, align: 'center', color: NAVY },
  );

  const totalRows: [string, string, boolean][] = [
    ['Total Taxable Amount', formatInrPlain(invoice.totalTaxableAmount), false],
    [`Add CGST ${cgstLabel}`, formatInrPlain(invoice.totalCgstAmount), false],
    [`Add SGST ${sgstLabel}`, formatInrPlain(invoice.totalSgstAmount), false],
    ['Total Invoice Value', formatInrPlain(invoice.totalInvoiceValue), true],
    ['Rounded Off', formatInrPlain(invoice.roundedOffTotal), true],
  ];

  let ty = sumY + rowH[0];
  totalRows.forEach(([label, value, isBold], idx) => {
    const h = rowH[idx + 1];
    const isFinal = idx === totalRows.length - 1;
    drawBoxText(label, margin + wordsColW + padX, ty + h / 2 + 2.5, labelColW - padX * 2, {
      bold: true,
      size: isFinal ? 8.3 : 7.6,
      color: isFinal ? NAVY : SLATE_TEXT,
    });
    drawBoxText(value, margin + contentW - padX, ty + h / 2 + 2.6, valColW - padX * 2, {
      bold: isBold || isFinal,
      size: isFinal ? 8.7 : 7.8,
      align: 'right',
      color: isFinal ? NAVY : NAVY,
    });
    ty += h;
  });

  // Footer Declarations & Authorized Signatory
  let footY = sumY + totalSumH + 22;
  drawBoxText(
    invoice.jurisdictionNote || 'E. & O.E. Subject to Gauhati Jurisdiction.',
    margin,
    footY,
    310,
    { italic: true, size: 8, color: SLATE_TEXT },
  );
  footY += 16;
  drawBoxText(
    invoice.certificationNote || 'Certified that the particulars given above are true & correct.',
    margin,
    footY,
    310,
    { italic: true, size: 8, color: SLATE_TEXT },
  );

  const sigRightX = margin + contentW;
  drawBoxText(`For ${invoice.supplierName}`, sigRightX, sumY + totalSumH + 22, 220, {
    bold: true,
    size: 8.5,
    align: 'right',
    color: NAVY,
  });
  drawBoxText('Authorized Signatory', sigRightX, sumY + totalSumH + 72, 220, {
    bold: true,
    size: 8,
    align: 'right',
    color: SLATE_TEXT,
  });
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.6);
  doc.line(sigRightX - 125, sumY + totalSumH + 60, sigRightX, sumY + totalSumH + 60);

  // Clean bottom brand footer & accent stripe
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.6);
  doc.line(margin, pageHeight - 36, margin + contentW, pageHeight - 36);
  drawBoxText(
    'Printed by Shiv Enterprise ERP System',
    pageWidth / 2,
    pageHeight - 25,
    contentW,
    { size: 7.2, align: 'center', color: SLATE_TEXT },
  );
  doc.setFillColor(...CRIMSON);
  doc.rect(margin, pageHeight - 16, 130, 3, 'F');
  doc.setFillColor(...NAVY);
  doc.rect(margin + 130, pageHeight - 16, contentW - 130, 3, 'F');

  // Subtle centered diagonal watermark across all pages
  const wmText = 'M/S Shiv Enterprise';
  const wmFontSize = 44;
  const wmAngleDeg = 35;
  const wmAngleRad = (wmAngleDeg * Math.PI) / 180;
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.saveGraphicsState();
    doc.setGState(new GState({ opacity: 0.075 }));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(wmFontSize);
    doc.setTextColor(...NAVY);
    const textW = doc.getTextWidth(wmText);
    const capH = wmFontSize * 0.35;
    const wmX =
      pageWidth / 2 - (textW / 2) * Math.cos(wmAngleRad) + (capH / 2) * Math.sin(wmAngleRad);
    const wmY =
      pageHeight / 2 + (textW / 2) * Math.sin(wmAngleRad) + (capH / 2) * Math.cos(wmAngleRad);
    doc.text(wmText, wmX, wmY, { angle: wmAngleDeg });
    doc.restoreGraphicsState();
  }

  const safeFileNo = invoice.invoiceNo.replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`tax-invoice-${safeFileNo}-${invoice.invoiceDate}.pdf`);
}

export function exportInvoicesRegisterPdf(
  workspace: WorkspaceProfile | null,
  invoices: Invoice[],
  subtitle?: string,
): void {
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'APDCL Invoices Register',
    subtitle: subtitle ?? `${invoices.length} invoice(s) recorded`,
  });

  const totalTaxable = invoices.reduce((s, i) => s + i.totalTaxableAmount, 0);
  const totalGst = invoices.reduce((s, i) => s + i.totalCgstAmount + i.totalSgstAmount, 0);
  const totalValue = invoices.reduce((s, i) => s + i.roundedOffTotal, 0);

  autoTable(doc, {
    startY,
    head: [['Invoice No', 'Date', 'WO / P.O.', 'Billed To', 'Taxable Amt', 'CGST + SGST', 'Rounded Total', 'Status']],
    body: invoices.map((inv) => [
      inv.invoiceNo,
      formatDisplayDate(inv.invoiceDate),
      [inv.workOrderNo, inv.poNo].filter(Boolean).join(' / ') || '-',
      inv.billedToName,
      formatPdfCurrency(inv.totalTaxableAmount, currency),
      formatPdfCurrency(inv.totalCgstAmount + inv.totalSgstAmount, currency),
      formatPdfCurrency(inv.roundedOffTotal, currency),
      inv.status,
    ]),
    foot: [[
      'TOTAL',
      '',
      '',
      `${invoices.length} Invoices`,
      formatPdfCurrency(totalTaxable, currency),
      formatPdfCurrency(totalGst, currency),
      formatPdfCurrency(totalValue, currency),
      '',
    ]],
    styles: { fontSize: 7.4, cellPadding: 4 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
  });

  addPageNumbers(doc);
  doc.save(`tax-invoices-register-${todayIsoDate()}.pdf`);
}

export function exportGstReportPdf(
  workspace: WorkspaceProfile | null,
  summary: GstSummaryData,
  subtitle?: string,
): void {
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'Project-wise Input & Output GST Summary Report',
    subtitle:
      subtitle ??
      `Projects: ${summary.rows.length} · Invoices: ${summary.outputInvoices.length} · Vendor Purchases: ${summary.inputPurchases.length} · Payments: ${summary.gstPayments.length}`,
  });

  const { totals } = summary;
  const netLabel =
    totals.netGst > 0
      ? 'Net GST Payable (Out - In)'
      : totals.netGst < 0
        ? 'Net Input Tax Credit (ITC)'
        : 'Net GST Position (Balanced)';

  autoTable(doc, {
    startY,
    head: [['GST Metric', 'Count', 'Amount']],
    body: [
      ['Output GST (Tax Invoices - CGST + SGST)', `${totals.invoiceCount} Invoices`, formatPdfCurrency(totals.outputGst, currency)],
      ['Input GST (Vendor Purchases - 18%)', `${totals.purchaseCount} Bills`, formatPdfCurrency(totals.inputGst, currency)],
      [netLabel, 'Output - Input', formatPdfCurrency(Math.abs(totals.netGst), currency)],
      ['GST Payments Recorded', `${totals.paymentCount} Payments`, formatPdfCurrency(totals.gstPaid, currency)],
      ['Remaining GST Payable Due', 'Net Payable - Paid', formatPdfCurrency(totals.gstBalanceDue, currency)],
    ],
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: { 2: { halign: 'right' } },
  });

  let y = getLastY(doc, startY + 110);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('1. Project-wise Input & Output GST Reconciliation', 40, y);

  autoTable(doc, {
    startY: y + 8,
    head: [
      ['Project / WO No', 'Input Base', 'Input GST', 'Output Taxable', 'Output GST', 'Net GST', 'GST Paid', 'Balance Due'],
    ],
    body: summary.rows.map((r) => [
      r.workOrderNo,
      formatPdfCurrency(r.inputBase, currency),
      formatPdfCurrency(r.inputGst, currency),
      formatPdfCurrency(r.outputTaxable, currency),
      formatPdfCurrency(r.outputGst, currency),
      formatPdfCurrency(r.netGst, currency),
      formatPdfCurrency(r.gstPaid, currency),
      formatPdfCurrency(r.gstBalanceDue, currency),
    ]),
    foot: [
      [
        'TOTAL',
        formatPdfCurrency(totals.inputBase, currency),
        formatPdfCurrency(totals.inputGst, currency),
        formatPdfCurrency(totals.outputTaxable, currency),
        formatPdfCurrency(totals.outputGst, currency),
        formatPdfCurrency(totals.netGst, currency),
        formatPdfCurrency(totals.gstPaid, currency),
        formatPdfCurrency(totals.gstBalanceDue, currency),
      ],
    ],
    styles: { fontSize: 7, cellPadding: 3.5 },
    headStyles: { fillColor: [29, 78, 216], textColor: 255 },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
  });

  if (summary.gstPayments.length > 0) {
    y = getLastY(doc, y + 80);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text('2. GST Payment Track Record', 40, y);

    autoTable(doc, {
      startY: y + 8,
      head: [['Date', 'Challan / Ref No', 'WO No', 'Mode', 'Remarks', 'Amount Paid']],
      body: summary.gstPayments.map((p) => [
        p.paymentDate,
        p.challanNo,
        p.workOrderNo || '-',
        p.paymentMode,
        p.remarks || '-',
        formatPdfCurrency(p.amount, currency),
      ]),
      foot: [['TOTAL', '', '', '', `${summary.gstPayments.length} Payments`, formatPdfCurrency(totals.gstPaid, currency)]],
      styles: { fontSize: 7.2, cellPadding: 3.5 },
      headStyles: { fillColor: [22, 101, 52], textColor: 255 },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      columnStyles: { 5: { halign: 'right' } },
    });
  }

  if (summary.outputInvoices.length > 0) {
    y = getLastY(doc, y + 80);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text('3. Output GST Register (Project Tax Invoices)', 40, y);

    autoTable(doc, {
      startY: y + 8,
      head: [['Date', 'Invoice No', 'WO No', 'Billed To', 'Status', 'Taxable Amt', 'CGST', 'SGST', 'Output GST']],
      body: summary.outputInvoices.map((inv) => [
        inv.invoiceDate,
        inv.invoiceNo,
        inv.workOrderNo || '-',
        inv.billedToName,
        inv.status,
        formatPdfCurrency(inv.totalTaxableAmount, currency),
        formatPdfCurrency(inv.totalCgstAmount, currency),
        formatPdfCurrency(inv.totalSgstAmount, currency),
        formatPdfCurrency(inv.totalCgstAmount + inv.totalSgstAmount, currency),
      ]),
      styles: { fontSize: 7, cellPadding: 3.5 },
      headStyles: { fillColor: [15, 23, 42], textColor: 255 },
      columnStyles: {
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right' },
      },
    });
  }

  if (summary.inputPurchases.length > 0) {
    y = getLastY(doc, y + 80);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text('4. Input GST Register (Vendor Purchases — 18% GST)', 40, y);

    autoTable(doc, {
      startY: y + 8,
      head: [['Date', 'Bill / Ref No', 'WO No', 'Vendor', 'Base Value', 'GST 18%', 'Total Amount']],
      body: summary.inputPurchases.map((tx) => [
        tx.txDate,
        tx.referenceNo,
        tx.workOrderNo || '-',
        tx.vendorName,
        formatPdfCurrency(tx.baseAmount, currency),
        formatPdfCurrency(tx.gstAmount, currency),
        formatPdfCurrency(tx.amount, currency),
      ]),
      styles: { fontSize: 7.2, cellPadding: 3.5 },
      headStyles: { fillColor: [30, 41, 59], textColor: 255 },
      columnStyles: {
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
    });
  }

  addPageNumbers(doc);
  doc.save(`gst-summary-report-${todayIsoDate()}.pdf`);
}


