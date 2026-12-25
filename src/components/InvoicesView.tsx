import React, { useMemo, useState } from 'react';
import {
  Building2,
  Calculator,
  CheckCircle2,
  Copy,
  Eye,
  FileDown,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  Printer,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import {
  createBankAccount,
  createInvoice,
  deleteInvoice,
  releaseInvoiceGst,
  updateBankAccount,
  updateInvoice,
  updateInvoiceStatus,
} from '../lib/firestoreService';
import { exportInvoicesExcel } from '../lib/excelExport';
import { exportInvoicesRegisterPdf, exportTaxInvoicePdf } from '../lib/pdfExport';
import { buildBankAccountLabel, toBankAccountInput } from '../lib/bankBalance';
import {
  formatCurrency,
  formatDisplayDate,
  formatRoundedCurrency,
  numberToIndianRupeesWords,
  todayIsoDate,
} from '../lib/format';
import {
  BLUEPRINT_LIMITS,
  computeApdclBillCalculation,
  computeInvoiceLineItem,
  computeInvoiceTotals,
  DEFAULT_INVOICE_PROFILE,
  resolveInvoiceGstHold,
  round2,
} from '../lib/validation';
import type {
  BankAccount,
  BankAccountType,
  CurrencyCode,
  Invoice,
  InvoiceGstHoldStatus,
  InvoiceStatus,
  ProjectBill,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';
import { ProjectBillsSection } from './ProjectBillsSection';
import type { WorkspaceMember } from '../types/domain';
import {
  AssignOperatorsModal,
  OperatorBadges,
  OperatorMultiSelect,
  type AssignOperatorsTarget,
} from './OperatorMultiSelect';

interface InvoicesViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  invoices: Invoice[];
  projectBills: ProjectBill[];
  bankAccounts: BankAccount[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

interface LineItemDraft {
  description: string;
  sac: string;
  taxableAmount: string;
  cgstRate: string;
  sgstRate: string;
}

type CircleKey = '' | 'GEC-I' | 'GEC-II';

const CIRCLE_PRESETS: Record<
  Exclude<CircleKey, ''>,
  {
    billedToName: string;
    billedToAddress: string;
    billedToGstin: string;
    billedToPan: string;
  }
> = {
  'GEC-I': {
    billedToName: 'Chief Executive Officer, GEC-I',
    billedToAddress: 'Guwahati Electrical Circle - I, APDCL(LAR), Ulubari, Guwahati - 781007',
    billedToGstin: '18AABCL1354J1ZJ',
    billedToPan: 'AABCL1354J',
  },
  'GEC-II': {
    billedToName: 'Chief Executive Officer, GEC-II',
    billedToAddress: 'Guwahati Electrical Circle - II, APDCL(LAR), Jalukbari, Guwahati - 781012',
    billedToGstin: '18AABCL1354J1ZJ',
    billedToPan: 'AABCL1354J',
  },
};

function inferCircleFromInvoice(inv: Invoice): CircleKey {
  if (
    inv.billedToName.includes('GEC-II') ||
    inv.billedToAddress.includes('Circle - II') ||
    inv.billedToAddress.includes('Jalukbari')
  ) {
    return 'GEC-II';
  }
  if (
    inv.billedToName.includes('GEC-I') ||
    inv.billedToName.includes('GEC-1') ||
    inv.billedToAddress.includes('Circle - I')
  ) {
    return 'GEC-I';
  }
  return '';
}

interface InvoiceFormState {
  workOrderId: string;
  circleName: CircleKey;
  invoiceNo: string;
  invoiceDate: string;
  status: InvoiceStatus;
  gstHoldOption: '' | 'Held' | 'Released';
  supplierName: string;
  supplierAddress: string;
  supplierGstin: string;
  supplierPan: string;
  supplierState: string;
  supplierStateCode: string;
  supplierContact: string;
  billedToName: string;
  billedToAddress: string;
  billedToGstin: string;
  billedToPan: string;
  buyersOrderNo: string;
  buyersOrderDate: string;
  mbNo: string;
  pageNo: string;
  receiptVoucherNo: string;
  receiptVoucherDate: string;
  dateOfCompletion: string;
  poNo: string;
  poDate: string;
  items: LineItemDraft[];
  amountInWords: string;
  customWords: boolean;
  bankName: string;
  bankAccountNo: string;
  bankIfsc: string;
  jurisdictionNote: string;
  certificationNote: string;
  operatorIds: string[];
  operatorNames: string[];
}

function emptyItem(): LineItemDraft {
  return {
    description: '',
    sac: DEFAULT_INVOICE_PROFILE.defaultSac,
    taxableAmount: '',
    cgstRate: String(DEFAULT_INVOICE_PROFILE.defaultCgstRate),
    sgstRate: String(DEFAULT_INVOICE_PROFILE.defaultSgstRate),
  };
}

function suggestNextInvoiceNo(existing: Invoice[]): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const fyStart = m >= 4 ? y % 100 : (y - 1) % 100;
  const fyEnd = (fyStart + 1) % 100;
  const prefix = `SE/${String(fyStart).padStart(2, '0')}-${String(fyEnd).padStart(2, '0')}/`;
  let maxSeq = 0;
  for (const inv of existing) {
    if (inv.invoiceNo.startsWith(prefix)) {
      const n = Number.parseInt(inv.invoiceNo.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(2, '0')}`;
}

function buildInitialForm(existing: Invoice[]): InvoiceFormState {
  return {
    workOrderId: '',
    circleName: '',
    invoiceNo: suggestNextInvoiceNo(existing),
    invoiceDate: todayIsoDate(),
    status: 'Draft',
    gstHoldOption: '',
    supplierName: DEFAULT_INVOICE_PROFILE.supplierName,
    supplierAddress: DEFAULT_INVOICE_PROFILE.supplierAddress,
    supplierGstin: DEFAULT_INVOICE_PROFILE.supplierGstin,
    supplierPan: DEFAULT_INVOICE_PROFILE.supplierPan,
    supplierState: DEFAULT_INVOICE_PROFILE.supplierState,
    supplierStateCode: DEFAULT_INVOICE_PROFILE.supplierStateCode,
    supplierContact: DEFAULT_INVOICE_PROFILE.supplierContact,
    billedToName: '',
    billedToAddress: '',
    billedToGstin: '',
    billedToPan: '',
    buyersOrderNo: '',
    buyersOrderDate: '',
    mbNo: '',
    pageNo: '',
    receiptVoucherNo: '',
    receiptVoucherDate: '',
    dateOfCompletion: '',
    poNo: '',
    poDate: '',
    items: [emptyItem()],
    amountInWords: '',
    customWords: false,
    bankName: DEFAULT_INVOICE_PROFILE.bankName,
    bankAccountNo: DEFAULT_INVOICE_PROFILE.bankAccountNo,
    bankIfsc: DEFAULT_INVOICE_PROFILE.bankIfsc,
    jurisdictionNote: DEFAULT_INVOICE_PROFILE.jurisdictionNote,
    certificationNote: DEFAULT_INVOICE_PROFILE.certificationNote,
    operatorIds: [],
    operatorNames: [],
  };
}

function formFromInvoice(inv: Invoice, asDuplicate = false, allInvoices: Invoice[] = []): InvoiceFormState {
  const circleName = inferCircleFromInvoice(inv);
  const preset = circleName ? CIRCLE_PRESETS[circleName] : null;
  return {
    workOrderId: inv.workOrderId,
    circleName,
    invoiceNo: asDuplicate ? suggestNextInvoiceNo(allInvoices) : inv.invoiceNo,
    invoiceDate: asDuplicate ? todayIsoDate() : inv.invoiceDate,
    status: asDuplicate ? 'Draft' : inv.status,
    gstHoldOption: asDuplicate
      ? ''
      : inv.gstHoldStatus === 'Held' || inv.gstHoldStatus === 'Released'
        ? inv.gstHoldStatus
        : '',
    supplierName: DEFAULT_INVOICE_PROFILE.supplierName,
    supplierAddress: DEFAULT_INVOICE_PROFILE.supplierAddress,
    supplierGstin: DEFAULT_INVOICE_PROFILE.supplierGstin,
    supplierPan: DEFAULT_INVOICE_PROFILE.supplierPan,
    supplierState: DEFAULT_INVOICE_PROFILE.supplierState,
    supplierStateCode: DEFAULT_INVOICE_PROFILE.supplierStateCode,
    supplierContact: DEFAULT_INVOICE_PROFILE.supplierContact,
    billedToName: preset ? preset.billedToName : inv.billedToName,
    billedToAddress: preset ? preset.billedToAddress : inv.billedToAddress,
    billedToGstin: preset ? preset.billedToGstin : inv.billedToGstin,
    billedToPan: preset ? preset.billedToPan : inv.billedToPan,
    buyersOrderNo: inv.buyersOrderNo,
    buyersOrderDate: inv.buyersOrderDate,
    mbNo: inv.mbNo,
    pageNo: inv.pageNo,
    receiptVoucherNo: inv.receiptVoucherNo,
    receiptVoucherDate: inv.receiptVoucherDate,
    dateOfCompletion: inv.dateOfCompletion,
    poNo: inv.poNo,
    poDate: inv.poDate,
    items: inv.items.length
      ? inv.items.map((it) => ({
          description: it.description,
          sac: it.sac,
          taxableAmount: String(it.taxableAmount),
          cgstRate: String(it.cgstRate),
          sgstRate: String(it.sgstRate),
        }))
      : [emptyItem()],
    amountInWords: inv.amountInWords,
    customWords: Boolean(!asDuplicate && inv.amountInWords),
    bankName: DEFAULT_INVOICE_PROFILE.bankName,
    bankAccountNo: DEFAULT_INVOICE_PROFILE.bankAccountNo,
    bankIfsc: DEFAULT_INVOICE_PROFILE.bankIfsc,
    jurisdictionNote: DEFAULT_INVOICE_PROFILE.jurisdictionNote,
    certificationNote: DEFAULT_INVOICE_PROFILE.certificationNote,
    operatorIds: asDuplicate ? [] : Array.isArray(inv.operatorIds) ? inv.operatorIds : [],
    operatorNames: asDuplicate ? [] : Array.isArray(inv.operatorNames) ? inv.operatorNames : [],
  };
}

function formatRateSummary(rates: number[]): string {
  const unique = Array.from(new Set(rates.map((r) => Number(r.toFixed(2)))));
  return unique.length === 1 ? `${unique[0]}%` : 'Mixed';
}

function fmtPlainInr(val: number): string {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(val) ? val : 0);
}

function fmtRoundedPlainInr(val: number): string {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(Number.isFinite(val) ? val : 0));
}

function ApdclBillCalculationTable({
  totalTaxableAmount,
  totalCgstAmount,
  totalSgstAmount,
  totalAmount,
  cgstRateLabel,
  sgstRateLabel,
  status,
  gstHoldStatus,
  gstHoldAmount,
  gstReleasedDate,
}: {
  totalTaxableAmount: number;
  totalCgstAmount: number;
  totalSgstAmount: number;
  totalAmount: number;
  cgstRateLabel: string;
  sgstRateLabel: string;
  status?: InvoiceStatus;
  gstHoldStatus?: InvoiceGstHoldStatus;
  gstHoldAmount?: number;
  gstReleasedDate?: string;
}) {
  const calc = computeApdclBillCalculation({
    totalTaxableAmount,
    totalCgstAmount,
    totalSgstAmount,
    totalAmount,
  });
  const isPaid = status === 'Paid';
  const netLabel = isPaid ? 'Total Receivable (SAY)' : 'SAY (Net After APDCL Deductions)';
  const effectiveGstHold =
    typeof gstHoldAmount === 'number' &&
    Number.isFinite(gstHoldAmount) &&
    gstHoldAmount >= 0 &&
    gstHoldStatus
      ? round2(gstHoldAmount)
      : calc.gstOnHoldAmount;
  const withoutGst = Math.max(0, round2(calc.sayAmount - effectiveGstHold));
  const isGstReleased = gstHoldStatus === 'Released';
  const isGstNotHeld = gstHoldStatus === 'None';
  const wasReleasedAfterHold = isPaid && isGstReleased && Boolean(gstReleasedDate);

  return (
    <div className="border border-slate-800 rounded overflow-hidden bg-white">
      <div className="px-3 py-2 bg-slate-100 border-b border-slate-800 text-center text-xs font-bold text-slate-900 tracking-wide">
        APDCL Bill Calculation Format
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <tbody className="divide-y divide-slate-300">
            <tr>
              <td className="px-3 py-1.5 text-slate-800 font-medium border-r border-slate-300">
                Total Work Order Amount
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                {fmtPlainInr(calc.totalAmount)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-1.5 text-slate-800 border-r border-slate-300">
                Total Work Order Amount without GST
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                {fmtPlainInr(calc.taxableAmount)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-1.5 text-slate-800 border-r border-slate-300">
                Add CGST {cgstRateLabel}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                {fmtPlainInr(calc.cgstAmount)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-1.5 text-slate-800 border-r border-slate-300">
                Add SGST {sgstRateLabel}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                {fmtPlainInr(calc.sgstAmount)}
              </td>
            </tr>
            <tr className="bg-slate-50 font-semibold">
              <td className="px-3 py-1.5 text-slate-900 border-r border-slate-300">
                Total Amount
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                {fmtPlainInr(calc.totalAmount)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-1.5 text-slate-700 border-r border-slate-300">
                Less 10% S.D Money <span className="text-[11px] text-slate-400">(on Total)</span>
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                {fmtPlainInr(calc.sdMoney)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-1.5 text-slate-700 border-r border-slate-300">
                Less 2% I.T <span className="text-[11px] text-slate-400">(on w/o GST)</span>
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                {fmtPlainInr(calc.incomeTax)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-1.5 text-slate-700 border-r border-slate-300">
                Less 1% L Cess <span className="text-[11px] text-slate-400">(on Total)</span>
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                {fmtPlainInr(calc.labourCess)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-1.5 text-slate-700 border-r border-slate-300">
                Less 1% CGST <span className="text-[11px] text-slate-400">(on w/o GST)</span>
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                {fmtPlainInr(calc.cgstTds)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-1.5 text-slate-700 border-r border-slate-300">
                Less 1% SGST <span className="text-[11px] text-slate-400">(on w/o GST)</span>
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                {fmtPlainInr(calc.sgstTds)}
              </td>
            </tr>
            <tr className="bg-slate-50 font-semibold border-t border-slate-400">
              <td className="px-3 py-1.5 text-slate-900 border-r border-slate-300">
                Net Payable Amount
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                {fmtPlainInr(calc.netPayableAmount)}
              </td>
            </tr>
            <tr className="bg-slate-100 font-bold">
              <td className="px-3 py-2 border-r border-slate-300 text-slate-900">
                {status ? netLabel : 'SAY'}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-900">
                {fmtPlainInr(calc.sayAmount)}
              </td>
            </tr>
            {(isGstReleased || isGstNotHeld) && !wasReleasedAfterHold ? (
              <tr className={isPaid ? 'bg-emerald-50 font-bold' : 'bg-blue-50 font-bold'}>
                <td
                  className={`px-3 py-2 border-r border-slate-300 ${
                    isPaid ? 'text-emerald-900' : 'text-blue-900'
                  }`}
                >
                  {isGstReleased
                    ? isPaid
                      ? 'Amount Received (Incl. GST Release)'
                      : 'Actual Amount To Be Received (Incl. GST Release)'
                    : isPaid
                      ? 'Amount Received'
                      : 'Actual Amount To Be Received'}
                </td>
                <td
                  className={`px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                    isPaid ? 'text-emerald-800' : 'text-blue-800'
                  }`}
                >
                  {isPaid ? fmtPlainInr(calc.sayAmount) : fmtRoundedPlainInr(calc.sayAmount)}
                </td>
              </tr>
            ) : (
              <>
                <tr>
                  <td className="px-3 py-1.5 text-amber-800 border-r border-slate-300">
                    Less GST on Hold <span className="text-[11px] text-slate-500">(CGST + SGST)</span>
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                    - {fmtPlainInr(effectiveGstHold)}
                  </td>
                </tr>
                <tr className={isPaid ? 'bg-emerald-50 font-bold' : 'bg-blue-50 font-bold'}>
                  <td
                    className={`px-3 py-2 border-r border-slate-300 ${
                      isPaid ? 'text-emerald-900' : 'text-blue-900'
                    }`}
                  >
                    {isPaid
                      ? 'Without GST Amount (Credited to Bank)'
                      : 'Actual Amount To Be Received (Excl. GST)'}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                      isPaid ? 'text-emerald-800' : 'text-blue-800'
                    }`}
                  >
                    {isPaid ? fmtPlainInr(withoutGst) : fmtRoundedPlainInr(withoutGst)}
                  </td>
                </tr>
                {wasReleasedAfterHold && (
                  <>
                    <tr className="bg-emerald-50/70 font-semibold">
                      <td className="px-3 py-1.5 text-emerald-800 border-r border-slate-300">
                        Add GST on Hold Released
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                        + {fmtPlainInr(effectiveGstHold)}
                      </td>
                    </tr>
                    <tr className="bg-emerald-100 font-bold">
                      <td className="px-3 py-2 text-emerald-900 border-r border-slate-300">
                        Total Amount Received (Incl. Released GST)
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-900 whitespace-nowrap">
                        {fmtPlainInr(calc.sayAmount)}
                      </td>
                    </tr>
                  </>
                )}
              </>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function printInvoiceViaPortal(invoice: Invoice): void {
  const fmt = (val: number) =>
    `₹ ${new Intl.NumberFormat('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number.isFinite(val) ? val : 0)}`;

  const logoUrl = `${window.location.origin}/assets/aistudio/logo_png_976eda32.png`;
  const words = invoice.amountInWords || numberToIndianRupeesWords(invoice.roundedOffTotal);
  const cgstLabel = formatRateSummary(invoice.items.map((i) => i.cgstRate));
  const sgstLabel = formatRateSummary(invoice.items.map((i) => i.sgstRate));
  const itemRowsHtml = invoice.items
    .map(
      (item, idx) => `
      <tr>
        <td class="c vm">${idx + 1}</td>
        <td class="l vm desc">${escapeHtml(item.description).replace(/\n/g, '<br/>')}</td>
        <td class="c vm">${escapeHtml(item.sac || '-')}</td>
        <td class="r vm">${fmt(item.taxableAmount)}</td>
        <td class="c vm">${item.cgstRate}%</td>
        <td class="r vm">${fmt(item.cgstAmount)}</td>
        <td class="c vm">${item.sgstRate}%</td>
        <td class="r vm">${fmt(item.sgstAmount)}</td>
        <td class="r vm bold">${fmt(item.lineTotal)}</td>
      </tr>`,
    )
    .join('');

  // Clean up any stale print container
  document.getElementById('invoice-print-root')?.remove();
  document.getElementById('invoice-print-style')?.remove();

  const styleEl = document.createElement('style');
  styleEl.id = 'invoice-print-style';
  styleEl.textContent = `
    #invoice-print-root { display: none; }
    @media print {
      @page {
        size: A4 portrait;
        margin: 0;
        @top-left { content: none; }
        @top-center { content: none; }
        @top-right { content: none; }
        @bottom-left { content: none; }
        @bottom-center { content: none; }
        @bottom-right { content: none; }
      }
      body[data-printing-invoice="true"] {
        background: #fff !important;
        margin: 0 !important;
        padding: 0 !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      body[data-printing-invoice="true"] > *:not(#invoice-print-root) {
        display: none !important;
      }
      body[data-printing-invoice="true"] #invoice-print-root {
        display: block !important;
        position: relative;
        box-sizing: border-box;
        width: 100%;
        padding: 10mm;
        font-family: Arial, Helvetica, sans-serif;
        color: #0f172a;
        font-size: 10.5px;
        background: #fff;
      }
      #invoice-print-root .inv-watermark {
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%) rotate(-35deg);
        font-size: 52px;
        font-weight: 800;
        letter-spacing: 2px;
        color: rgba(15, 23, 42, 0.075);
        white-space: nowrap;
        pointer-events: none;
        user-select: none;
        z-index: 10;
      }
      #invoice-print-root * { box-sizing: border-box; }
      #invoice-print-root .accent-bar { display: flex; height: 4px; width: 100%; margin-bottom: 10px; }
      #invoice-print-root .accent-red { background: #b91c1c !important; width: 24%; }
      #invoice-print-root .accent-navy { background: #0f172a !important; width: 76%; }
      #invoice-print-root .letterhead { display: flex; align-items: center; gap: 16px; padding-bottom: 10px; }
      #invoice-print-root .lh-logo { width: 74px; height: 74px; object-fit: contain; flex-shrink: 0; }
      #invoice-print-root .lh-text { flex: 1; min-width: 0; }
      #invoice-print-root .lh-name { font-size: 18px; font-weight: 800; color: #0f172a; line-height: 1.2; }
      #invoice-print-root .lh-addr { font-size: 11px; color: #334155; margin-top: 2px; }
      #invoice-print-root .lh-role { font-size: 12px; font-weight: 700; color: #b91c1c; margin-top: 2px; }
      #invoice-print-root .lh-gst { font-size: 11px; font-weight: 700; color: #0f172a; margin-top: 2px; }
      #invoice-print-root .lh-contact { font-size: 10.5px; color: #334155; margin-top: 2px; }
      #invoice-print-root .lh-rule-thick { height: 2px; background: #0f172a !important; width: 100%; }
      #invoice-print-root .lh-rule-thin { height: 1px; background: #b91c1c !important; width: 100%; margin-top: 2px; margin-bottom: 8px; }
      #invoice-print-root .title-bar { border: 1px solid #1e293b; background: #f1f5f9 !important; text-align: center; padding: 6px; font-size: 14px; font-weight: 800; letter-spacing: 0.6px; color: #0f172a; }
      #invoice-print-root .title-bar span { border-bottom: 1.5px solid #0f172a; padding-bottom: 1px; }
      #invoice-print-root table { width: 100%; border-collapse: collapse; table-layout: fixed; }
      #invoice-print-root td, #invoice-print-root th { border: 1px solid #1e293b; padding: 5px 6px; vertical-align: middle; word-wrap: break-word; }
      #invoice-print-root .bold { font-weight: 700; }
      #invoice-print-root .c { text-align: center; }
      #invoice-print-root .l { text-align: left; }
      #invoice-print-root .r { text-align: right; }
      #invoice-print-root .vm { vertical-align: middle; }
      #invoice-print-root .lbl { background: #f8fafc !important; color: #334155; }
      #invoice-print-root .sec-bar { background: #f1f5f9 !important; font-weight: 700; color: #0f172a; }
      #invoice-print-root .total-row td { background: #e2e8f0 !important; font-weight: 800; color: #0f172a; }
      #invoice-print-root .desc { padding: 10px 7px; line-height: 1.45; }
      #invoice-print-root .meta-table { margin-top: -1px; }
      #invoice-print-root .meta-table td { font-size: 10px; }
      #invoice-print-root .items-table { margin-top: -1px; }
      #invoice-print-root .items-table th { background: #f1f5f9 !important; color: #0f172a; font-size: 9.5px; font-weight: 700; text-align: center; padding: 6px 4px; }
      #invoice-print-root .summary-table { margin-top: -1px; }
      #invoice-print-root .footer-notes { margin-top: 18px; display: flex; justify-content: space-between; align-items: flex-start; font-size: 10.5px; color: #334155; }
      #invoice-print-root .notes-left p { margin: 0 0 10px 0; font-style: italic; }
      #invoice-print-root .sig-right { text-align: right; min-width: 190px; color: #0f172a; }
      #invoice-print-root .sig-space { height: 48px; }
      #invoice-print-root .sig-line { border-top: 1px solid #1e293b; padding-top: 4px; display: inline-block; min-width: 150px; text-align: center; font-weight: 700; color: #334155; }
      #invoice-print-root .page-footer { margin-top: 24px; border-top: 1px solid #cbd5e1; padding-top: 6px; text-align: center; font-size: 9.5px; color: #475569; }
    }
  `;

  const rootEl = document.createElement('div');
  rootEl.id = 'invoice-print-root';
  rootEl.innerHTML = `
    <div class="inv-watermark">M/S Shiv Enterprise</div>
    <div class="accent-bar"><div class="accent-red"></div><div class="accent-navy"></div></div>
    <div class="letterhead">
      <img src="${logoUrl}" alt="M/S Shiv Enterprise Logo" class="lh-logo" />
      <div class="lh-text">
        <div class="lh-name">M/S Shiv Enterprise</div>
        <div class="lh-addr">Barthakur Mill Road, Ulubari, Guwahati - 781007</div>
        <div class="lh-role">Govt Reg Electrical Contractor and Supplier</div>
        <div class="lh-gst">GSTIN No : 18ASKPM4238N1Z4</div>
        <div class="lh-contact">Phone No : 9864602637 &nbsp;|&nbsp; Email : hello@shiventerprise.org</div>
      </div>
    </div>
    <div class="lh-rule-thick"></div>
    <div class="lh-rule-thin"></div>
    <div class="title-bar"><span>TAX INVOICE</span></div>
    <table class="meta-table">
      <colgroup>
        <col style="width: 20%" /><col style="width: 20%" /><col style="width: 23%" /><col style="width: 37%" />
      </colgroup>
      <tr>
        <td colspan="2" class="bold">Name: ${escapeHtml(invoice.supplierName)}</td>
        <td class="lbl">Invoice No:</td>
        <td class="bold">${escapeHtml(invoice.invoiceNo)}</td>
      </tr>
      <tr>
        <td colspan="2" class="bold">Address: ${escapeHtml(invoice.supplierAddress || '-')}</td>
        <td class="lbl">Invoice Date:</td>
        <td class="bold">${escapeHtml(formatDisplayDate(invoice.invoiceDate))}</td>
      </tr>
      <tr>
        <td colspan="2" class="bold">GSTIN: ${escapeHtml(invoice.supplierGstin || '-')}</td>
        <td colspan="2" rowspan="2" class="bold" style="vertical-align: top;">
          Buyer's Order No: ${escapeHtml(invoice.buyersOrderNo || '-')}<br/>
          Dated :- ${escapeHtml(invoice.buyersOrderDate ? formatDisplayDate(invoice.buyersOrderDate) : '-')}
        </td>
      </tr>
      <tr>
        <td colspan="2" class="bold">PAN: ${escapeHtml(invoice.supplierPan || '-')}</td>
      </tr>
      <tr>
        <td class="bold">State: ${escapeHtml(invoice.supplierState || '-')}</td>
        <td class="bold">State Code: ${escapeHtml(invoice.supplierStateCode || '-')}</td>
        <td class="lbl">M.B No:</td>
        <td class="bold">${escapeHtml(invoice.mbNo || '')}</td>
      </tr>
      <tr>
        <td colspan="2" class="bold">Contact No: ${escapeHtml(invoice.supplierContact || '-')}</td>
        <td class="lbl">Page No:</td>
        <td class="bold">${escapeHtml(invoice.pageNo || '')}</td>
      </tr>
      <tr>
        <td colspan="2" class="sec-bar">Billed to:</td>
        <td class="lbl">Receipt Voucher No:</td>
        <td class="bold">${escapeHtml(invoice.receiptVoucherNo || '')}</td>
      </tr>
      <tr>
        <td colspan="2" class="bold">${escapeHtml(invoice.billedToName)}</td>
        <td class="lbl">Receipt Voucher Date:</td>
        <td class="bold">${escapeHtml(invoice.receiptVoucherDate ? formatDisplayDate(invoice.receiptVoucherDate) : '')}</td>
      </tr>
      <tr>
        <td colspan="2" rowspan="2" class="bold" style="vertical-align: top;">${escapeHtml(invoice.billedToAddress || '-').replace(/\n/g, '<br/>')}</td>
        <td rowspan="2" class="lbl">Date of Completion:</td>
        <td rowspan="2" class="bold">${escapeHtml(invoice.dateOfCompletion ? formatDisplayDate(invoice.dateOfCompletion) : '')}</td>
      </tr>
      <tr></tr>
      <tr>
        <td colspan="2" class="bold">GSTIN No : ${escapeHtml(invoice.billedToGstin || '-')}</td>
        <td class="lbl">P.O No:</td>
        <td class="bold">${escapeHtml(invoice.poNo || '')}</td>
      </tr>
      <tr>
        <td colspan="2" class="bold l">PAN No: ${escapeHtml(invoice.billedToPan || '-')}</td>
        <td class="lbl">P.O Date:</td>
        <td class="bold">${escapeHtml(invoice.poDate ? formatDisplayDate(invoice.poDate) : '')}</td>
      </tr>
    </table>
    <table class="items-table">
      <colgroup>
        <col style="width: 5%" /><col style="width: 26%" /><col style="width: 8%" />
        <col style="width: 13%" /><col style="width: 7%" /><col style="width: 11%" />
        <col style="width: 7%" /><col style="width: 10%" /><col style="width: 13%" />
      </colgroup>
      <thead>
        <tr>
          <th>Sl.No</th>
          <th>Description of Services</th>
          <th>SAC</th>
          <th>Taxable Amount (Rs)</th>
          <th>CGST Rate (%)</th>
          <th>CGST Amount</th>
          <th>SGST Rate (%)</th>
          <th>SGST Amount</th>
          <th>Total</th>
        </tr>
      </thead>
      <tbody>
        ${itemRowsHtml}
      </tbody>
    </table>
    <table class="summary-table">
      <colgroup>
        <col style="width: 40%" /><col style="width: 37%" /><col style="width: 23%" />
      </colgroup>
      <tr>
        <td rowspan="2" style="vertical-align: top;">
          <div style="color:#475569;">Total Invoice Amount (In Words) :</div>
          <div class="bold" style="margin-top: 4px; line-height: 1.35;">${escapeHtml(words)}</div>
        </td>
        <td class="c bold lbl" style="padding: 8px; font-size: 11.5px;">TOTAL</td>
        <td class="lbl"></td>
      </tr>
      <tr>
        <td class="bold" style="color:#334155;">Total Taxable Amount</td>
        <td class="r bold">${fmt(invoice.totalTaxableAmount)}</td>
      </tr>
      <tr>
        <td class="sec-bar">Bank Account Details:</td>
        <td class="bold" style="color:#334155;">Add CGST ${escapeHtml(cgstLabel)}</td>
        <td class="r">${fmt(invoice.totalCgstAmount)}</td>
      </tr>
      <tr>
        <td class="bold">Bank Name: ${escapeHtml(invoice.bankName || '-')}</td>
        <td class="bold" style="color:#334155;">Add SGST ${escapeHtml(sgstLabel)}</td>
        <td class="r">${fmt(invoice.totalSgstAmount)}</td>
      </tr>
      <tr>
        <td class="bold">Bank A/C No: ${escapeHtml(invoice.bankAccountNo || '-')}</td>
        <td class="bold" style="color:#334155;">Total Invoice Value</td>
        <td class="r bold">${fmt(invoice.totalInvoiceValue)}</td>
      </tr>
      <tr class="total-row">
        <td style="background:#fff !important; font-weight:700;">Bank IFSC: ${escapeHtml(invoice.bankIfsc || '-')}</td>
        <td>Rounded Off</td>
        <td class="r">${fmt(invoice.roundedOffTotal)}</td>
      </tr>
    </table>
    <div class="footer-notes">
      <div class="notes-left">
        <p>${escapeHtml(invoice.jurisdictionNote || 'E. & O.E. Subject to Gauhati Jurisdiction.')}</p>
        <p>${escapeHtml(invoice.certificationNote || 'Certified that the particulars given above are true & correct.')}</p>
      </div>
      <div class="sig-right">
        <div class="bold">For ${escapeHtml(invoice.supplierName)}</div>
        <div class="sig-space"></div>
        <div class="sig-line">Authorized Signatory</div>
      </div>
    </div>
    <div class="page-footer">
      Generated by Shiv Enterprise ERP System
    </div>
    <div class="accent-bar" style="margin-top:8px; margin-bottom:0;"><div class="accent-red"></div><div class="accent-navy"></div></div>
  `;

  document.head.appendChild(styleEl);
  document.body.appendChild(rootEl);
  document.body.setAttribute('data-printing-invoice', 'true');

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.body.removeAttribute('data-printing-invoice');
    rootEl.remove();
    styleEl.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);

  const runPrint = () => {
    window.focus();
    window.print();
    // Fallback cleanup in case afterprint does not fire in embedded browsers
    window.setTimeout(cleanup, 60000);
  };

  const img = rootEl.querySelector('img');
  if (img && !img.complete) {
    img.addEventListener('load', () => window.setTimeout(runPrint, 60), { once: true });
    img.addEventListener('error', () => window.setTimeout(runPrint, 60), { once: true });
  } else {
    window.setTimeout(runPrint, 60);
  }
}

const STATUS_BADGE_CLASS: Record<InvoiceStatus, string> = {
  Draft: 'bg-slate-100 text-slate-700 border-slate-200',
  Issued: 'bg-blue-50 text-blue-700 border-blue-200',
  Paid: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Cancelled: 'bg-rose-50 text-rose-700 border-rose-200',
};

export function InvoicesView({
  uid,
  workspace,
  workOrders,
  invoices,
  projectBills,
  bankAccounts,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: InvoicesViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [woFilter, setWoFilter] = useState<string>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [form, setForm] = useState<InvoiceFormState>(() => buildInitialForm(invoices));
  const [formCreditBankId, setFormCreditBankId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [calcInvoice, setCalcInvoice] = useState<Invoice | null>(null);
  const [payTarget, setPayTarget] = useState<Invoice | null>(null);
  const [selectedPayBankId, setSelectedPayBankId] = useState<string>('');
  const [markingPaid, setMarkingPaid] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [gstReleaseTarget, setGstReleaseTarget] = useState<Invoice | null>(null);
  const [gstReleaseDate, setGstReleaseDate] = useState<string>(() => todayIsoDate());
  const [gstReleaseBankId, setGstReleaseBankId] = useState<string>('');
  const [releasingGst, setReleasingGst] = useState(false);
  const [gstReleaseError, setGstReleaseError] = useState<string | null>(null);
  const [quickBankOpen, setQuickBankOpen] = useState(false);
  const [quickBankSaving, setQuickBankSaving] = useState(false);
  const [quickBankForm, setQuickBankForm] = useState<{
    bankName: string;
    accountHolderName: string;
    accountNumber: string;
    ifscCode: string;
    branchName: string;
    accountType: BankAccountType;
  }>({
    bankName: '',
    accountHolderName: 'M/S Shiv Enterprise',
    accountNumber: '',
    ifscCode: '',
    branchName: '',
    accountType: 'Current',
  });
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const orderedBankAccounts = useMemo(
    () =>
      [...bankAccounts].sort((a, b) => {
        if (a.status !== b.status) return a.status === 'Active' ? -1 : 1;
        return a.bankName.localeCompare(b.bankName);
      }),
    [bankAccounts],
  );

  const defaultBankId = useMemo(
    () => orderedBankAccounts.find((b) => b.status === 'Active')?.id || orderedBankAccounts[0]?.id || '',
    [orderedBankAccounts],
  );

  const sortedInvoices = useMemo(
    () =>
      [...invoices].sort((a, b) => {
        const dCmp = b.invoiceDate.localeCompare(a.invoiceDate);
        if (dCmp !== 0) return dCmp;
        return b.invoiceNo.localeCompare(a.invoiceNo);
      }),
    [invoices],
  );

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedInvoices.filter((inv) => {
      if (statusFilter !== 'ALL' && inv.status !== statusFilter) return false;
      if (woFilter === 'UNLINKED' && inv.workOrderId) return false;
      if (woFilter !== 'ALL' && woFilter !== 'UNLINKED' && inv.workOrderId !== woFilter) return false;
      if (!q) return true;
      return (
        inv.invoiceNo.toLowerCase().includes(q) ||
        inv.billedToName.toLowerCase().includes(q) ||
        inv.buyersOrderNo.toLowerCase().includes(q) ||
        inv.poNo.toLowerCase().includes(q) ||
        inv.mbNo.toLowerCase().includes(q) ||
        inv.workOrderNo.toLowerCase().includes(q) ||
        inv.items.some((i) => i.description.toLowerCase().includes(q))
      );
    });
  }, [sortedInvoices, search, statusFilter, woFilter]);

  const metrics = useMemo(() => {
    const active = invoices.filter((i) => i.status !== 'Cancelled');
    const paid = invoices.filter((i) => i.status === 'Paid');
    const pending = invoices.filter((i) => i.status === 'Issued' || i.status === 'Draft');
    const totalBilled = active.reduce((s, i) => s + i.roundedOffTotal, 0);
    const paidValue = paid.reduce((s, i) => s + i.roundedOffTotal, 0);
    const pendingValue = pending.reduce((s, i) => s + i.roundedOffTotal, 0);
    const totalGst = active.reduce((s, i) => s + i.totalCgstAmount + i.totalSgstAmount, 0);

    let pendingNetReceivable = 0;
    let pendingGstHold = 0;
    let pendingReleasedGst = 0;
    let pendingReleasedCount = 0;
    for (const inv of pending) {
      const r = resolveInvoiceGstHold(inv);
      pendingNetReceivable += r.amountToBeReceived;
      pendingGstHold += r.gstOnHold;
      if (r.holdState === 'Released') {
        pendingReleasedGst += r.gstTotalAmount;
        pendingReleasedCount += 1;
      }
    }

    let paidNetReceived = 0;
    let heldPaidGst = 0;
    let heldPaidCount = 0;
    let releasedPaidGst = 0;
    let releasedPaidCount = 0;
    for (const inv of paid) {
      const r = resolveInvoiceGstHold(inv);
      paidNetReceived += r.amountReceived;
      if (r.holdState === 'Held') {
        heldPaidGst += r.gstOnHold;
        heldPaidCount += 1;
      } else if (r.holdState === 'Released') {
        releasedPaidGst += r.gstTotalAmount;
        releasedPaidCount += 1;
      }
    }

    pendingNetReceivable = round2(pendingNetReceivable);
    pendingGstHold = round2(pendingGstHold);
    pendingReleasedGst = round2(pendingReleasedGst);
    paidNetReceived = round2(paidNetReceived);
    heldPaidGst = round2(heldPaidGst);
    releasedPaidGst = round2(releasedPaidGst);
    const totalGstOnHold = round2(pendingGstHold + heldPaidGst);
    const releasedGstTotal = round2(pendingReleasedGst + releasedPaidGst);
    const releasedGstCount = pendingReleasedCount + releasedPaidCount;

    return {
      totalCount: invoices.length,
      paidCount: paid.length,
      pendingCount: pending.length,
      totalBilled,
      paidValue,
      pendingValue,
      totalGst,
      pendingNetReceivable,
      paidNetReceived,
      pendingGstHold,
      heldPaidGst,
      heldPaidCount,
      totalGstOnHold,
      releasedGstTotal,
      releasedGstCount,
      releasedPaidGst,
      releasedPaidCount,
      pendingReleasedGst,
      pendingReleasedCount,
    };
  }, [invoices]);

  const tableGstHeader = useMemo(() => {
    let hasHold = false;
    let hasRelease = false;
    for (const inv of filteredInvoices) {
      if (inv.status === 'Cancelled') continue;
      const r = resolveInvoiceGstHold(inv);
      if (r.holdState === 'Held' || r.holdState === 'Pending') hasHold = true;
      else if (r.holdState === 'Released') hasRelease = true;
    }
    if (hasHold && hasRelease) return 'GST on Hold / GST Release';
    if (hasRelease && !hasHold) return 'GST Release';
    return 'GST on Hold';
  }, [filteredInvoices]);

  // Live computed line items & totals in the form
  const computedItems = useMemo(
    () => form.items.map((it) => computeInvoiceLineItem(it)),
    [form.items],
  );
  const computedTotals = useMemo(() => computeInvoiceTotals(computedItems), [computedItems]);
  const autoAmountInWords = useMemo(
    () => numberToIndianRupeesWords(computedTotals.roundedOffTotal),
    [computedTotals.roundedOffTotal],
  );
  const effectiveAmountInWords = form.customWords ? form.amountInWords : autoAmountInWords;

  const openCreateModal = () => {
    setEditingInvoice(null);
    setForm(buildInitialForm(invoices));
    setFormCreditBankId(defaultBankId || '__SKIP__');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (inv: Invoice) => {
    setEditingInvoice(inv);
    setForm(formFromInvoice(inv, false, invoices));
    setFormCreditBankId(defaultBankId || '__SKIP__');
    setFormError(null);
    setModalOpen(true);
  };

  const openDuplicateModal = (inv: Invoice) => {
    setEditingInvoice(null);
    setForm(formFromInvoice(inv, true, invoices));
    setFormCreditBankId(defaultBankId || '__SKIP__');
    setFormError(null);
    setModalOpen(true);
  };

  const handleSelectWorkOrder = (woId: string) => {
    const selected = workOrders.find((w) => w.id === woId);
    const taxableExcludingGst =
      selected && Number.isFinite(selected.contractValue) && selected.contractValue > 0
        ? round2(selected.contractValue / 1.18).toFixed(2)
        : '';
    setForm((prev) => ({
      ...prev,
      workOrderId: woId,
      poNo: selected ? selected.poNumber : '',
      poDate: selected ? selected.poDate : '',
      buyersOrderNo: selected ? selected.workOrderNo : '',
      buyersOrderDate: selected ? selected.workOrderDate : '',
      items: prev.items.map((it, idx) =>
        idx === 0
          ? {
              ...it,
              description: selected ? selected.title : '',
              taxableAmount: taxableExcludingGst,
              cgstRate: String(DEFAULT_INVOICE_PROFILE.defaultCgstRate),
              sgstRate: String(DEFAULT_INVOICE_PROFILE.defaultSgstRate),
            }
          : it,
      ),
    }));
  };

  const handleSelectCircle = (circle: CircleKey) => {
    const preset = circle ? CIRCLE_PRESETS[circle] : null;
    setForm((prev) => ({
      ...prev,
      circleName: circle,
      billedToName: preset ? preset.billedToName : '',
      billedToAddress: preset ? preset.billedToAddress : '',
      billedToGstin: preset ? preset.billedToGstin : '',
      billedToPan: preset ? preset.billedToPan : '',
    }));
  };

  const handleUpdateItem = (index: number, patch: Partial<LineItemDraft>) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  };

  const handleAddItem = () => {
    if (form.items.length >= BLUEPRINT_LIMITS.Invoice.maxItems) return;
    setForm((prev) => ({ ...prev, items: [...prev.items, emptyItem()] }));
  };

  const handleRemoveItem = (index: number) => {
    if (form.items.length <= 1) return;
    setForm((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const wo = workOrders.find((w) => w.id === form.workOrderId);
    if (!form.circleName) {
      setFormError('Please select a Circle Name (GEC-I or GEC-II).');
      return;
    }
    if (form.gstHoldOption !== 'Held' && form.gstHoldOption !== 'Released') {
      setFormError('Please select GST Hold or GST Release.');
      return;
    }
    const circlePreset = CIRCLE_PRESETS[form.circleName];
    const shouldCreditBank =
      form.status === 'Paid' && (!editingInvoice || editingInvoice.status !== 'Paid');
    const effectiveBankId = formCreditBankId || defaultBankId;
    const targetBank =
      shouldCreditBank && effectiveBankId && effectiveBankId !== '__SKIP__'
        ? bankAccounts.find((b) => b.id === effectiveBankId)
        : undefined;

    setSaving(true);
    try {
      const payload = {
        workOrderId: wo ? wo.id : '',
        workOrderNo: wo ? wo.workOrderNo : '',
        invoiceNo: form.invoiceNo,
        invoiceDate: form.invoiceDate,
        supplierName: DEFAULT_INVOICE_PROFILE.supplierName,
        supplierAddress: DEFAULT_INVOICE_PROFILE.supplierAddress,
        supplierGstin: DEFAULT_INVOICE_PROFILE.supplierGstin,
        supplierPan: DEFAULT_INVOICE_PROFILE.supplierPan,
        supplierState: DEFAULT_INVOICE_PROFILE.supplierState,
        supplierStateCode: DEFAULT_INVOICE_PROFILE.supplierStateCode,
        supplierContact: DEFAULT_INVOICE_PROFILE.supplierContact,
        billedToName: circlePreset.billedToName,
        billedToAddress: circlePreset.billedToAddress,
        billedToGstin: circlePreset.billedToGstin,
        billedToPan: circlePreset.billedToPan,
        buyersOrderNo: form.buyersOrderNo,
        buyersOrderDate: form.buyersOrderDate,
        mbNo: form.mbNo,
        pageNo: form.pageNo,
        receiptVoucherNo: form.receiptVoucherNo,
        receiptVoucherDate: form.receiptVoucherDate,
        dateOfCompletion: form.dateOfCompletion,
        poNo: form.poNo,
        poDate: form.poDate,
        items: form.items,
        amountInWords: effectiveAmountInWords,
        bankName: DEFAULT_INVOICE_PROFILE.bankName,
        bankAccountNo: DEFAULT_INVOICE_PROFILE.bankAccountNo,
        bankIfsc: DEFAULT_INVOICE_PROFILE.bankIfsc,
        jurisdictionNote: DEFAULT_INVOICE_PROFILE.jurisdictionNote,
        certificationNote: DEFAULT_INVOICE_PROFILE.certificationNote,
        status: form.status,
        gstHoldStatus: form.gstHoldOption as InvoiceGstHoldStatus,
        gstReleasedDate:
          form.gstHoldOption === 'Released' ? form.invoiceDate : '',
        gstReleasedBankAccountId:
          form.gstHoldOption === 'Released' && targetBank
            ? targetBank.id
            : '',
        gstReleasedBankName:
          form.gstHoldOption === 'Released' && targetBank
            ? buildBankAccountLabel(targetBank)
            : '',
        operatorIds: form.operatorIds,
        operatorNames: form.operatorNames,
      };
      if (editingInvoice) {
        await updateInvoice(editingInvoice.id, payload);
      } else {
        await createInvoice(uid, payload);
      }
      if (shouldCreditBank && targetBank) {
        const calc = computeApdclBillCalculation({
          totalTaxableAmount: computedTotals.totalTaxableAmount,
          totalCgstAmount: computedTotals.totalCgstAmount,
          totalSgstAmount: computedTotals.totalSgstAmount,
          totalAmount: computedTotals.roundedOffTotal,
        });
        const creditAmount =
          form.gstHoldOption === 'Released' ? calc.sayAmount : calc.withoutGstAmount;
        if (creditAmount > 0) {
          await updateBankAccount(
            targetBank.id,
            toBankAccountInput(targetBank, Number(targetBank.openingBalance || 0) + creditAmount),
          );
        }
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save invoice.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (inv: Invoice, status: InvoiceStatus) => {
    setActionError(null);
    try {
      await updateInvoiceStatus(inv.id, status);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update invoice status.');
    }
  };

  const openMarkPaidModal = (inv: Invoice) => {
    setPayTarget(inv);
    setSelectedPayBankId(defaultBankId || '__SKIP__');
    setPayError(null);
    setQuickBankOpen(false);
    setQuickBankForm({
      bankName: '',
      accountHolderName: workspace?.companyName || 'M/S Shiv Enterprise',
      accountNumber: '',
      ifscCode: '',
      branchName: '',
      accountType: 'Current',
    });
  };

  const openReleaseGstModal = (inv: Invoice) => {
    setGstReleaseTarget(inv);
    setGstReleaseDate(todayIsoDate());
    setGstReleaseBankId(defaultBankId || '__SKIP__');
    setGstReleaseError(null);
    setQuickBankOpen(false);
    setQuickBankForm({
      bankName: '',
      accountHolderName: workspace?.companyName || 'M/S Shiv Enterprise',
      accountNumber: '',
      ifscCode: '',
      branchName: '',
      accountType: 'Current',
    });
  };

  const handleQuickAddBank = async () => {
    setPayError(null);
    setGstReleaseError(null);
    const bankName = quickBankForm.bankName.trim();
    const accountHolderName = quickBankForm.accountHolderName.trim();
    const accountNumber = quickBankForm.accountNumber.trim();
    const ifscCode = quickBankForm.ifscCode.trim().toUpperCase();
    if (!bankName || !accountHolderName || !accountNumber || ifscCode.length < 4) {
      const msg = 'Bank Name, Account Holder Name, Account Number, and valid IFSC Code are required.';
      if (gstReleaseTarget) setGstReleaseError(msg);
      else setPayError(msg);
      return;
    }
    setQuickBankSaving(true);
    try {
      const newId = await createBankAccount(uid, {
        bankName,
        accountHolderName,
        accountNumber,
        ifscCode,
        branchName: quickBankForm.branchName.trim(),
        accountType: quickBankForm.accountType,
        openingBalance: 0,
        upiId: '',
        status: 'Active',
        remarks: '',
      });
      if (gstReleaseTarget) {
        setGstReleaseBankId(newId);
      } else {
        setSelectedPayBankId(newId);
      }
      setQuickBankOpen(false);
      setQuickBankForm({
        bankName: '',
        accountHolderName: workspace?.companyName || 'M/S Shiv Enterprise',
        accountNumber: '',
        ifscCode: '',
        branchName: '',
        accountType: 'Current',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to add bank account.';
      if (gstReleaseTarget) setGstReleaseError(msg);
      else setPayError(msg);
    } finally {
      setQuickBankSaving(false);
    }
  };

  const handleConfirmMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    if (payTarget.status === 'Paid' || payTarget.status === 'Cancelled') {
      setPayTarget(null);
      return;
    }
    const targetBank =
      selectedPayBankId && selectedPayBankId !== '__SKIP__'
        ? bankAccounts.find((b) => b.id === selectedPayBankId)
        : undefined;
    if (selectedPayBankId && selectedPayBankId !== '__SKIP__' && !targetBank) {
      setPayError('Selected bank account could not be found. Please pick another account.');
      return;
    }

    const calc = computeApdclBillCalculation({
      totalTaxableAmount: payTarget.totalTaxableAmount,
      totalCgstAmount: payTarget.totalCgstAmount,
      totalSgstAmount: payTarget.totalSgstAmount,
      totalAmount: payTarget.roundedOffTotal,
    });
    const isPreReleased = payTarget.gstHoldStatus === 'Released';
    const transferAmount = isPreReleased ? calc.sayAmount : calc.withoutGstAmount;

    setMarkingPaid(true);
    setPayError(null);
    setActionError(null);
    try {
      await updateInvoiceStatus(
        payTarget.id,
        'Paid',
        isPreReleased
          ? {
              gstHoldStatus: calc.gstOnHoldAmount > 0 ? 'Released' : 'None',
              gstHoldAmount: calc.gstOnHoldAmount,
              releasedDate: todayIsoDate(),
              bankAccountId: targetBank ? targetBank.id : '',
              bankAccountName: targetBank ? buildBankAccountLabel(targetBank) : '',
            }
          : {
              gstHoldStatus: calc.gstOnHoldAmount > 0 ? 'Held' : 'None',
              gstHoldAmount: calc.gstOnHoldAmount,
            },
      );
      if (targetBank && transferAmount > 0) {
        await updateBankAccount(
          targetBank.id,
          toBankAccountInput(targetBank, Number(targetBank.openingBalance || 0) + transferAmount),
        );
      }
      setPayTarget(null);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Failed to mark invoice as paid.');
    } finally {
      setMarkingPaid(false);
    }
  };

  const handleConfirmReleaseGst = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gstReleaseTarget) return;
    const gstHold = resolveInvoiceGstHold(gstReleaseTarget);
    if (gstReleaseTarget.status !== 'Paid' || gstHold.holdState !== 'Held' || gstHold.gstOnHold <= 0) {
      setGstReleaseError('This invoice does not have held GST pending release.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(gstReleaseDate)) {
      setGstReleaseError('Please select a valid GST release date.');
      return;
    }
    const targetBank =
      gstReleaseBankId && gstReleaseBankId !== '__SKIP__'
        ? bankAccounts.find((b) => b.id === gstReleaseBankId)
        : undefined;
    if (gstReleaseBankId && gstReleaseBankId !== '__SKIP__' && !targetBank) {
      setGstReleaseError('Selected bank account could not be found. Please pick another account.');
      return;
    }

    setReleasingGst(true);
    setGstReleaseError(null);
    setActionError(null);
    try {
      await releaseInvoiceGst(gstReleaseTarget.id, {
        releasedDate: gstReleaseDate,
        bankAccountId: targetBank ? targetBank.id : '',
        bankAccountName: targetBank ? buildBankAccountLabel(targetBank) : '',
        gstHoldAmount: gstHold.gstOnHold,
      });
      if (targetBank) {
        await updateBankAccount(
          targetBank.id,
          toBankAccountInput(targetBank, Number(targetBank.openingBalance || 0) + gstHold.gstOnHold),
        );
      }
      setGstReleaseTarget(null);
    } catch (err) {
      setGstReleaseError(err instanceof Error ? err.message : 'Failed to release GST on hold.');
    } finally {
      setReleasingGst(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    try {
      await deleteInvoice(deleteTarget.id);
      if (previewInvoice?.id === deleteTarget.id) setPreviewInvoice(null);
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete invoice.');
    } finally {
      setDeleting(false);
    }
  };

  const inputCls =
    'w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600';
  const labelCls = 'block text-xs font-medium text-slate-700 mb-1';

  return (
    <div className="space-y-5">
      {/* KPI Summary Cards */}
      {(() => {
        const hasAnyGstOnHold =
          metrics.totalGstOnHold > 0 || metrics.heldPaidCount > 0 || metrics.pendingGstHold > 0;
        return (
          <div
            className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 ${
              hasAnyGstOnHold ? 'xl:grid-cols-6' : 'xl:grid-cols-5'
            } gap-4`}
          >
            <div className="bg-white/95 border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Total Invoices</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {metrics.totalCount}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                GST Collected:{' '}
                <span className="font-mono tabular-nums font-medium">
                  {formatCurrency(metrics.totalGst, currency)}
                </span>
              </div>
            </div>
            <div className="bg-white/95 border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Total Billed Value</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {formatCurrency(metrics.totalBilled, currency)}
              </div>
              <div className="mt-1 text-xs text-slate-500">Excluding cancelled invoices</div>
            </div>
            <div className="bg-white/95 border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Paid Invoices</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                {formatCurrency(metrics.paidValue, currency)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {metrics.paidCount} invoice(s) settled
              </div>
            </div>
            <div className="bg-white/95 border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Draft & Issued Value</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-blue-700">
                {formatCurrency(metrics.pendingValue, currency)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {metrics.pendingCount} awaiting settlement
              </div>
            </div>
            {metrics.pendingCount === 0 && metrics.paidCount > 0 ? (
              <div className="bg-white/95 border border-emerald-200 rounded-lg p-4">
                <div className="text-xs font-medium text-emerald-700">Amount Received</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                  {formatCurrency(metrics.paidNetReceived, currency)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {metrics.heldPaidCount > 0
                    ? 'Without GST credited (incl. released GST)'
                    : `After APDCL deductions (${metrics.paidCount} paid)`}
                </div>
              </div>
            ) : (
              <div className="bg-white/95 border border-indigo-200 rounded-lg p-4">
                <div className="text-xs font-medium text-indigo-700">
                  Actual Amount To Be Received
                </div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-indigo-700">
                  {formatRoundedCurrency(metrics.pendingNetReceivable, currency)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {hasAnyGstOnHold
                    ? 'Excl. GST on Hold & deductions'
                    : 'After APDCL deductions'}
                  {metrics.paidCount > 0
                    ? ` · Received: ${formatCurrency(metrics.paidNetReceived, currency)}`
                    : ''}
                </div>
              </div>
            )}
            {hasAnyGstOnHold && (
              <div className="bg-white/95 border border-amber-200 rounded-lg p-4">
                <div className="text-xs font-medium text-amber-800">GST on Hold</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-700">
                  {formatRoundedCurrency(metrics.totalGstOnHold, currency)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {metrics.heldPaidCount > 0
                    ? `Paid Hold: ${formatRoundedCurrency(metrics.heldPaidGst, currency)} (${metrics.heldPaidCount})`
                    : 'No paid GST on Hold'}
                  {metrics.pendingGstHold > 0
                    ? ` · Pending Hold: ${formatRoundedCurrency(metrics.pendingGstHold, currency)}`
                    : ''}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {actionError && (
        <div className="bg-rose-50 border border-rose-200 rounded-md px-4 py-2.5 text-xs text-rose-800">
          {actionError}
        </div>
      )}

      {/* Main Ledger Card */}
      <div className="bg-white/95 border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search invoice no, client, P.O., M.B. no..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full sm:w-auto min-w-0 px-3 py-2 text-xs border border-slate-300 rounded-md bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            >
              <option value="ALL">All Status</option>
              {BLUEPRINT_LIMITS.Invoice.statuses.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select
              value={woFilter}
              onChange={(e) => setWoFilter(e.target.value)}
              className="w-full sm:w-auto sm:max-w-[220px] min-w-0 px-3 py-2 text-xs border border-slate-300 rounded-md bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            >
              <option value="ALL">All Projects</option>
              <option value="UNLINKED">Unlinked / Standalone</option>
              {workOrders.map((wo) => (
                <option key={wo.id} value={wo.id}>
                  {wo.clientName || wo.title || wo.workOrderNo}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filteredInvoices.length === 0}
              onClick={() => exportInvoicesExcel(workspace, filteredInvoices)}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Export Excel</span>
            </button>
            <button
              type="button"
              disabled={filteredInvoices.length === 0}
              onClick={() => exportInvoicesRegisterPdf(workspace, filteredInvoices)}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5 text-slate-700" />
              <span>Register PDF</span>
            </button>
            {!readOnly && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Tax Invoice</span>
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3 whitespace-nowrap">Invoice No & Date</th>
                <th className="px-4 py-3 whitespace-nowrap">Project / P.O. / M.B.</th>
                <th className="px-4 py-3">Billed To</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Taxable / GST</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Rounded Total</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Receivable / Received</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">{tableGstHeader}</th>
                <th className="px-4 py-3 whitespace-nowrap">Status</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    {invoices.length === 0
                      ? readOnly
                        ? 'No tax invoices created yet.'
                        : 'No tax invoices created yet. Click "Create Tax Invoice" to generate your first GST project invoice.'
                      : 'No invoices match your current search or filter.'}
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((inv) => {
                  const isLocked = inv.status === 'Paid' || inv.status === 'Cancelled';
                  const gstTotal = inv.totalCgstAmount + inv.totalSgstAmount;
                  const gstHold = resolveInvoiceGstHold(inv);
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className="font-semibold text-slate-900 font-mono">{inv.invoiceNo}</div>
                        <div className="text-slate-500 mt-0.5">{formatDisplayDate(inv.invoiceDate)}</div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="text-slate-800 font-medium">
                          {inv.workOrderNo || 'Standalone'}
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          {inv.poNo ? `P.O.: ${inv.poNo}` : 'P.O.: -'}
                          {inv.mbNo ? ` · M.B.: ${inv.mbNo}` : ''}
                          {inv.pageNo ? ` · Page: ${inv.pageNo}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="font-medium text-slate-900">{inv.billedToName}</div>
                        <div className="text-slate-500 mt-0.5 font-mono">
                          {inv.billedToGstin ? `GSTIN: ${inv.billedToGstin}` : 'GSTIN: -'}
                        </div>
                        <div className="mt-1">
                          <OperatorBadges
                            names={inv.operatorNames}
                            canEdit={!readOnly}
                            onClick={() =>
                              setAssignTarget({
                                collection: 'invoices',
                                id: inv.id,
                                label: inv.invoiceNo,
                                operatorIds: inv.operatorIds,
                                operatorNames: inv.operatorNames,
                              })
                            }
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <div className="font-mono tabular-nums text-slate-800">
                          {formatCurrency(inv.totalTaxableAmount, currency)}
                        </div>
                        <div className="font-mono tabular-nums text-slate-500 mt-0.5">
                          + {formatCurrency(gstTotal, currency)} GST
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <div className="font-bold font-mono tabular-nums text-slate-900">
                          {formatCurrency(inv.roundedOffTotal, currency)}
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          {inv.items.length} item{inv.items.length === 1 ? '' : 's'}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        {inv.status === 'Cancelled' ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setCalcInvoice(inv)}
                            title="View APDCL deduction calculation"
                            className="text-right cursor-pointer hover:underline"
                          >
                            <div
                              className={`font-bold font-mono tabular-nums ${
                                inv.status === 'Paid' ? 'text-emerald-700' : 'text-indigo-700'
                              }`}
                            >
                              {inv.status === 'Paid'
                                ? formatCurrency(gstHold.amountReceived, currency)
                                : formatRoundedCurrency(gstHold.amountToBeReceived, currency)}
                            </div>
                            <div
                              className={`text-[11px] mt-0.5 font-medium ${
                                inv.status === 'Paid' ? 'text-emerald-600' : 'text-slate-500'
                              }`}
                            >
                              {inv.status === 'Paid'
                                ? gstHold.holdState === 'Held'
                                  ? 'Credited (Excl. GST)'
                                  : 'Amount Received'
                                : gstHold.holdState === 'Released'
                                  ? 'To Be Received (Incl. GST)'
                                  : 'To Be Received (Excl. GST)'}
                            </div>
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        {inv.status === 'Cancelled' ? (
                          <span className="text-slate-400">—</span>
                        ) : gstHold.holdState === 'None' ? (
                          <div>
                            <div className="font-mono tabular-nums text-slate-500">
                              {formatCurrency(0, currency)}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">No GST</div>
                          </div>
                        ) : gstHold.holdState === 'Pending' ? (
                          <div>
                            <div className="font-semibold font-mono tabular-nums text-amber-700">
                              {formatRoundedCurrency(gstHold.gstOnHold, currency)}
                            </div>
                            <div className="text-[11px] font-medium text-amber-700 mt-0.5">
                              GST on Hold
                            </div>
                          </div>
                        ) : gstHold.holdState === 'Held' ? (
                          <div className="flex flex-col items-end gap-1">
                            <div className="font-bold font-mono tabular-nums text-amber-700">
                              {formatRoundedCurrency(gstHold.gstOnHold, currency)}
                            </div>
                            <div className="text-[11px] font-medium text-amber-700">GST on Hold</div>
                            {!readOnly && (
                              <button
                                type="button"
                                onClick={() => openReleaseGstModal(inv)}
                                className="px-2 py-0.5 bg-black hover:bg-red-600 text-white text-[11px] font-semibold rounded transition-colors cursor-pointer"
                              >
                                Release GST
                              </button>
                            )}
                          </div>
                        ) : inv.status !== 'Paid' ? (
                          <div>
                            <div className="font-bold font-mono tabular-nums text-emerald-700">
                              {formatCurrency(gstHold.gstTotalAmount, currency)}
                            </div>
                            <div className="text-[11px] font-medium text-emerald-700 mt-0.5">
                              GST Release
                            </div>
                          </div>
                        ) : (
                          <div>
                            <div className="font-bold font-mono tabular-nums text-emerald-700">
                              {formatCurrency(gstHold.gstTotalAmount, currency)}
                            </div>
                            <div className="text-[11px] font-medium text-emerald-700 mt-0.5">
                              GST Release{inv.gstReleasedDate ? ` · ${formatDisplayDate(inv.gstReleasedDate)}` : ''}
                            </div>
                            {inv.gstReleasedBankName && (
                              <div className="text-[10px] text-slate-500 truncate max-w-[140px]">
                                {inv.gstReleasedBankName}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs font-medium ${STATUS_BADGE_CLASS[inv.status]}`}
                        >
                          {isLocked && <Lock className="w-3 h-3" />}
                          {inv.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setCalcInvoice(inv)}
                            title="APDCL Bill Calculation"
                            className="p-1.5 text-indigo-700 hover:bg-indigo-50 rounded cursor-pointer"
                          >
                            <Calculator className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewInvoice(inv)}
                            title="Preview & Print Tax Invoice"
                            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void exportTaxInvoicePdf(inv);
                            }}
                            title="Download Tax Invoice PDF"
                            className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                          </button>
                          {!readOnly && (
                            <>
                              <button
                                type="button"
                                onClick={() => openDuplicateModal(inv)}
                                title="Duplicate Invoice"
                                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              {inv.status === 'Draft' && (
                                <button
                                  type="button"
                                  onClick={() => void handleStatusChange(inv, 'Issued')}
                                  title="Mark Issued"
                                  className="p-1.5 text-blue-600 hover:bg-blue-50 rounded cursor-pointer"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {!isLocked && (
                                <button
                                  type="button"
                                  onClick={() => openMarkPaidModal(inv)}
                                  title="Mark Paid & Transfer to Bank Account"
                                  className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {!isLocked && (
                                <button
                                  type="button"
                                  onClick={() => openEditModal(inv)}
                                  title="Edit Invoice"
                                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(inv)}
                                title="Delete Invoice"
                                className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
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

      {/* Create Bill & Supply/Erection Bills Section directly below Tax Invoices */}
      <ProjectBillsSection
        uid={uid}
        workspace={workspace}
        workOrders={workOrders}
        invoices={invoices}
        projectBills={projectBills}
        readOnly={readOnly}
      />

      {/* Create / Edit Tax Invoice Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-5xl"
        title={editingInvoice ? `Edit Tax Invoice ${editingInvoice.invoiceNo}` : 'Create Tax Invoice'}
        subtitle="All GST invoice fields, automatic CGST/SGST calculation, and Indian rupees-in-words generation."
      >
        <form onSubmit={handleSave} className="max-h-[76vh] overflow-y-auto pr-1 space-y-6">
          {formError && (
            <div className="bg-rose-50 border border-rose-200 rounded-md px-3 py-2 text-xs text-rose-800">
              {formError}
            </div>
          )}

          {/* Section 1: Invoice & Order Details */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1.5">
              1. Invoice & Order Details
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className={labelCls}>Client Name *</label>
                <select
                  required
                  value={form.workOrderId}
                  onChange={(e) => handleSelectWorkOrder(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Select Client Name...</option>
                  {workOrders.map((wo) => (
                    <option key={wo.id} value={wo.id}>
                      {wo.clientName || wo.workOrderNo}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Invoice No *</label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.Invoice.invoiceNo.maxLength}
                  value={form.invoiceNo}
                  onChange={(e) => setForm((p) => ({ ...p, invoiceNo: e.target.value }))}
                  placeholder="SE/26-27/01"
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className={labelCls}>Invoice Date *</label>
                <input
                  type="date"
                  required
                  value={form.invoiceDate}
                  onChange={(e) => setForm((p) => ({ ...p, invoiceDate: e.target.value }))}
                  className={inputCls}
                />
              </div>

              <div className="md:col-span-2">
                <label className={`${labelCls} flex items-center justify-between`}>
                  <span>Buyer&apos;s Order No *</span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-normal text-slate-500">
                    <Lock className="w-2.5 h-2.5" />
                    Auto-filled
                  </span>
                </label>
                <input
                  type="text"
                  readOnly
                  tabIndex={-1}
                  maxLength={BLUEPRINT_LIMITS.Invoice.buyersOrderNo.maxLength}
                  value={form.buyersOrderNo}
                  placeholder="Auto-filled from Client Name"
                  className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                />
              </div>
              <div>
                <label className={`${labelCls} flex items-center justify-between`}>
                  <span>Buyer&apos;s Order Date *</span>
                  <Lock className="w-2.5 h-2.5 text-slate-400" />
                </label>
                <input
                  type="date"
                  readOnly
                  tabIndex={-1}
                  value={form.buyersOrderDate}
                  className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed pointer-events-none focus:ring-0 focus:border-slate-300`}
                />
              </div>
              <div>
                <label className={labelCls}>Status *</label>
                <select
                  required
                  value={form.status}
                  onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as InvoiceStatus }))}
                  className={inputCls}
                >
                  {BLUEPRINT_LIMITS.Invoice.statuses.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                {(form.status === 'Paid' || form.status === 'Cancelled') && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    Paid/Cancelled invoices lock further edits.
                  </p>
                )}
              </div>

              {form.status === 'Paid' && (!editingInvoice || editingInvoice.status !== 'Paid') && (() => {
                const formCalc = computeApdclBillCalculation({
                  totalTaxableAmount: computedTotals.totalTaxableAmount,
                  totalCgstAmount: computedTotals.totalCgstAmount,
                  totalSgstAmount: computedTotals.totalSgstAmount,
                  totalAmount: computedTotals.roundedOffTotal,
                });
                const isFormReleased = form.gstHoldOption === 'Released';
                const creditPreview = isFormReleased
                  ? formCalc.sayAmount
                  : formCalc.withoutGstAmount;
                return (
                <div className="md:col-span-4 bg-emerald-50/70 border border-emerald-200 rounded-md p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-900">
                      {isFormReleased
                        ? `Credit Net Amount Received (Incl. Released GST) (${formatCurrency(creditPreview, currency)}) to Bank Account`
                        : `Credit Without-GST Amount Received (${formatCurrency(creditPreview, currency)}) to Bank Account`}
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        isFormReleased ? 'text-emerald-700' : 'text-amber-800'
                      }`}
                    >
                      {isFormReleased
                        ? `GST Release: ${formatCurrency(formCalc.gstOnHoldAmount, currency)} (included)`
                        : `GST on Hold: ${formatRoundedCurrency(formCalc.gstOnHoldAmount, currency)} (credited separately when GST is released)`}
                    </span>
                  </div>
                  {orderedBankAccounts.length === 0 ? (
                    <div className="text-xs text-slate-600">
                      No bank accounts added yet. Add accounts in the Bank Accounts page to transfer payments automatically.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {orderedBankAccounts.map((bank) => {
                        const activeBankSelection = formCreditBankId || defaultBankId || '__SKIP__';
                        return (
                          <label
                            key={bank.id}
                            className={`flex items-start gap-2.5 p-2.5 rounded-md border text-xs cursor-pointer transition-colors ${
                              activeBankSelection === bank.id
                                ? 'bg-white border-emerald-600 ring-1 ring-emerald-600'
                                : 'bg-white/80 border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <input
                              type="radio"
                              name="formCreditBankId"
                              value={bank.id}
                              checked={activeBankSelection === bank.id}
                              onChange={(e) => setFormCreditBankId(e.target.value)}
                              className="mt-0.5 accent-emerald-700"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-slate-900 truncate">
                                {bank.bankName}
                                {bank.status === 'Inactive' ? ' (Inactive)' : ''}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 truncate">
                                A/C: {bank.accountNumber} · {bank.ifscCode}
                              </div>
                              <div className="text-[11px] text-slate-600 mt-0.5">
                                Balance: <span className="font-mono font-medium">{formatCurrency(bank.openingBalance, currency)}</span>
                              </div>
                            </div>
                          </label>
                        );
                      })}
                      <label
                        className={`flex items-center gap-2.5 p-2.5 rounded-md border text-xs cursor-pointer transition-colors ${
                          (formCreditBankId || defaultBankId || '__SKIP__') === '__SKIP__'
                            ? 'bg-white border-slate-700 ring-1 ring-slate-700'
                            : 'bg-white/80 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <input
                          type="radio"
                          name="formCreditBankId"
                          value="__SKIP__"
                          checked={(formCreditBankId || defaultBankId || '__SKIP__') === '__SKIP__'}
                          onChange={(e) => setFormCreditBankId(e.target.value)}
                          className="accent-slate-800"
                        />
                        <span className="text-slate-700 font-medium">Do not transfer to any bank account</span>
                      </label>
                    </div>
                  )}
                </div>
                );
              })()}

              <div>
                <label className={labelCls}>M.B No *</label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.Invoice.mbNo.maxLength}
                  value={form.mbNo}
                  onChange={(e) => setForm((p) => ({ ...p, mbNo: e.target.value }))}
                  placeholder="CESD - 455"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Page No *</label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.Invoice.pageNo.maxLength}
                  value={form.pageNo}
                  onChange={(e) => setForm((p) => ({ ...p, pageNo: e.target.value }))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Receipt Voucher No *</label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.Invoice.receiptVoucherNo.maxLength}
                  value={form.receiptVoucherNo}
                  onChange={(e) => setForm((p) => ({ ...p, receiptVoucherNo: e.target.value }))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Receipt Voucher Date *</label>
                <input
                  type="date"
                  required
                  value={form.receiptVoucherDate}
                  onChange={(e) => setForm((p) => ({ ...p, receiptVoucherDate: e.target.value }))}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>Date of Completion *</label>
                <input
                  type="date"
                  required
                  value={form.dateOfCompletion}
                  onChange={(e) => setForm((p) => ({ ...p, dateOfCompletion: e.target.value }))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={`${labelCls} flex items-center justify-between`}>
                  <span>P.O No *</span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-normal text-slate-500">
                    <Lock className="w-2.5 h-2.5" />
                    Auto-filled
                  </span>
                </label>
                <input
                  type="text"
                  readOnly
                  tabIndex={-1}
                  maxLength={BLUEPRINT_LIMITS.Invoice.poNo.maxLength}
                  value={form.poNo}
                  placeholder="Auto-filled"
                  className={`${inputCls} font-mono bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                />
              </div>
              <div>
                <label className={`${labelCls} flex items-center justify-between`}>
                  <span>P.O Date *</span>
                  <Lock className="w-2.5 h-2.5 text-slate-400" />
                </label>
                <input
                  type="date"
                  readOnly
                  tabIndex={-1}
                  value={form.poDate}
                  className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed pointer-events-none focus:ring-0 focus:border-slate-300`}
                />
              </div>
              <div>
                <label className={labelCls}>Circle Name *</label>
                <select
                  required
                  value={form.circleName}
                  onChange={(e) => handleSelectCircle(e.target.value as CircleKey)}
                  className={inputCls}
                >
                  <option value="">Select Circle...</option>
                  <option value="GEC-I">GEC-I</option>
                  <option value="GEC-II">GEC-II</option>
                </select>
              </div>
              <div className="md:col-span-4">
                <label className={labelCls}>GST Hold / Release *</label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    aria-pressed={form.gstHoldOption === 'Held'}
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        gstHoldOption: 'Held',
                      }))
                    }
                    className={`px-3 py-2 rounded-md border text-xs font-semibold text-left transition-colors cursor-pointer flex items-center justify-between ${
                      form.gstHoldOption === 'Held'
                        ? 'bg-amber-50 border-amber-600 text-amber-900 ring-1 ring-amber-600'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>GST Hold</span>
                    <span
                      className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                        form.gstHoldOption === 'Held'
                          ? 'border-amber-700 bg-amber-600'
                          : 'border-slate-400 bg-white'
                      }`}
                    >
                      {form.gstHoldOption === 'Held' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={form.gstHoldOption === 'Released'}
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        gstHoldOption: 'Released',
                      }))
                    }
                    className={`px-3 py-2 rounded-md border text-xs font-semibold text-left transition-colors cursor-pointer flex items-center justify-between ${
                      form.gstHoldOption === 'Released'
                        ? 'bg-emerald-50 border-emerald-600 text-emerald-900 ring-1 ring-emerald-600'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>GST Release</span>
                    <span
                      className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                        form.gstHoldOption === 'Released'
                          ? 'border-emerald-700 bg-emerald-600'
                          : 'border-slate-400 bg-white'
                      }`}
                    >
                      {form.gstHoldOption === 'Released' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      )}
                    </span>
                  </button>
                </div>
                {!form.gstHoldOption && (
                  <p className="text-[11px] text-rose-600 mt-1">
                    Required: Click GST Hold or GST Release before saving.
                  </p>
                )}
              </div>

              {(form.gstHoldOption === 'Held' || form.gstHoldOption === 'Released') && (() => {
                const holdPreviewCalc = computeApdclBillCalculation({
                  totalTaxableAmount: computedTotals.totalTaxableAmount,
                  totalCgstAmount: computedTotals.totalCgstAmount,
                  totalSgstAmount: computedTotals.totalSgstAmount,
                  totalAmount: computedTotals.roundedOffTotal,
                });
                const isReleasedPreview = form.gstHoldOption === 'Released';
                return (
                  <div
                    className={`md:col-span-4 rounded-md p-3 border ${
                      isReleasedPreview
                        ? 'bg-emerald-50/80 border-emerald-300'
                        : 'bg-amber-50/80 border-amber-300'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <span
                        className={`text-xs font-bold uppercase tracking-wide ${
                          isReleasedPreview ? 'text-emerald-900' : 'text-amber-900'
                        }`}
                      >
                        {isReleasedPreview ? 'GST Release' : 'GST on Hold'}
                      </span>
                      <span
                        className={`text-[11px] ${
                          isReleasedPreview ? 'text-emerald-800' : 'text-amber-800'
                        }`}
                      >
                        {isReleasedPreview
                          ? 'GST is included in net receivable / payment credit'
                          : 'GST stays on hold until released separately'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div
                        className={`bg-white/90 rounded px-3 py-2 border ${
                          isReleasedPreview ? 'border-emerald-200' : 'border-amber-200'
                        }`}
                      >
                        <div
                          className={`text-[11px] font-medium ${
                            isReleasedPreview ? 'text-emerald-800' : 'text-amber-800'
                          }`}
                        >
                          {isReleasedPreview
                            ? 'GST Release (CGST + SGST)'
                            : 'GST on Hold (CGST + SGST)'}
                        </div>
                        <div
                          className={`font-mono font-bold mt-0.5 ${
                            isReleasedPreview ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {isReleasedPreview
                            ? formatCurrency(holdPreviewCalc.gstOnHoldAmount, currency)
                            : formatRoundedCurrency(holdPreviewCalc.gstOnHoldAmount, currency)}
                        </div>
                      </div>
                      <div
                        className={`bg-white/90 rounded px-3 py-2 border ${
                          isReleasedPreview ? 'border-emerald-200' : 'border-amber-200'
                        }`}
                      >
                        <div className="text-[11px] text-slate-600 font-medium">
                          {isReleasedPreview
                            ? form.status === 'Paid'
                              ? 'Amount Credited to Bank (Incl. GST Release)'
                              : 'Actual Amount To Be Received (Incl. GST Release)'
                            : form.status === 'Paid'
                              ? 'Without GST Credited to Bank'
                              : 'Actual Amount To Be Received (Excl. GST)'}
                        </div>
                        <div
                          className={`font-mono font-bold mt-0.5 ${
                            isReleasedPreview ? 'text-emerald-700' : 'text-indigo-700'
                          }`}
                        >
                          {form.status === 'Paid'
                            ? formatCurrency(
                                isReleasedPreview
                                  ? holdPreviewCalc.sayAmount
                                  : holdPreviewCalc.withoutGstAmount,
                                currency,
                              )
                            : formatRoundedCurrency(
                                isReleasedPreview
                                  ? holdPreviewCalc.sayAmount
                                  : holdPreviewCalc.withoutGstAmount,
                                currency,
                              )}
                        </div>
                      </div>
                      <div
                        className={`bg-white/90 rounded px-3 py-2 border ${
                          isReleasedPreview ? 'border-emerald-200' : 'border-amber-200'
                        }`}
                      >
                        <div className="text-[11px] text-slate-600 font-medium">
                          Net After APDCL Deductions (SAY)
                        </div>
                        <div className="font-mono font-semibold text-slate-900 mt-0.5">
                          {formatCurrency(holdPreviewCalc.sayAmount, currency)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Section 2: Supplier & Billed To */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-md p-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  2. Supplier Details
                </h4>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                  <Lock className="w-3 h-3" />
                  <span>Fixed & Locked</span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className={labelCls}>Supplier Name *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.supplierName.maxLength}
                    value={DEFAULT_INVOICE_PROFILE.supplierName}
                    className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div className="col-span-2">
                  <label className={labelCls}>Address *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.supplierAddress.maxLength}
                    value={DEFAULT_INVOICE_PROFILE.supplierAddress}
                    className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div>
                  <label className={labelCls}>GSTIN *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.supplierGstin.maxLength}
                    value={DEFAULT_INVOICE_PROFILE.supplierGstin}
                    className={`${inputCls} font-mono bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div>
                  <label className={labelCls}>PAN *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.supplierPan.maxLength}
                    value={DEFAULT_INVOICE_PROFILE.supplierPan}
                    className={`${inputCls} font-mono bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div>
                  <label className={labelCls}>State *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.supplierState.maxLength}
                    value={DEFAULT_INVOICE_PROFILE.supplierState}
                    className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div>
                  <label className={labelCls}>State Code *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.supplierStateCode.maxLength}
                    value={DEFAULT_INVOICE_PROFILE.supplierStateCode}
                    className={`${inputCls} font-mono bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div className="col-span-2">
                  <label className={labelCls}>Contact No *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.supplierContact.maxLength}
                    value={DEFAULT_INVOICE_PROFILE.supplierContact}
                    className={`${inputCls} font-mono bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-md p-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  3. Billed To (Buyer) Details
                </h4>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                  <Lock className="w-3 h-3" />
                  <span>Auto-filled & Locked</span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className={labelCls}>Billed To Name *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.billedToName.maxLength}
                    value={form.billedToName}
                    className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div className="col-span-2">
                  <label className={labelCls}>Address *</label>
                  <textarea
                    rows={3}
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.billedToAddress.maxLength}
                    value={form.billedToAddress}
                    className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div>
                  <label className={labelCls}>GSTIN No *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.billedToGstin.maxLength}
                    value={form.billedToGstin}
                    className={`${inputCls} font-mono bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div>
                  <label className={labelCls}>PAN No *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.billedToPan.maxLength}
                    value={form.billedToPan}
                    className={`${inputCls} font-mono bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Section 4: Service Line Items */}
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
              <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                4. Description of Services & GST Calculation ({form.items.length}/{BLUEPRINT_LIMITS.Invoice.maxItems})
              </h4>
              <button
                type="button"
                onClick={handleAddItem}
                disabled={form.items.length >= BLUEPRINT_LIMITS.Invoice.maxItems}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-black hover:bg-red-600 disabled:opacity-40 text-white text-xs font-medium rounded transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>Add Row</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {form.items.map((item, idx) => {
                const calc = computedItems[idx];
                return (
                  <div
                    key={idx}
                    className="border border-slate-200 rounded-md p-3 bg-white space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1">
                        <label className={`${labelCls} flex items-center justify-between`}>
                          <span>Sl. No {idx + 1} — Description of Services *</span>
                          {idx === 0 && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500">
                              <Lock className="w-2.5 h-2.5 text-slate-400" />
                              Auto-filled
                            </span>
                          )}
                        </label>
                        <textarea
                          rows={2}
                          required
                          readOnly={idx === 0}
                          tabIndex={idx === 0 ? -1 : undefined}
                          maxLength={BLUEPRINT_LIMITS.Invoice.itemDescription.maxLength}
                          value={item.description}
                          onChange={
                            idx === 0
                              ? undefined
                              : (e) => handleUpdateItem(idx, { description: e.target.value })
                          }
                          placeholder={
                            idx === 0 ? 'Auto-filled from selected project / work order' : undefined
                          }
                          className={
                            idx === 0
                              ? `${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`
                              : inputCls
                          }
                        />
                      </div>
                      {form.items.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(idx)}
                          title="Remove row"
                          className="mt-6 p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
                      <div>
                        <label className={labelCls}>SAC *</label>
                        <input
                          type="text"
                          required
                          maxLength={BLUEPRINT_LIMITS.Invoice.itemSac.maxLength}
                          value={item.sac}
                          onChange={(e) => handleUpdateItem(idx, { sac: e.target.value })}
                          placeholder="995464"
                          className={`${inputCls} font-mono`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Taxable Amt (Rs) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={item.taxableAmount}
                          onChange={(e) => handleUpdateItem(idx, { taxableAmount: e.target.value })}
                          placeholder="0.00"
                          className={`${inputCls} font-mono text-right`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>CGST Rate (%) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="100"
                          required
                          value={item.cgstRate}
                          onChange={(e) => handleUpdateItem(idx, { cgstRate: e.target.value })}
                          className={`${inputCls} font-mono text-right`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>SGST Rate (%) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="100"
                          required
                          value={item.sgstRate}
                          onChange={(e) => handleUpdateItem(idx, { sgstRate: e.target.value })}
                          className={`${inputCls} font-mono text-right`}
                        />
                      </div>
                      <div className="text-right text-xs text-slate-600 pb-2">
                        <div>CGST: <span className="font-mono">{formatCurrency(calc.cgstAmount, currency)}</span></div>
                        <div>SGST: <span className="font-mono">{formatCurrency(calc.sgstAmount, currency)}</span></div>
                      </div>
                      <div className="text-right pb-2">
                        <div className="text-[11px] text-slate-500">Line Total</div>
                        <div className="font-bold font-mono tabular-nums text-slate-900">
                          {formatCurrency(calc.lineTotal, currency)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Live Totals & Amount in Words */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-md p-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700">
                    Total Invoice Amount (In Words) *
                  </label>
                  {form.customWords && (
                    <button
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, customWords: false, amountInWords: '' }))}
                      className="text-[11px] text-blue-700 hover:underline cursor-pointer"
                    >
                      Reset to Auto
                    </button>
                  )}
                </div>
                <textarea
                  rows={3}
                  required
                  maxLength={BLUEPRINT_LIMITS.Invoice.amountInWords.maxLength}
                  value={effectiveAmountInWords}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, customWords: true, amountInWords: e.target.value }))
                  }
                  className={inputCls}
                />
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-600">Total Taxable Amount</span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">
                    {formatCurrency(computedTotals.totalTaxableAmount, currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Add CGST</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {formatCurrency(computedTotals.totalCgstAmount, currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Add SGST</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {formatCurrency(computedTotals.totalSgstAmount, currency)}
                  </span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-200">
                  <span className="font-semibold text-slate-800">Total Invoice Value</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatCurrency(computedTotals.totalInvoiceValue, currency)}
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-slate-300 text-sm">
                  <span className="font-bold text-slate-900">Rounded Off</span>
                  <span className="font-mono tabular-nums font-bold text-blue-800">
                    {formatCurrency(computedTotals.roundedOffTotal, currency)}
                  </span>
                </div>
              </div>
            </div>

            <ApdclBillCalculationTable
              totalTaxableAmount={computedTotals.totalTaxableAmount}
              totalCgstAmount={computedTotals.totalCgstAmount}
              totalSgstAmount={computedTotals.totalSgstAmount}
              totalAmount={computedTotals.roundedOffTotal}
              cgstRateLabel={formatRateSummary(computedItems.map((i) => i.cgstRate))}
              sgstRateLabel={formatRateSummary(computedItems.map((i) => i.sgstRate))}
              status={form.status}
              gstHoldStatus={form.gstHoldOption || 'None'}
            />
          </div>

          {/* Section 5: Bank Details & Declarations */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  5. Bank Account Details
                </h4>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                  <Lock className="w-3 h-3" />
                  <span>Fixed & Locked</span>
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-3">
                  <label className={labelCls}>Bank Name *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.bankName.maxLength}
                    value={DEFAULT_INVOICE_PROFILE.bankName}
                    className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>Bank A/C No *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.bankAccountNo.maxLength}
                    value={DEFAULT_INVOICE_PROFILE.bankAccountNo}
                    className={`${inputCls} font-mono bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Bank IFSC *</label>
                  <input
                    type="text"
                    required
                    readOnly
                    tabIndex={-1}
                    maxLength={BLUEPRINT_LIMITS.Invoice.bankIfsc.maxLength}
                    value={DEFAULT_INVOICE_PROFILE.bankIfsc}
                    className={`${inputCls} font-mono bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  6. Declarations
                </h4>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                  <Lock className="w-3 h-3" />
                  <span>Fixed & Locked</span>
                </span>
              </div>
              <div>
                <label className={labelCls}>Jurisdiction Note *</label>
                <input
                  type="text"
                  required
                  readOnly
                  tabIndex={-1}
                  maxLength={BLUEPRINT_LIMITS.Invoice.jurisdictionNote.maxLength}
                  value={DEFAULT_INVOICE_PROFILE.jurisdictionNote}
                  className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                />
              </div>
              <div>
                <label className={labelCls}>Certification Note *</label>
                <input
                  type="text"
                  required
                  readOnly
                  tabIndex={-1}
                  maxLength={BLUEPRINT_LIMITS.Invoice.certificationNote.maxLength}
                  value={DEFAULT_INVOICE_PROFILE.certificationNote}
                  className={`${inputCls} bg-slate-100 text-slate-700 cursor-not-allowed focus:ring-0 focus:border-slate-300`}
                />
              </div>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-4">
            <OperatorMultiSelect
              operators={operators}
              selectedIds={form.operatorIds}
              onChange={(operatorIds, operatorNames) =>
                setForm((prev) => ({ ...prev, operatorIds, operatorNames }))
              }
              loading={operatorsLoading}
            />
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2 sticky bottom-0 bg-white pb-1">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Saving...' : editingInvoice ? 'Save Changes' : 'Create Tax Invoice'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Printable TAX INVOICE Preview Modal */}
      <Modal
        open={Boolean(previewInvoice)}
        onClose={() => setPreviewInvoice(null)}
        maxWidth="max-w-4xl"
        title={previewInvoice ? `TAX INVOICE — ${previewInvoice.invoiceNo}` : 'TAX INVOICE'}
        subtitle={
          previewInvoice
            ? `Dated ${formatDisplayDate(previewInvoice.invoiceDate)} · Status: ${previewInvoice.status}`
            : undefined
        }
      >
        {previewInvoice && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => printInvoiceViaPortal(previewInvoice)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium rounded-md cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Invoice</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void exportTaxInvoicePdf(previewInvoice);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
            </div>

            <div className="relative max-h-[68vh] overflow-y-auto bg-white border border-slate-200 p-6 shadow-inner">
              {/* Centered Diagonal Watermark */}
              <div
                aria-hidden="true"
                className="pointer-events-none select-none sticky top-1/2 left-0 right-0 h-0 z-10 flex items-center justify-center overflow-visible"
              >
                <span className="text-4xl sm:text-5xl font-extrabold tracking-wider text-slate-900/[0.07] whitespace-nowrap -rotate-[35deg]">
                  M/S Shiv Enterprise
                </span>
              </div>
              {/* Top Accent Bar */}
              <div className="flex h-1 w-full mb-3">
                <div className="w-[24%] bg-red-700" />
                <div className="w-[76%] bg-slate-900" />
              </div>

              {/* Branded Letterhead */}
              <div className="flex items-center gap-4 pb-3">
                <img
                  src="/assets/aistudio/logo_png_976eda32.png"
                  alt="M/S Shiv Enterprise Logo"
                  className="w-[72px] h-[72px] object-contain shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-lg font-extrabold text-slate-900 leading-tight">
                    M/S Shiv Enterprise
                  </div>
                  <div className="text-xs text-slate-700 mt-0.5">
                    Barthakur Mill Road, Ulubari, Guwahati - 781007
                  </div>
                  <div className="text-xs font-bold text-red-700 mt-0.5">
                    Govt Reg Electrical Contractor and Supplier
                  </div>
                  <div className="text-xs font-bold text-slate-900 mt-0.5">
                    GSTIN No : 18ASKPM4238N1Z4
                  </div>
                  <div className="text-[11px] text-slate-700 mt-0.5">
                    Phone No : 9864602637 &nbsp;|&nbsp; Email : hello@shiventerprise.org
                  </div>
                </div>
              </div>
              <div className="h-0.5 bg-slate-900 w-full" />
              <div className="h-px bg-red-700 w-full mt-0.5 mb-2" />

              {/* TAX INVOICE Title Bar */}
              <div className="border border-slate-800 bg-slate-100 text-center py-1.5 font-extrabold text-sm tracking-wide text-slate-900">
                <span className="border-b-2 border-slate-900 pb-0.5">TAX INVOICE</span>
              </div>

              {/* Header Grid */}
              <table className="w-full border-collapse table-fixed text-[11px] text-slate-900 -mt-px">
                <colgroup>
                  <col className="w-[20%]" />
                  <col className="w-[20%]" />
                  <col className="w-[23%]" />
                  <col className="w-[37%]" />
                </colgroup>
                <tbody>
                  <tr>
                    <td colSpan={2} className="border border-slate-800 px-2 py-1 font-bold">
                      Name: {previewInvoice.supplierName}
                    </td>
                    <td className="border border-slate-800 bg-slate-50 text-slate-700 px-2 py-1">
                      Invoice No:
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold font-mono">
                      {previewInvoice.invoiceNo}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={2} className="border border-slate-800 px-2 py-1 font-bold">
                      Address: {previewInvoice.supplierAddress || '-'}
                    </td>
                    <td className="border border-slate-800 bg-slate-50 text-slate-700 px-2 py-1">
                      Invoice Date:
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      {formatDisplayDate(previewInvoice.invoiceDate)}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={2} className="border border-slate-800 px-2 py-1 font-bold">
                      GSTIN: {previewInvoice.supplierGstin || '-'}
                    </td>
                    <td
                      colSpan={2}
                      rowSpan={2}
                      className="border border-slate-800 px-2 py-1 font-bold align-top"
                    >
                      <div>Buyer's Order No: {previewInvoice.buyersOrderNo || '-'}</div>
                      <div className="mt-0.5">
                        Dated :-{' '}
                        {previewInvoice.buyersOrderDate
                          ? formatDisplayDate(previewInvoice.buyersOrderDate)
                          : '-'}
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={2} className="border border-slate-800 px-2 py-1 font-bold">
                      PAN: {previewInvoice.supplierPan || '-'}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      State: {previewInvoice.supplierState || '-'}
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      State Code: {previewInvoice.supplierStateCode || '-'}
                    </td>
                    <td className="border border-slate-800 bg-slate-50 text-slate-700 px-2 py-1">
                      M.B No:
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      {previewInvoice.mbNo}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={2} className="border border-slate-800 px-2 py-1 font-bold">
                      Contact No: {previewInvoice.supplierContact || '-'}
                    </td>
                    <td className="border border-slate-800 bg-slate-50 text-slate-700 px-2 py-1">
                      Page No:
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      {previewInvoice.pageNo}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={2} className="border border-slate-800 bg-slate-100 px-2 py-1 font-bold">
                      Billed to:
                    </td>
                    <td className="border border-slate-800 bg-slate-50 text-slate-700 px-2 py-1">
                      Receipt Voucher No:
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      {previewInvoice.receiptVoucherNo}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={2} className="border border-slate-800 px-2 py-1 font-bold">
                      {previewInvoice.billedToName}
                    </td>
                    <td className="border border-slate-800 bg-slate-50 text-slate-700 px-2 py-1">
                      Receipt Voucher Date:
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      {previewInvoice.receiptVoucherDate
                        ? formatDisplayDate(previewInvoice.receiptVoucherDate)
                        : ''}
                    </td>
                  </tr>
                  <tr>
                    <td
                      colSpan={2}
                      className="border border-slate-800 px-2 py-1 font-bold whitespace-pre-line align-top"
                    >
                      {previewInvoice.billedToAddress || '-'}
                    </td>
                    <td className="border border-slate-800 bg-slate-50 text-slate-700 px-2 py-1">
                      Date of Completion:
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      {previewInvoice.dateOfCompletion
                        ? formatDisplayDate(previewInvoice.dateOfCompletion)
                        : ''}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={2} className="border border-slate-800 px-2 py-1 font-bold">
                      GSTIN No : {previewInvoice.billedToGstin || '-'}
                    </td>
                    <td className="border border-slate-800 bg-slate-50 text-slate-700 px-2 py-1">
                      P.O No:
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold font-mono">
                      {previewInvoice.poNo}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={2} className="border border-slate-800 px-2 py-1 font-bold text-left">
                      PAN No: {previewInvoice.billedToPan || '-'}
                    </td>
                    <td className="border border-slate-800 bg-slate-50 text-slate-700 px-2 py-1">
                      P.O Date:
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      {previewInvoice.poDate ? formatDisplayDate(previewInvoice.poDate) : ''}
                    </td>
                  </tr>
                </tbody>
              </table>

              {/* Line Items Table */}
              <table className="w-full border-collapse table-fixed text-[11px] text-slate-900 -mt-px">
                <colgroup>
                  <col className="w-[5%]" />
                  <col className="w-[26%]" />
                  <col className="w-[8%]" />
                  <col className="w-[13%]" />
                  <col className="w-[7%]" />
                  <col className="w-[11%]" />
                  <col className="w-[7%]" />
                  <col className="w-[10%]" />
                  <col className="w-[13%]" />
                </colgroup>
                <thead>
                  <tr className="bg-slate-100 font-bold text-center text-[10px]">
                    <th className="border border-slate-800 px-1 py-2">Sl.No</th>
                    <th className="border border-slate-800 px-1 py-2">Description of Services</th>
                    <th className="border border-slate-800 px-1 py-2">SAC</th>
                    <th className="border border-slate-800 px-1 py-2">Taxable Amount (Rs)</th>
                    <th className="border border-slate-800 px-1 py-2">CGST Rate (%)</th>
                    <th className="border border-slate-800 px-1 py-2">CGST Amount</th>
                    <th className="border border-slate-800 px-1 py-2">SGST Rate (%)</th>
                    <th className="border border-slate-800 px-1 py-2">SGST Amount</th>
                    <th className="border border-slate-800 px-1 py-2">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {previewInvoice.items.map((item, idx) => (
                    <tr key={idx}>
                      <td className="border border-slate-800 px-1 py-2.5 text-center align-middle">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-800 px-2 py-2.5 text-left whitespace-pre-line align-middle leading-relaxed">
                        {item.description}
                      </td>
                      <td className="border border-slate-800 px-1 py-2.5 text-center font-mono align-middle">
                        {item.sac || '-'}
                      </td>
                      <td className="border border-slate-800 px-1.5 py-2.5 text-right font-mono tabular-nums align-middle">
                        {formatCurrency(item.taxableAmount, 'INR')}
                      </td>
                      <td className="border border-slate-800 px-1 py-2.5 text-center font-mono align-middle">
                        {item.cgstRate}%
                      </td>
                      <td className="border border-slate-800 px-1.5 py-2.5 text-right font-mono tabular-nums align-middle">
                        {formatCurrency(item.cgstAmount, 'INR')}
                      </td>
                      <td className="border border-slate-800 px-1 py-2.5 text-center font-mono align-middle">
                        {item.sgstRate}%
                      </td>
                      <td className="border border-slate-800 px-1.5 py-2.5 text-right font-mono tabular-nums align-middle">
                        {formatCurrency(item.sgstAmount, 'INR')}
                      </td>
                      <td className="border border-slate-800 px-1.5 py-2.5 text-right font-mono tabular-nums font-bold align-middle">
                        {formatCurrency(item.lineTotal, 'INR')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Totals & Bank Account Block */}
              <table className="w-full border-collapse table-fixed text-[11px] text-slate-900 -mt-px">
                <colgroup>
                  <col className="w-[40%]" />
                  <col className="w-[37%]" />
                  <col className="w-[23%]" />
                </colgroup>
                <tbody>
                  <tr>
                    <td rowSpan={2} className="border border-slate-800 px-2 py-1.5 align-top">
                      <div className="text-slate-600">Total Invoice Amount (In Words) :</div>
                      <div className="font-bold mt-1 leading-snug">
                        {previewInvoice.amountInWords ||
                          numberToIndianRupeesWords(previewInvoice.roundedOffTotal)}
                      </div>
                    </td>
                    <td className="border border-slate-800 bg-slate-50 px-2 py-2 text-center font-bold">
                      TOTAL
                    </td>
                    <td className="border border-slate-800 bg-slate-50 px-2 py-2" />
                  </tr>
                  <tr>
                    <td className="border border-slate-800 px-2 py-1 font-bold text-slate-700">
                      Total Taxable Amount
                    </td>
                    <td className="border border-slate-800 px-2 py-1 text-right font-mono tabular-nums font-bold">
                      {formatCurrency(previewInvoice.totalTaxableAmount, 'INR')}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 bg-slate-100 px-2 py-1 font-bold">
                      Bank Account Details:
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold text-slate-700">
                      Add CGST {formatRateSummary(previewInvoice.items.map((i) => i.cgstRate))}
                    </td>
                    <td className="border border-slate-800 px-2 py-1 text-right font-mono tabular-nums">
                      {formatCurrency(previewInvoice.totalCgstAmount, 'INR')}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      Bank Name: {previewInvoice.bankName || '-'}
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold text-slate-700">
                      Add SGST {formatRateSummary(previewInvoice.items.map((i) => i.sgstRate))}
                    </td>
                    <td className="border border-slate-800 px-2 py-1 text-right font-mono tabular-nums">
                      {formatCurrency(previewInvoice.totalSgstAmount, 'INR')}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      Bank A/C No: {previewInvoice.bankAccountNo || '-'}
                    </td>
                    <td className="border border-slate-800 px-2 py-1 font-bold text-slate-700">
                      Total Invoice Value
                    </td>
                    <td className="border border-slate-800 px-2 py-1 text-right font-mono tabular-nums font-bold">
                      {formatCurrency(previewInvoice.totalInvoiceValue, 'INR')}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-800 px-2 py-1 font-bold">
                      Bank IFSC: {previewInvoice.bankIfsc || '-'}
                    </td>
                    <td className="border border-slate-800 bg-slate-200 px-2 py-1.5 font-extrabold">
                      Rounded Off
                    </td>
                    <td className="border border-slate-800 bg-slate-200 px-2 py-1.5 text-right font-mono tabular-nums font-extrabold">
                      {formatCurrency(previewInvoice.roundedOffTotal, 'INR')}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="mt-5 flex items-start justify-between gap-4 text-[11px] text-slate-700">
                <div className="space-y-2 italic">
                  <p>{previewInvoice.jurisdictionNote || 'E. & O.E. Subject to Gauhati Jurisdiction.'}</p>
                  <p>
                    {previewInvoice.certificationNote ||
                      'Certified that the particulars given above are true & correct.'}
                  </p>
                </div>
                <div className="text-right shrink-0 text-slate-900">
                  <div className="font-bold">For {previewInvoice.supplierName}</div>
                  <div className="h-12" />
                  <div className="border-t border-slate-800 pt-1 px-5 text-center font-bold text-slate-700">
                    Authorized Signatory
                  </div>
                </div>
              </div>

              <div className="mt-6 pt-2 border-t border-slate-300 text-center text-[10px] text-slate-600">
                Generated by Shiv Enterprise ERP System
              </div>
              <div className="flex h-1 w-full mt-2">
                <div className="w-[24%] bg-red-700" />
                <div className="w-[76%] bg-slate-900" />
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* APDCL Bill Calculation Modal */}
      <Modal
        open={Boolean(calcInvoice)}
        onClose={() => setCalcInvoice(null)}
        maxWidth="max-w-lg"
        title={calcInvoice ? `APDCL Bill Calculation — ${calcInvoice.invoiceNo}` : 'APDCL Bill Calculation'}
        subtitle={
          calcInvoice
            ? `${calcInvoice.billedToName} · Status: ${calcInvoice.status}`
            : undefined
        }
      >
        {calcInvoice && (
          <div className="space-y-4">
            <ApdclBillCalculationTable
              totalTaxableAmount={calcInvoice.totalTaxableAmount}
              totalCgstAmount={calcInvoice.totalCgstAmount}
              totalSgstAmount={calcInvoice.totalSgstAmount}
              totalAmount={calcInvoice.roundedOffTotal}
              cgstRateLabel={formatRateSummary(calcInvoice.items.map((i) => i.cgstRate))}
              sgstRateLabel={formatRateSummary(calcInvoice.items.map((i) => i.sgstRate))}
              status={calcInvoice.status}
              gstHoldStatus={calcInvoice.gstHoldStatus}
              gstHoldAmount={calcInvoice.gstHoldAmount}
              gstReleasedDate={calcInvoice.gstReleasedDate}
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setCalcInvoice(null)}
                className="px-4 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Mark Invoice Paid & Transfer to Bank Account Modal */}
      <Modal
        open={Boolean(payTarget)}
        onClose={() => !markingPaid && !quickBankSaving && setPayTarget(null)}
        maxWidth="max-w-xl"
        title={payTarget ? `Mark Paid — ${payTarget.invoiceNo}` : 'Mark Invoice Paid'}
        subtitle={
          payTarget?.gstHoldStatus === 'Released'
            ? 'Marks this Tax Invoice as Paid and transfers the full net amount (including Released GST) into your chosen Bank Account.'
            : 'Marks this Tax Invoice as Paid, holds GST separately until released, and transfers the Without GST Amount into your chosen Bank Account.'
        }
      >
        {payTarget && (() => {
          const payCalc = computeApdclBillCalculation({
            totalTaxableAmount: payTarget.totalTaxableAmount,
            totalCgstAmount: payTarget.totalCgstAmount,
            totalSgstAmount: payTarget.totalSgstAmount,
            totalAmount: payTarget.roundedOffTotal,
          });
          const isPayPreReleased = payTarget.gstHoldStatus === 'Released';
          const payTransferAmount = isPayPreReleased ? payCalc.sayAmount : payCalc.withoutGstAmount;
          return (
            <form onSubmit={(e) => void handleConfirmMarkPaid(e)} className="space-y-4">
              {payError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-800">
                  {payError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3 text-xs">
                <div>
                  <div className="text-slate-500">Invoice Total</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {formatCurrency(payTarget.roundedOffTotal, currency)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">APDCL Deductions</div>
                  <div className="font-mono font-semibold text-rose-700 mt-0.5">
                    - {formatCurrency(payCalc.totalDeductions, currency)}
                  </div>
                </div>
                <div>
                  <div className={isPayPreReleased ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                    {isPayPreReleased ? 'GST Release' : 'GST on Hold'}
                  </div>
                  <div className={`font-mono font-semibold mt-0.5 ${isPayPreReleased ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {isPayPreReleased
                      ? formatCurrency(payCalc.gstOnHoldAmount, currency)
                      : formatRoundedCurrency(payCalc.gstOnHoldAmount, currency)}
                  </div>
                </div>
                <div>
                  <div className="text-emerald-700 font-medium">
                    {isPayPreReleased ? 'Amount To Transfer' : 'Without GST Transfer'}
                  </div>
                  <div className="font-mono text-sm font-bold text-emerald-700 mt-0.5">
                    {formatCurrency(payTransferAmount, currency)}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800">
                    Select Bank Account to Credit *
                  </label>
                  <button
                    type="button"
                    onClick={() => setQuickBankOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 hover:text-red-600 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{quickBankOpen ? 'Hide Bank Form' : 'Add Another Bank Account'}</span>
                  </button>
                </div>

                {quickBankOpen && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-3">
                    <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-slate-600" />
                      <span>Quick Add Bank Account</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        placeholder="Bank Name *"
                        maxLength={BLUEPRINT_LIMITS.BankAccount.bankName.maxLength}
                        value={quickBankForm.bankName}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, bankName: e.target.value }))}
                        className={inputCls}
                      />
                      <input
                        type="text"
                        placeholder="Account Holder Name *"
                        maxLength={BLUEPRINT_LIMITS.BankAccount.accountHolderName.maxLength}
                        value={quickBankForm.accountHolderName}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, accountHolderName: e.target.value }))}
                        className={inputCls}
                      />
                      <input
                        type="text"
                        placeholder="Account Number *"
                        maxLength={BLUEPRINT_LIMITS.BankAccount.accountNumber.maxLength}
                        value={quickBankForm.accountNumber}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, accountNumber: e.target.value }))}
                        className={`${inputCls} font-mono`}
                      />
                      <input
                        type="text"
                        placeholder="IFSC Code *"
                        maxLength={BLUEPRINT_LIMITS.BankAccount.ifscCode.maxLength}
                        value={quickBankForm.ifscCode}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, ifscCode: e.target.value.toUpperCase() }))}
                        className={`${inputCls} font-mono uppercase`}
                      />
                      <input
                        type="text"
                        placeholder="Branch Name (Optional)"
                        maxLength={BLUEPRINT_LIMITS.BankAccount.branchName.maxLength}
                        value={quickBankForm.branchName}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, branchName: e.target.value }))}
                        className={inputCls}
                      />
                      <select
                        value={quickBankForm.accountType}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, accountType: e.target.value as BankAccountType }))}
                        className={inputCls}
                      >
                        {BLUEPRINT_LIMITS.BankAccount.accountTypes.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={quickBankSaving}
                        onClick={() => void handleQuickAddBank()}
                        className="px-3 py-1.5 bg-black hover:bg-red-600 disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
                      >
                        {quickBankSaving ? 'Saving Bank...' : 'Save & Select Bank Account'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
                  {orderedBankAccounts.map((bank) => {
                    const isSelected = selectedPayBankId === bank.id;
                    const newBalance = round2(Number(bank.openingBalance || 0) + payTransferAmount);
                    return (
                      <label
                        key={bank.id}
                        className={`flex items-start gap-3 p-3 rounded-md border text-xs cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-emerald-50/70 border-emerald-600 ring-1 ring-emerald-600'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <input
                          type="radio"
                          name="selectedPayBankId"
                          value={bank.id}
                          checked={isSelected}
                          onChange={(e) => setSelectedPayBankId(e.target.value)}
                          className="mt-0.5 accent-emerald-700"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              {bank.bankName}
                              {bank.branchName ? ` — ${bank.branchName}` : ''}
                              {bank.status === 'Inactive' ? ' (Inactive)' : ''}
                            </span>
                            <span className="text-[11px] text-slate-500">{bank.accountType}</span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-600 mt-0.5">
                            A/C: {bank.accountNumber} · IFSC: {bank.ifscCode}
                          </div>
                          <div className="text-[11px] text-slate-600 mt-1 flex flex-wrap items-center gap-2">
                            <span>
                              Current: <strong className="font-mono">{formatCurrency(bank.openingBalance, currency)}</strong>
                            </span>
                            <span className="text-emerald-700">
                              → New Balance: <strong className="font-mono">{formatCurrency(newBalance, currency)}</strong>
                            </span>
                          </div>
                        </div>
                      </label>
                    );
                  })}

                  <label
                    className={`flex items-center gap-3 p-3 rounded-md border text-xs cursor-pointer transition-colors ${
                      selectedPayBankId === '__SKIP__'
                        ? 'bg-slate-50 border-slate-700 ring-1 ring-slate-700'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="selectedPayBankId"
                      value="__SKIP__"
                      checked={selectedPayBankId === '__SKIP__'}
                      onChange={(e) => setSelectedPayBankId(e.target.value)}
                      className="accent-slate-800"
                    />
                    <span className="font-medium text-slate-700">
                      Mark as Paid without transferring to a bank account
                    </span>
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={markingPaid || quickBankSaving}
                  onClick={() => setPayTarget(null)}
                  className="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={markingPaid || quickBankSaving}
                  className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
                >
                  {markingPaid ? 'Updating...' : 'Confirm Payment & Credit Bank'}
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>

      {/* Release GST on Hold & Credit Bank Account Modal */}
      <Modal
        open={Boolean(gstReleaseTarget)}
        onClose={() => !releasingGst && !quickBankSaving && setGstReleaseTarget(null)}
        maxWidth="max-w-xl"
        title={gstReleaseTarget ? `Release GST on Hold — ${gstReleaseTarget.invoiceNo}` : 'Release GST on Hold'}
        subtitle="Releases the held GST amount for this paid invoice and credits it into your selected Bank Account."
      >
        {gstReleaseTarget && (() => {
          const gstHold = resolveInvoiceGstHold(gstReleaseTarget);
          return (
            <form onSubmit={(e) => void handleConfirmReleaseGst(e)} className="space-y-4">
              {gstReleaseError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-800">
                  {gstReleaseError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3 text-xs">
                <div>
                  <div className="text-slate-500">Invoice Total</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {formatCurrency(gstReleaseTarget.roundedOffTotal, currency)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Without GST Received</div>
                  <div className="font-mono font-semibold text-slate-700 mt-0.5">
                    {formatCurrency(gstHold.withoutGstAmount, currency)}
                  </div>
                </div>
                <div>
                  <div className="text-amber-700 font-medium">GST on Hold To Release</div>
                  <div className="font-mono text-sm font-bold text-emerald-700 mt-0.5">
                    {formatRoundedCurrency(gstHold.gstOnHold, currency)}
                  </div>
                </div>
              </div>

              <div>
                <label className={labelCls}>GST Release Date *</label>
                <input
                  type="date"
                  required
                  value={gstReleaseDate}
                  onChange={(e) => setGstReleaseDate(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800">
                    Select Bank Account to Credit Released GST *
                  </label>
                  <button
                    type="button"
                    onClick={() => setQuickBankOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 hover:text-red-600 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{quickBankOpen ? 'Hide Bank Form' : 'Add Another Bank Account'}</span>
                  </button>
                </div>

                {quickBankOpen && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-3">
                    <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-slate-600" />
                      <span>Quick Add Bank Account</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        placeholder="Bank Name *"
                        maxLength={BLUEPRINT_LIMITS.BankAccount.bankName.maxLength}
                        value={quickBankForm.bankName}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, bankName: e.target.value }))}
                        className={inputCls}
                      />
                      <input
                        type="text"
                        placeholder="Account Holder Name *"
                        maxLength={BLUEPRINT_LIMITS.BankAccount.accountHolderName.maxLength}
                        value={quickBankForm.accountHolderName}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, accountHolderName: e.target.value }))}
                        className={inputCls}
                      />
                      <input
                        type="text"
                        placeholder="Account Number *"
                        maxLength={BLUEPRINT_LIMITS.BankAccount.accountNumber.maxLength}
                        value={quickBankForm.accountNumber}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, accountNumber: e.target.value }))}
                        className={`${inputCls} font-mono`}
                      />
                      <input
                        type="text"
                        placeholder="IFSC Code *"
                        maxLength={BLUEPRINT_LIMITS.BankAccount.ifscCode.maxLength}
                        value={quickBankForm.ifscCode}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, ifscCode: e.target.value.toUpperCase() }))}
                        className={`${inputCls} font-mono uppercase`}
                      />
                      <input
                        type="text"
                        placeholder="Branch Name (Optional)"
                        maxLength={BLUEPRINT_LIMITS.BankAccount.branchName.maxLength}
                        value={quickBankForm.branchName}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, branchName: e.target.value }))}
                        className={inputCls}
                      />
                      <select
                        value={quickBankForm.accountType}
                        onChange={(e) => setQuickBankForm((p) => ({ ...p, accountType: e.target.value as BankAccountType }))}
                        className={inputCls}
                      >
                        {BLUEPRINT_LIMITS.BankAccount.accountTypes.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={quickBankSaving}
                        onClick={() => void handleQuickAddBank()}
                        className="px-3 py-1.5 bg-black hover:bg-red-600 disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
                      >
                        {quickBankSaving ? 'Saving Bank...' : 'Save & Select Bank Account'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
                  {orderedBankAccounts.map((bank) => {
                    const isSelected = gstReleaseBankId === bank.id;
                    const newBalance = round2(Number(bank.openingBalance || 0) + gstHold.gstOnHold);
                    return (
                      <label
                        key={bank.id}
                        className={`flex items-start gap-3 p-3 rounded-md border text-xs cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-emerald-50/70 border-emerald-600 ring-1 ring-emerald-600'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <input
                          type="radio"
                          name="gstReleaseBankId"
                          value={bank.id}
                          checked={isSelected}
                          onChange={(e) => setGstReleaseBankId(e.target.value)}
                          className="mt-0.5 accent-emerald-700"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              {bank.bankName}
                              {bank.branchName ? ` — ${bank.branchName}` : ''}
                              {bank.status === 'Inactive' ? ' (Inactive)' : ''}
                            </span>
                            <span className="text-[11px] text-slate-500">{bank.accountType}</span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-600 mt-0.5">
                            A/C: {bank.accountNumber} · IFSC: {bank.ifscCode}
                          </div>
                          <div className="text-[11px] text-slate-600 mt-1 flex flex-wrap items-center gap-2">
                            <span>
                              Current: <strong className="font-mono">{formatCurrency(bank.openingBalance, currency)}</strong>
                            </span>
                            <span className="text-emerald-700">
                              → New Balance: <strong className="font-mono">{formatCurrency(newBalance, currency)}</strong>
                            </span>
                          </div>
                        </div>
                      </label>
                    );
                  })}

                  <label
                    className={`flex items-center gap-3 p-3 rounded-md border text-xs cursor-pointer transition-colors ${
                      gstReleaseBankId === '__SKIP__'
                        ? 'bg-slate-50 border-slate-700 ring-1 ring-slate-700'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="gstReleaseBankId"
                      value="__SKIP__"
                      checked={gstReleaseBankId === '__SKIP__'}
                      onChange={(e) => setGstReleaseBankId(e.target.value)}
                      className="accent-slate-800"
                    />
                    <span className="font-medium text-slate-700">
                      Release GST without crediting a bank account
                    </span>
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={releasingGst || quickBankSaving}
                  onClick={() => setGstReleaseTarget(null)}
                  className="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={releasingGst || quickBankSaving}
                  className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
                >
                  {releasingGst ? 'Releasing...' : 'Confirm GST Release & Credit Bank'}
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        maxWidth="max-w-md"
        title="Delete Tax Invoice"
        subtitle="This action removes the invoice record permanently from cloud storage."
      >
        {deleteTarget && (
          <div className="space-y-4 text-xs text-slate-700">
            <p>
              Are you sure you want to delete invoice{' '}
              <span className="font-semibold font-mono text-slate-900">{deleteTarget.invoiceNo}</span>{' '}
              billed to <span className="font-semibold text-slate-900">{deleteTarget.billedToName}</span>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-md font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-2 bg-rose-700 hover:bg-rose-600 disabled:opacity-60 text-white rounded-md font-semibold cursor-pointer"
              >
                {deleting ? 'Deleting...' : 'Delete Invoice'}
              </button>
            </div>
          </div>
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
