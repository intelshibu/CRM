import type { CircleName, Invoice, SecurityDeposit } from '../types/domain';
import { todayIsoDate } from './format';

export function coerceCircleName(val: unknown): CircleName {
  if (val === 'GEC-I' || val === 'GEC-II') return val;
  return '';
}

export function inferCircleFromInvoice(
  inv: Pick<Invoice, 'billedToName' | 'billedToAddress'>,
): CircleName {
  const name = (inv.billedToName || '').toUpperCase();
  const addr = (inv.billedToAddress || '').toUpperCase();
  if (
    name.includes('GEC-II') ||
    name.includes('GEC-2') ||
    addr.includes('CIRCLE - II') ||
    addr.includes('JALUKBARI')
  ) {
    return 'GEC-II';
  }
  if (
    name.includes('GEC-I') ||
    name.includes('GEC-1') ||
    addr.includes('CIRCLE - I')
  ) {
    return 'GEC-I';
  }
  return '';
}

export function getCircleRetentionMonths(circleName: CircleName): number | null {
  if (circleName === 'GEC-I') return 12; // 1 year
  if (circleName === 'GEC-II') return 18; // 1.5 years
  return null;
}

export function getCircleRetentionLabel(circleName: CircleName): string {
  if (circleName === 'GEC-I') return '1 Yr';
  if (circleName === 'GEC-II') return '1.5 Yr';
  return '—';
}

export function addMonthsToIsoDate(isoDate: string, months: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const [yStr, mStr, dStr] = isoDate.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const day = Number(dStr);
  if (!Number.isFinite(year) || !Number.isFinite(monthIdx) || !Number.isFinite(day)) return '';

  const totalMonths = year * 12 + monthIdx + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIdx = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIdx + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);
  const mm = String(targetMonthIdx + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${targetYear}-${mm}-${dd}`;
}

export function diffDaysBetweenIso(fromIso: string, toIso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso)) return null;
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.round((toMs - fromMs) / 86400000);
}

export function findMatchingInvoiceForSd(
  target: Pick<SecurityDeposit, 'workOrderId' | 'workOrderNo' | 'poNumber'>,
  invoices: Invoice[],
): Invoice | null {
  const targetPo = target.poNumber.trim().toLowerCase();
  const targetWoId = target.workOrderId.trim();
  const targetWoNo = target.workOrderNo.trim().toLowerCase();

  if (!targetPo && !targetWoId && !targetWoNo) return null;

  const activeInvoices = invoices.filter((inv) => inv.status !== 'Cancelled');
  const pool = activeInvoices.length > 0 ? activeInvoices : invoices;

  const scored: { inv: Invoice; score: number }[] = [];
  for (const inv of pool) {
    let score = 0;
    const invPo = inv.poNo.trim().toLowerCase();
    const invWoId = inv.workOrderId.trim();
    const invWoNo = inv.workOrderNo.trim().toLowerCase();

    if (targetPo && invPo && invPo === targetPo) score += 4;
    if (targetWoId && invWoId && invWoId === targetWoId) score += 3;
    if (targetWoNo && invWoNo && invWoNo === targetWoNo) score += 2;
    if (score === 0) continue;

    if (inv.dateOfCompletion) score += 10;
    scored.push({ inv, score });
  }

  if (scored.length === 0) return null;

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const compCmp = (b.inv.dateOfCompletion || '').localeCompare(a.inv.dateOfCompletion || '');
    if (compCmp !== 0) return compCmp;
    return (b.inv.invoiceDate || '').localeCompare(a.inv.invoiceDate || '');
  });

  return scored[0].inv;
}

export function getInvoiceBillAmount(inv: Invoice | null | undefined): number {
  if (!inv) return 0;
  if (inv.roundedOffTotal > 0) return inv.roundedOffTotal;
  if (inv.totalInvoiceValue > 0) return inv.totalInvoiceValue;
  return inv.totalTaxableAmount > 0 ? inv.totalTaxableAmount : 0;
}

export type SdReminderState =
  | 'released'
  | 'forfeited'
  | 'due'
  | 'soon'
  | 'upcoming'
  | 'missing-circle'
  | 'missing-completion';

export interface SdWithdrawalReminder {
  circleName: CircleName;
  completionDate: string;
  completionSource: 'invoice' | 'manual' | 'none';
  matchedInvoiceNo: string;
  retentionLabel: string;
  dueDate: string;
  daysRemaining: number | null;
  state: SdReminderState;
  label: string;
}

export function computeSdWithdrawalReminder(
  entry: Pick<
    SecurityDeposit,
    'workOrderId' | 'workOrderNo' | 'poNumber' | 'circleName' | 'completionDate' | 'status'
  >,
  invoices: Invoice[],
  todayIso: string = todayIsoDate(),
): SdWithdrawalReminder {
  const matchedInv = findMatchingInvoiceForSd(entry, invoices);
  const circleName: CircleName =
    coerceCircleName(entry.circleName) ||
    (matchedInv ? inferCircleFromInvoice(matchedInv) : '');

  const manualCompletion = entry.completionDate?.trim() ?? '';
  const invoiceCompletion = matchedInv?.dateOfCompletion?.trim() ?? '';
  const completionDate = manualCompletion || invoiceCompletion;
  const completionSource: 'invoice' | 'manual' | 'none' = manualCompletion
    ? 'manual'
    : invoiceCompletion
      ? 'invoice'
      : 'none';
  const matchedInvoiceNo = matchedInv?.invoiceNo ?? '';
  const retentionMonths = getCircleRetentionMonths(circleName);
  const retentionLabel = getCircleRetentionLabel(circleName);
  const dueDate =
    retentionMonths && completionDate ? addMonthsToIsoDate(completionDate, retentionMonths) : '';
  const daysRemaining = dueDate ? diffDaysBetweenIso(todayIso, dueDate) : null;

  if (entry.status === 'Released') {
    return {
      circleName,
      completionDate,
      completionSource,
      matchedInvoiceNo,
      retentionLabel,
      dueDate,
      daysRemaining,
      state: 'released',
      label: 'Released',
    };
  }

  if (entry.status === 'Forfeited') {
    return {
      circleName,
      completionDate,
      completionSource,
      matchedInvoiceNo,
      retentionLabel,
      dueDate,
      daysRemaining,
      state: 'forfeited',
      label: 'Forfeited',
    };
  }

  if (!circleName) {
    return {
      circleName,
      completionDate,
      completionSource,
      matchedInvoiceNo,
      retentionLabel,
      dueDate: '',
      daysRemaining: null,
      state: 'missing-circle',
      label: 'Select Circle (GEC-I / GEC-II)',
    };
  }

  if (!completionDate || !dueDate || daysRemaining === null) {
    return {
      circleName,
      completionDate,
      completionSource,
      matchedInvoiceNo,
      retentionLabel,
      dueDate: '',
      daysRemaining: null,
      state: 'missing-completion',
      label: 'Add Date of Completion',
    };
  }

  if (daysRemaining < 0) {
    return {
      circleName,
      completionDate,
      completionSource,
      matchedInvoiceNo,
      retentionLabel,
      dueDate,
      daysRemaining,
      state: 'due',
      label: `Ready to withdraw (${Math.abs(daysRemaining)}d overdue)`,
    };
  }

  if (daysRemaining === 0) {
    return {
      circleName,
      completionDate,
      completionSource,
      matchedInvoiceNo,
      retentionLabel,
      dueDate,
      daysRemaining,
      state: 'due',
      label: 'Due for withdrawal today',
    };
  }

  if (daysRemaining <= 30) {
    return {
      circleName,
      completionDate,
      completionSource,
      matchedInvoiceNo,
      retentionLabel,
      dueDate,
      daysRemaining,
      state: 'soon',
      label: `Withdraw soon (${daysRemaining}d left)`,
    };
  }

  return {
    circleName,
    completionDate,
    completionSource,
    matchedInvoiceNo,
    retentionLabel,
    dueDate,
    daysRemaining,
    state: 'upcoming',
    label: `${daysRemaining}d remaining`,
  };
}
