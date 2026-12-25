import { computeApdclBillCalculation, round2 } from './validation';
import type {
  GstPayment,
  GstTdsReceipt,
  Invoice,
  VendorTransaction,
  WorkOrder,
} from '../types/domain';

export type GstInvoiceScope = 'ACTIVE' | 'ISSUED_PAID' | 'PAID_ONLY';

export interface ProjectGstRow {
  key: string;
  workOrderId: string;
  workOrderNo: string;
  projectTitle: string;
  clientName: string;
  inputBase: number;
  inputGst: number;
  inputTotal: number;
  purchaseCount: number;
  outputTaxable: number;
  outputCgst: number;
  outputSgst: number;
  outputGst: number;
  outputTotal: number;
  invoiceCount: number;
  netGst: number;
  gstPaid: number;
  gstBalanceDue: number;
  paymentCount: number;
}

export interface GstSummaryTotals {
  inputBase: number;
  inputGst: number;
  inputTotal: number;
  purchaseCount: number;
  outputTaxable: number;
  outputCgst: number;
  outputSgst: number;
  outputGst: number;
  outputTotal: number;
  invoiceCount: number;
  netGst: number;
  gstPaid: number;
  gstBalanceDue: number;
  paymentCount: number;
}

export interface GstSummaryData {
  rows: ProjectGstRow[];
  outputInvoices: Invoice[];
  inputPurchases: VendorTransaction[];
  gstPayments: GstPayment[];
  totals: GstSummaryTotals;
}

const UNALLOCATED_KEY = 'UNALLOCATED';

export function getGstProjectKey(workOrderNo: string): string {
  const trimmed = workOrderNo.trim();
  return trimmed ? trimmed : UNALLOCATED_KEY;
}

export function buildGstSummary(params: {
  workOrders: WorkOrder[];
  invoices: Invoice[];
  vendorTransactions: VendorTransaction[];
  gstPayments: GstPayment[];
  invoiceScope: GstInvoiceScope;
  paidVendorPurchaseIds?: Set<string>;
  projectFilter?: string;
  vendorFilter?: string;
  vendorFilterName?: string;
  search?: string;
}): GstSummaryData {
  const {
    workOrders,
    invoices,
    vendorTransactions,
    gstPayments,
    invoiceScope,
    paidVendorPurchaseIds,
  } = params;
  const projectFilter = params.projectFilter ?? 'ALL';
  const vendorFilter = params.vendorFilter ?? 'ALL';
  const vendorFilterNameLower = (params.vendorFilterName ?? '').trim().toLowerCase();
  const q = (params.search ?? '').trim().toLowerCase();

  const woMap = new Map<string, WorkOrder>();
  workOrders.forEach((wo) => {
    woMap.set(wo.workOrderNo.trim(), wo);
  });

  const eligibleInvoices = invoices.filter((inv) => {
    if (inv.status === 'Cancelled') return false;
    if (invoiceScope === 'ISSUED_PAID' && inv.status !== 'Issued' && inv.status !== 'Paid') {
      return false;
    }
    if (invoiceScope === 'PAID_ONLY' && inv.status !== 'Paid') {
      return false;
    }
    const pKey = getGstProjectKey(inv.workOrderNo);
    if (projectFilter !== 'ALL' && pKey !== projectFilter) return false;
    if (q) {
      const wo = woMap.get(inv.workOrderNo.trim());
      const haystack = [
        inv.workOrderNo,
        wo?.title ?? '',
        inv.invoiceNo,
        inv.billedToName,
        inv.billedToGstin,
        inv.status,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const eligiblePurchases = vendorTransactions.filter((tx) => {
    if (tx.txType !== 'Purchase') return false;
    if (
      invoiceScope === 'PAID_ONLY' &&
      paidVendorPurchaseIds &&
      !paidVendorPurchaseIds.has(tx.id)
    ) {
      return false;
    }
    if (vendorFilter !== 'ALL') {
      const txVendorNameLower = tx.vendorName.trim().toLowerCase();
      const matchesVendor = vendorFilter.startsWith('name:')
        ? txVendorNameLower === vendorFilter.slice(5)
        : tx.vendorId === vendorFilter ||
          (vendorFilterNameLower !== '' && txVendorNameLower === vendorFilterNameLower);
      if (!matchesVendor) return false;
    }
    const pKey = getGstProjectKey(tx.workOrderNo);
    if (projectFilter !== 'ALL' && pKey !== projectFilter) return false;
    if (q) {
      const wo = woMap.get(tx.workOrderNo.trim());
      const haystack = [
        tx.workOrderNo,
        wo?.title ?? '',
        tx.referenceNo,
        tx.vendorName,
        tx.description,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const eligiblePayments = gstPayments.filter((p) => {
    const pKey = getGstProjectKey(p.workOrderNo);
    if (projectFilter !== 'ALL' && pKey !== projectFilter) return false;
    if (q) {
      const wo = woMap.get(p.workOrderNo.trim());
      const haystack = [
        p.workOrderNo,
        wo?.title ?? '',
        p.challanNo,
        p.paymentMode,
        p.remarks,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const rowMap = new Map<string, ProjectGstRow>();

  const getOrCreateRow = (rawWoNo: string): ProjectGstRow => {
    const key = getGstProjectKey(rawWoNo);
    const existing = rowMap.get(key);
    if (existing) return existing;
    const wo = key === UNALLOCATED_KEY ? undefined : woMap.get(key);
    const created: ProjectGstRow = {
      key,
      workOrderId: wo?.id ?? '',
      workOrderNo: key === UNALLOCATED_KEY ? 'General / Unallocated' : key,
      projectTitle:
        key === UNALLOCATED_KEY
          ? 'Unallocated Entries'
          : (wo?.title ?? 'Project / Work Order'),
      clientName: wo?.clientName ?? '',
      inputBase: 0,
      inputGst: 0,
      inputTotal: 0,
      purchaseCount: 0,
      outputTaxable: 0,
      outputCgst: 0,
      outputSgst: 0,
      outputGst: 0,
      outputTotal: 0,
      invoiceCount: 0,
      netGst: 0,
      gstPaid: 0,
      gstBalanceDue: 0,
      paymentCount: 0,
    };
    rowMap.set(key, created);
    return created;
  };

  eligiblePurchases.forEach((tx) => {
    const row = getOrCreateRow(tx.workOrderNo);
    row.inputBase = round2(row.inputBase + tx.baseAmount);
    row.inputGst = round2(row.inputGst + tx.gstAmount);
    row.inputTotal = round2(row.inputTotal + tx.amount);
    row.purchaseCount += 1;
  });

  eligibleInvoices.forEach((inv) => {
    const row = getOrCreateRow(inv.workOrderNo);
    const invGst = round2(inv.totalCgstAmount + inv.totalSgstAmount);
    row.outputTaxable = round2(row.outputTaxable + inv.totalTaxableAmount);
    row.outputCgst = round2(row.outputCgst + inv.totalCgstAmount);
    row.outputSgst = round2(row.outputSgst + inv.totalSgstAmount);
    row.outputGst = round2(row.outputGst + invGst);
    row.outputTotal = round2(row.outputTotal + inv.totalInvoiceValue);
    row.invoiceCount += 1;
  });

  eligiblePayments.forEach((p) => {
    const row = getOrCreateRow(p.workOrderNo);
    row.gstPaid = round2(row.gstPaid + p.amount);
    row.paymentCount += 1;
  });

  const rows = Array.from(rowMap.values())
    .map((r) => {
      const netGst = round2(r.outputGst - r.inputGst);
      const gstBalanceDue = round2(Math.max(0, Math.max(0, netGst) - r.gstPaid));
      return {
        ...r,
        netGst,
        gstBalanceDue,
      };
    })
    .sort((a, b) => {
      if (a.key === UNALLOCATED_KEY) return 1;
      if (b.key === UNALLOCATED_KEY) return -1;
      return b.gstBalanceDue - a.gstBalanceDue || b.outputGst + b.inputGst - (a.outputGst + a.inputGst);
    });

  const totals: GstSummaryTotals = {
    inputBase: round2(rows.reduce((s, r) => s + r.inputBase, 0)),
    inputGst: round2(rows.reduce((s, r) => s + r.inputGst, 0)),
    inputTotal: round2(rows.reduce((s, r) => s + r.inputTotal, 0)),
    purchaseCount: rows.reduce((s, r) => s + r.purchaseCount, 0),
    outputTaxable: round2(rows.reduce((s, r) => s + r.outputTaxable, 0)),
    outputCgst: round2(rows.reduce((s, r) => s + r.outputCgst, 0)),
    outputSgst: round2(rows.reduce((s, r) => s + r.outputSgst, 0)),
    outputGst: round2(rows.reduce((s, r) => s + r.outputGst, 0)),
    outputTotal: round2(rows.reduce((s, r) => s + r.outputTotal, 0)),
    invoiceCount: rows.reduce((s, r) => s + r.invoiceCount, 0),
    netGst: round2(rows.reduce((s, r) => s + r.netGst, 0)),
    gstPaid: round2(rows.reduce((s, r) => s + r.gstPaid, 0)),
    gstBalanceDue: round2(rows.reduce((s, r) => s + r.gstBalanceDue, 0)),
    paymentCount: rows.reduce((s, r) => s + r.paymentCount, 0),
  };

  return {
    rows,
    outputInvoices: [...eligibleInvoices].sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate)),
    inputPurchases: [...eligiblePurchases].sort((a, b) => b.txDate.localeCompare(a.txDate)),
    gstPayments: [...eligiblePayments].sort((a, b) => b.paymentDate.localeCompare(a.paymentDate)),
    totals,
  };
}

export interface GstTdsInvoiceRow {
  invoice: Invoice;
  projectKey: string;
  projectTitle: string;
  clientName: string;
  taxableAmount: number;
  cgstTds1Pct: number;
  sgstTds1Pct: number;
  totalTds2Pct: number;
  receivedCgst: number;
  receivedSgst: number;
  receivedTotal: number;
  pendingTotal: number;
  receipts: GstTdsReceipt[];
}

export interface GstTdsSummaryTotals {
  invoiceCount: number;
  taxableAmount: number;
  cgstTds1Pct: number;
  sgstTds1Pct: number;
  totalTds2Pct: number;
  receivedCgst: number;
  receivedSgst: number;
  receivedTotal: number;
  pendingTotal: number;
  receiptCount: number;
}

export interface GstTdsSummaryData {
  invoiceRows: GstTdsInvoiceRow[];
  receipts: GstTdsReceipt[];
  totals: GstTdsSummaryTotals;
}

export function buildGstTdsSummary(params: {
  workOrders: WorkOrder[];
  invoices: Invoice[];
  gstTdsReceipts: GstTdsReceipt[];
  invoiceScope: GstInvoiceScope;
  projectFilter?: string;
  search?: string;
}): GstTdsSummaryData {
  const { workOrders, invoices, gstTdsReceipts, invoiceScope } = params;
  const projectFilter = params.projectFilter ?? 'ALL';
  const q = (params.search ?? '').trim().toLowerCase();

  const woMap = new Map<string, WorkOrder>();
  workOrders.forEach((wo) => {
    woMap.set(wo.workOrderNo.trim(), wo);
  });

  const receiptsByInvoiceId = new Map<string, GstTdsReceipt[]>();
  const filteredReceipts: GstTdsReceipt[] = [];

  for (const r of gstTdsReceipts) {
    const pKey = getGstProjectKey(r.workOrderNo);
    if (projectFilter !== 'ALL' && pKey !== projectFilter) continue;
    const wo = woMap.get(r.workOrderNo.trim());
    if (q) {
      const haystack = [
        r.workOrderNo,
        wo?.title ?? '',
        wo?.clientName ?? '',
        r.invoiceNo,
        r.portalReferenceNo,
        r.remarks,
        r.receivedDate,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) continue;
    }
    filteredReceipts.push(r);
    if (r.invoiceId) {
      const existing = receiptsByInvoiceId.get(r.invoiceId) ?? [];
      existing.push(r);
      receiptsByInvoiceId.set(r.invoiceId, existing);
    }
  }

  const invoiceRows: GstTdsInvoiceRow[] = [];
  for (const inv of invoices) {
    if (inv.status === 'Cancelled') continue;
    if (invoiceScope === 'ISSUED_PAID' && inv.status !== 'Issued' && inv.status !== 'Paid') {
      continue;
    }
    if (invoiceScope === 'PAID_ONLY' && inv.status !== 'Paid') {
      continue;
    }
    const pKey = getGstProjectKey(inv.workOrderNo);
    if (projectFilter !== 'ALL' && pKey !== projectFilter) continue;

    const wo = woMap.get(inv.workOrderNo.trim());
    const projectTitle =
      pKey === UNALLOCATED_KEY ? 'Unallocated Entries' : (wo?.title ?? 'Project / Work Order');
    const clientName = wo?.clientName || inv.billedToName || '';

    if (q) {
      const haystack = [
        inv.workOrderNo,
        projectTitle,
        clientName,
        inv.invoiceNo,
        inv.billedToName,
        inv.billedToGstin,
        inv.status,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) continue;
    }

    const calc = computeApdclBillCalculation({
      totalTaxableAmount: inv.totalTaxableAmount,
      totalCgstAmount: inv.totalCgstAmount,
      totalSgstAmount: inv.totalSgstAmount,
      totalAmount: inv.roundedOffTotal || inv.totalInvoiceValue,
    });
    const linkedReceipts = (receiptsByInvoiceId.get(inv.id) ?? []).sort((a, b) =>
      b.receivedDate.localeCompare(a.receivedDate),
    );
    const receivedCgst = round2(linkedReceipts.reduce((s, r) => s + r.cgstTdsAmount, 0));
    const receivedSgst = round2(linkedReceipts.reduce((s, r) => s + r.sgstTdsAmount, 0));
    const receivedTotal = round2(linkedReceipts.reduce((s, r) => s + r.amount, 0));
    const totalTds2Pct = round2(calc.cgstTds + calc.sgstTds);
    const pendingTotal = round2(Math.max(0, totalTds2Pct - receivedTotal));

    invoiceRows.push({
      invoice: inv,
      projectKey: pKey,
      projectTitle,
      clientName,
      taxableAmount: calc.taxableAmount,
      cgstTds1Pct: calc.cgstTds,
      sgstTds1Pct: calc.sgstTds,
      totalTds2Pct,
      receivedCgst,
      receivedSgst,
      receivedTotal,
      pendingTotal,
      receipts: linkedReceipts,
    });
  }

  invoiceRows.sort((a, b) => b.invoice.invoiceDate.localeCompare(a.invoice.invoiceDate));
  filteredReceipts.sort((a, b) => b.receivedDate.localeCompare(a.receivedDate));

  const receivedCgst = round2(filteredReceipts.reduce((s, r) => s + r.cgstTdsAmount, 0));
  const receivedSgst = round2(filteredReceipts.reduce((s, r) => s + r.sgstTdsAmount, 0));
  const receivedTotal = round2(filteredReceipts.reduce((s, r) => s + r.amount, 0));
  const cgstTds1Pct = round2(invoiceRows.reduce((s, r) => s + r.cgstTds1Pct, 0));
  const sgstTds1Pct = round2(invoiceRows.reduce((s, r) => s + r.sgstTds1Pct, 0));
  const totalTds2Pct = round2(cgstTds1Pct + sgstTds1Pct);

  return {
    invoiceRows,
    receipts: filteredReceipts,
    totals: {
      invoiceCount: invoiceRows.length,
      taxableAmount: round2(invoiceRows.reduce((s, r) => s + r.taxableAmount, 0)),
      cgstTds1Pct,
      sgstTds1Pct,
      totalTds2Pct,
      receivedCgst,
      receivedSgst,
      receivedTotal,
      pendingTotal: round2(Math.max(0, totalTds2Pct - receivedTotal)),
      receiptCount: filteredReceipts.length,
    },
  };
}
