import jsPDF, { GState } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDisplayDate, formatPdfCurrency, formatNumber, numberToIndianRupeesWords, todayIsoDate } from './format';
import { BLUEPRINT_LIMITS } from './validation';
import { computeSdWithdrawalReminder } from './sdReminder';
import type { GstSummaryData, GstTdsSummaryData } from './gstSummary';
import type { IncomeTaxSummaryData, LabourCessSummaryData } from './taxCessSummary';
import type {
  BankAccountExportRow,
  BankStatementExportRow,
  CurrencyCode,
  EarnestMoney,
  FirmDocument,
  InventoryItem,
  Invoice,
  LabourPayment,
  Loan,
  LoanExpense,
  PettyCashEntry,
  ProjectBill,
  ProjectExpense,
  PurchaseOrder,
  SecurityDeposit,
  VendorBalanceSummary,
  VendorTransaction,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';

const PDF_NAVY: [number, number, number] = [15, 23, 42];
const PDF_SLATE_TEXT: [number, number, number] = [51, 65, 85];
const PDF_CRIMSON: [number, number, number] = [185, 28, 28];
const PDF_BORDER: [number, number, number] = [30, 41, 59];
const PDF_TINT_HEADER: [number, number, number] = [241, 245, 249];
const PDF_TINT_LABEL: [number, number, number] = [248, 250, 252];
const PDF_TINT_TOTAL: [number, number, number] = [226, 232, 240];
const PDF_MARGIN = 28;
const PDF_FOOTER_SAFE_BOTTOM = 48;

interface ReportMeta {
  workspace: WorkspaceProfile | null;
  reportTitle: string;
  subtitle?: string;
}

function drawPdfText(
  doc: jsPDF,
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
): void {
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
  const [r, g, b] = opts?.color ?? PDF_NAVY;
  doc.setTextColor(r, g, b);
  doc.text(text, x, y, { maxWidth: maxW, align: opts?.align ?? 'left' });
}

function drawTopBrandAccentBar(doc: jsPDF): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentW = pageWidth - PDF_MARGIN * 2;
  doc.setFillColor(...PDF_CRIMSON);
  doc.rect(PDF_MARGIN, 16, 130, 3.5, 'F');
  doc.setFillColor(...PDF_NAVY);
  doc.rect(PDF_MARGIN + 130, 16, contentW - 130, 3.5, 'F');
}

function drawInvoiceLetterhead(
  doc: jsPDF,
  logoDataUrl: string | null,
): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentW = pageWidth - PDF_MARGIN * 2;

  drawTopBrandAccentBar(doc);

  const lhTop = 24;
  const logoSize = 68;
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', PDF_MARGIN + 2, lhTop + 4, logoSize, logoSize);
  }

  const textX = PDF_MARGIN + logoSize + 14;
  const maxHeaderW = PDF_MARGIN + contentW - textX;

  drawPdfText(doc, 'M/S Shiv Enterprise', textX, lhTop + 17, maxHeaderW, {
    bold: true,
    size: 14.5,
    color: PDF_NAVY,
  });
  drawPdfText(
    doc,
    'Barthakur Mill Road, Ulubari, Guwahati - 781007',
    textX,
    lhTop + 31,
    maxHeaderW,
    { bold: false, size: 8.8, color: PDF_SLATE_TEXT },
  );
  drawPdfText(
    doc,
    'Govt Reg Electrical Contractor and Supplier',
    textX,
    lhTop + 44,
    maxHeaderW,
    { bold: true, size: 9.2, color: PDF_CRIMSON },
  );
  drawPdfText(doc, 'GSTIN No : 18ASKPM4238N1Z4', textX, lhTop + 57, maxHeaderW, {
    bold: true,
    size: 8.6,
    color: PDF_NAVY,
  });
  drawPdfText(
    doc,
    'Phone No : 9864602637   |   Email : hello@shiventerprise.org',
    textX,
    lhTop + 70,
    maxHeaderW,
    { bold: false, size: 8.3, color: PDF_SLATE_TEXT },
  );

  // Double rule beneath letterhead
  doc.setFillColor(...PDF_NAVY);
  doc.rect(PDF_MARGIN, 104, contentW, 1.5, 'F');
  doc.setFillColor(...PDF_CRIMSON);
  doc.rect(PDF_MARGIN, 107, contentW, 0.75, 'F');
}

function drawInvoiceTitleBar(
  doc: jsPDF,
  title: string,
  titleBarY = 115,
  titleBarH = 22,
  fontSize = 11,
): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentW = pageWidth - PDF_MARGIN * 2;
  doc.setFillColor(...PDF_TINT_HEADER);
  doc.setDrawColor(...PDF_BORDER);
  doc.setLineWidth(0.75);
  doc.rect(PDF_MARGIN, titleBarY, contentW, titleBarH, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(fontSize);
  doc.setTextColor(...PDF_NAVY);
  const label = title.toUpperCase();
  doc.text(label, pageWidth / 2, titleBarY + 14.8, { align: 'center' });
  const titleW = doc.getTextWidth(label);
  doc.setDrawColor(...PDF_NAVY);
  doc.setLineWidth(0.8);
  doc.line(pageWidth / 2 - titleW / 2, titleBarY + 17, pageWidth / 2 + titleW / 2, titleBarY + 17);
}

async function createReportDoc(
  meta: ReportMeta,
): Promise<{ doc: jsPDF; currency: CurrencyCode; startY: number }> {
  const logoDataUrl = await loadInvoiceLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentW = pageWidth - PDF_MARGIN * 2;
  const currency = meta.workspace?.currencyCode ?? 'INR';

  drawInvoiceLetterhead(doc, logoDataUrl);
  drawInvoiceTitleBar(doc, meta.reportTitle, 115, 22, 10.6);

  // Flush metadata strip below title bar matching invoice box grid
  const metaY = 137;
  const metaRight = `Generated: ${formatDisplayDate(todayIsoDate())}   |   Currency: ${currency}`;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  const rightW = doc.getTextWidth(metaRight) + 16;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  const leftMaxW = Math.max(120, contentW - rightW - 14);
  const subLines = meta.subtitle
    ? (doc.splitTextToSize(meta.subtitle, leftMaxW) as string[])
    : [];
  const metaH = Math.max(19, subLines.length * 10 + 8);

  doc.setFillColor(...PDF_TINT_LABEL);
  doc.setDrawColor(...PDF_BORDER);
  doc.setLineWidth(0.65);
  doc.rect(PDF_MARGIN, metaY, contentW, metaH, 'FD');

  if (subLines.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(...PDF_SLATE_TEXT);
    const textH = subLines.length * 9.5;
    const textStartY = metaY + Math.max(11, (metaH - textH) / 2 + 6.5);
    doc.text(subLines, PDF_MARGIN + 6, textStartY, { lineHeightFactor: 1.25 });
  }

  doc.line(PDF_MARGIN + contentW - rightW, metaY, PDF_MARGIN + contentW - rightW, metaY + metaH);
  drawPdfText(
    doc,
    metaRight,
    PDF_MARGIN + contentW - 6,
    metaY + metaH / 2 + 2.5,
    rightW - 10,
    { bold: true, size: 7.2, align: 'right', color: PDF_NAVY },
  );

  return { doc, currency, startY: metaY + metaH + 12 };
}

function drawInvoiceFooterAndWatermark(
  doc: jsPDF,
  opts?: {
    showPageNumbers?: boolean;
    watermarkOpacity?: number;
    leftFooterText?: string;
    repeatTopAccentBar?: boolean;
  },
): void {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentW = pageWidth - PDF_MARGIN * 2;
  const wmText = 'M/S Shiv Enterprise';
  const wmFontSize = 44;
  const wmAngleDeg = 35;
  const wmAngleRad = (wmAngleDeg * Math.PI) / 180;
  const wmOpacity = opts?.watermarkOpacity ?? 0.045;

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);

    if (opts?.repeatTopAccentBar && i > 1) {
      drawTopBrandAccentBar(doc);
    }

    // Footer rule & brand bar matching Tax Invoice PDF
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.6);
    doc.line(PDF_MARGIN, pageHeight - 36, PDF_MARGIN + contentW, pageHeight - 36);

    if (opts?.leftFooterText) {
      drawPdfText(doc, opts.leftFooterText, PDF_MARGIN, pageHeight - 25, contentW * 0.35, {
        size: 7.2,
        align: 'left',
        color: PDF_SLATE_TEXT,
      });
    }

    drawPdfText(
      doc,
      'Generated by Shiv Enterprise ERP System',
      pageWidth / 2,
      pageHeight - 25,
      contentW,
      { size: 7.2, align: 'center', color: PDF_SLATE_TEXT },
    );

    if (opts?.showPageNumbers) {
      drawPdfText(
        doc,
        `Page ${i} of ${pageCount}`,
        PDF_MARGIN + contentW,
        pageHeight - 25,
        100,
        { bold: true, size: 7.2, align: 'right', color: PDF_NAVY },
      );
    }

    doc.setFillColor(...PDF_CRIMSON);
    doc.rect(PDF_MARGIN, pageHeight - 16, 130, 3, 'F');
    doc.setFillColor(...PDF_NAVY);
    doc.rect(PDF_MARGIN + 130, pageHeight - 16, contentW - 130, 3, 'F');

    // Subtle centered diagonal watermark
    doc.saveGraphicsState();
    doc.setGState(new GState({ opacity: wmOpacity }));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(wmFontSize);
    doc.setTextColor(...PDF_NAVY);
    const textW = doc.getTextWidth(wmText);
    const capH = wmFontSize * 0.35;
    const wmX =
      pageWidth / 2 - (textW / 2) * Math.cos(wmAngleRad) + (capH / 2) * Math.sin(wmAngleRad);
    const wmY =
      pageHeight / 2 + (textW / 2) * Math.sin(wmAngleRad) + (capH / 2) * Math.cos(wmAngleRad);
    doc.text(wmText, wmX, wmY, { angle: wmAngleDeg });
    doc.restoreGraphicsState();
  }
}

function addPageNumbers(doc: jsPDF): void {
  drawInvoiceFooterAndWatermark(doc, {
    showPageNumbers: true,
    watermarkOpacity: 0.045,
    leftFooterText: 'M/S Shiv Enterprise — Official Report',
    repeatTopAccentBar: true,
  });
}

function drawReportSectionHeading(doc: jsPDF, text: string, y: number): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  const nextY = y + 54 > pageHeight - PDF_FOOTER_SAFE_BOTTOM ? 38 : y;
  if (nextY === 38) {
    doc.addPage();
  }
  doc.setFillColor(...PDF_CRIMSON);
  doc.rect(PDF_MARGIN, nextY - 8.5, 2.8, 11, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...PDF_NAVY);
  doc.text(text, PDF_MARGIN + 7, nextY);
  return nextY + 6;
}

type AutoTableOptions = Parameters<typeof autoTable>[1];

function reportTable(doc: jsPDF, opts: AutoTableOptions): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentW = pageWidth - PDF_MARGIN * 2;
  const userDidParseCell = opts.didParseCell;

  autoTable(doc, {
    ...opts,
    margin: {
      left: PDF_MARGIN,
      right: PDF_MARGIN,
      top: 28,
      bottom: PDF_FOOTER_SAFE_BOTTOM,
      ...(typeof opts.margin === 'object' && opts.margin !== null ? opts.margin : {}),
    },
    tableWidth: opts.tableWidth ?? contentW,
    theme: 'grid',
    showFoot: opts.showFoot ?? 'lastPage',
    styles: {
      font: 'helvetica',
      fontSize: 7.2,
      textColor: PDF_NAVY,
      lineColor: PDF_BORDER,
      lineWidth: 0.55,
      cellPadding: 4.5,
      valign: 'middle',
      overflow: 'linebreak',
      ...opts.styles,
    },
    headStyles: {
      fillColor: PDF_TINT_HEADER,
      textColor: PDF_NAVY,
      fontStyle: 'bold',
      fontSize: 7.2,
      valign: 'middle',
      lineColor: PDF_BORDER,
      lineWidth: 0.65,
      minCellHeight: 22,
      ...opts.headStyles,
    },
    footStyles: {
      fillColor: PDF_TINT_TOTAL,
      textColor: PDF_NAVY,
      fontStyle: 'bold',
      fontSize: 7.2,
      valign: 'middle',
      lineColor: PDF_BORDER,
      lineWidth: 0.65,
      ...opts.footStyles,
    },
    alternateRowStyles: {
      fillColor: [255, 255, 255],
      ...opts.alternateRowStyles,
    },
    didParseCell: (data) => {
      if (data.section === 'body') {
        const rawRow = data.row.raw;
        const firstCell = Array.isArray(rawRow) ? rawRow[0] : undefined;
        if (firstCell === 'TOTAL') {
          data.cell.styles.fillColor = PDF_TINT_TOTAL;
          data.cell.styles.textColor = PDF_NAVY;
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.lineColor = PDF_BORDER;
          data.cell.styles.lineWidth = 0.65;
        }
      }
      if (userDidParseCell) userDidParseCell(data);
    },
  });
}

function getLastY(doc: jsPDF, fallback: number): number {
  const withTable = doc as jsPDF & { lastAutoTable?: { finalY: number } };
  return (withTable.lastAutoTable?.finalY ?? fallback) + 18;
}

export async function exportWorkOrdersAndPosPdf(
  workspace: WorkspaceProfile | null,
  workOrders: WorkOrder[],
  purchaseOrders: PurchaseOrder[],
  subtitle?: string,
): Promise<void> {
  const poCount = workOrders.filter((w) => Boolean(w.poNumber)).length + purchaseOrders.length;
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Work Orders & P.O. Register',
    subtitle: subtitle || `Total Work Orders: ${workOrders.length} · P.O. References: ${poCount}`,
  });

  const totalContract = workOrders.reduce((s, w) => s + w.contractValue, 0);

  reportTable(doc, {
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
    columnStyles: {
      1: { halign: 'center' },
      3: { halign: 'center' },
      6: { halign: 'center' },
      7: { halign: 'right' },
    },
  });

  if (purchaseOrders.length > 0) {
    const totalPo = purchaseOrders.reduce((s, p) => s + p.poAmount, 0);
    const poStartY = drawReportSectionHeading(
      doc,
      'Additional Purchase Orders (P.O. Number & Date Ledger)',
      getLastY(doc, startY + 80),
    );

    reportTable(doc, {
      startY: poStartY,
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
      columnStyles: {
        1: { halign: 'center' },
        4: { halign: 'center' },
        5: { halign: 'right' },
      },
    });
  }

  addPageNumbers(doc);
  doc.save(`work-orders-${todayIsoDate()}.pdf`);
}

export async function exportEarnestMoneyPdf(
  workspace: WorkspaceProfile | null,
  entries: EarnestMoney[],
  subtitle?: string,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Earnest Money (EMD) Deposit & Withdrawal Report',
    subtitle: subtitle || `Total Entries: ${entries.length}`,
  });

  const totalDep = entries.reduce((s, e) => s + e.depositedAmount, 0);
  const totalWithdrawn = entries.reduce((s, e) => s + e.withdrawnAmount, 0);
  const totalHeld = totalDep - totalWithdrawn;

  reportTable(doc, {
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
        `${entries.length} Entries`,
        '',
        formatPdfCurrency(totalDep, currency),
        '',
        formatPdfCurrency(totalWithdrawn, currency),
        formatPdfCurrency(totalHeld, currency),
        '',
      ],
    ],
    columnStyles: {
      2: { halign: 'center' },
      3: { halign: 'right' },
      4: { halign: 'center' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'center' },
    },
  });

  addPageNumbers(doc);
  doc.save(`earnest-money-report-${todayIsoDate()}.pdf`);
}

export async function exportSecurityDepositsPdf(
  workspace: WorkspaceProfile | null,
  entries: SecurityDeposit[],
  subtitle?: string,
  invoices: Invoice[] = [],
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'SD Money Register',
    subtitle: subtitle || `Total SD Money Entries: ${entries.length}`,
  });

  const totalBill = entries.reduce((s, e) => s + e.totalBillValue, 0);
  const totalSecurity = entries.reduce((s, e) => s + e.securityAmount, 0);

  reportTable(doc, {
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
    styles: { fontSize: 6.9, cellPadding: 4 },
    headStyles: { fontSize: 6.9 },
    columnStyles: {
      5: { halign: 'center' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'center' },
    },
  });

  addPageNumbers(doc);
  doc.save(`security-money-deposit-report-${todayIsoDate()}.pdf`);
}

export async function exportInventoryPdf(
  workspace: WorkspaceProfile | null,
  items: InventoryItem[],
  subtitle?: string,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Inventory Monitoring & Valuation Report',
    subtitle: subtitle || `Tracked SKUs: ${items.length}`,
  });

  const totalVal = items.reduce((s, i) => s + i.quantity * i.unitCost, 0);

  reportTable(doc, {
    startY,
    head: [['SKU', 'Material Name', 'Category', 'WO Ref', 'Qty', 'Min', 'Status', 'Unit Cost', 'Total Value']],
    body: [
      ...items.map((i) => {
        const status = i.quantity <= 0 ? 'Out of Stock' : i.quantity <= i.minThreshold ? 'Low Stock' : 'Nominal';
        return [
          i.sku,
          i.name,
          i.category,
          i.workOrderNo || 'General Stock',
          `${formatNumber(i.quantity)} ${i.unit}`,
          `${formatNumber(i.minThreshold)}`,
          status,
          formatPdfCurrency(i.unitCost, currency),
          formatPdfCurrency(i.quantity * i.unitCost, currency),
        ];
      }),
      ['TOTAL', `${items.length} Items`, '', '', '', '', '', '', formatPdfCurrency(totalVal, currency)],
    ],
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'center' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`inventory-monitoring-${todayIsoDate()}.pdf`);
}

export async function exportLabourPaymentsPdf(
  workspace: WorkspaceProfile | null,
  payments: LabourPayment[],
  subtitle?: string,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Labour Payment Disbursement Register',
    subtitle: subtitle || `Total Payment Entries: ${payments.length}`,
  });

  const totalAmt = payments.reduce((s, p) => s + p.totalAmount, 0);
  const totalInit = payments.reduce((s, p) => s + p.initialPaid, 0);
  const totalBalPaid = payments.reduce((s, p) => s + p.balancePaidAmount, 0);
  const totalNet = payments.reduce((s, p) => s + p.netPaid, 0);
  const totalBal = payments.reduce((s, p) => s + p.balanceAmount, 0);

  reportTable(doc, {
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
    styles: { fontSize: 6.9, cellPadding: 4 },
    headStyles: { fontSize: 6.9 },
    columnStyles: {
      2: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'center' },
    },
  });

  addPageNumbers(doc);
  doc.save(`labour-payments-${todayIsoDate()}.pdf`);
}

export async function exportVendorLedgerPdf(
  workspace: WorkspaceProfile | null,
  summaries: VendorBalanceSummary[],
  transactions: VendorTransaction[],
  selectedVendorName?: string,
): Promise<void> {
  const title = selectedVendorName
    ? `Vendor Ledger Statement — ${selectedVendorName}`
    : 'Vendor Purchases, Payments & Remaining Balance Report';

  const { doc, currency, startY } = await createReportDoc({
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

  reportTable(doc, {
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
    styles: { fontSize: 6.9, cellPadding: 4 },
    headStyles: { fontSize: 6.9 },
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
  });

  const txStartY = drawReportSectionHeading(
    doc,
    'Chronological Purchase & Payment Entries',
    getLastY(doc, startY + 80),
  );

  const sortedTx = [...transactions].sort((a, b) => a.txDate.localeCompare(b.txDate));

  reportTable(doc, {
    startY: txStartY,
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
    styles: { fontSize: 6.8, cellPadding: 3.8 },
    headStyles: { fontSize: 6.8 },
    columnStyles: {
      2: { halign: 'center' },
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

export async function exportProjectExpensesPdf(
  workspace: WorkspaceProfile | null,
  expenses: ProjectExpense[],
  subtitle?: string,
  workOrders: WorkOrder[] = [],
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Project Expense Register',
    subtitle: subtitle || `Total Expense Entries: ${expenses.length}`,
  });

  const totalAmount = expenses.reduce((s, e) => s + e.amount, 0);
  const paidAmount = expenses.filter((e) => e.status !== 'Unpaid').reduce((s, e) => s + e.amount, 0);
  const unpaidAmount = expenses.filter((e) => e.status === 'Unpaid').reduce((s, e) => s + e.amount, 0);

  reportTable(doc, {
    startY,
    head: [['Date', 'Client Name', 'Category', 'Expense Title', 'Paid To', 'Mode', 'Status', 'Voucher No', 'Amount']],
    body: [
      ...expenses.map((e) => [
        e.expenseDate,
        resolveExpenseClientName(e, workOrders),
        e.category,
        e.title,
        e.paidTo || '-',
        e.paymentMode,
        e.status === 'Unpaid' ? 'Unpaid' : 'Paid',
        e.voucherNo || '-',
        formatPdfCurrency(e.amount, currency),
      ]),
      [
        'TOTAL',
        '',
        '',
        `${expenses.length} Entries (Paid: ${formatPdfCurrency(paidAmount, currency)} | Unpaid: ${formatPdfCurrency(unpaidAmount, currency)})`,
        '',
        '',
        '',
        '',
        formatPdfCurrency(totalAmount, currency),
      ],
    ],
    columnStyles: {
      0: { halign: 'center' },
      5: { halign: 'center' },
      6: { halign: 'center' },
      8: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`project-expenses-${todayIsoDate()}.pdf`);
}

export async function exportLoansPdf(
  workspace: WorkspaceProfile | null,
  loans: Loan[],
  subtitle?: string,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Loan & Repayment Register',
    subtitle: subtitle || `Total Loan Entries: ${loans.length}`,
  });

  const totalLoan = loans.reduce((s, l) => s + l.loanAmount, 0);
  const totalPaid = loans.reduce((s, l) => s + l.paidAmount, 0);
  const totalRemaining = totalLoan - totalPaid;

  reportTable(doc, {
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
    styles: { fontSize: 6.9, cellPadding: 4 },
    headStyles: { fontSize: 6.9 },
    columnStyles: {
      0: { halign: 'center' },
      3: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      8: { halign: 'center' },
    },
  });

  addPageNumbers(doc);
  doc.save(`loans-register-${todayIsoDate()}.pdf`);
}

export async function exportLoanExpensesPdf(
  workspace: WorkspaceProfile | null,
  loans: Loan[],
  expenses: LoanExpense[],
  subtitle?: string,
  allExpensesForBalance: LoanExpense[] = expenses,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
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
  reportTable(doc, {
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
    styles: { fontSize: 8, cellPadding: 5.5, halign: 'center', fontStyle: 'bold' },
    headStyles: { halign: 'center', fontSize: 7.4 },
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
    y = drawReportSectionHeading(doc, '1. Summary by Loan', y);
    reportTable(doc, {
      startY: y,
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
      columnStyles: {
        1: { halign: 'center' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'center' },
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
    y = drawReportSectionHeading(doc, '2. Breakdown by Payment Type', y);
    reportTable(doc, {
      startY: y,
      head: [['Payment Type', 'Entries', 'Total Spent']],
      body: [
        ...Array.from(statsByType.entries())
          .sort((a, b) => b[1].spent - a[1].spent)
          .map(([type, st]) => [type, String(st.count), formatPdfCurrency(st.spent, currency)]),
        ['TOTAL', String(sortedExpenses.length), formatPdfCurrency(scopedSpent, currency)],
      ],
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
      },
    });
    y = getLastY(doc, y + 60);
  }

  // 3. Detailed Entries
  y = drawReportSectionHeading(doc, '3. Loan Expense Entries', y);
  reportTable(doc, {
    startY: y,
    head: [
      [
        'Date',
        'Borrower',
        'Client Name',
        'Payment Type',
        'Expense Title / Particulars',
        'Mode',
        'Remarks',
        'Amount Spent',
        'Remaining Bal.',
      ],
    ],
    body:
      sortedExpenses.length === 0
        ? [['No loan expense entries match the selected scope.', '', '', '', '', '', '', '', '']]
        : [
            ...sortedExpenses.map((e) => [
              e.expenseDate,
              e.borrowerName,
              e.clientName,
              e.expenseType,
              e.title || e.expenseType || '-',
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
              '',
              formatPdfCurrency(scopedSpent, currency),
              '',
            ],
          ],
    styles: { fontSize: 6.6, cellPadding: 3.6 },
    headStyles: { fontSize: 6.6 },
    columnStyles: {
      0: { halign: 'center' },
      5: { halign: 'center' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`loan-expenses-${todayIsoDate()}.pdf`);
}

export async function exportBorrowerDetailPdf(
  workspace: WorkspaceProfile | null,
  borrowerName: string,
  borrowerLoans: Loan[],
  borrowerExpenses: LoanExpense[],
  allExpensesForBalance: LoanExpense[] = borrowerExpenses,
): Promise<void> {
  const sortedLoans = [...borrowerLoans].sort((a, b) =>
    b.loanDate.localeCompare(a.loanDate),
  );
  const sortedExpenses = [...borrowerExpenses].sort((a, b) => {
    const dCmp = b.expenseDate.localeCompare(a.expenseDate);
    return dCmp !== 0 ? dCmp : b.id.localeCompare(a.id);
  });

  const receiveDates = Array.from(new Set(sortedLoans.map((l) => l.loanDate))).sort();
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: `Borrower Detail Report — ${borrowerName}`,
    subtitle: `${sortedLoans.length} loan(s) · ${sortedExpenses.length} spend entr${
      sortedExpenses.length === 1 ? 'y' : 'ies'
    } · Loan Receive Date${receiveDates.length > 1 ? 's' : ''}: ${
      receiveDates.join(', ') || '-'
    }`,
  });

  const loanById = new Map<string, Loan>();
  for (const l of borrowerLoans) loanById.set(l.id, l);

  const grouped = new Map<string, LoanExpense[]>();
  for (const exp of allExpensesForBalance) {
    const list = grouped.get(exp.loanId) ?? [];
    list.push(exp);
    grouped.set(exp.loanId, list);
  }
  const runningBalances = new Map<string, number>();
  const spentByLoan = new Map<string, number>();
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
    spentByLoan.set(loanId, spentSoFar);
  }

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

  reportTable(doc, {
    startY,
    head: [
      [
        'Loan Receive Date(s)',
        'Total Loan Amount',
        'Total Spend Amount',
        'Remaining Balance',
        'Paid Back',
        'Repayment Due',
      ],
    ],
    body: [
      [
        receiveDates.join(', ') || '-',
        formatPdfCurrency(totalLoanAmount, currency),
        formatPdfCurrency(totalSpendAmount, currency),
        formatPdfCurrency(remainingBalance, currency),
        formatPdfCurrency(totalPaidBack, currency),
        formatPdfCurrency(repaymentDue, currency),
      ],
    ],
    styles: { fontSize: 7.5, cellPadding: 5, halign: 'center', fontStyle: 'bold' },
    headStyles: { halign: 'center', fontSize: 7.2 },
  });

  let y = getLastY(doc, startY + 50);

  const getPaymentTypeLabel = (loan: Loan) => {
    if (loan.repayments.length === 0) return 'Unpaid';
    return loan.paidAmount >= loan.loanAmount ? 'Full Payment' : 'Part Payment';
  };

  // 1. Loan Records & Payment Types
  y = drawReportSectionHeading(doc, '1. Loan Records & Payment Types', y);
  reportTable(doc, {
    startY: y,
    head: [
      [
        'Receive Date',
        'Loan Amount',
        'Receive Mode & Bank',
        'Payment Type',
        'Spend Amount',
        'Remaining Bal.',
        'Paid Back',
        'Status',
      ],
    ],
    body: sortedLoans.map((loan) => {
      const spent = spentByLoan.get(loan.id) ?? 0;
      const spendRem = Math.round((loan.loanAmount - spent) * 100) / 100;
      return [
        loan.loanDate,
        formatPdfCurrency(loan.loanAmount, currency),
        [loan.paymentMode || 'Bank Transfer', loan.bankAccountName || '']
          .filter(Boolean)
          .join(' · '),
        getPaymentTypeLabel(loan),
        formatPdfCurrency(spent, currency),
        formatPdfCurrency(spendRem, currency),
        formatPdfCurrency(loan.paidAmount, currency),
        loan.status,
      ];
    }),
    styles: { fontSize: 7, cellPadding: 4 },
    headStyles: { fontSize: 7 },
    columnStyles: {
      0: { halign: 'center' },
      1: { halign: 'right' },
      3: { halign: 'center' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'center' },
    },
  });
  y = getLastY(doc, y + 60);

  // 2. Spend by Payment Types & Payment Modes
  if (sortedExpenses.length > 0) {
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

    y = drawReportSectionHeading(doc, '2. Spend by Payment Types & Modes', y);
    reportTable(doc, {
      startY: y,
      head: [['Payment Type', 'Entries', 'Total Spend Amount']],
      body: [
        ...Array.from(byPaymentType.entries())
          .sort((a, b) => b[1].amount - a[1].amount)
          .map(([type, info]) => [
            type,
            String(info.count),
            formatPdfCurrency(info.amount, currency),
          ]),
        ['TOTAL', String(sortedExpenses.length), formatPdfCurrency(totalSpendAmount, currency)],
      ],
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
      },
    });
    y = getLastY(doc, y + 50);

    reportTable(doc, {
      startY: y,
      head: [['Payment Mode', 'Total Spend Amount']],
      body: Array.from(byMode.entries()).map(([mode, amount]) => [
        mode,
        formatPdfCurrency(amount, currency),
      ]),
      columnStyles: {
        1: { halign: 'right' },
      },
    });
    y = getLastY(doc, y + 50);
  }

  // 3. Detailed Spend History
  y = drawReportSectionHeading(
    doc,
    `3. Detailed Spend History (${sortedExpenses.length})`,
    y,
  );
  reportTable(doc, {
    startY: y,
    head: [
      [
        'Spend Date',
        'Client Name',
        'Payment Type',
        'Particulars & Mode',
        'Spend Amount',
        'Remaining Bal.',
      ],
    ],
    body:
      sortedExpenses.length === 0
        ? [[`No expenses recorded for ${borrowerName} yet.`, '', '', '', '', '']]
        : [
            ...sortedExpenses.map((exp) => {
              const details = [
                exp.title || exp.expenseType,
                exp.paymentMode,
                exp.bankAccountName || '',
                exp.paidTo ? `Paid to: ${exp.paidTo}` : '',
                exp.remarks || '',
              ]
                .filter(Boolean)
                .join(' · ');
              return [
                exp.expenseDate,
                exp.clientName,
                exp.expenseType,
                details,
                formatPdfCurrency(exp.amount, currency),
                formatPdfCurrency(runningBalances.get(exp.id) ?? 0, currency),
              ];
            }),
            [
              'TOTAL',
              `${sortedExpenses.length} Entries`,
              '',
              '',
              formatPdfCurrency(totalSpendAmount, currency),
              formatPdfCurrency(remainingBalance, currency),
            ],
          ],
    styles: { fontSize: 6.9, cellPadding: 4 },
    headStyles: { fontSize: 6.9 },
    columnStyles: {
      0: { halign: 'center' },
      4: { halign: 'right' },
      5: { halign: 'right' },
    },
  });

  const safeBorrower =
    borrowerName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'borrower';

  addPageNumbers(doc);
  doc.save(`borrower-detail-${safeBorrower}-${todayIsoDate()}.pdf`);
}

export async function exportFirmDocumentsPdf(
  workspace: WorkspaceProfile | null,
  docs: FirmDocument[],
  subtitle?: string,
): Promise<void> {
  const { doc, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Firm Official Documents & Licenses Register',
    subtitle: subtitle || `Total Documents Recorded: ${docs.length}`,
  });

  reportTable(doc, {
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
    columnStyles: {
      4: { halign: 'center' },
      5: { halign: 'center' },
    },
  });

  addPageNumbers(doc);
  doc.save(`firm-official-documents-${todayIsoDate()}.pdf`);
}

export async function exportExecutiveFinancialPdf(params: {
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
}): Promise<void> {
  const securityDeposits = params.securityDeposits ?? [];
  const projectExpenses = params.projectExpenses ?? [];
  const loans = params.loans ?? [];
  const { doc, currency, startY } = await createReportDoc({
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

  reportTable(doc, {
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
    columnStyles: { 2: { halign: 'right' } },
  });

  // Section 1: Work Orders & P.O.
  let y = drawReportSectionHeading(doc, '1. Work Orders & P.O. Details', getLastY(doc, startY + 180));
  reportTable(doc, {
    startY: y,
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
    styles: { fontSize: 6.9, cellPadding: 3.8 },
    headStyles: { fontSize: 6.9 },
    columnStyles: { 1: { halign: 'center' }, 3: { halign: 'center' }, 6: { halign: 'center' }, 7: { halign: 'right' } },
  });

  y = drawReportSectionHeading(doc, '2. Earnest Money Withdrawals Against Work Orders', getLastY(doc, y + 60));
  reportTable(doc, {
    startY: y,
    head: [['WO No', 'Instrument', 'Deposited (Date)', 'Withdrawn (Date)', 'Held Balance', 'Status']],
    body: params.earnestMoney.map((e) => [
      e.workOrderNo,
      e.instrumentNo,
      `${formatPdfCurrency(e.depositedAmount, currency)} (${e.depositDate})`,
      `${formatPdfCurrency(e.withdrawnAmount, currency)} (${e.withdrawalDate || '-'})`,
      formatPdfCurrency(e.depositedAmount - e.withdrawnAmount, currency),
      e.status,
    ]),
    columnStyles: { 4: { halign: 'right' }, 5: { halign: 'center' } },
  });

  y = drawReportSectionHeading(doc, '3. Vendor Accounts & Remaining Balances', getLastY(doc, y + 60));
  reportTable(doc, {
    startY: y,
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
    styles: { fontSize: 6.9, cellPadding: 3.8 },
    headStyles: { fontSize: 6.9 },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  y = drawReportSectionHeading(doc, '4. SD Money (Work Order & P.O. Linked)', getLastY(doc, y + 60));
  reportTable(doc, {
    startY: y,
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
    styles: { fontSize: 6.9, cellPadding: 3.8 },
    headStyles: { fontSize: 6.9 },
    columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'center' } },
  });

  y = drawReportSectionHeading(doc, '5. Labour Payments Summary', getLastY(doc, y + 60));
  reportTable(doc, {
    startY: y,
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
    styles: { fontSize: 6.8, cellPadding: 3.8 },
    headStyles: { fontSize: 6.8 },
    columnStyles: { 2: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
  });

  if (projectExpenses.length > 0) {
    y = drawReportSectionHeading(doc, '6. Project Expenses', getLastY(doc, y + 60));
    reportTable(doc, {
      startY: y,
      head: [['Date', 'Client Name', 'Category', 'Title', 'Paid To', 'Mode', 'Status', 'Amount']],
      body: projectExpenses.map((e) => [
        e.expenseDate,
        resolveExpenseClientName(e, params.workOrders),
        e.category,
        e.title,
        e.paidTo || '-',
        e.paymentMode,
        e.status === 'Unpaid' ? 'Unpaid' : 'Paid',
        formatPdfCurrency(e.amount, currency),
      ]),
      columnStyles: { 0: { halign: 'center' }, 5: { halign: 'center' }, 6: { halign: 'center' }, 7: { halign: 'right' } },
    });
  }

  if (loans.length > 0) {
    y = drawReportSectionHeading(doc, '7. Loans & Repayments', getLastY(doc, y + 60));
    reportTable(doc, {
      startY: y,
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
      styles: { fontSize: 6.8, cellPadding: 3.8 },
      headStyles: { fontSize: 6.8 },
      columnStyles: { 0: { halign: 'center' }, 3: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'center' } },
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
    'Generated by Shiv Enterprise ERP System',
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

export async function exportInvoicesRegisterPdf(
  workspace: WorkspaceProfile | null,
  invoices: Invoice[],
  subtitle?: string,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'APDCL Invoices Register',
    subtitle: subtitle ?? `${invoices.length} invoice(s) recorded`,
  });

  const totalTaxable = invoices.reduce((s, i) => s + i.totalTaxableAmount, 0);
  const totalGst = invoices.reduce((s, i) => s + i.totalCgstAmount + i.totalSgstAmount, 0);
  const totalValue = invoices.reduce((s, i) => s + i.roundedOffTotal, 0);

  reportTable(doc, {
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
    columnStyles: {
      1: { halign: 'center' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'center' },
    },
  });

  addPageNumbers(doc);
  doc.save(`tax-invoices-register-${todayIsoDate()}.pdf`);
}

export async function exportGstReportPdf(
  workspace: WorkspaceProfile | null,
  summary: GstSummaryData,
  subtitle?: string,
  gstTdsSummary?: GstTdsSummaryData,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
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

  reportTable(doc, {
    startY,
    head: [['GST Metric', 'Count', 'Amount']],
    body: [
      ['Output GST (Tax Invoices - CGST + SGST)', `${totals.invoiceCount} Invoices`, formatPdfCurrency(totals.outputGst, currency)],
      ['Input GST (Vendor Purchases - 18%)', `${totals.purchaseCount} Bills`, formatPdfCurrency(totals.inputGst, currency)],
      [netLabel, 'Output - Input', formatPdfCurrency(Math.abs(totals.netGst), currency)],
      ['GST Payments Recorded', `${totals.paymentCount} Payments`, formatPdfCurrency(totals.gstPaid, currency)],
      ['Remaining GST Payable Due', 'Net Payable - Paid', formatPdfCurrency(totals.gstBalanceDue, currency)],
    ],
    columnStyles: { 2: { halign: 'right' } },
  });

  let y = drawReportSectionHeading(
    doc,
    '1. Project-wise Input & Output GST Reconciliation',
    getLastY(doc, startY + 110),
  );

  reportTable(doc, {
    startY: y,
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
    styles: { fontSize: 6.7, cellPadding: 3.5 },
    headStyles: { fontSize: 6.7 },
    footStyles: { fontSize: 6.7 },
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
    y = drawReportSectionHeading(doc, '2. GST Payment Track Record', getLastY(doc, y + 80));

    reportTable(doc, {
      startY: y,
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
      columnStyles: { 0: { halign: 'center' }, 3: { halign: 'center' }, 5: { halign: 'right' } },
    });
  }

  if (summary.outputInvoices.length > 0) {
    y = drawReportSectionHeading(
      doc,
      '3. Output GST Register (Project Tax Invoices)',
      getLastY(doc, y + 80),
    );

    reportTable(doc, {
      startY: y,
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
      styles: { fontSize: 6.7, cellPadding: 3.5 },
      headStyles: { fontSize: 6.7 },
      columnStyles: {
        0: { halign: 'center' },
        4: { halign: 'center' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right' },
      },
    });
  }

  if (summary.inputPurchases.length > 0) {
    y = drawReportSectionHeading(
      doc,
      '4. Input GST Register (Vendor Purchases — 18% GST)',
      getLastY(doc, y + 80),
    );

    reportTable(doc, {
      startY: y,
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
      styles: { fontSize: 6.9, cellPadding: 3.6 },
      headStyles: { fontSize: 6.9 },
      columnStyles: {
        0: { halign: 'center' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
    });
  }

  if (gstTdsSummary && gstTdsSummary.invoiceRows.length > 0) {
    const tdsTotals = gstTdsSummary.totals;
    y = drawReportSectionHeading(
      doc,
      '5. APDCL 1% CGST & 1% SGST (Auto 2% GST TDS from Invoices)',
      getLastY(doc, y + 80),
    );

    reportTable(doc, {
      startY: y,
      head: [
        [
          'Inv Date',
          'Invoice No',
          'WO No',
          'Taxable Amt',
          '1% CGST',
          '1% SGST',
          'Total 2% TDS',
          'Portal Received',
          'Pending',
        ],
      ],
      body: gstTdsSummary.invoiceRows.map((row) => [
        row.invoice.invoiceDate,
        row.invoice.invoiceNo,
        row.invoice.workOrderNo || '-',
        formatPdfCurrency(row.taxableAmount, currency),
        formatPdfCurrency(row.cgstTds1Pct, currency),
        formatPdfCurrency(row.sgstTds1Pct, currency),
        formatPdfCurrency(row.totalTds2Pct, currency),
        row.receipts.length > 0
          ? `${formatPdfCurrency(row.receivedTotal, currency)} (${row.receipts[0].receivedDate})`
          : formatPdfCurrency(0, currency),
        formatPdfCurrency(row.pendingTotal, currency),
      ]),
      foot: [
        [
          'TOTAL',
          `${tdsTotals.invoiceCount} Inv`,
          '',
          formatPdfCurrency(tdsTotals.taxableAmount, currency),
          formatPdfCurrency(tdsTotals.cgstTds1Pct, currency),
          formatPdfCurrency(tdsTotals.sgstTds1Pct, currency),
          formatPdfCurrency(tdsTotals.totalTds2Pct, currency),
          formatPdfCurrency(tdsTotals.receivedTotal, currency),
          formatPdfCurrency(tdsTotals.pendingTotal, currency),
        ],
      ],
      styles: { fontSize: 6.5, cellPadding: 3.3 },
      headStyles: { fontSize: 6.5 },
      footStyles: { fontSize: 6.5 },
      columnStyles: {
        0: { halign: 'center' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right' },
      },
    });
  }

  if (gstTdsSummary && gstTdsSummary.receipts.length > 0) {
    const tdsTotals = gstTdsSummary.totals;
    y = drawReportSectionHeading(
      doc,
      '6. GST Portal Received Record (1% CGST + 1% SGST Credits)',
      getLastY(doc, y + 80),
    );

    reportTable(doc, {
      startY: y,
      head: [
        [
          'Received Date',
          'Portal Ref / ARN',
          'Invoice No',
          'WO No',
          '1% CGST',
          '1% SGST',
          'Total Received',
          'Remarks',
        ],
      ],
      body: gstTdsSummary.receipts.map((r) => [
        r.receivedDate,
        r.portalReferenceNo || '-',
        r.invoiceNo || '-',
        r.workOrderNo || '-',
        formatPdfCurrency(r.cgstTdsAmount, currency),
        formatPdfCurrency(r.sgstTdsAmount, currency),
        formatPdfCurrency(r.amount, currency),
        r.remarks || '-',
      ]),
      foot: [
        [
          'TOTAL',
          `${tdsTotals.receiptCount} Receipts`,
          '',
          '',
          formatPdfCurrency(tdsTotals.receivedCgst, currency),
          formatPdfCurrency(tdsTotals.receivedSgst, currency),
          formatPdfCurrency(tdsTotals.receivedTotal, currency),
          '',
        ],
      ],
      styles: { fontSize: 6.6, cellPadding: 3.4 },
      headStyles: { fontSize: 6.6 },
      footStyles: { fontSize: 6.6 },
      columnStyles: {
        0: { halign: 'center' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
    });
  }

  addPageNumbers(doc);
  doc.save(`gst-summary-report-${todayIsoDate()}.pdf`);
}

export async function exportIncomeTaxReportPdf(
  workspace: WorkspaceProfile | null,
  summary: IncomeTaxSummaryData,
  subtitle?: string,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Project-wise Income Tax (2% I.T / TDS & Challans) Report',
    subtitle:
      subtitle ??
      `Projects: ${summary.rows.length} · Invoices: ${summary.invoiceRows.length} · Recorded Entries: ${summary.records.length}`,
  });

  const { totals } = summary;
  reportTable(doc, {
    startY,
    head: [['Income Tax Metric', 'Count / Basis', 'Amount']],
    body: [
      ['Invoice 2% Income Tax (Auto on Taxable Value)', `${totals.invoiceCount} Invoices`, formatPdfCurrency(totals.invoiceTds2Pct, currency)],
      ['TDS Deducted Recorded (26AS / Form 16A)', 'Logged at Source', formatPdfCurrency(totals.recordedTds, currency)],
      ['Direct Challan / Advance & Self-Assessment Paid', 'ITNS 280 Challans', formatPdfCurrency(totals.challanPaid, currency)],
      ['Income Tax Refund Received', 'Dept Refunds', formatPdfCurrency(totals.refundReceived, currency)],
      ['Total Income Tax Accounted', `${totals.recordCount} Entries`, formatPdfCurrency(totals.netTaxAccounted, currency)],
      ['Pending 2% I.T Entry to Log', 'Invoice 2% IT - Recorded TDS', formatPdfCurrency(totals.pendingTdsToRecord, currency)],
    ],
    columnStyles: { 2: { halign: 'right' } },
  });

  let y = drawReportSectionHeading(
    doc,
    '1. Project-wise Income Tax Reconciliation',
    getLastY(doc, startY + 120),
  );

  reportTable(doc, {
    startY: y,
    head: [
      ['Project / WO No', 'Taxable Value', 'Invoice 2% IT', 'TDS Logged', 'Challan Paid', 'Refund', 'Pending IT'],
    ],
    body: summary.rows.map((r) => [
      r.workOrderNo,
      formatPdfCurrency(r.taxableValue, currency),
      formatPdfCurrency(r.invoiceTds2Pct, currency),
      formatPdfCurrency(r.recordedTds, currency),
      formatPdfCurrency(r.challanPaid, currency),
      formatPdfCurrency(r.refundReceived, currency),
      formatPdfCurrency(r.pendingTdsToRecord, currency),
    ]),
    foot: [
      [
        'TOTAL',
        formatPdfCurrency(totals.taxableValue, currency),
        formatPdfCurrency(totals.invoiceTds2Pct, currency),
        formatPdfCurrency(totals.recordedTds, currency),
        formatPdfCurrency(totals.challanPaid, currency),
        formatPdfCurrency(totals.refundReceived, currency),
        formatPdfCurrency(totals.pendingTdsToRecord, currency),
      ],
    ],
    styles: { fontSize: 6.8, cellPadding: 3.5 },
    headStyles: { fontSize: 6.8 },
    footStyles: { fontSize: 6.8 },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  if (summary.records.length > 0) {
    y = drawReportSectionHeading(doc, '2. Income Tax Recorded Details', getLastY(doc, y + 80));

    reportTable(doc, {
      startY: y,
      head: [['Date', 'FY', 'Type', 'Challan / Cert No', 'WO No', 'Mode / Bank', 'Amount']],
      body: summary.records.map((rec) => [
        rec.recordDate,
        rec.financialYear || '-',
        rec.recordType,
        rec.challanOrCertNo,
        rec.workOrderNo || '-',
        rec.recordType === 'TDS Deducted (Invoice)'
          ? 'Source TDS'
          : rec.bankAccountName || rec.paymentMode,
        formatPdfCurrency(rec.amount, currency),
      ]),
      foot: [['TOTAL', '', '', '', '', `${summary.records.length} Entries`, formatPdfCurrency(totals.netTaxAccounted, currency)]],
      styles: { fontSize: 6.8, cellPadding: 3.5 },
      headStyles: { fontSize: 6.8 },
      footStyles: { fontSize: 6.8 },
      columnStyles: { 0: { halign: 'center' }, 1: { halign: 'center' }, 6: { halign: 'right' } },
    });
  }

  if (summary.invoiceRows.length > 0) {
    y = drawReportSectionHeading(
      doc,
      '3. APDCL Invoice 2% Income Tax Register',
      getLastY(doc, y + 80),
    );

    reportTable(doc, {
      startY: y,
      head: [['Date', 'Invoice No', 'WO No', 'Client', 'Status', 'Taxable Amt', '2% I.T']],
      body: summary.invoiceRows.map((row) => [
        row.invoice.invoiceDate,
        row.invoice.invoiceNo,
        row.invoice.workOrderNo || '-',
        row.clientName || row.invoice.billedToName || '-',
        row.invoice.status,
        formatPdfCurrency(row.taxableAmount, currency),
        formatPdfCurrency(row.incomeTax2Pct, currency),
      ]),
      styles: { fontSize: 6.8, cellPadding: 3.5 },
      headStyles: { fontSize: 6.8 },
      columnStyles: {
        0: { halign: 'center' },
        4: { halign: 'center' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
    });
  }

  addPageNumbers(doc);
  doc.save(`income-tax-report-${todayIsoDate()}.pdf`);
}

export async function exportLabourCessReportPdf(
  workspace: WorkspaceProfile | null,
  summary: LabourCessSummaryData,
  subtitle?: string,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Project-wise Labour Cess (1% L. Cess & BOCW Challans) Report',
    subtitle:
      subtitle ??
      `Projects: ${summary.rows.length} · Invoices: ${summary.invoiceRows.length} · Recorded Entries: ${summary.records.length}`,
  });

  const { totals } = summary;
  reportTable(doc, {
    startY,
    head: [['Labour Cess Metric', 'Count / Basis', 'Amount']],
    body: [
      ['Invoice 1% Labour Cess (Auto on Gross Invoice)', `${totals.invoiceCount} Invoices`, formatPdfCurrency(totals.invoiceCess1Pct, currency)],
      ['Cess Deducted Logged (Invoice / MB)', 'Logged at Source', formatPdfCurrency(totals.recordedCess, currency)],
      ['Direct Challan / BOCW Dept Deposit', 'Direct Deposits', formatPdfCurrency(totals.challanDeposited, currency)],
      ['Adjustment / Refund Received', 'Refunds / Adj.', formatPdfCurrency(totals.refundReceived, currency)],
      ['Total Labour Cess Accounted', `${totals.recordCount} Entries`, formatPdfCurrency(totals.netCessAccounted, currency)],
      ['Pending 1% Cess Entry to Log', 'Invoice 1% Cess - Recorded', formatPdfCurrency(totals.pendingCessToRecord, currency)],
    ],
    columnStyles: { 2: { halign: 'right' } },
  });

  let y = drawReportSectionHeading(
    doc,
    '1. Project-wise Labour Cess Reconciliation',
    getLastY(doc, startY + 120),
  );

  reportTable(doc, {
    startY: y,
    head: [
      ['Project / WO No', 'Gross Bill Value', 'Invoice 1% Cess', 'Cess Logged', 'Dept Challan', 'Adj / Refund', 'Pending Cess'],
    ],
    body: summary.rows.map((r) => [
      r.workOrderNo,
      formatPdfCurrency(r.grossBillValue, currency),
      formatPdfCurrency(r.invoiceCess1Pct, currency),
      formatPdfCurrency(r.recordedCess, currency),
      formatPdfCurrency(r.challanDeposited, currency),
      formatPdfCurrency(r.refundReceived, currency),
      formatPdfCurrency(r.pendingCessToRecord, currency),
    ]),
    foot: [
      [
        'TOTAL',
        formatPdfCurrency(totals.grossBillValue, currency),
        formatPdfCurrency(totals.invoiceCess1Pct, currency),
        formatPdfCurrency(totals.recordedCess, currency),
        formatPdfCurrency(totals.challanDeposited, currency),
        formatPdfCurrency(totals.refundReceived, currency),
        formatPdfCurrency(totals.pendingCessToRecord, currency),
      ],
    ],
    styles: { fontSize: 6.8, cellPadding: 3.5 },
    headStyles: { fontSize: 6.8 },
    footStyles: { fontSize: 6.8 },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  if (summary.records.length > 0) {
    y = drawReportSectionHeading(doc, '2. Labour Cess Recorded Details', getLastY(doc, y + 80));

    reportTable(doc, {
      startY: y,
      head: [['Date', 'FY', 'Type', 'Challan / Ref No', 'Department', 'Mode / Bank', 'Amount']],
      body: summary.records.map((rec) => [
        rec.recordDate,
        rec.financialYear || '-',
        rec.recordType,
        rec.challanOrRefNo,
        rec.departmentName || '-',
        rec.recordType === 'Cess Deducted (Invoice)'
          ? 'Source Cess'
          : rec.bankAccountName || rec.paymentMode,
        formatPdfCurrency(rec.amount, currency),
      ]),
      foot: [['TOTAL', '', '', '', '', `${summary.records.length} Entries`, formatPdfCurrency(totals.netCessAccounted, currency)]],
      styles: { fontSize: 6.8, cellPadding: 3.5 },
      headStyles: { fontSize: 6.8 },
      footStyles: { fontSize: 6.8 },
      columnStyles: { 0: { halign: 'center' }, 1: { halign: 'center' }, 6: { halign: 'right' } },
    });
  }

  if (summary.invoiceRows.length > 0) {
    y = drawReportSectionHeading(
      doc,
      '3. APDCL Invoice 1% Labour Cess Register',
      getLastY(doc, y + 80),
    );

    reportTable(doc, {
      startY: y,
      head: [['Date', 'Invoice No', 'WO No', 'Client', 'Status', 'Gross Total', '1% L. Cess']],
      body: summary.invoiceRows.map((row) => [
        row.invoice.invoiceDate,
        row.invoice.invoiceNo,
        row.invoice.workOrderNo || '-',
        row.clientName || row.invoice.billedToName || '-',
        row.invoice.status,
        formatPdfCurrency(row.invoiceTotal, currency),
        formatPdfCurrency(row.labourCess1Pct, currency),
      ]),
      styles: { fontSize: 6.8, cellPadding: 3.5 },
      headStyles: { fontSize: 6.8 },
      columnStyles: {
        0: { halign: 'center' },
        4: { halign: 'center' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
    });
  }

  addPageNumbers(doc);
  doc.save(`labour-cess-report-${todayIsoDate()}.pdf`);
}

function formatBillInr(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

function formatBillWords(amount: number, customWords?: string): string {
  const raw = customWords?.trim() ?? '';
  const source = raw || numberToIndianRupeesWords(amount);
  if (/^\(Rupees\s+in\s+Word\s*:-/i.test(source)) {
    return source.endsWith('.') ? source : `${source}.`;
  }
  if (/^\(Rupees\s+/i.test(source)) {
    return source
      .replace(/^\(Rupees\s+/i, '(Rupees in Word :- ')
      .replace(/\)\s*Only\.?$/i, ') Only.');
  }
  return source;
}

export async function exportProjectBillPdf(
  bill: ProjectBill,
  workOrderDisplay?: string,
): Promise<void> {
  // Landscape A4 with NO letterhead header and NO page footer
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth(); // 841.89
  const pageHeight = doc.internal.pageSize.getHeight(); // 595.28
  const margin = 24;
  const contentW = pageWidth - margin * 2; // 793.89
  const BORDER: [number, number, number] = [0, 0, 0];
  const TEXT: [number, number, number] = [15, 23, 42];

  // Top BILL header box (no letterhead above it)
  const boxTop = 24;
  let cy = boxTop + 14;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...TEXT);
  doc.text('BILL', pageWidth / 2, cy, { align: 'center' });
  const titleW = doc.getTextWidth('BILL');
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.75);
  doc.line(pageWidth / 2 - titleW / 2, cy + 2, pageWidth / 2 + titleW / 2, cy + 2);
  cy += 15;

  const drawLabelValueLine = (label: string, value: string, maxWidth: number, startX = margin + 6) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    const labelW = doc.getTextWidth(label + ' ');
    doc.text(label, startX, cy);
    doc.line(startX, cy + 1.5, startX + doc.getTextWidth(label.replace(/\s*:\s*$/, '')), cy + 1.5);
    doc.setFont('helvetica', 'bold');
    const lines = doc.splitTextToSize(value || '-', Math.max(80, maxWidth - labelW - 8)) as string[];
    doc.text(lines, startX + labelW, cy, { lineHeightFactor: 1.28 });
    cy += Math.max(13, lines.length * 11 + 2);
  };

  drawLabelValueLine('Name of Work :', bill.nameOfWork || '-', contentW - 12);
  drawLabelValueLine('Name of Contractor :', bill.contractorName || '-', contentW - 12);
  drawLabelValueLine('Work Order No :', workOrderDisplay || bill.workOrderNo || '-', contentW - 12);

  // Split line: GST NO on left, BILL NO on right
  const splitRowY = cy;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  const gstLabel = 'GST NO :';
  doc.text(gstLabel, margin + 6, splitRowY);
  doc.line(margin + 6, splitRowY + 1.5, margin + 6 + doc.getTextWidth('GST NO'), splitRowY + 1.5);
  doc.text(bill.gstNo || '-', margin + 6 + doc.getTextWidth(gstLabel + ' '), splitRowY);

  const billNoX = margin + contentW * 0.66;
  const billNoLabel = 'BILL NO :';
  doc.text(billNoLabel, billNoX, splitRowY);
  doc.line(billNoX, splitRowY + 1.5, billNoX + doc.getTextWidth('BILL NO'), splitRowY + 1.5);
  doc.text(bill.billNo || '-', billNoX + doc.getTextWidth(billNoLabel + ' '), splitRowY);
  cy += 14;

  drawLabelValueLine('P.O NO :', bill.poNo || '-', contentW - 12);

  const boxH = cy - boxTop + 2;
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.8);
  doc.rect(margin, boxTop, contentW, boxH);

  const useSharedMb = bill.items.every(
    (it) =>
      (!it.bookNo && !it.pageNo) ||
      (it.bookNo === bill.bookNo && it.pageNo === bill.pageNo),
  );

  // Track vertical bounds of Measurement Book columns per page so we can render clean merged box + rotated text
  const pageMbBounds = new Map<number, { top: number; bottom: number; xBook: number; wBook: number; xPage: number; wPage: number }>();

  const tableStartY = boxTop + boxH + 8;
  autoTable(doc, {
    startY: tableStartY,
    margin: { left: margin, right: margin, top: 24, bottom: 24 },
    tableWidth: contentW,
    theme: 'grid',
    showHead: 'firstPage',
    head: [
      [
        { content: 'Sl\nNo.', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
        { content: 'Description of Work', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
        { content: 'Measurement Book', colSpan: 2, styles: { halign: 'center', valign: 'middle' } },
        { content: 'Unit', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
        { content: 'Qty', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
        { content: 'Supply of Materials', colSpan: 2, styles: { halign: 'center', valign: 'middle' } },
        { content: 'Erection of Materials', colSpan: 2, styles: { halign: 'center', valign: 'middle' } },
        { content: 'Total', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
      ],
      [
        { content: 'Book No', styles: { halign: 'center', valign: 'middle' } },
        { content: 'Page No', styles: { halign: 'center', valign: 'middle' } },
        { content: 'Unit Price', styles: { halign: 'center', valign: 'middle' } },
        { content: 'Total Amt.', styles: { halign: 'center', valign: 'middle' } },
        { content: 'Unit Price', styles: { halign: 'center', valign: 'middle' } },
        { content: 'Total Amt.', styles: { halign: 'center', valign: 'middle' } },
      ],
      [
        { content: 'I', styles: { halign: 'center', valign: 'middle' } },
        { content: 'II', styles: { halign: 'center', valign: 'middle' } },
        { content: '', styles: { halign: 'center', valign: 'middle' } },
        { content: '', styles: { halign: 'center', valign: 'middle' } },
        { content: 'III', styles: { halign: 'center', valign: 'middle' } },
        { content: 'IV', styles: { halign: 'center', valign: 'middle' } },
        { content: 'V', styles: { halign: 'center', valign: 'middle' } },
        { content: 'VI (IV x V)', styles: { halign: 'center', valign: 'middle' } },
        { content: 'VII', styles: { halign: 'center', valign: 'middle' } },
        { content: 'VIII (IV x VII)', styles: { halign: 'center', valign: 'middle' } },
        { content: '', styles: { halign: 'center', valign: 'middle' } },
      ],
    ],
    body: bill.items.map((item) => [
      item.slNo,
      item.description,
      useSharedMb ? '' : item.bookNo || bill.bookNo || '',
      useSharedMb ? '' : item.pageNo || bill.pageNo || '',
      item.unit || '-',
      Number.isFinite(item.qty) ? String(item.qty) : '0',
      formatBillInr(item.supplyUnitPrice),
      formatBillInr(item.supplyTotalAmount),
      formatBillInr(item.erectionUnitPrice),
      formatBillInr(item.erectionTotalAmount),
      formatBillInr(item.totalAmount),
    ]),
    styles: {
      font: 'helvetica',
      fontSize: 7.4,
      textColor: [0, 0, 0],
      lineColor: BORDER,
      lineWidth: 0.7,
      cellPadding: { top: 3.2, right: 4, bottom: 3.2, left: 4 },
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [255, 255, 255],
      textColor: [0, 0, 0],
      fontStyle: 'bold',
      fontSize: 7.4,
      lineColor: BORDER,
      lineWidth: 0.7,
    },
    columnStyles: {
      0: { cellWidth: 28, halign: 'center' },
      1: { cellWidth: 246, halign: 'left' },
      2: { cellWidth: 48, halign: 'center' },
      3: { cellWidth: 48, halign: 'center' },
      4: { cellWidth: 36, halign: 'center' },
      5: { cellWidth: 38, halign: 'center' },
      6: { cellWidth: 66, halign: 'right' },
      7: { cellWidth: 70, halign: 'right' },
      8: { cellWidth: 68, halign: 'right' },
      9: { cellWidth: 70, halign: 'right' },
      10: { cellWidth: 75.89, halign: 'right' },
    },
    didDrawCell: (data) => {
      if (!useSharedMb || data.section !== 'body') return;
      if (data.column.index !== 2 && data.column.index !== 3) return;
      const pageNum = data.pageNumber;
      const existing = pageMbBounds.get(pageNum) ?? {
        top: data.cell.y,
        bottom: data.cell.y + data.cell.height,
        xBook: data.column.index === 2 ? data.cell.x : 0,
        wBook: data.column.index === 2 ? data.cell.width : 0,
        xPage: data.column.index === 3 ? data.cell.x : 0,
        wPage: data.column.index === 3 ? data.cell.width : 0,
      };
      existing.top = Math.min(existing.top, data.cell.y);
      existing.bottom = Math.max(existing.bottom, data.cell.y + data.cell.height);
      if (data.column.index === 2) {
        existing.xBook = data.cell.x;
        existing.wBook = data.cell.width;
      } else {
        existing.xPage = data.cell.x;
        existing.wPage = data.cell.width;
      }
      pageMbBounds.set(pageNum, existing);
    },
  });

  // Render clean merged vertical Measurement Book cells (covering horizontal row lines inside cols 2 & 3)
  if (useSharedMb) {
    const currentPageCount = doc.getNumberOfPages();
    for (let p = 1; p <= currentPageCount; p++) {
      const b = pageMbBounds.get(p);
      if (!b || b.wBook <= 0 || b.wPage <= 0) continue;
      doc.setPage(p);
      // Cover internal horizontal lines inside Book No & Page No without touching left/right/top/bottom outer borders
      const colH = b.bottom - b.top;
      if (colH > 4) {
        doc.setFillColor(255, 255, 255);
        doc.rect(b.xBook + 0.5, b.top + 0.5, b.wBook - 1, colH - 1, 'F');
        doc.rect(b.xPage + 0.5, b.top + 0.5, b.wPage - 1, colH - 1, 'F');
        // Keep vertical borders crisp
        doc.setDrawColor(...BORDER);
        doc.setLineWidth(0.7);
        doc.rect(b.xBook, b.top, b.wBook, colH);
        doc.rect(b.xPage, b.top, b.wPage, colH);
        if (p === 1) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8);
          doc.setTextColor(...TEXT);
          const midY = b.top + colH / 2;
          if (bill.bookNo) {
            const bw = doc.getTextWidth(bill.bookNo);
            doc.text(bill.bookNo, b.xBook + b.wBook / 2 + 2.5, midY + bw / 2, { angle: 90 });
          }
          if (bill.pageNo) {
            const pw = doc.getTextWidth(bill.pageNo);
            doc.text(bill.pageNo, b.xPage + b.wPage / 2 + 2.5, midY + pw / 2, { angle: 90 });
          }
        }
      }
    }
    doc.setPage(currentPageCount);
  }

  const afterTableY =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ??
    tableStartY + 120;

  // Bottom Summary Block (CGST / SGST / Total Amt / SAY / Words / Signature)
  const sumRows: [string, string, boolean][] = [
    ['Total', formatBillInr(bill.subTotal), true],
    [`CGST ${bill.cgstRate}%`, formatBillInr(bill.cgstAmount), true],
    [`SGST ${bill.sgstRate}%`, formatBillInr(bill.sgstAmount), true],
    ['Total Amt.', formatBillInr(bill.totalAmount), true],
    ['SAY', formatBillInr(bill.roundedOffTotal), true],
  ];
  const sumRowH = 15;
  const sumBlockH = sumRows.length * sumRowH;
  const footerSigH = 105;
  const totalBottomH = sumBlockH + footerSigH;

  let blockTopY = afterTableY;
  if (blockTopY + totalBottomH > pageHeight - 24) {
    doc.addPage('a4', 'landscape');
    blockTopY = 24;
  }

  const summaryRightColW = 75.89;
  const summaryLabelColW = 70;
  const summaryX = margin + contentW - summaryLabelColW - summaryRightColW;

  // Draw outer bottom box flush with table width
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.75);
  doc.rect(margin, blockTopY, contentW, totalBottomH);

  // Summary grid at top-right of bottom box
  sumRows.forEach(([label, val, isBold], idx) => {
    const ry = blockTopY + idx * sumRowH;
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.7);
    doc.rect(summaryX, ry, summaryLabelColW, sumRowH);
    doc.rect(summaryX + summaryLabelColW, ry, summaryRightColW, sumRowH);

    doc.setFont('helvetica', isBold ? 'bold' : 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(...TEXT);
    doc.text(label, summaryX + 5, ry + 10.2);
    doc.text(val, margin + contentW - 5, ry + 10.2, { align: 'right' });
  });

  // Rupees in Words
  const wordsY = blockTopY + sumBlockH + 14;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...TEXT);
  const wordsLine = formatBillWords(bill.roundedOffTotal, bill.amountInWords);
  doc.text(wordsLine, pageWidth / 2 - 40, wordsY, { align: 'center', maxWidth: contentW - 40 });

  // Signature block at bottom right inside the box
  const sigX = margin + contentW * 0.64;
  let sigY = wordsY + 34;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('For M/S SHIV ENTERPRISE', sigX, sigY);
  sigY += 24;
  doc.text('SIGNATURE:', sigX, sigY);
  sigY += 24;
  doc.text('SEAL', sigX, sigY);

  const safeBillName = (bill.billNo || 'bill').replace(/[^a-zA-Z0-9_-]+/g, '-');
  doc.save(`bill-${safeBillName}.pdf`);
}

function getDailyExpenseOperatorLabel(entry: PettyCashEntry): string {
  if (Array.isArray(entry.operatorNames) && entry.operatorNames.length > 0) {
    const cleaned = entry.operatorNames.map((n) => String(n ?? '').trim()).filter(Boolean);
    if (cleaned.length > 0) return cleaned.join(', ');
  }
  const single = String(entry.operatorName ?? '').trim();
  return single || '-';
}

export async function exportDailyExpensesPdf(
  workspace: WorkspaceProfile | null,
  entries: PettyCashEntry[],
  subtitle?: string,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Daily Expenses Register',
    subtitle: subtitle || `Total Daily Expense Entries: ${entries.length}`,
  });

  const totalAmount = entries.reduce((s, e) => s + (Number(e.amount) || 0), 0);

  reportTable(doc, {
    startY,
    head: [
      ['Date', 'Category', 'Description', 'Paid To', 'Voucher No', 'Payment Bank', 'Loan', 'Operators', 'Amount'],
    ],
    body: [
      ...entries.map((e) => [
        e.entryDate || '-',
        e.category || '-',
        e.remarks ? `${e.title}\n(${e.remarks})` : e.title,
        e.partyName || '-',
        e.voucherNo || '-',
        e.bankAccountName || 'Cash',
        e.borrowerName || '-',
        getDailyExpenseOperatorLabel(e),
        formatPdfCurrency(Number(e.amount) || 0, currency),
      ]),
      [
        'TOTAL',
        '',
        `${entries.length} Daily Expense ${entries.length === 1 ? 'Entry' : 'Entries'}`,
        '',
        '',
        '',
        '',
        '',
        formatPdfCurrency(totalAmount, currency),
      ],
    ],
    styles: { fontSize: 6.8, cellPadding: 3.8 },
    headStyles: { fontSize: 6.8 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 52 },
      8: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`daily-expenses-${todayIsoDate()}.pdf`);
}

export async function exportBankAccountsPdf(
  workspace: WorkspaceProfile | null,
  accounts: BankAccountExportRow[],
  subtitle?: string,
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Bank Accounts Directory & Balances',
    subtitle: subtitle || `Total Bank Accounts: ${accounts.length}`,
  });

  const totalBalance = accounts.reduce((s, a) => s + (Number(a.balance) || 0), 0);
  const activeBalance = accounts
    .filter((a) => a.status === 'Active')
    .reduce((s, a) => s + (Number(a.balance) || 0), 0);

  reportTable(doc, {
    startY,
    head: [
      ['Bank & Branch', 'Account Holder', 'Account Number', 'IFSC Code', 'Type', 'UPI ID', 'Status', 'Balance'],
    ],
    body: [
      ...accounts.map((a) => [
        a.branchName ? `${a.bankName}\n${a.branchName}` : a.bankName,
        a.accountHolderName,
        a.accountNumber,
        a.ifscCode,
        a.accountType,
        a.upiId || '-',
        a.status,
        formatPdfCurrency(Number(a.balance) || 0, currency),
      ]),
      [
        'TOTAL',
        `${accounts.length} Accounts (Active Bal: ${formatPdfCurrency(activeBalance, currency)})`,
        '',
        '',
        '',
        '',
        '',
        formatPdfCurrency(totalBalance, currency),
      ],
    ],
    styles: { fontSize: 7, cellPadding: 4 },
    headStyles: { fontSize: 7 },
    columnStyles: {
      4: { halign: 'center' },
      6: { halign: 'center' },
      7: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`bank-accounts-${todayIsoDate()}.pdf`);
}

export async function exportBankStatementPdf(
  workspace: WorkspaceProfile | null,
  entries: BankStatementExportRow[],
  opts?: {
    subtitle?: string;
    totalCredit?: number;
    totalDebit?: number;
    netMovement?: number;
    selectedAccountLabel?: string;
    selectedAccountBalance?: number;
  },
): Promise<void> {
  const { doc, currency, startY } = await createReportDoc({
    workspace,
    reportTitle: 'Bank Statement — Credit & Debit Ledger',
    subtitle: opts?.subtitle || `${entries.length} transaction(s)`,
  });

  const totalDebit =
    opts?.totalDebit ??
    entries.filter((r) => r.txType === 'Debit').reduce((s, r) => s + r.amount, 0);
  const totalCredit =
    opts?.totalCredit ??
    entries.filter((r) => r.txType === 'Credit').reduce((s, r) => s + r.amount, 0);
  const netMovement = opts?.netMovement ?? totalCredit - totalDebit;

  const summaryRows: string[][] = [
    ['Total Credit (+)', formatPdfCurrency(totalCredit, currency)],
    ['Total Debit (-)', formatPdfCurrency(totalDebit, currency)],
    [
      'Net Movement (Cr - Dr)',
      `${netMovement >= 0 ? '+' : '-'}${formatPdfCurrency(Math.abs(netMovement), currency)}`,
    ],
  ];
  if (opts?.selectedAccountLabel && typeof opts?.selectedAccountBalance === 'number') {
    summaryRows.push([
      `Current Balance (${opts.selectedAccountLabel})`,
      formatPdfCurrency(opts.selectedAccountBalance, currency),
    ]);
  }

  reportTable(doc, {
    startY,
    head: [['Statement Summary Metric', 'Amount']],
    body: summaryRows,
    styles: { fontSize: 7.4, cellPadding: 4 },
    headStyles: { fontSize: 7.4 },
    columnStyles: { 1: { halign: 'right' } },
  });

  const tableStartY = getLastY(doc, startY + 75);

  reportTable(doc, {
    startY: tableStartY,
    head: [['Date', 'Bank Account', 'Source & Particulars', 'Client Name', 'Mode / Ref', 'Debit (-)', 'Credit (+)']],
    body: [
      ...entries.map((r) => {
        const opsText =
          Array.isArray(r.operatorNames) && r.operatorNames.length > 0
            ? `\nOperators: ${r.operatorNames.join(', ')}`
            : '';
        const balText =
          typeof r.balanceAfter === 'number'
            ? `\nBal: ${formatPdfCurrency(r.balanceAfter, currency)}`
            : '';
        const details = `[${r.source}] ${r.particulars || '-'}${opsText}${balText}`;
        const modeRef = r.referenceNo ? `${r.paymentMode}\n${r.referenceNo}` : r.paymentMode || '-';
        return [
          r.date || '-',
          r.bankAccountName,
          details,
          r.clientName || '-',
          modeRef,
          r.txType === 'Debit' ? formatPdfCurrency(r.amount, currency) : '-',
          r.txType === 'Credit' ? formatPdfCurrency(r.amount, currency) : '-',
        ];
      }),
      [
        'TOTAL',
        `${entries.length} Tx`,
        `Net: ${netMovement >= 0 ? '+' : '-'}${formatPdfCurrency(Math.abs(netMovement), currency)}`,
        '',
        '',
        formatPdfCurrency(totalDebit, currency),
        formatPdfCurrency(totalCredit, currency),
      ],
    ],
    styles: { fontSize: 6.7, cellPadding: 3.6 },
    headStyles: { fontSize: 6.7 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 50 },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  addPageNumbers(doc);
  doc.save(`bank-statement-${todayIsoDate()}.pdf`);
}



