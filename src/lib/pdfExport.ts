import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatPdfCurrency, formatNumber, todayIsoDate } from './format';
import { BLUEPRINT_LIMITS } from './validation';
import type {
  CurrencyCode,
  EarnestMoney,
  FirmDocument,
  InventoryItem,
  LabourPayment,
  Loan,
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
): void {
  const { doc, currency, startY } = createReportDoc({
    workspace,
    reportTitle: 'Security Money Deposit Register',
    subtitle: subtitle || `Total Security Money Deposit Entries: ${entries.length}`,
  });

  const totalBill = entries.reduce((s, e) => s + e.totalBillValue, 0);
  const totalSecurity = entries.reduce((s, e) => s + e.securityAmount, 0);

  autoTable(doc, {
    startY,
    head: [
      [
        'Work Order / P.O.',
        'Name of Sub-Division',
        'Commencement / Completion',
        'C.B No & Date',
        'MB Page No',
        'Total Bill Value',
        '10% Security Amt',
        'Status',
      ],
    ],
    body: [
      ...entries.map((e) => [
        `${e.workOrderNo || '-'} / ${e.poNumber || '-'}`,
        e.subDivisionName || '-',
        `${e.commencementDate || '-'} to ${e.completionDate || '-'}`,
        `${e.cbNo || '-'} (${e.cbDate || '-'})`,
        e.mbPageNo || '-',
        formatPdfCurrency(e.totalBillValue, currency),
        formatPdfCurrency(e.securityAmount, currency),
        e.status,
      ]),
      [
        'TOTAL',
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
        'Worker / Gang',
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
  const totPurchased = summaries.reduce((s, v) => s + v.totalPurchased, 0);
  const totPaid = summaries.reduce((s, v) => s + v.totalPaid, 0);
  const totRemaining = summaries.reduce((s, v) => s + v.remainingBalance, 0);

  autoTable(doc, {
    startY,
    head: [['Vendor Name', 'Category', 'Opening Bal.', 'Total Purchased', 'Payments Done', 'Remaining Bal.']],
    body: [
      ...summaries.map((s) => [
        s.vendor.vendorName,
        s.vendor.category,
        formatPdfCurrency(s.vendor.openingBalance, currency),
        formatPdfCurrency(s.totalPurchased, currency),
        formatPdfCurrency(s.totalPaid, currency),
        formatPdfCurrency(s.remainingBalance, currency),
      ]),
      [
        'TOTAL',
        '',
        formatPdfCurrency(totOpening, currency),
        formatPdfCurrency(totPurchased, currency),
        formatPdfCurrency(totPaid, currency),
        formatPdfCurrency(totRemaining, currency),
      ],
    ],
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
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
    head: [['Date', 'Vendor', 'Type', 'Ref / Bill No', 'WO Ref', 'Mode', 'Purchase (+)', 'Payment (-)']],
    body: sortedTx.map((t) => [
      t.txDate,
      t.vendorName,
      t.txType,
      t.referenceNo,
      t.workOrderNo || '-',
      t.paymentMode,
      t.txType === 'Purchase' ? formatPdfCurrency(t.amount, currency) : '-',
      t.txType === 'Payment' ? formatPdfCurrency(t.amount, currency) : '-',
    ]),
    styles: { fontSize: 8, cellPadding: 4.5 },
    headStyles: { fillColor: [29, 78, 216], textColor: 255 },
    columnStyles: {
      6: { halign: 'right' },
      7: { halign: 'right' },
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
        'Custom Field',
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
        l.customFieldLabel || l.customFieldValue
          ? `${l.customFieldLabel ? `${l.customFieldLabel}: ` : ''}${l.customFieldValue || '-'}`
          : '-',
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
      'Consolidated Work Orders, EMD, Security Money Deposit, Inventory, Labour, Vendors, Expenses & Loans',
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
      ['Security Money Deposit Held', `${securityDeposits.length} Entries (Total: ${formatPdfCurrency(totalSdTotal, currency)} · Released: ${formatPdfCurrency(totalSdReleased, currency)})`, formatPdfCurrency(totalSdHeld, currency)],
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
    head: [['Vendor', 'Opening Bal.', 'Purchases', 'Payments Done', 'Remaining Bal.']],
    body: params.vendorSummaries.map((s) => [
      s.vendor.vendorName,
      formatPdfCurrency(s.vendor.openingBalance, currency),
      formatPdfCurrency(s.totalPurchased, currency),
      formatPdfCurrency(s.totalPaid, currency),
      formatPdfCurrency(s.remainingBalance, currency),
    ]),
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [29, 78, 216], textColor: 255 },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
    },
  });

  y = getLastY(doc, y + 60);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('4. Security Money Deposit (Work Order & P.O. Linked)', 40, y);
  autoTable(doc, {
    startY: y + 8,
    head: [['WO / P.O.', 'Sub-Division', 'Start / End', 'C.B No (Date) / MB', 'Bill Value', '10% Security', 'Status']],
    body: securityDeposits.map((s) => [
      `${s.workOrderNo || '-'} / ${s.poNumber || '-'}`,
      s.subDivisionName || '-',
      `${s.commencementDate || '-'} / ${s.completionDate || '-'}`,
      `${s.cbNo || '-'} (${s.cbDate || '-'}) / ${s.mbPageNo || '-'}`,
      formatPdfCurrency(s.totalBillValue, currency),
      formatPdfCurrency(s.securityAmount, currency),
      s.status,
    ]),
    styles: { fontSize: 7.5, cellPadding: 4 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' } },
  });

  y = getLastY(doc, y + 60);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('5. Labour Payments Summary', 40, y);
  autoTable(doc, {
    startY: y + 8,
    head: [['WO No', 'Worker / Gang', 'Total Amt', '1st Paid (Date / Vch)', 'Bal. Paid (Date / Vch)', 'Total Paid', 'Balance']],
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
      head: [['Loan Date', 'Borrower', 'Custom Field', 'Loan Amount', 'Repayments (Amt / Date / Mode)', 'Total Paid', 'Balance', 'Status']],
      body: loans.map((l) => [
        l.loanDate,
        l.borrowerName,
        l.customFieldLabel || l.customFieldValue
          ? `${l.customFieldLabel ? `${l.customFieldLabel}: ` : ''}${l.customFieldValue || '-'}`
          : '-',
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
