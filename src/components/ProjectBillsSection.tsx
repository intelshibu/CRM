import React, { useMemo, useState } from 'react';
import {
  Copy,
  Eye,
  FileDown,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  createProjectBill,
  deleteProjectBill,
  updateProjectBill,
} from '../lib/firestoreService';
import { exportProjectBillsExcel } from '../lib/excelExport';
import { exportProjectBillPdf } from '../lib/pdfExport';
import { formatCurrency, numberToIndianRupeesWords } from '../lib/format';
import {
  BLUEPRINT_LIMITS,
  computeProjectBillLineItem,
  computeProjectBillTotals,
  DEFAULT_BILL_PROFILE,
  round2,
} from '../lib/validation';
import type {
  CurrencyCode,
  Invoice,
  ProjectBill,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';

interface ProjectBillsSectionProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  invoices: Invoice[];
  projectBills: ProjectBill[];
  readOnly?: boolean;
}

interface BillLineItemDraft {
  slNo: string;
  description: string;
  bookNo: string;
  pageNo: string;
  unit: string;
  qty: string;
  supplyUnitPrice: string;
  erectionUnitPrice: string;
}

interface BillFormState {
  invoiceId: string;
  workOrderId: string;
  nameOfWork: string;
  workOrderNo: string;
  workOrderDate: string;
  poNo: string;
  billNo: string;
  bookNo: string;
  pageNo: string;
  cgstRate: string;
  sgstRate: string;
  items: BillLineItemDraft[];
  amountInWords: string;
  customWords: boolean;
}

function formatWorkOrderDate(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function resolveBillWorkOrderDisplay(
  bill: ProjectBill,
  invoices: Invoice[],
  workOrders: WorkOrder[],
): string {
  const woNo = bill.workOrderNo.trim();
  if (!woNo) return '-';
  if (/\bdated\b/i.test(woNo)) return woNo;
  const matchedWo =
    workOrders.find(
      (w) =>
        (bill.workOrderId && w.id === bill.workOrderId) ||
        (w.workOrderNo.trim() && w.workOrderNo.trim() === woNo),
    ) ?? null;
  const matchedInv =
    invoices.find((i) => i.invoiceNo.trim() && i.invoiceNo.trim() === bill.billNo.trim()) ?? null;
  const formattedDate = formatWorkOrderDate(
    matchedWo?.workOrderDate || matchedInv?.buyersOrderDate || '',
  );
  return formattedDate ? `${woNo} Dated - ${formattedDate}` : woNo;
}

function emptyBillItem(slNo: string): BillLineItemDraft {
  return {
    slNo,
    description: '',
    bookNo: '',
    pageNo: '',
    unit: 'No.',
    qty: '1',
    supplyUnitPrice: '0',
    erectionUnitPrice: '0',
  };
}

function suggestNextBillNo(existing: ProjectBill[]): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const fyStart = m >= 4 ? y % 100 : (y - 1) % 100;
  const fyEnd = (fyStart + 1) % 100;
  const prefix = `SE/${String(fyStart).padStart(2, '0')}-${String(fyEnd).padStart(2, '0')}/`;
  let maxSeq = 0;
  for (const b of existing) {
    if (b.billNo.startsWith(prefix)) {
      const n = Number.parseInt(b.billNo.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(2, '0')}`;
}

function buildInitialBillForm(): BillFormState {
  return {
    invoiceId: '',
    workOrderId: '',
    nameOfWork: '',
    workOrderNo: '',
    workOrderDate: '',
    poNo: '',
    billNo: '',
    bookNo: '',
    pageNo: '',
    cgstRate: String(DEFAULT_BILL_PROFILE.defaultCgstRate),
    sgstRate: String(DEFAULT_BILL_PROFILE.defaultSgstRate),
    items: [emptyBillItem('1')],
    amountInWords: '',
    customWords: false,
  };
}

function formFromBill(
  bill: ProjectBill,
  asDuplicate: boolean,
  existing: ProjectBill[],
  invoices: Invoice[],
  workOrders: WorkOrder[],
): BillFormState {
  const matchedInvoice =
    invoices.find((i) => i.invoiceNo.trim() && i.invoiceNo.trim() === bill.billNo.trim()) ?? null;
  const matchedWorkOrder =
    workOrders.find(
      (w) =>
        (bill.workOrderId && w.id === bill.workOrderId) ||
        (bill.workOrderNo.trim() && w.workOrderNo.trim() === bill.workOrderNo.trim()),
    ) ?? null;

  return {
    invoiceId: asDuplicate ? '' : (matchedInvoice?.id ?? ''),
    workOrderId: bill.workOrderId,
    nameOfWork: bill.nameOfWork,
    workOrderNo: bill.workOrderNo,
    workOrderDate: formatWorkOrderDate(
      matchedWorkOrder?.workOrderDate || matchedInvoice?.buyersOrderDate || '',
    ),
    poNo: bill.poNo,
    billNo: asDuplicate ? suggestNextBillNo(existing) : bill.billNo,
    bookNo: matchedInvoice?.mbNo?.trim() || bill.bookNo,
    pageNo: matchedInvoice?.pageNo?.trim() || bill.pageNo,
    cgstRate: String(bill.cgstRate ?? DEFAULT_BILL_PROFILE.defaultCgstRate),
    sgstRate: String(bill.sgstRate ?? DEFAULT_BILL_PROFILE.defaultSgstRate),
    items:
      bill.items.length > 0
        ? bill.items.map((it, idx) => ({
            slNo: it.slNo || String(idx + 1),
            description: it.description,
            bookNo: it.bookNo,
            pageNo: it.pageNo,
            unit: it.unit,
            qty: String(it.qty),
            supplyUnitPrice: String(it.supplyUnitPrice),
            erectionUnitPrice: String(it.erectionUnitPrice),
          }))
        : [emptyBillItem('1')],
    amountInWords: bill.amountInWords,
    customWords: Boolean(
      bill.amountInWords &&
        bill.amountInWords.trim() !== '' &&
        bill.amountInWords.trim() !== formatBillRupeesWords(bill.roundedOffTotal) &&
        bill.amountInWords.trim() !== numberToIndianRupeesWords(bill.roundedOffTotal),
    ),
  };
}

function formatBillInr(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

function formatBillRupeesWords(amount: number, customWords?: string): string {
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

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function usesSharedMeasurementBook(bill: ProjectBill): boolean {
  return bill.items.every(
    (it) =>
      (!it.bookNo.trim() || it.bookNo.trim() === bill.bookNo.trim()) &&
      (!it.pageNo.trim() || it.pageNo.trim() === bill.pageNo.trim()),
  );
}

/**
 * Landscape Bill Portal Print — NO letterhead header, NO page footer, A4 Landscape.
 */
function printProjectBillViaPortal(bill: ProjectBill, workOrderDisplay?: string): void {
  const existingRoot = document.getElementById('bill-print-portal-root');
  const existingStyle = document.getElementById('bill-print-portal-style');
  existingRoot?.remove();
  existingStyle?.remove();

  const sharedMb = usesSharedMeasurementBook(bill);
  const wordsLine = formatBillRupeesWords(bill.roundedOffTotal, bill.amountInWords);

  const styleEl = document.createElement('style');
  styleEl.id = 'bill-print-portal-style';
  styleEl.textContent = `
    #bill-print-portal-root {
      display: none;
    }
    @media print {
      @page {
        size: A4 landscape;
        margin: 8mm;
      }
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        width: 100% !important;
        height: auto !important;
        overflow: visible !important;
      }
      body[data-printing-bill="true"] > *:not(#bill-print-portal-root) {
        display: none !important;
      }
      #bill-print-portal-root {
        display: block !important;
        width: 100% !important;
        color: #000000 !important;
        font-family: Arial, Helvetica, sans-serif;
        font-size: 9pt;
        line-height: 1.25;
        background: #ffffff !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      #bill-print-portal-root * {
        box-sizing: border-box;
      }
      .bill-top-box {
        border: 1.5px solid #000;
        padding: 6px 8px 8px;
        margin-bottom: 4px;
      }
      .bill-title {
        text-align: center;
        font-weight: 700;
        font-size: 10.5pt;
        text-decoration: underline;
        margin-bottom: 4px;
      }
      .bill-meta-line {
        font-weight: 700;
        font-size: 8.8pt;
        margin: 3px 0;
      }
      .bill-meta-row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 16px;
        font-weight: 700;
        font-size: 8.8pt;
        margin: 3px 0;
      }
      .bill-table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
      }
      .bill-table th,
      .bill-table td {
        border: 1px solid #000;
        padding: 3px 4px;
        vertical-align: middle;
        word-break: break-word;
        font-size: 8.2pt;
      }
      .bill-table th {
        font-weight: 700;
        text-align: center;
        background: #fff !important;
      }
      .bill-table tr {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .mb-merged-cell {
        vertical-align: middle !important;
        text-align: center !important;
        padding: 4px 2px !important;
      }
      .mb-vertical-text {
        writing-mode: vertical-rl;
        transform: rotate(180deg);
        white-space: nowrap;
        font-weight: 700;
        font-size: 8.5pt;
        margin: 0 auto;
        display: inline-block;
      }
      .bill-bottom-box {
        border: 1.5px solid #000;
        border-top: none;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .bill-summary-wrap {
        display: flex;
        justify-content: flex-end;
      }
      .bill-summary-table {
        border-collapse: collapse;
        width: 21%;
      }
      .bill-summary-table td {
        border-left: 1px solid #000;
        border-bottom: 1px solid #000;
        padding: 3px 5px;
        font-weight: 700;
        font-size: 8.5pt;
      }
      .bill-words {
        text-align: center;
        font-weight: 700;
        font-size: 9.2pt;
        padding: 12px 16px 18px;
      }
      .bill-sig-row {
        display: flex;
        justify-content: flex-end;
        padding: 6px 80px 14px 16px;
      }
      .bill-sig-block {
        font-weight: 700;
        font-size: 9pt;
        line-height: 2.3;
        min-width: 210px;
      }
      .c { text-align: center; }
      .r { text-align: right; font-variant-numeric: tabular-nums; }
      .l { text-align: left; }
    }
  `;

  const rowsHtml = bill.items
    .map((item, idx) => {
      const mbCells = sharedMb
        ? idx === 0
          ? `<td class="mb-merged-cell" rowspan="${bill.items.length}">
               ${bill.bookNo ? `<span class="mb-vertical-text">${escapeHtml(bill.bookNo)}</span>` : ''}
             </td>
             <td class="mb-merged-cell" rowspan="${bill.items.length}">
               ${bill.pageNo ? `<span class="mb-vertical-text">${escapeHtml(bill.pageNo)}</span>` : ''}
             </td>`
          : ''
        : `<td class="c">${escapeHtml(item.bookNo || bill.bookNo || '')}</td>
           <td class="c">${escapeHtml(item.pageNo || bill.pageNo || '')}</td>`;

      return `
        <tr>
          <td class="c">${escapeHtml(item.slNo)}</td>
          <td class="l">${escapeHtml(item.description).replaceAll('\n', '<br />')}</td>
          ${mbCells}
          <td class="c">${escapeHtml(item.unit || '-')}</td>
          <td class="c">${Number.isFinite(item.qty) ? item.qty : 0}</td>
          <td class="r">${formatBillInr(item.supplyUnitPrice)}</td>
          <td class="r">${formatBillInr(item.supplyTotalAmount)}</td>
          <td class="r">${formatBillInr(item.erectionUnitPrice)}</td>
          <td class="r">${formatBillInr(item.erectionTotalAmount)}</td>
          <td class="r">${formatBillInr(item.totalAmount)}</td>
        </tr>
      `;
    })
    .join('');

  const rootEl = document.createElement('div');
  rootEl.id = 'bill-print-portal-root';
  rootEl.innerHTML = `
    <div class="bill-top-box">
      <div class="bill-title">BILL</div>
      <div class="bill-meta-line">Name of Work : ${escapeHtml(bill.nameOfWork)}</div>
      <div class="bill-meta-line">Name of Contractor : ${escapeHtml(bill.contractorName)}</div>
      <div class="bill-meta-line">Work Order No : ${escapeHtml(workOrderDisplay || bill.workOrderNo || '-')}</div>
      <div class="bill-meta-row">
        <span>GST NO : ${escapeHtml(bill.gstNo)}</span>
        <span style="margin-right: 12%;">BILL NO : ${escapeHtml(bill.billNo)}</span>
      </div>
      <div class="bill-meta-line">P.O NO : ${escapeHtml(bill.poNo || '-')}</div>
    </div>

    <table class="bill-table">
      <colgroup>
        <col style="width:3.5%;" />
        <col style="width:31%;" />
        <col style="width:5.5%;" />
        <col style="width:5.5%;" />
        <col style="width:4.5%;" />
        <col style="width:4.5%;" />
        <col style="width:8.5%;" />
        <col style="width:9.5%;" />
        <col style="width:8.5%;" />
        <col style="width:9.5%;" />
        <col style="width:9.5%;" />
      </colgroup>
      <thead>
        <tr>
          <th rowspan="2">Sl<br />No.</th>
          <th rowspan="2">Description of Work</th>
          <th colspan="2">Measurement Book</th>
          <th rowspan="2">Unit</th>
          <th rowspan="2">Qty</th>
          <th colspan="2">Supply of Materials</th>
          <th colspan="2">Erection of Materials</th>
          <th rowspan="2">Total</th>
        </tr>
        <tr>
          <th>Book No</th>
          <th>Page No</th>
          <th>Unit Price</th>
          <th>Total Amt.</th>
          <th>Unit Price</th>
          <th>Total Amt.</th>
        </tr>
        <tr>
          <th>I</th>
          <th>II</th>
          <th></th>
          <th></th>
          <th>III</th>
          <th>IV</th>
          <th>V</th>
          <th>VI (IV x V)</th>
          <th>VII</th>
          <th>VIII (IV x VII)</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div class="bill-bottom-box">
      <div class="bill-summary-wrap">
        <table class="bill-summary-table">
          <colgroup>
            <col style="width:46%;" />
            <col style="width:54%;" />
          </colgroup>
          <tbody>
            <tr>
              <td>Total</td>
              <td class="r">${formatBillInr(bill.subTotal)}</td>
            </tr>
            <tr>
              <td>CGST ${bill.cgstRate}%</td>
              <td class="r">${formatBillInr(bill.cgstAmount)}</td>
            </tr>
            <tr>
              <td>SGST ${bill.sgstRate}%</td>
              <td class="r">${formatBillInr(bill.sgstAmount)}</td>
            </tr>
            <tr>
              <td>Total Amt.</td>
              <td class="r">${formatBillInr(bill.totalAmount)}</td>
            </tr>
            <tr>
              <td>SAY</td>
              <td class="r">${formatBillInr(bill.roundedOffTotal)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="bill-words">${escapeHtml(wordsLine)}</div>
      <div class="bill-sig-row">
        <div class="bill-sig-block">
          <div>For M/S SHIV ENTERPRISE</div>
          <div>SIGNATURE:</div>
          <div>SEAL</div>
        </div>
      </div>
    </div>
  `;

  document.head.appendChild(styleEl);
  document.body.appendChild(rootEl);
  document.body.setAttribute('data-printing-bill', 'true');

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.body.removeAttribute('data-printing-bill');
    rootEl.remove();
    styleEl.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);

  window.setTimeout(() => {
    window.focus();
    window.print();
    window.setTimeout(cleanup, 60000);
  }, 60);
}

export function ProjectBillsSection({
  uid,
  workspace,
  workOrders,
  invoices,
  projectBills,
  readOnly = false,
}: ProjectBillsSectionProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingBill, setEditingBill] = useState<ProjectBill | null>(null);
  const [form, setForm] = useState<BillFormState>(() => buildInitialBillForm());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [previewBill, setPreviewBill] = useState<ProjectBill | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectBill | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const sortedBills = useMemo(() => {
    const synced = projectBills.map((bill) => {
      const matchedInvoice =
        invoices.find((i) => i.invoiceNo.trim() && i.invoiceNo.trim() === bill.billNo.trim()) ??
        null;
      const syncedBookNo = matchedInvoice?.mbNo?.trim() || bill.bookNo;
      const syncedPageNo = matchedInvoice?.pageNo?.trim() || bill.pageNo;
      if (syncedBookNo === bill.bookNo && syncedPageNo === bill.pageNo) {
        return bill;
      }
      return {
        ...bill,
        bookNo: syncedBookNo,
        pageNo: syncedPageNo,
      };
    });
    return synced.sort((a, b) => b.billNo.localeCompare(a.billNo));
  }, [projectBills, invoices]);

  const workOrderDisplayByBillId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const bill of projectBills) {
      map[bill.id] = resolveBillWorkOrderDisplay(bill, invoices, workOrders);
    }
    return map;
  }, [projectBills, invoices, workOrders]);

  const filteredBills = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sortedBills;
    return sortedBills.filter(
      (b) =>
        b.billNo.toLowerCase().includes(q) ||
        b.nameOfWork.toLowerCase().includes(q) ||
        b.workOrderNo.toLowerCase().includes(q) ||
        b.poNo.toLowerCase().includes(q) ||
        b.bookNo.toLowerCase().includes(q) ||
        b.pageNo.toLowerCase().includes(q) ||
        b.items.some((it) => it.description.toLowerCase().includes(q)),
    );
  }, [sortedBills, search]);

  const computedItems = useMemo(
    () =>
      form.items.map((it, idx) =>
        computeProjectBillLineItem({
          slNo: it.slNo || String(idx + 1),
          description: it.description,
          bookNo: it.bookNo,
          pageNo: it.pageNo,
          unit: it.unit,
          qty: it.qty,
          supplyUnitPrice: it.supplyUnitPrice,
          erectionUnitPrice: it.erectionUnitPrice,
        }),
      ),
    [form.items],
  );

  const computedTotals = useMemo(
    () => computeProjectBillTotals(computedItems, form.cgstRate, form.sgstRate),
    [computedItems, form.cgstRate, form.sgstRate],
  );

  const autoBillWords = useMemo(
    () => formatBillRupeesWords(computedTotals.roundedOffTotal),
    [computedTotals.roundedOffTotal],
  );
  const effectiveAmountInWords = form.customWords ? form.amountInWords : autoBillWords;

  const openCreateModal = () => {
    setEditingBill(null);
    setForm(buildInitialBillForm());
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (bill: ProjectBill) => {
    setEditingBill(bill);
    setForm(formFromBill(bill, false, projectBills, invoices, workOrders));
    setFormError(null);
    setModalOpen(true);
  };

  const openDuplicateModal = (bill: ProjectBill) => {
    setEditingBill(null);
    setForm(formFromBill(bill, true, projectBills, invoices, workOrders));
    setFormError(null);
    setModalOpen(true);
  };

  const handleSelectInvoice = (invId: string) => {
    if (!invId) {
      setForm((prev) => ({
        ...prev,
        invoiceId: '',
        workOrderId: '',
        nameOfWork: '',
        workOrderNo: '',
        workOrderDate: '',
        poNo: '',
        billNo: '',
        bookNo: '',
        pageNo: '',
        cgstRate: String(DEFAULT_BILL_PROFILE.defaultCgstRate),
        sgstRate: String(DEFAULT_BILL_PROFILE.defaultSgstRate),
        amountInWords: '',
        customWords: false,
      }));
      return;
    }
    const inv = invoices.find((i) => i.id === invId);
    if (!inv) return;
    const matchedWo =
      workOrders.find(
        (w) =>
          (inv.workOrderId && w.id === inv.workOrderId) ||
          (inv.workOrderNo.trim() && w.workOrderNo.trim() === inv.workOrderNo.trim()),
      ) ?? null;
    const nameOfWorkText =
      inv.items[0]?.description || matchedWo?.title || inv.workOrderNo || 'Project Bill';
    const firstItem = inv.items[0];
    setForm((prev) => ({
      ...prev,
      invoiceId: inv.id,
      workOrderId: inv.workOrderId || matchedWo?.id || '',
      nameOfWork: nameOfWorkText,
      workOrderNo: inv.workOrderNo || matchedWo?.workOrderNo || inv.buyersOrderNo || '',
      workOrderDate: formatWorkOrderDate(matchedWo?.workOrderDate || inv.buyersOrderDate || ''),
      poNo: inv.poNo || matchedWo?.poNumber || '',
      billNo: inv.invoiceNo,
      bookNo: inv.mbNo,
      pageNo: inv.pageNo,
      cgstRate: String(
        firstItem && Number.isFinite(firstItem.cgstRate)
          ? firstItem.cgstRate
          : DEFAULT_BILL_PROFILE.defaultCgstRate,
      ),
      sgstRate: String(
        firstItem && Number.isFinite(firstItem.sgstRate)
          ? firstItem.sgstRate
          : DEFAULT_BILL_PROFILE.defaultSgstRate,
      ),
      amountInWords: '',
      customWords: false,
    }));
  };

  const handleUpdateItem = (index: number, patch: Partial<BillLineItemDraft>) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  };

  const handleApply15PctErectionRow = (index: number) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((item, i) => {
        if (i !== index) return item;
        const sup = Number(item.supplyUnitPrice);
        if (!Number.isFinite(sup) || sup <= 0) return item;
        return { ...item, erectionUnitPrice: round2(sup * 0.15).toFixed(2) };
      }),
    }));
  };

  const handleAddItem = () => {
    if (form.items.length >= BLUEPRINT_LIMITS.ProjectBill.maxItems) return;
    setForm((prev) => ({
      ...prev,
      items: [...prev.items, emptyBillItem(String(prev.items.length + 1))],
    }));
  };

  const handleRemoveItem = (index: number) => {
    if (form.items.length <= 1) return;
    setForm((prev) => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== index),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.billNo.trim() || !form.nameOfWork.trim()) {
      setFormError('Please select an Invoice No to auto-fill bill details.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        workOrderId: form.workOrderId,
        nameOfWork: form.nameOfWork,
        contractorName: DEFAULT_BILL_PROFILE.contractorName,
        workOrderNo: form.workOrderNo,
        gstNo: DEFAULT_BILL_PROFILE.gstNo,
        billNo: form.billNo,
        poNo: form.poNo,
        bookNo: form.bookNo,
        pageNo: form.pageNo,
        items: form.items.map((it, idx) => ({
          slNo: it.slNo || String(idx + 1),
          description: it.description,
          bookNo: it.bookNo,
          pageNo: it.pageNo,
          unit: it.unit,
          qty: it.qty,
          supplyUnitPrice: it.supplyUnitPrice,
          erectionUnitPrice: it.erectionUnitPrice,
        })),
        cgstRate: form.cgstRate,
        sgstRate: form.sgstRate,
        amountInWords: effectiveAmountInWords,
      };

      if (editingBill) {
        await updateProjectBill(editingBill.id, payload);
      } else {
        await createProjectBill(uid, payload);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save bill.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    try {
      await deleteProjectBill(deleteTarget.id);
      if (previewBill?.id === deleteTarget.id) setPreviewBill(null);
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete bill.');
    } finally {
      setDeleting(false);
    }
  };

  const inputCls =
    'w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600';
  const lockedInputCls =
    'w-full px-3 py-2 text-xs border border-slate-200 rounded-md bg-slate-100 text-slate-700 cursor-not-allowed focus:outline-none';
  const compactInputCls =
    'w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600';
  const labelCls = 'block text-xs font-medium text-slate-700 mb-1';

  return (
    <div className="space-y-4">
      {/* Row directly below Tax Invoices ledger with Create Bill button */}
      <div className="bg-white/95 border border-slate-200 rounded-lg p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Create Bill — Supply &amp; Erection Schedule (Landscape)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Measurement Book itemised bills with Supply (IV × V) &amp; Erection (IV × VII) totals,
            CGST/SGST, and rounded SAY amount. Landscape print &amp; PDF with no header or footer.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={filteredBills.length === 0}
            onClick={() =>
              exportProjectBillsExcel(workspace, filteredBills, workOrderDisplayByBillId)
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Bills Excel</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create Bill</span>
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="bg-rose-50 border border-rose-200 rounded-md px-4 py-2.5 text-xs text-rose-800">
          {actionError}
        </div>
      )}

      {/* Bills Ledger Card */}
      <div className="bg-white/95 border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bill no, name of work, work order no, P.O., book no..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
          <div className="text-xs text-slate-500">
            Showing <span className="font-semibold text-slate-800">{filteredBills.length}</span> of{' '}
            <span className="font-semibold text-slate-800">{projectBills.length}</span> bill(s)
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3 whitespace-nowrap">Bill No &amp; P.O. No</th>
                <th className="px-4 py-3">Name of Work &amp; Work Order No</th>
                <th className="px-4 py-3 whitespace-nowrap">Measurement Book</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Items &amp; Sub Total</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">CGST + SGST</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">SAY Total</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredBills.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    {projectBills.length === 0
                      ? readOnly
                        ? 'No project bills created yet.'
                        : 'No project bills created yet. Click "Create Bill" above to generate your first Supply & Erection bill.'
                      : 'No bills match your search.'}
                  </td>
                </tr>
              ) : (
                filteredBills.map((bill) => (
                  <tr key={bill.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <div className="font-semibold text-slate-900 font-mono">{bill.billNo}</div>
                      <div className="text-slate-500 mt-0.5 font-mono">
                        {bill.poNo ? `P.O.: ${bill.poNo}` : 'P.O.: -'}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top max-w-md">
                      <div className="font-medium text-slate-900 line-clamp-2">
                        {bill.nameOfWork}
                      </div>
                      <div className="text-slate-500 mt-0.5 font-mono text-[11px]">
                        WO: {workOrderDisplayByBillId[bill.id] || bill.workOrderNo || '-'}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <div className="text-slate-800 font-medium">{bill.bookNo || '-'}</div>
                      <div className="text-slate-500 mt-0.5">{bill.pageNo || '-'}</div>
                    </td>
                    <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                      <div className="font-mono tabular-nums text-slate-800">
                        {formatCurrency(bill.subTotal, currency)}
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {bill.items.length} item{bill.items.length === 1 ? '' : 's'}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                      <div className="font-mono tabular-nums text-slate-800">
                        {formatCurrency(bill.cgstAmount + bill.sgstAmount, currency)}
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {bill.cgstRate}% + {bill.sgstRate}%
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                      <div className="font-bold font-mono tabular-nums text-slate-900">
                        {formatCurrency(bill.roundedOffTotal, currency)}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                        Amt: {formatCurrency(bill.totalAmount, currency)}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setPreviewBill(bill)}
                          title="Preview & Print Landscape Bill"
                          className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void exportProjectBillPdf(bill, workOrderDisplayByBillId[bill.id]);
                          }}
                          title="Download Landscape Bill PDF"
                          className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                        </button>
                        {!readOnly && (
                          <>
                            <button
                              type="button"
                              onClick={() => openDuplicateModal(bill)}
                              title="Duplicate Bill"
                              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(bill)}
                              title="Edit Bill"
                              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(bill)}
                              title="Delete Bill"
                              className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer"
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
          </table>
        </div>
      </div>

      {/* Create / Edit Bill Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-6xl"
        title={editingBill ? `Edit Bill — ${editingBill.billNo}` : 'Create Bill'}
        subtitle="Select an Invoice No to auto-fill bill header details. Edit work items below with automatic VI/VIII/GST/SAY formulas."
      >
        <form onSubmit={handleSave} className="max-h-[78vh] overflow-y-auto pr-1 space-y-5">
          {formError && (
            <div className="bg-rose-50 border border-rose-200 rounded-md px-3 py-2 text-xs text-rose-800">
              {formError}
            </div>
          )}

          {/* Invoice No Selector */}
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5">
            <label className={labelCls}>Invoice No *</label>
            <select
              required={!editingBill}
              value={form.invoiceId}
              onChange={(e) => handleSelectInvoice(e.target.value)}
              className={inputCls}
            >
              <option value="">
                {invoices.length === 0 ? 'No Tax Invoices available' : 'Select Invoice No...'}
              </option>
              {invoices.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.invoiceNo} — {inv.billedToName || inv.workOrderNo} ({formatCurrency(inv.roundedOffTotal, currency)})
                </option>
              ))}
            </select>
          </div>

          {/* Locked Header Fields (Auto-filled from selected Invoice No) */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="md:col-span-4">
              <label className={`${labelCls} flex items-center justify-between`}>
                <span>Name of Work *</span>
                <Lock className="w-2.5 h-2.5 text-slate-400" />
              </label>
              <textarea
                rows={2}
                required
                readOnly
                tabIndex={-1}
                maxLength={BLUEPRINT_LIMITS.ProjectBill.nameOfWork.maxLength}
                value={form.nameOfWork}
                placeholder="Auto-filled from selected Invoice No"
                className={lockedInputCls}
              />
            </div>

            <div className="md:col-span-2">
              <label className={`${labelCls} flex items-center justify-between`}>
                <span>Work Order No</span>
                <Lock className="w-2.5 h-2.5 text-slate-400" />
              </label>
              <input
                type="text"
                readOnly
                tabIndex={-1}
                maxLength={BLUEPRINT_LIMITS.ProjectBill.workOrderNo.maxLength}
                value={form.workOrderNo}
                placeholder="Auto-filled from selected Invoice No"
                className={`${lockedInputCls} font-mono`}
              />
            </div>

            <div>
              <label className={`${labelCls} flex items-center justify-between`}>
                <span>Work Order Date</span>
                <Lock className="w-2.5 h-2.5 text-slate-400" />
              </label>
              <input
                type="text"
                readOnly
                tabIndex={-1}
                value={form.workOrderDate}
                placeholder="Auto-filled"
                className={`${lockedInputCls} font-mono`}
              />
            </div>

            <div>
              <label className={`${labelCls} flex items-center justify-between`}>
                <span>P.O No</span>
                <Lock className="w-2.5 h-2.5 text-slate-400" />
              </label>
              <input
                type="text"
                readOnly
                tabIndex={-1}
                maxLength={BLUEPRINT_LIMITS.ProjectBill.poNo.maxLength}
                value={form.poNo}
                placeholder="Auto-filled"
                className={`${lockedInputCls} font-mono`}
              />
            </div>

            <div className="md:col-span-2">
              <label className={`${labelCls} flex items-center justify-between`}>
                <span>Bill No *</span>
                <Lock className="w-2.5 h-2.5 text-slate-400" />
              </label>
              <input
                type="text"
                required
                readOnly
                tabIndex={-1}
                maxLength={BLUEPRINT_LIMITS.ProjectBill.billNo.maxLength}
                value={form.billNo}
                placeholder="Auto-filled from selected Invoice No"
                className={`${lockedInputCls} font-mono`}
              />
            </div>

            <div>
              <label className={`${labelCls} flex items-center justify-between`}>
                <span>MB No</span>
                <Lock className="w-2.5 h-2.5 text-slate-400" />
              </label>
              <input
                type="text"
                readOnly
                tabIndex={-1}
                maxLength={BLUEPRINT_LIMITS.ProjectBill.bookNo.maxLength}
                value={form.bookNo}
                placeholder="Auto-filled"
                className={lockedInputCls}
              />
            </div>

            <div>
              <label className={`${labelCls} flex items-center justify-between`}>
                <span>Page No</span>
                <Lock className="w-2.5 h-2.5 text-slate-400" />
              </label>
              <input
                type="text"
                readOnly
                tabIndex={-1}
                maxLength={BLUEPRINT_LIMITS.ProjectBill.pageNo.maxLength}
                value={form.pageNo}
                placeholder="Auto-filled"
                className={lockedInputCls}
              />
            </div>
          </div>

          {/* Line Items Table */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <div>
                <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  Work Items ({form.items.length}/{BLUEPRINT_LIMITS.ProjectBill.maxItems})
                </h4>
                <p className="text-[11px] text-slate-500">
                  Leave row Book No / Page No blank to display shared MB No / Page No vertically across rows, or enter per-row values.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddItem}
                disabled={form.items.length >= BLUEPRINT_LIMITS.ProjectBill.maxItems}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-black hover:bg-red-600 disabled:opacity-40 text-white text-xs font-medium rounded transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Row</span>
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left border-collapse min-w-[1060px]">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-semibold text-slate-700 text-center">
                    <th className="px-2 py-2 w-14">Sl.No (I)</th>
                    <th className="px-2 py-2 min-w-[230px] text-left">Description of Work (II) *</th>
                    <th className="px-2 py-2 w-24">Book No</th>
                    <th className="px-2 py-2 w-24">Page No</th>
                    <th className="px-2 py-2 w-16">Unit (III)</th>
                    <th className="px-2 py-2 w-20">Qty (IV)</th>
                    <th className="px-2 py-2 w-28">Supply Rate (V)</th>
                    <th className="px-2 py-2 w-28 text-right">Supply Amt (VI = IV×V)</th>
                    <th className="px-2 py-2 w-32">Erection Rate (VII)</th>
                    <th className="px-2 py-2 w-28 text-right">Erection Amt (VIII = IV×VII)</th>
                    <th className="px-2 py-2 w-28 text-right">Total (VI+VIII)</th>
                    <th className="px-2 py-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {form.items.map((item, idx) => {
                    const calc = computedItems[idx];
                    return (
                      <tr key={idx} className="align-top bg-white">
                        <td className="p-1.5">
                          <input
                            type="text"
                            required
                            maxLength={BLUEPRINT_LIMITS.ProjectBill.slNo.maxLength}
                            value={item.slNo}
                            onChange={(e) => handleUpdateItem(idx, { slNo: e.target.value })}
                            className={`${compactInputCls} text-center font-mono`}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="text"
                            required
                            maxLength={BLUEPRINT_LIMITS.ProjectBill.description.maxLength}
                            value={item.description}
                            onChange={(e) => handleUpdateItem(idx, { description: e.target.value })}
                            placeholder="Description of work / material"
                            className={compactInputCls}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="text"
                            maxLength={BLUEPRINT_LIMITS.ProjectBill.bookNo.maxLength}
                            value={item.bookNo}
                            onChange={(e) => handleUpdateItem(idx, { bookNo: e.target.value })}
                            placeholder={form.bookNo || 'Shared'}
                            className={`${compactInputCls} text-center`}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="text"
                            maxLength={BLUEPRINT_LIMITS.ProjectBill.pageNo.maxLength}
                            value={item.pageNo}
                            onChange={(e) => handleUpdateItem(idx, { pageNo: e.target.value })}
                            placeholder={form.pageNo || 'Shared'}
                            className={`${compactInputCls} text-center`}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="text"
                            maxLength={BLUEPRINT_LIMITS.ProjectBill.unit.maxLength}
                            value={item.unit}
                            onChange={(e) => handleUpdateItem(idx, { unit: e.target.value })}
                            placeholder="No."
                            className={`${compactInputCls} text-center`}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            required
                            value={item.qty}
                            onChange={(e) => handleUpdateItem(idx, { qty: e.target.value })}
                            className={`${compactInputCls} text-right font-mono`}
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            required
                            value={item.supplyUnitPrice}
                            onChange={(e) =>
                              handleUpdateItem(idx, { supplyUnitPrice: e.target.value })
                            }
                            className={`${compactInputCls} text-right font-mono`}
                          />
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700 bg-slate-50">
                          {formatBillInr(calc.supplyTotalAmount)}
                        </td>
                        <td className="p-1.5">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              required
                              value={item.erectionUnitPrice}
                              onChange={(e) =>
                                handleUpdateItem(idx, { erectionUnitPrice: e.target.value })
                              }
                              className={`${compactInputCls} text-right font-mono`}
                            />
                            <button
                              type="button"
                              onClick={() => handleApply15PctErectionRow(idx)}
                              title="Set Erection Rate = 15% of Supply Rate"
                              className="p-1 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded shrink-0 cursor-pointer"
                            >
                              <Sparkles className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono tabular-nums text-slate-700 bg-slate-50">
                          {formatBillInr(calc.erectionTotalAmount)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900 bg-slate-50">
                          {formatBillInr(calc.totalAmount)}
                        </td>
                        <td className="p-1.5 text-center">
                          {form.items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(idx)}
                              title="Remove row"
                              className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Summary, GST & Rupees in Word */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-md p-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-700">Rupees in Word</label>
                <Lock className="w-2.5 h-2.5 text-slate-400" />
              </div>
              <textarea
                rows={3}
                readOnly
                tabIndex={-1}
                maxLength={BLUEPRINT_LIMITS.ProjectBill.amountInWords.maxLength}
                value={effectiveAmountInWords}
                className={lockedInputCls}
              />
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between items-center">
                <span className="font-semibold text-slate-700">Total (Sub Total)</span>
                <span className="font-mono tabular-nums font-bold text-slate-900">
                  {formatCurrency(computedTotals.subTotal, currency)}
                </span>
              </div>
              <div className="flex justify-between items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-600">CGST (%)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    readOnly
                    tabIndex={-1}
                    value={form.cgstRate}
                    className="w-16 px-2 py-1 text-xs border border-slate-200 rounded bg-slate-100 text-slate-700 cursor-not-allowed text-right font-mono focus:outline-none"
                  />
                </div>
                <span className="font-mono tabular-nums text-slate-900">
                  {formatCurrency(computedTotals.cgstAmount, currency)}
                </span>
              </div>
              <div className="flex justify-between items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-600">SGST (%)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    readOnly
                    tabIndex={-1}
                    value={form.sgstRate}
                    className="w-16 px-2 py-1 text-xs border border-slate-200 rounded bg-slate-100 text-slate-700 cursor-not-allowed text-right font-mono focus:outline-none"
                  />
                </div>
                <span className="font-mono tabular-nums text-slate-900">
                  {formatCurrency(computedTotals.sgstAmount, currency)}
                </span>
              </div>
              <div className="flex justify-between items-center pt-1.5 border-t border-slate-200">
                <span className="font-semibold text-slate-800">Total Amt.</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {formatCurrency(computedTotals.totalAmount, currency)}
                </span>
              </div>
              <div className="flex justify-between items-center pt-1 border-t border-slate-300 text-sm">
                <span className="font-bold text-slate-900">SAY</span>
                <span className="font-mono tabular-nums font-bold text-blue-800">
                  {formatCurrency(computedTotals.roundedOffTotal, currency)}
                </span>
              </div>
            </div>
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
              {saving ? 'Saving...' : editingBill ? 'Save Bill Changes' : 'Save Bill'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Landscape Bill Preview & Print Modal (NO header, NO footer) */}
      <Modal
        open={Boolean(previewBill)}
        onClose={() => setPreviewBill(null)}
        maxWidth="max-w-6xl"
        title={previewBill ? `BILL — ${previewBill.billNo}` : 'BILL'}
        subtitle="Landscape A4 Layout (No letterhead header or footer)"
      >
        {previewBill && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  printProjectBillViaPortal(previewBill, workOrderDisplayByBillId[previewBill.id])
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium rounded-md cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Landscape Bill</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void exportProjectBillPdf(previewBill, workOrderDisplayByBillId[previewBill.id]);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Download Landscape PDF</span>
              </button>
            </div>

            <div className="max-h-[70vh] overflow-auto bg-white border border-slate-200 p-5 shadow-inner">
              <div className="min-w-[960px] text-slate-950 text-[11px] leading-snug">
                {/* Top BILL Box (no letterhead above) */}
                <div className="border-[1.5px] border-black px-2.5 py-2 mb-1.5">
                  <div className="text-center font-bold text-[13px] underline mb-1">BILL</div>
                  <div className="font-bold">Name of Work : {previewBill.nameOfWork}</div>
                  <div className="font-bold mt-1">
                    Name of Contractor : {previewBill.contractorName}
                  </div>
                  <div className="font-bold mt-1">
                    Work Order No : {workOrderDisplayByBillId[previewBill.id] || previewBill.workOrderNo || '-'}
                  </div>
                  <div className="font-bold mt-1 flex items-center justify-between gap-4">
                    <span>GST NO : {previewBill.gstNo}</span>
                    <span className="mr-[14%]">BILL NO : {previewBill.billNo}</span>
                  </div>
                  <div className="font-bold mt-1">P.O NO : {previewBill.poNo || '-'}</div>
                </div>

                {/* Items Table */}
                <table className="w-full border-collapse table-fixed text-[10.5px]">
                  <colgroup>
                    <col className="w-[3.5%]" />
                    <col className="w-[31%]" />
                    <col className="w-[5.5%]" />
                    <col className="w-[5.5%]" />
                    <col className="w-[4.5%]" />
                    <col className="w-[4.5%]" />
                    <col className="w-[8.5%]" />
                    <col className="w-[9.5%]" />
                    <col className="w-[8.5%]" />
                    <col className="w-[9.5%]" />
                    <col className="w-[9.5%]" />
                  </colgroup>
                  <thead>
                    <tr className="font-bold text-center">
                      <th rowSpan={2} className="border border-black px-1 py-1">
                        Sl
                        <br />
                        No.
                      </th>
                      <th rowSpan={2} className="border border-black px-1 py-1">
                        Description of Work
                      </th>
                      <th colSpan={2} className="border border-black px-1 py-1">
                        Measurement Book
                      </th>
                      <th rowSpan={2} className="border border-black px-1 py-1">
                        Unit
                      </th>
                      <th rowSpan={2} className="border border-black px-1 py-1">
                        Qty
                      </th>
                      <th colSpan={2} className="border border-black px-1 py-1">
                        Supply of Materials
                      </th>
                      <th colSpan={2} className="border border-black px-1 py-1">
                        Erection of Materials
                      </th>
                      <th rowSpan={2} className="border border-black px-1 py-1">
                        Total
                      </th>
                    </tr>
                    <tr className="font-bold text-center">
                      <th className="border border-black px-1 py-1">Book No</th>
                      <th className="border border-black px-1 py-1">Page No</th>
                      <th className="border border-black px-1 py-1">Unit Price</th>
                      <th className="border border-black px-1 py-1">Total Amt.</th>
                      <th className="border border-black px-1 py-1">Unit Price</th>
                      <th className="border border-black px-1 py-1">Total Amt.</th>
                    </tr>
                    <tr className="font-bold text-center">
                      <th className="border border-black px-1 py-1">I</th>
                      <th className="border border-black px-1 py-1">II</th>
                      <th className="border border-black px-1 py-1"></th>
                      <th className="border border-black px-1 py-1"></th>
                      <th className="border border-black px-1 py-1">III</th>
                      <th className="border border-black px-1 py-1">IV</th>
                      <th className="border border-black px-1 py-1">V</th>
                      <th className="border border-black px-1 py-1">VI (IV x V)</th>
                      <th className="border border-black px-1 py-1">VII</th>
                      <th className="border border-black px-1 py-1">VIII (IV x VII)</th>
                      <th className="border border-black px-1 py-1"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const sharedMb = usesSharedMeasurementBook(previewBill);
                      return previewBill.items.map((item, idx) => (
                        <tr key={idx}>
                          <td className="border border-black px-1 py-1 text-center">{item.slNo}</td>
                          <td className="border border-black px-1.5 py-1 text-left whitespace-pre-line">
                            {item.description}
                          </td>
                          {sharedMb ? (
                            idx === 0 && (
                              <>
                                <td
                                  rowSpan={previewBill.items.length}
                                  className="border border-black px-1 py-2 text-center align-middle"
                                >
                                  {previewBill.bookNo && (
                                    <span className="inline-block font-bold [writing-mode:vertical-rl] rotate-180 whitespace-nowrap">
                                      {previewBill.bookNo}
                                    </span>
                                  )}
                                </td>
                                <td
                                  rowSpan={previewBill.items.length}
                                  className="border border-black px-1 py-2 text-center align-middle"
                                >
                                  {previewBill.pageNo && (
                                    <span className="inline-block font-bold [writing-mode:vertical-rl] rotate-180 whitespace-nowrap">
                                      {previewBill.pageNo}
                                    </span>
                                  )}
                                </td>
                              </>
                            )
                          ) : (
                            <>
                              <td className="border border-black px-1 py-1 text-center">
                                {item.bookNo || previewBill.bookNo || ''}
                              </td>
                              <td className="border border-black px-1 py-1 text-center">
                                {item.pageNo || previewBill.pageNo || ''}
                              </td>
                            </>
                          )}
                          <td className="border border-black px-1 py-1 text-center">
                            {item.unit || '-'}
                          </td>
                          <td className="border border-black px-1 py-1 text-center tabular-nums">
                            {item.qty}
                          </td>
                          <td className="border border-black px-1.5 py-1 text-right tabular-nums">
                            {formatBillInr(item.supplyUnitPrice)}
                          </td>
                          <td className="border border-black px-1.5 py-1 text-right tabular-nums">
                            {formatBillInr(item.supplyTotalAmount)}
                          </td>
                          <td className="border border-black px-1.5 py-1 text-right tabular-nums">
                            {formatBillInr(item.erectionUnitPrice)}
                          </td>
                          <td className="border border-black px-1.5 py-1 text-right tabular-nums">
                            {formatBillInr(item.erectionTotalAmount)}
                          </td>
                          <td className="border border-black px-1.5 py-1 text-right tabular-nums">
                            {formatBillInr(item.totalAmount)}
                          </td>
                        </tr>
                      ));
                    })()}
                  </tbody>
                </table>

                {/* Bottom Summary, Words & Signature Box (No footer below) */}
                <div className="border-[1.5px] border-black border-t-0">
                  <div className="flex justify-end">
                    <table className="w-[19%] border-collapse text-[10.5px] font-bold">
                      <tbody>
                        <tr>
                          <td className="border-l border-b border-black px-1.5 py-1 w-1/2">
                            Total
                          </td>
                          <td className="border-l border-b border-black px-1.5 py-1 text-right tabular-nums">
                            {formatBillInr(previewBill.subTotal)}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-l border-b border-black px-1.5 py-1">
                            CGST {previewBill.cgstRate}%
                          </td>
                          <td className="border-l border-b border-black px-1.5 py-1 text-right tabular-nums">
                            {formatBillInr(previewBill.cgstAmount)}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-l border-b border-black px-1.5 py-1">
                            SGST {previewBill.sgstRate}%
                          </td>
                          <td className="border-l border-b border-black px-1.5 py-1 text-right tabular-nums">
                            {formatBillInr(previewBill.sgstAmount)}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-l border-b border-black px-1.5 py-1">
                            Total Amt.
                          </td>
                          <td className="border-l border-b border-black px-1.5 py-1 text-right tabular-nums">
                            {formatBillInr(previewBill.totalAmount)}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-l border-b border-black px-1.5 py-1">SAY</td>
                          <td className="border-l border-b border-black px-1.5 py-1 text-right tabular-nums">
                            {formatBillInr(previewBill.roundedOffTotal)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="text-center font-bold text-[11.5px] py-4 px-6">
                    {formatBillRupeesWords(previewBill.roundedOffTotal, previewBill.amountInWords)}
                  </div>

                  <div className="flex justify-end pr-24 pb-5 pt-2">
                    <div className="font-bold text-[11.5px] space-y-5 min-w-[210px]">
                      <div>For M/S SHIV ENTERPRISE</div>
                      <div>SIGNATURE:</div>
                      <div>SEAL</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        maxWidth="max-w-md"
        title="Delete Project Bill"
        subtitle="This action removes the bill record permanently."
      >
        {deleteTarget && (
          <div className="space-y-4 text-xs text-slate-700">
            <p>
              Are you sure you want to delete bill{' '}
              <span className="font-semibold font-mono text-slate-900">{deleteTarget.billNo}</span>{' '}
              for <span className="font-semibold text-slate-900">{deleteTarget.nameOfWork}</span>?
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
                {deleting ? 'Deleting...' : 'Delete Bill'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
