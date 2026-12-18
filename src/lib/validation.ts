// Validation boundaries and patterns synced verbatim with firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  id: { minLength: 1, maxLength: 128, pattern: /^[a-zA-Z0-9_-]+$/ },
  date: { minLength: 10, maxLength: 10, pattern: /^\d{4}-\d{2}-\d{2}$/ },
  optionalDate: { minLength: 0, maxLength: 10, pattern: /^(\d{4}-\d{2}-\d{2})?$/ },
  WorkspaceProfile: {
    companyName: { minLength: 1, maxLength: 120 },
    companyAddress: { minLength: 0, maxLength: 240 },
    currencyCodes: ['INR', 'USD', 'EUR', 'GBP'] as const,
  },
  WorkOrder: {
    workOrderNo: { minLength: 1, maxLength: 64 },
    poNumber: { minLength: 0, maxLength: 64 },
    title: { minLength: 1, maxLength: 160 },
    clientName: { minLength: 1, maxLength: 120 },
    statuses: ['Active', 'On Hold', 'Completed', 'Cancelled'] as const,
    notes: { minLength: 0, maxLength: 500 },
  },
  PurchaseOrder: {
    workOrderNo: { minLength: 1, maxLength: 64 },
    poNumber: { minLength: 1, maxLength: 64 },
    description: { minLength: 0, maxLength: 300 },
    statuses: ['Issued', 'In Progress', 'Fulfilled', 'Cancelled'] as const,
  },
  EarnestMoney: {
    workOrderNo: { minLength: 1, maxLength: 64 },
    instrumentNo: { minLength: 1, maxLength: 64 },
    statuses: ['Held', 'Partially Withdrawn', 'Withdrawn', 'Forfeited'] as const,
    remarks: { minLength: 0, maxLength: 300 },
  },
  InventoryItem: {
    sku: { minLength: 1, maxLength: 48 },
    name: { minLength: 1, maxLength: 120 },
    category: { minLength: 1, maxLength: 64 },
    unit: { minLength: 1, maxLength: 24 },
    workOrderNo: { minLength: 0, maxLength: 64 },
  },
  LabourPayment: {
    workOrderNo: { minLength: 1, maxLength: 64 },
    workerName: { minLength: 1, maxLength: 120 },
    trade: { minLength: 1, maxLength: 64 },
    paymentModes: ['Bank Transfer', 'UPI', 'Cash', 'Cheque'] as const,
    voucherNo: { minLength: 0, maxLength: 64 },
    balanceVoucherNo: { minLength: 0, maxLength: 64 },
    maxBalancePayments: 10,
  },
  Vendor: {
    vendorName: { minLength: 1, maxLength: 120 },
    contactPerson: { minLength: 0, maxLength: 100 },
    phone: { minLength: 0, maxLength: 32 },
    category: { minLength: 1, maxLength: 64 },
    gstOrTaxId: { minLength: 0, maxLength: 48 },
  },
  VendorTransaction: {
    vendorName: { minLength: 1, maxLength: 120 },
    workOrderNo: { minLength: 0, maxLength: 64 },
    txTypes: ['Purchase', 'Payment'] as const,
    referenceNo: { minLength: 1, maxLength: 64 },
    paymentMode: { minLength: 1, maxLength: 32 },
    description: { minLength: 0, maxLength: 300 },
  },
  SecurityDeposit: {
    workOrderNo: { minLength: 0, maxLength: 64 },
    poNumber: { minLength: 0, maxLength: 64 },
    subDivisionName: { minLength: 0, maxLength: 160 },
    cbNo: { minLength: 0, maxLength: 64 },
    mbPageNo: { minLength: 0, maxLength: 64 },
    statuses: ['Held', 'Released', 'Forfeited'] as const,
    remarks: { minLength: 0, maxLength: 300 },
  },
  ProjectExpense: {
    workOrderNo: { minLength: 0, maxLength: 64 },
    category: { minLength: 1, maxLength: 64 },
    categories: [
      'Material Purchase',
      'Site Fuel & Transport',
      'Equipment Rental',
      'Subcontractor',
      'Site Utilities',
      'Testing & Permits',
      'Office & Admin',
      'Miscellaneous',
    ] as const,
    title: { minLength: 1, maxLength: 160 },
    paidTo: { minLength: 0, maxLength: 120 },
    paymentModes: ['Bank Transfer', 'UPI', 'Cash', 'Cheque'] as const,
    voucherNo: { minLength: 0, maxLength: 64 },
    remarks: { minLength: 0, maxLength: 300 },
  },
  Loan: {
    borrowerName: { minLength: 1, maxLength: 120 },
    customFieldLabel: { minLength: 0, maxLength: 64 },
    customFieldValue: { minLength: 0, maxLength: 200 },
    paymentModes: ['Bank Transfer', 'UPI', 'Cash', 'Cheque'] as const,
    paymentDetails: { minLength: 0, maxLength: 300 },
    statuses: ['Pending', 'Partially Paid', 'Paid'] as const,
    maxRepayments: 12,
  },
  FirmDocument: {
    documentType: { minLength: 1, maxLength: 80 },
    documentTitle: { minLength: 0, maxLength: 120 },
    documentNumber: { minLength: 1, maxLength: 80 },
    issuingAuthority: { minLength: 0, maxLength: 120 },
    fileName: { minLength: 1, maxLength: 200 },
    fileType: { minLength: 1, maxLength: 100 },
    remarks: { minLength: 0, maxLength: 300 },
    standardTypes: [
      'PAN Card',
      'GST Certificate',
      'Labour License',
      'Turnover Certificate',
      'Contractor License',
      'Trade License',
      'Udyam Certificate',
      'UBIN Certificate',
      'Supervisor Certificate',
      'H.T Workmen Certificate',
      'L.T Workmen Certificate #1',
      'L.T Workmen Certificate #2',
      'Other Official Document',
    ] as const,
    noExpiryTypes: ['PAN Card', 'GST Certificate', 'Turnover Certificate'] as const,
    maxFileBytes: 25 * 1024 * 1024,
    maxChunks: 60,
    chunkRawBytes: 450000,
    chunkBase64MaxLength: 650000,
  },
} as const;

export function clampString(val: string, max: number): string {
  return val.trim().slice(0, max);
}

export function isValidDateStr(val: string): boolean {
  return BLUEPRINT_LIMITS.date.pattern.test(val);
}

export function isValidOptionalDateStr(val: string): boolean {
  return BLUEPRINT_LIMITS.optionalDate.pattern.test(val);
}

export function toNonNegNumber(val: number | string): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

export function calculateSecurityAmount(totalBillValue: number): number {
  if (!Number.isFinite(totalBillValue) || totalBillValue <= 0) return 0;
  return Math.round(totalBillValue * 0.1);
}
