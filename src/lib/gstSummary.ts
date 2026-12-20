import { round2 } from './validation';
import type { Invoice, VendorTransaction, WorkOrder } from '../types/domain';

export type GstInvoiceScope = 'ACTIVE' | 'ISSUED_PAID';

export interface ProjectGstRow {
  key: string;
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
}

export interface GstSummaryData {
  rows: ProjectGstRow[];
  outputInvoices: Invoice[];
  inputPurchases: VendorTransaction[];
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
  invoiceScope: GstInvoiceScope;
  projectFilter?: string;
  search?: string;
}): GstSummaryData {
  const { workOrders, invoices, vendorTransactions, invoiceScope } = params;
  const projectFilter = params.projectFilter ?? 'ALL';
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

  const rowMap = new Map<string, ProjectGstRow>();

  const getOrCreateRow = (rawWoNo: string): ProjectGstRow => {
    const key = getGstProjectKey(rawWoNo);
    const existing = rowMap.get(key);
    if (existing) return existing;
    const wo = key === UNALLOCATED_KEY ? undefined : woMap.get(key);
    const created: ProjectGstRow = {
      key,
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

  const rows = Array.from(rowMap.values())
    .map((r) => ({
      ...r,
      netGst: round2(r.outputGst - r.inputGst),
    }))
    .sort((a, b) => {
      if (a.key === UNALLOCATED_KEY) return 1;
      if (b.key === UNALLOCATED_KEY) return -1;
      return b.outputGst + b.inputGst - (a.outputGst + a.inputGst);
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
  };

  return {
    rows,
    outputInvoices: [...eligibleInvoices].sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate)),
    inputPurchases: [...eligiblePurchases].sort((a, b) => b.txDate.localeCompare(a.txDate)),
    totals,
  };
}
