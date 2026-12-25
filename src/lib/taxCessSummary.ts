import { computeApdclBillCalculation, round2 } from './validation';
import type {
  IncomeTaxRecord,
  Invoice,
  LabourCessRecord,
  WorkOrder,
} from '../types/domain';
import type { GstInvoiceScope } from './gstSummary';

const UNALLOCATED_KEY = 'UNALLOCATED';

export function getTaxCessProjectKey(workOrderNo: string): string {
  const trimmed = workOrderNo.trim();
  return trimmed ? trimmed : UNALLOCATED_KEY;
}

export function deriveFinancialYear(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec((isoDate || '').trim());
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

export interface InvoiceTaxCessRow {
  invoice: Invoice;
  projectKey: string;
  projectTitle: string;
  clientName: string;
  taxableAmount: number;
  invoiceTotal: number;
  incomeTax2Pct: number;
  labourCess1Pct: number;
  financialYear: string;
}

export interface ProjectIncomeTaxRow {
  key: string;
  workOrderId: string;
  workOrderNo: string;
  projectTitle: string;
  clientName: string;
  invoiceCount: number;
  taxableValue: number;
  invoiceTds2Pct: number;
  recordedTds: number;
  challanPaid: number;
  refundReceived: number;
  netTaxAccounted: number;
  pendingTdsToRecord: number;
  recordCount: number;
}

export interface IncomeTaxSummaryTotals {
  invoiceCount: number;
  taxableValue: number;
  invoiceTds2Pct: number;
  recordedTds: number;
  challanPaid: number;
  refundReceived: number;
  netTaxAccounted: number;
  pendingTdsToRecord: number;
  recordCount: number;
}

export interface IncomeTaxSummaryData {
  rows: ProjectIncomeTaxRow[];
  invoiceRows: InvoiceTaxCessRow[];
  records: IncomeTaxRecord[];
  totals: IncomeTaxSummaryTotals;
}

export function buildIncomeTaxSummary(params: {
  workOrders: WorkOrder[];
  invoices: Invoice[];
  incomeTaxRecords: IncomeTaxRecord[];
  invoiceScope: GstInvoiceScope;
  projectFilter?: string;
  fyFilter?: string;
  recordTypeFilter?: string;
  search?: string;
}): IncomeTaxSummaryData {
  const { workOrders, invoices, incomeTaxRecords, invoiceScope } = params;
  const projectFilter = params.projectFilter ?? 'ALL';
  const fyFilter = params.fyFilter ?? 'ALL';
  const recordTypeFilter = params.recordTypeFilter ?? 'ALL';
  const q = (params.search ?? '').trim().toLowerCase();

  const woMap = new Map<string, WorkOrder>();
  workOrders.forEach((wo) => {
    woMap.set(wo.workOrderNo.trim(), wo);
  });

  const eligibleInvoices: InvoiceTaxCessRow[] = [];
  for (const inv of invoices) {
    if (inv.status === 'Cancelled') continue;
    if (invoiceScope === 'ISSUED_PAID' && inv.status !== 'Issued' && inv.status !== 'Paid') {
      continue;
    }
    if (invoiceScope === 'PAID_ONLY' && inv.status !== 'Paid') {
      continue;
    }
    const pKey = getTaxCessProjectKey(inv.workOrderNo);
    if (projectFilter !== 'ALL' && pKey !== projectFilter) continue;
    const fy = deriveFinancialYear(inv.invoiceDate);
    if (fyFilter !== 'ALL' && fy !== fyFilter) continue;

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
        fy,
        inv.status,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) continue;
    }

    const totalAmount = round2(inv.roundedOffTotal || inv.totalInvoiceValue);
    const calc = computeApdclBillCalculation({
      totalTaxableAmount: inv.totalTaxableAmount,
      totalCgstAmount: inv.totalCgstAmount,
      totalSgstAmount: inv.totalSgstAmount,
      totalAmount,
    });
    eligibleInvoices.push({
      invoice: inv,
      projectKey: pKey,
      projectTitle,
      clientName,
      taxableAmount: calc.taxableAmount,
      invoiceTotal: calc.totalAmount,
      incomeTax2Pct: calc.incomeTax,
      labourCess1Pct: calc.labourCess,
      financialYear: fy,
    });
  }

  const eligibleRecords = incomeTaxRecords.filter((rec) => {
    const pKey = getTaxCessProjectKey(rec.workOrderNo);
    if (projectFilter !== 'ALL' && pKey !== projectFilter) return false;
    const fy = (rec.financialYear || deriveFinancialYear(rec.recordDate)).trim();
    if (fyFilter !== 'ALL' && fy !== fyFilter) return false;
    if (recordTypeFilter !== 'ALL' && rec.recordType !== recordTypeFilter) return false;
    if (q) {
      const wo = woMap.get(rec.workOrderNo.trim());
      const haystack = [
        rec.workOrderNo,
        wo?.title ?? '',
        wo?.clientName ?? '',
        rec.recordType,
        rec.challanOrCertNo,
        rec.panOrTan,
        rec.financialYear,
        rec.paymentMode,
        rec.bankAccountName ?? '',
        rec.remarks,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const rowMap = new Map<string, ProjectIncomeTaxRow>();
  const getOrCreateRow = (rawWoNo: string): ProjectIncomeTaxRow => {
    const key = getTaxCessProjectKey(rawWoNo);
    const existing = rowMap.get(key);
    if (existing) return existing;
    const wo = key === UNALLOCATED_KEY ? undefined : woMap.get(key);
    const created: ProjectIncomeTaxRow = {
      key,
      workOrderId: wo?.id ?? '',
      workOrderNo: key === UNALLOCATED_KEY ? 'General / Unallocated' : key,
      projectTitle:
        key === UNALLOCATED_KEY ? 'Unallocated Entries' : (wo?.title ?? 'Project / Work Order'),
      clientName: wo?.clientName ?? '',
      invoiceCount: 0,
      taxableValue: 0,
      invoiceTds2Pct: 0,
      recordedTds: 0,
      challanPaid: 0,
      refundReceived: 0,
      netTaxAccounted: 0,
      pendingTdsToRecord: 0,
      recordCount: 0,
    };
    rowMap.set(key, created);
    return created;
  };

  for (const item of eligibleInvoices) {
    const row = getOrCreateRow(item.invoice.workOrderNo);
    if (!row.clientName && item.clientName) {
      row.clientName = item.clientName;
    }
    row.invoiceCount += 1;
    row.taxableValue = round2(row.taxableValue + item.taxableAmount);
    row.invoiceTds2Pct = round2(row.invoiceTds2Pct + item.incomeTax2Pct);
  }

  for (const rec of eligibleRecords) {
    const row = getOrCreateRow(rec.workOrderNo);
    const amt = round2(Number(rec.amount) || 0);
    if (rec.recordType === 'TDS Deducted (Invoice)') {
      row.recordedTds = round2(row.recordedTds + amt);
    } else if (
      rec.recordType === 'Challan / Advance Tax' ||
      rec.recordType === 'Self-Assessment Tax'
    ) {
      row.challanPaid = round2(row.challanPaid + amt);
    } else if (rec.recordType === 'Refund Received') {
      row.refundReceived = round2(row.refundReceived + amt);
    }
    row.recordCount += 1;
  }

  const rows = Array.from(rowMap.values())
    .map((r) => {
      const netTaxAccounted = round2(r.recordedTds + r.challanPaid - r.refundReceived);
      const pendingTdsToRecord = round2(Math.max(0, r.invoiceTds2Pct - r.recordedTds));
      return {
        ...r,
        netTaxAccounted,
        pendingTdsToRecord,
      };
    })
    .sort((a, b) => {
      if (a.key === UNALLOCATED_KEY) return 1;
      if (b.key === UNALLOCATED_KEY) return -1;
      return b.pendingTdsToRecord - a.pendingTdsToRecord || b.invoiceTds2Pct - a.invoiceTds2Pct;
    });

  const totals: IncomeTaxSummaryTotals = {
    invoiceCount: rows.reduce((s, r) => s + r.invoiceCount, 0),
    taxableValue: round2(rows.reduce((s, r) => s + r.taxableValue, 0)),
    invoiceTds2Pct: round2(rows.reduce((s, r) => s + r.invoiceTds2Pct, 0)),
    recordedTds: round2(rows.reduce((s, r) => s + r.recordedTds, 0)),
    challanPaid: round2(rows.reduce((s, r) => s + r.challanPaid, 0)),
    refundReceived: round2(rows.reduce((s, r) => s + r.refundReceived, 0)),
    netTaxAccounted: round2(rows.reduce((s, r) => s + r.netTaxAccounted, 0)),
    pendingTdsToRecord: round2(rows.reduce((s, r) => s + r.pendingTdsToRecord, 0)),
    recordCount: rows.reduce((s, r) => s + r.recordCount, 0),
  };

  return {
    rows,
    invoiceRows: [...eligibleInvoices].sort((a, b) =>
      b.invoice.invoiceDate.localeCompare(a.invoice.invoiceDate),
    ),
    records: [...eligibleRecords].sort((a, b) => b.recordDate.localeCompare(a.recordDate)),
    totals,
  };
}

export interface ProjectLabourCessRow {
  key: string;
  workOrderId: string;
  workOrderNo: string;
  projectTitle: string;
  clientName: string;
  invoiceCount: number;
  grossBillValue: number;
  invoiceCess1Pct: number;
  recordedCess: number;
  challanDeposited: number;
  refundReceived: number;
  netCessAccounted: number;
  pendingCessToRecord: number;
  recordCount: number;
}

export interface LabourCessSummaryTotals {
  invoiceCount: number;
  grossBillValue: number;
  invoiceCess1Pct: number;
  recordedCess: number;
  challanDeposited: number;
  refundReceived: number;
  netCessAccounted: number;
  pendingCessToRecord: number;
  recordCount: number;
}

export interface LabourCessSummaryData {
  rows: ProjectLabourCessRow[];
  invoiceRows: InvoiceTaxCessRow[];
  records: LabourCessRecord[];
  totals: LabourCessSummaryTotals;
}

export function buildLabourCessSummary(params: {
  workOrders: WorkOrder[];
  invoices: Invoice[];
  labourCessRecords: LabourCessRecord[];
  invoiceScope: GstInvoiceScope;
  projectFilter?: string;
  fyFilter?: string;
  recordTypeFilter?: string;
  search?: string;
}): LabourCessSummaryData {
  const { workOrders, invoices, labourCessRecords, invoiceScope } = params;
  const projectFilter = params.projectFilter ?? 'ALL';
  const fyFilter = params.fyFilter ?? 'ALL';
  const recordTypeFilter = params.recordTypeFilter ?? 'ALL';
  const q = (params.search ?? '').trim().toLowerCase();

  const woMap = new Map<string, WorkOrder>();
  workOrders.forEach((wo) => {
    woMap.set(wo.workOrderNo.trim(), wo);
  });

  const eligibleInvoices: InvoiceTaxCessRow[] = [];
  for (const inv of invoices) {
    if (inv.status === 'Cancelled') continue;
    if (invoiceScope === 'ISSUED_PAID' && inv.status !== 'Issued' && inv.status !== 'Paid') {
      continue;
    }
    if (invoiceScope === 'PAID_ONLY' && inv.status !== 'Paid') {
      continue;
    }
    const pKey = getTaxCessProjectKey(inv.workOrderNo);
    if (projectFilter !== 'ALL' && pKey !== projectFilter) continue;
    const fy = deriveFinancialYear(inv.invoiceDate);
    if (fyFilter !== 'ALL' && fy !== fyFilter) continue;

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
        fy,
        inv.status,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) continue;
    }

    const totalAmount = round2(inv.roundedOffTotal || inv.totalInvoiceValue);
    const calc = computeApdclBillCalculation({
      totalTaxableAmount: inv.totalTaxableAmount,
      totalCgstAmount: inv.totalCgstAmount,
      totalSgstAmount: inv.totalSgstAmount,
      totalAmount,
    });
    eligibleInvoices.push({
      invoice: inv,
      projectKey: pKey,
      projectTitle,
      clientName,
      taxableAmount: calc.taxableAmount,
      invoiceTotal: calc.totalAmount,
      incomeTax2Pct: calc.incomeTax,
      labourCess1Pct: calc.labourCess,
      financialYear: fy,
    });
  }

  const eligibleRecords = labourCessRecords.filter((rec) => {
    const pKey = getTaxCessProjectKey(rec.workOrderNo);
    if (projectFilter !== 'ALL' && pKey !== projectFilter) return false;
    const fy = (rec.financialYear || deriveFinancialYear(rec.recordDate)).trim();
    if (fyFilter !== 'ALL' && fy !== fyFilter) return false;
    if (recordTypeFilter !== 'ALL' && rec.recordType !== recordTypeFilter) return false;
    if (q) {
      const wo = woMap.get(rec.workOrderNo.trim());
      const haystack = [
        rec.workOrderNo,
        wo?.title ?? '',
        wo?.clientName ?? '',
        rec.recordType,
        rec.challanOrRefNo,
        rec.departmentName,
        rec.financialYear,
        rec.paymentMode,
        rec.bankAccountName ?? '',
        rec.remarks,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const rowMap = new Map<string, ProjectLabourCessRow>();
  const getOrCreateRow = (rawWoNo: string): ProjectLabourCessRow => {
    const key = getTaxCessProjectKey(rawWoNo);
    const existing = rowMap.get(key);
    if (existing) return existing;
    const wo = key === UNALLOCATED_KEY ? undefined : woMap.get(key);
    const created: ProjectLabourCessRow = {
      key,
      workOrderId: wo?.id ?? '',
      workOrderNo: key === UNALLOCATED_KEY ? 'General / Unallocated' : key,
      projectTitle:
        key === UNALLOCATED_KEY ? 'Unallocated Entries' : (wo?.title ?? 'Project / Work Order'),
      clientName: wo?.clientName ?? '',
      invoiceCount: 0,
      grossBillValue: 0,
      invoiceCess1Pct: 0,
      recordedCess: 0,
      challanDeposited: 0,
      refundReceived: 0,
      netCessAccounted: 0,
      pendingCessToRecord: 0,
      recordCount: 0,
    };
    rowMap.set(key, created);
    return created;
  };

  for (const item of eligibleInvoices) {
    const row = getOrCreateRow(item.invoice.workOrderNo);
    if (!row.clientName && item.clientName) {
      row.clientName = item.clientName;
    }
    row.invoiceCount += 1;
    row.grossBillValue = round2(row.grossBillValue + item.invoiceTotal);
    row.invoiceCess1Pct = round2(row.invoiceCess1Pct + item.labourCess1Pct);
  }

  for (const rec of eligibleRecords) {
    const row = getOrCreateRow(rec.workOrderNo);
    const amt = round2(Number(rec.amount) || 0);
    if (rec.recordType === 'Cess Deducted (Invoice)') {
      row.recordedCess = round2(row.recordedCess + amt);
    } else if (rec.recordType === 'Challan / Dept Deposit') {
      row.challanDeposited = round2(row.challanDeposited + amt);
    } else if (rec.recordType === 'Adjustment / Refund') {
      row.refundReceived = round2(row.refundReceived + amt);
    }
    row.recordCount += 1;
  }

  const rows = Array.from(rowMap.values())
    .map((r) => {
      const netCessAccounted = round2(r.recordedCess + r.challanDeposited - r.refundReceived);
      const pendingCessToRecord = round2(
        Math.max(0, r.invoiceCess1Pct - (r.recordedCess + r.challanDeposited)),
      );
      return {
        ...r,
        netCessAccounted,
        pendingCessToRecord,
      };
    })
    .sort((a, b) => {
      if (a.key === UNALLOCATED_KEY) return 1;
      if (b.key === UNALLOCATED_KEY) return -1;
      return b.pendingCessToRecord - a.pendingCessToRecord || b.invoiceCess1Pct - a.invoiceCess1Pct;
    });

  const totals: LabourCessSummaryTotals = {
    invoiceCount: rows.reduce((s, r) => s + r.invoiceCount, 0),
    grossBillValue: round2(rows.reduce((s, r) => s + r.grossBillValue, 0)),
    invoiceCess1Pct: round2(rows.reduce((s, r) => s + r.invoiceCess1Pct, 0)),
    recordedCess: round2(rows.reduce((s, r) => s + r.recordedCess, 0)),
    challanDeposited: round2(rows.reduce((s, r) => s + r.challanDeposited, 0)),
    refundReceived: round2(rows.reduce((s, r) => s + r.refundReceived, 0)),
    netCessAccounted: round2(rows.reduce((s, r) => s + r.netCessAccounted, 0)),
    pendingCessToRecord: round2(rows.reduce((s, r) => s + r.pendingCessToRecord, 0)),
    recordCount: rows.reduce((s, r) => s + r.recordCount, 0),
  };

  return {
    rows,
    invoiceRows: [...eligibleInvoices].sort((a, b) =>
      b.invoice.invoiceDate.localeCompare(a.invoice.invoiceDate),
    ),
    records: [...eligibleRecords].sort((a, b) => b.recordDate.localeCompare(a.recordDate)),
    totals,
  };
}
