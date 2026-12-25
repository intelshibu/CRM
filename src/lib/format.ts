import type { CurrencyCode } from '../types/domain';

const CURRENCY_LOCALES: Record<CurrencyCode, string> = {
  INR: 'en-IN',
  USD: 'en-US',
  EUR: 'de-DE',
  GBP: 'en-GB',
};

const PDF_CURRENCY_PREFIX: Record<CurrencyCode, string> = {
  INR: 'INR ',
  USD: '$',
  EUR: 'EUR ',
  GBP: 'GBP ',
};

export function formatCurrency(amount: number, currency: CurrencyCode = 'INR'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat(CURRENCY_LOCALES[currency], {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatRoundedCurrency(amount: number, currency: CurrencyCode = 'INR'): string {
  const safe = Math.round(Number.isFinite(amount) ? amount : 0);
  return new Intl.NumberFormat(CURRENCY_LOCALES[currency], {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(safe);
}

export function formatRoundedCurrencyWithDecimals(
  amount: number,
  currency: CurrencyCode = 'INR',
): string {
  const safe = Math.round(Number.isFinite(amount) ? amount : 0);
  return formatCurrency(safe, currency);
}

/**
 * Formats numbers cleanly for jsPDF (Helvetica standard font does not support ₹ glyph).
 */
export function formatPdfCurrency(amount: number, currency: CurrencyCode = 'INR'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat(CURRENCY_LOCALES[currency], {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
  return `${PDF_CURRENCY_PREFIX[currency]}${formatted}`;
}

export function formatNumber(val: number): string {
  const safe = Number.isFinite(val) ? val : 0;
  return new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 2,
  }).format(safe);
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigitWords(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return `${TENS[t]}${o > 0 ? ` ${ONES[o]}` : ''}`;
}

function threeDigitWords(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(`${ONES[h]} Hundred`);
  if (rem > 0) parts.push(twoDigitWords(rem));
  return parts.join(' ');
}

/**
 * Converts a rounded rupee amount into Indian numbering system words
 * e.g. 581089 -> "(Rupees Five Lakh Eighty One Thousand and Eighty Nine) Only"
 */
export function numberToIndianRupeesWords(amount: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(amount) ? amount : 0));
  if (safe === 0) return '(Rupees Zero) Only';

  let remaining = safe;
  const crores = Math.floor(remaining / 10000000);
  remaining %= 10000000;
  const lakhs = Math.floor(remaining / 100000);
  remaining %= 100000;
  const thousands = Math.floor(remaining / 1000);
  remaining %= 1000;
  const hundredsPart = remaining;

  const parts: string[] = [];
  if (crores > 0) {
    parts.push(`${crores >= 100 ? numberToIndianCore(crores) : twoDigitWords(crores)} Crore`);
  }
  if (lakhs > 0) parts.push(`${twoDigitWords(lakhs)} Lakh`);
  if (thousands > 0) parts.push(`${twoDigitWords(thousands)} Thousand`);
  if (hundredsPart > 0) {
    if (parts.length > 0 && hundredsPart < 100) {
      parts.push(`and ${twoDigitWords(hundredsPart)}`);
    } else {
      parts.push(threeDigitWords(hundredsPart));
    }
  }
  return `(Rupees ${parts.join(' ')}) Only`;
}

function numberToIndianCore(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const out: string[] = [];
  if (h > 0) out.push(`${ONES[h]} Hundred`);
  if (rem > 0) out.push(twoDigitWords(rem));
  return out.join(' ');
}
