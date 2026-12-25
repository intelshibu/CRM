// Validation boundaries and patterns synced verbatim with firebase-blueprint.json
export const OPERATOR_ASSIGNMENT_LIMITS = {
  maxOperators: 50,
  operatorNameMaxLength: 120,
} as const;

export const BLUEPRINT_LIMITS = {
  id: { minLength: 1, maxLength: 128, pattern: /^[a-zA-Z0-9_-]+$/ },
  date: { minLength: 10, maxLength: 10, pattern: /^\d{4}-\d{2}-\d{2}$/ },
  optionalDate: { minLength: 0, maxLength: 10, pattern: /^(\d{4}-\d{2}-\d{2})?$/ },
  WorkspaceProfile: {
    companyName: { minLength: 1, maxLength: 120 },
    companyAddress: { minLength: 0, maxLength: 240 },
    currencyCodes: ['INR', 'USD', 'EUR', 'GBP'] as const,
    ownerPhotoDataUrlMaxLength: 55000,
    maxCustomLoanClientNames: 100,
    customLoanClientNameMaxLength: 120,
  },
  WorkspaceMember: {
    name: { minLength: 1, maxLength: 120 },
    address: { minLength: 0, maxLength: 240 },
    phone: { minLength: 0, maxLength: 32 },
    email: { minLength: 3, maxLength: 255 },
    roles: ['Administrator', 'Operator'] as const,
    maxAllowedClients: 50,
    clientNameMaxLength: 120,
    maxAllowedBorrowers: 50,
    borrowerNameMaxLength: 120,
    photoDataUrlMaxLength: 55000,
  },
  WorkOrder: {
    workOrderNo: { minLength: 1, maxLength: 64 },
    poNumber: { minLength: 0, maxLength: 64 },
    title: { minLength: 1, maxLength: 1000 },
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
    paymentModes: ['Bank Transfer', 'IMPS', 'UPI', 'Cash', 'Cheque'] as const,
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
    projectExpenseId: { minLength: 0, maxLength: 128 },
    description: { minLength: 0, maxLength: 300 },
  },
  GstPayment: {
    workOrderNo: { minLength: 0, maxLength: 64 },
    paymentModes: ['Bank Transfer', 'IMPS', 'UPI', 'Cash', 'Cheque'] as const,
    challanNo: { minLength: 1, maxLength: 64 },
    remarks: { minLength: 0, maxLength: 300 },
  },
  GstTdsReceipt: {
    workOrderNo: { minLength: 0, maxLength: 64 },
    invoiceNo: { minLength: 0, maxLength: 64 },
    portalReferenceNo: { minLength: 0, maxLength: 64 },
    remarks: { minLength: 0, maxLength: 300 },
  },
  IncomeTaxRecord: {
    workOrderNo: { minLength: 0, maxLength: 64 },
    recordTypes: [
      'TDS Deducted (Invoice)',
      'Challan / Advance Tax',
      'Self-Assessment Tax',
      'Refund Received',
    ] as const,
    financialYear: { minLength: 0, maxLength: 20 },
    challanOrCertNo: { minLength: 1, maxLength: 64 },
    panOrTan: { minLength: 0, maxLength: 32 },
    paymentModes: ['Bank Transfer', 'IMPS', 'UPI', 'Cash', 'Cheque'] as const,
    remarks: { minLength: 0, maxLength: 300 },
  },
  LabourCessRecord: {
    workOrderNo: { minLength: 0, maxLength: 64 },
    recordTypes: [
      'Cess Deducted (Invoice)',
      'Challan / Dept Deposit',
      'Adjustment / Refund',
    ] as const,
    financialYear: { minLength: 0, maxLength: 20 },
    challanOrRefNo: { minLength: 1, maxLength: 64 },
    departmentName: { minLength: 0, maxLength: 120 },
    paymentModes: ['Bank Transfer', 'IMPS', 'UPI', 'Cash', 'Cheque'] as const,
    remarks: { minLength: 0, maxLength: 300 },
  },
  SecurityDeposit: {
    workOrderNo: { minLength: 0, maxLength: 64 },
    poNumber: { minLength: 0, maxLength: 64 },
    circleName: { minLength: 0, maxLength: 16 },
    circleNames: ['GEC-I', 'GEC-II'] as const,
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
      'Fuel',
      'Transportation',
      'Equipment Rental',
      'Subcontractor',
      'Site Utilities',
      'Testing & Permits',
      'Office & Admin',
      'Official Expense',
      'Miscellaneous',
    ] as const,
    title: { minLength: 1, maxLength: 160 },
    paidTo: { minLength: 0, maxLength: 120 },
    loanId: { minLength: 0, maxLength: 128 },
    borrowerName: { minLength: 0, maxLength: 120 },
    maxVendorAllocations: 25,
    paymentModes: ['Bank Transfer', 'IMPS', 'UPI', 'Cash', 'Cheque', 'None'] as const,
    statuses: ['Paid', 'Unpaid'] as const,
    voucherNo: { minLength: 0, maxLength: 64 },
    remarks: { minLength: 0, maxLength: 300 },
  },
  PettyCashEntry: {
    entryTypes: ['Cash In', 'Cash Out'] as const,
    category: { minLength: 1, maxLength: 64 },
    categories: [
      'Office & Tea',
      'Local Conveyance',
      'Stationery & Print',
      'Site Misc',
      'Repairs & Maintenance',
      'Postage & Courier',
      'Advance / Imprest',
      'Official Expense',
      'Other',
    ] as const,
    title: { minLength: 1, maxLength: 160 },
    partyName: { minLength: 0, maxLength: 120 },
    loanId: { minLength: 0, maxLength: 128 },
    borrowerName: { minLength: 0, maxLength: 120 },
    operatorId: { minLength: 0, maxLength: 128 },
    operatorName: { minLength: 0, maxLength: 120 },
    voucherNo: { minLength: 0, maxLength: 64 },
    remarks: { minLength: 0, maxLength: 300 },
  },
  Loan: {
    borrowerName: { minLength: 1, maxLength: 120 },
    customFieldLabel: { minLength: 0, maxLength: 64 },
    customFieldValue: { minLength: 0, maxLength: 200 },
    paymentModes: ['Bank Transfer', 'IMPS', 'UPI', 'Cash', 'Cheque'] as const,
    bankAccountId: { minLength: 0, maxLength: 128 },
    bankAccountName: { minLength: 0, maxLength: 160 },
    paymentDetails: { minLength: 0, maxLength: 300 },
    statuses: ['Pending', 'Partially Paid', 'Paid'] as const,
    maxRepayments: 12,
  },
  LoanExpense: {
    borrowerName: { minLength: 1, maxLength: 120 },
    workOrderNo: { minLength: 0, maxLength: 64 },
    clientName: { minLength: 1, maxLength: 120 },
    title: { minLength: 1, maxLength: 160 },
    paidTo: { minLength: 0, maxLength: 120 },
    projectExpenseId: { minLength: 0, maxLength: 128 },
    vendorId: { minLength: 0, maxLength: 128 },
    vendorName: { minLength: 0, maxLength: 120 },
    statuses: ['Paid', 'Unpaid'] as const,
    expenseTypes: [
      'Transportation',
      'Material Purchase',
      'Vehicle Fare',
      'Hydra Fare',
      'Labour Payment',
      'EMD',
      'Fuel',
      'Food',
      'Personal Expenses',
      'EMI',
      'Estamp',
      'Affidavit',
      'Notary',
      'Official Expense',
      'Treasury Challan',
      'Misc Exp',
    ] as const,
    paymentModes: ['Bank Transfer', 'IMPS', 'UPI', 'Cash', 'Cheque'] as const,
    remarks: { minLength: 0, maxLength: 300 },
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
  Invoice: {
    workOrderNo: { minLength: 0, maxLength: 64 },
    invoiceNo: { minLength: 1, maxLength: 64 },
    supplierName: { minLength: 1, maxLength: 160 },
    supplierAddress: { minLength: 0, maxLength: 300 },
    supplierGstin: { minLength: 0, maxLength: 32 },
    supplierPan: { minLength: 0, maxLength: 20 },
    supplierState: { minLength: 0, maxLength: 64 },
    supplierStateCode: { minLength: 0, maxLength: 8 },
    supplierContact: { minLength: 0, maxLength: 32 },
    billedToName: { minLength: 1, maxLength: 200 },
    billedToAddress: { minLength: 0, maxLength: 400 },
    billedToGstin: { minLength: 0, maxLength: 32 },
    billedToPan: { minLength: 0, maxLength: 20 },
    buyersOrderNo: { minLength: 0, maxLength: 120 },
    mbNo: { minLength: 0, maxLength: 64 },
    pageNo: { minLength: 0, maxLength: 64 },
    receiptVoucherNo: { minLength: 0, maxLength: 64 },
    poNo: { minLength: 0, maxLength: 64 },
    itemDescription: { minLength: 1, maxLength: 1000 },
    itemSac: { minLength: 0, maxLength: 24 },
    maxItems: 25,
    amountInWords: { minLength: 0, maxLength: 300 },
    bankName: { minLength: 0, maxLength: 120 },
    bankAccountNo: { minLength: 0, maxLength: 48 },
    bankIfsc: { minLength: 0, maxLength: 20 },
    jurisdictionNote: { minLength: 0, maxLength: 200 },
    certificationNote: { minLength: 0, maxLength: 240 },
    statuses: ['Draft', 'Issued', 'Paid', 'Cancelled'] as const,
    gstHoldStatuses: ['None', 'Held', 'Released'] as const,
    gstReleasedBankName: { minLength: 0, maxLength: 160 },
  },
  ProjectBill: {
    nameOfWork: { minLength: 1, maxLength: 500 },
    contractorName: { minLength: 1, maxLength: 300 },
    workOrderNo: { minLength: 0, maxLength: 160 },
    gstNo: { minLength: 0, maxLength: 32 },
    billNo: { minLength: 1, maxLength: 64 },
    poNo: { minLength: 0, maxLength: 64 },
    bookNo: { minLength: 0, maxLength: 64 },
    pageNo: { minLength: 0, maxLength: 64 },
    slNo: { minLength: 1, maxLength: 16 },
    description: { minLength: 1, maxLength: 500 },
    unit: { minLength: 0, maxLength: 24 },
    maxItems: 80,
    amountInWords: { minLength: 0, maxLength: 300 },
  },
  BankAccount: {
    bankName: { minLength: 1, maxLength: 120 },
    accountHolderName: { minLength: 1, maxLength: 120 },
    accountNumber: { minLength: 1, maxLength: 48 },
    ifscCode: { minLength: 4, maxLength: 20 },
    branchName: { minLength: 0, maxLength: 120 },
    accountTypes: ['Current', 'Savings', 'Overdraft', 'Cash Credit', 'Other'] as const,
    upiId: { minLength: 0, maxLength: 80 },
    statuses: ['Active', 'Inactive'] as const,
    remarks: { minLength: 0, maxLength: 300 },
  },
  BankTransaction: {
    bankAccountName: { minLength: 1, maxLength: 160 },
    txTypes: ['Credit', 'Debit'] as const,
    paymentModes: ['Bank Transfer', 'IMPS', 'UPI', 'Cash', 'Cheque'] as const,
    referenceNo: { minLength: 0, maxLength: 64 },
    description: { minLength: 0, maxLength: 300 },
    maxOperators: 50,
    operatorNameMaxLength: 120,
  },
} as const;

export const DEFAULT_BILL_PROFILE = {
  contractorName: 'M/S Shiv Enterprise, Barthakur Mill Road, Ulubari, Guwahati - 781007.',
  gstNo: '18ASKPM4238N1Z4',
  defaultCgstRate: 9,
  defaultSgstRate: 9,
} as const;

export const DEFAULT_INVOICE_PROFILE = {
  supplierName: 'M/S Shiv Enterprise',
  supplierAddress: 'Barthakur Mill Road, Ulubari, Guwahati - 781007',
  supplierGstin: '18ASKPM4238N1Z4',
  supplierPan: 'ASKPM4238N',
  supplierState: 'Assam',
  supplierStateCode: '18',
  supplierContact: '9864602637',
  bankName: 'Punjab National Bank',
  bankAccountNo: '0853050021641',
  bankIfsc: 'PUNB0085320',
  jurisdictionNote: 'E. & O.E. Subject to Gauhati Jurisdiction.',
  certificationNote: 'Certified that the particulars given above are true & correct.',
  defaultSac: '995464',
  defaultCgstRate: 9,
  defaultSgstRate: 9,
} as const;

export function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

export function clampString(val: string, max: number): string {
  return val.trim().slice(0, max);
}

export function suggestNextProjectExpenseVoucherNo(
  existing: { voucherNo?: string }[],
  year: number = new Date().getFullYear(),
): string {
  const pattern = new RegExp(`^EXP-${year}-(\\d+)$`, 'i');
  let maxNum = 100;
  let foundYearMatch = false;
  for (const item of existing) {
    const match = pattern.exec((item.voucherNo || '').trim());
    if (match) {
      foundYearMatch = true;
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  const nextNum = foundYearMatch ? maxNum + 1 : Math.max(maxNum + 1, existing.length + 101);
  return `EXP-${year}-${nextNum}`;
}

export function suggestNextPettyCashVoucherNo(
  existing: { voucherNo?: string }[],
  year: number = new Date().getFullYear(),
): string {
  const pattern = new RegExp(`^PC-${year}-(\\d+)$`, 'i');
  let maxNum = 100;
  let foundYearMatch = false;
  for (const item of existing) {
    const match = pattern.exec((item.voucherNo || '').trim());
    if (match) {
      foundYearMatch = true;
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  const nextNum = foundYearMatch ? maxNum + 1 : Math.max(maxNum + 1, existing.length + 101);
  return `PC-${year}-${nextNum}`;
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

export function computeInvoiceLineItem(raw: {
  description: string;
  sac: string;
  taxableAmount: number | string;
  cgstRate: number | string;
  sgstRate: number | string;
}) {
  const taxableAmount = toNonNegNumber(raw.taxableAmount);
  const cgstRate = Math.min(100, toNonNegNumber(raw.cgstRate));
  const sgstRate = Math.min(100, toNonNegNumber(raw.sgstRate));
  const cgstAmount = round2((taxableAmount * cgstRate) / 100);
  const sgstAmount = round2((taxableAmount * sgstRate) / 100);
  const lineTotal = round2(taxableAmount + cgstAmount + sgstAmount);
  return {
    description: clampString(raw.description, BLUEPRINT_LIMITS.Invoice.itemDescription.maxLength),
    sac: clampString(raw.sac, BLUEPRINT_LIMITS.Invoice.itemSac.maxLength),
    taxableAmount,
    cgstRate,
    cgstAmount,
    sgstRate,
    sgstAmount,
    lineTotal,
  };
}

export function computeInvoiceTotals(
  items: {
    taxableAmount: number;
    cgstAmount: number;
    sgstAmount: number;
    lineTotal: number;
  }[],
) {
  const totalTaxableAmount = round2(items.reduce((s, it) => s + it.taxableAmount, 0));
  const totalCgstAmount = round2(items.reduce((s, it) => s + it.cgstAmount, 0));
  const totalSgstAmount = round2(items.reduce((s, it) => s + it.sgstAmount, 0));
  const totalInvoiceValue = round2(totalTaxableAmount + totalCgstAmount + totalSgstAmount);
  const roundedOffTotal = Math.round(totalInvoiceValue);
  return {
    totalTaxableAmount,
    totalCgstAmount,
    totalSgstAmount,
    totalInvoiceValue,
    roundedOffTotal,
  };
}

export interface ApdclBillCalculation {
  totalAmount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  sdMoney: number;
  incomeTax: number;
  labourCess: number;
  cgstTds: number;
  sgstTds: number;
  totalDeductions: number;
  netPayableAmount: number;
  sayAmount: number;
  gstOnHoldAmount: number;
  withoutGstAmount: number;
}

export function computeApdclBillCalculation(input: {
  totalTaxableAmount: number;
  totalCgstAmount: number;
  totalSgstAmount: number;
  totalAmount: number;
}): ApdclBillCalculation {
  const totalAmount = round2(input.totalAmount);
  const taxableAmount = round2(input.totalTaxableAmount);
  const cgstAmount = round2(input.totalCgstAmount);
  const sgstAmount = round2(input.totalSgstAmount);
  // Per APDCL Bill Calculation Format:
  // - 10% S.D Money and 1% L Cess are deducted on Total Amount (incl. GST)
  // - 2% I.T, 1% CGST, and 1% SGST are deducted on Taxable Amount (excl. GST)
  const sdMoney = round2(totalAmount * 0.1);
  const incomeTax = round2(taxableAmount * 0.02);
  const labourCess = round2(totalAmount * 0.01);
  const cgstTds = round2(taxableAmount * 0.01);
  const sgstTds = round2(taxableAmount * 0.01);
  const totalDeductions = round2(sdMoney + incomeTax + labourCess + cgstTds + sgstTds);
  const netPayableAmount = round2(totalAmount - totalDeductions);
  const sayAmount = Math.round(netPayableAmount);
  const gstOnHoldAmount = round2(cgstAmount + sgstAmount);
  const withoutGstAmount = Math.max(0, round2(sayAmount - gstOnHoldAmount));
  return {
    totalAmount,
    taxableAmount,
    cgstAmount,
    sgstAmount,
    sdMoney,
    incomeTax,
    labourCess,
    cgstTds,
    sgstTds,
    totalDeductions,
    netPayableAmount,
    sayAmount,
    gstOnHoldAmount,
    withoutGstAmount,
  };
}

export interface ResolvedInvoiceGstHold {
  calc: ApdclBillCalculation;
  holdState: 'None' | 'Pending' | 'Held' | 'Released';
  gstOnHold: number;
  gstTotalAmount: number;
  withoutGstAmount: number;
  amountToBeReceived: number;
  amountReceived: number;
}

export function resolveInvoiceGstHold(inv: {
  totalTaxableAmount: number;
  totalCgstAmount: number;
  totalSgstAmount: number;
  roundedOffTotal: number;
  status: 'Draft' | 'Issued' | 'Paid' | 'Cancelled';
  gstHoldStatus?: 'None' | 'Held' | 'Released';
  gstHoldAmount?: number;
}): ResolvedInvoiceGstHold {
  const calc = computeApdclBillCalculation({
    totalTaxableAmount: inv.totalTaxableAmount,
    totalCgstAmount: inv.totalCgstAmount,
    totalSgstAmount: inv.totalSgstAmount,
    totalAmount: inv.roundedOffTotal,
  });

  if (inv.status === 'Cancelled') {
    return {
      calc,
      holdState: 'None',
      gstOnHold: 0,
      gstTotalAmount: 0,
      withoutGstAmount: 0,
      amountToBeReceived: 0,
      amountReceived: 0,
    };
  }

  const storedGstHold =
    typeof inv.gstHoldAmount === 'number' && Number.isFinite(inv.gstHoldAmount) && inv.gstHoldAmount >= 0
      ? round2(inv.gstHoldAmount)
      : calc.gstOnHoldAmount;

  if (inv.status === 'Paid') {
    if (storedGstHold <= 0 || inv.gstHoldStatus === 'None') {
      return {
        calc,
        holdState: 'None',
        gstOnHold: 0,
        gstTotalAmount: 0,
        withoutGstAmount: calc.sayAmount,
        amountToBeReceived: 0,
        amountReceived: calc.sayAmount,
      };
    }
    const withoutGst = Math.max(0, round2(calc.sayAmount - storedGstHold));
    if (inv.gstHoldStatus === 'Released') {
      return {
        calc,
        holdState: 'Released',
        gstOnHold: 0,
        gstTotalAmount: storedGstHold,
        withoutGstAmount: withoutGst,
        amountToBeReceived: 0,
        amountReceived: calc.sayAmount,
      };
    }
    return {
      calc,
      holdState: 'Held',
      gstOnHold: storedGstHold,
      gstTotalAmount: storedGstHold,
      withoutGstAmount: withoutGst,
      amountToBeReceived: 0,
      amountReceived: withoutGst,
    };
  }

  if (inv.gstHoldStatus === 'Released') {
    if (calc.gstOnHoldAmount <= 0) {
      return {
        calc,
        holdState: 'None',
        gstOnHold: 0,
        gstTotalAmount: 0,
        withoutGstAmount: calc.sayAmount,
        amountToBeReceived: calc.sayAmount,
        amountReceived: 0,
      };
    }
    return {
      calc,
      holdState: 'Released',
      gstOnHold: 0,
      gstTotalAmount: storedGstHold,
      withoutGstAmount: Math.max(0, round2(calc.sayAmount - storedGstHold)),
      amountToBeReceived: calc.sayAmount,
      amountReceived: 0,
    };
  }

  return {
    calc,
    holdState: calc.gstOnHoldAmount > 0 ? 'Pending' : 'None',
    gstOnHold: calc.gstOnHoldAmount,
    gstTotalAmount: calc.gstOnHoldAmount,
    withoutGstAmount: calc.withoutGstAmount,
    amountToBeReceived: calc.withoutGstAmount,
    amountReceived: 0,
  };
}

export function computeProjectBillLineItem(raw: {
  slNo: string;
  description: string;
  bookNo?: string;
  pageNo?: string;
  unit: string;
  qty: number | string;
  supplyUnitPrice: number | string;
  erectionUnitPrice: number | string;
}) {
  const qtyNum = typeof raw.qty === 'number' ? raw.qty : Number(raw.qty);
  const qty = !Number.isFinite(qtyNum) || qtyNum < 0 ? 0 : Math.round(qtyNum * 1000) / 1000;
  const supplyUnitPrice = toNonNegNumber(raw.supplyUnitPrice);
  const erectionUnitPrice = toNonNegNumber(raw.erectionUnitPrice);
  const supplyTotalAmount = round2(qty * supplyUnitPrice);
  const erectionTotalAmount = round2(qty * erectionUnitPrice);
  const totalAmount = round2(supplyTotalAmount + erectionTotalAmount);
  return {
    slNo: clampString(raw.slNo || '', BLUEPRINT_LIMITS.ProjectBill.slNo.maxLength),
    description: clampString(raw.description || '', BLUEPRINT_LIMITS.ProjectBill.description.maxLength),
    bookNo: clampString(raw.bookNo || '', BLUEPRINT_LIMITS.ProjectBill.bookNo.maxLength),
    pageNo: clampString(raw.pageNo || '', BLUEPRINT_LIMITS.ProjectBill.pageNo.maxLength),
    unit: clampString(raw.unit || '', BLUEPRINT_LIMITS.ProjectBill.unit.maxLength),
    qty,
    supplyUnitPrice,
    supplyTotalAmount,
    erectionUnitPrice,
    erectionTotalAmount,
    totalAmount,
  };
}

export function computeProjectBillTotals(
  items: { totalAmount: number }[],
  cgstRateRaw: number | string = DEFAULT_BILL_PROFILE.defaultCgstRate,
  sgstRateRaw: number | string = DEFAULT_BILL_PROFILE.defaultSgstRate,
) {
  const subTotal = round2(items.reduce((s, it) => s + (Number.isFinite(it.totalAmount) ? it.totalAmount : 0), 0));
  const cgstRate = Math.min(100, toNonNegNumber(cgstRateRaw));
  const sgstRate = Math.min(100, toNonNegNumber(sgstRateRaw));
  const cgstAmount = round2((subTotal * cgstRate) / 100);
  const sgstAmount = round2((subTotal * sgstRate) / 100);
  const totalAmount = round2(subTotal + cgstAmount + sgstAmount);
  const roundedOffTotal = Math.round(totalAmount);
  return {
    subTotal,
    cgstRate,
    cgstAmount,
    sgstRate,
    sgstAmount,
    totalAmount,
    roundedOffTotal,
  };
}

export const VENDOR_GST_RATE = 0.18;

export function computeVendorPurchaseGst(baseValue: number | string): {
  baseAmount: number;
  gstAmount: number;
  totalAmount: number;
} {
  const baseAmount = toNonNegNumber(baseValue);
  const gstAmount = round2(baseAmount * VENDOR_GST_RATE);
  const totalAmount = round2(baseAmount + gstAmount);
  return { baseAmount, gstAmount, totalAmount };
}

export function computeVendorPurchaseFromTotal(totalBillValue: number | string): {
  enteredTotal: number;
  roundOffDelta: number;
  baseAmount: number;
  gstAmount: number;
  totalAmount: number;
} {
  const enteredTotal = toNonNegNumber(totalBillValue);
  if (enteredTotal <= 0) {
    return {
      enteredTotal: 0,
      roundOffDelta: 0,
      baseAmount: 0,
      gstAmount: 0,
      totalAmount: 0,
    };
  }
  const rounded = Math.round(enteredTotal);
  const totalAmount = rounded > 0 ? rounded : round2(enteredTotal);
  const roundOffDelta = round2(totalAmount - enteredTotal);
  const baseAmount = round2(totalAmount / (1 + VENDOR_GST_RATE));
  const gstAmount = round2(totalAmount - baseAmount);
  return {
    enteredTotal,
    roundOffDelta,
    baseAmount,
    gstAmount,
    totalAmount,
  };
}

export function deriveVendorPurchaseBreakdown(tx: {
  txType: 'Purchase' | 'Payment';
  amount: number;
  baseAmount?: number | null;
  gstAmount?: number | null;
}): {
  baseAmount: number;
  gstAmount: number;
  totalAmount: number;
} {
  const totalAmount = round2(Number.isFinite(tx.amount) ? tx.amount : 0);
  if (tx.txType !== 'Purchase') {
    return { baseAmount: 0, gstAmount: 0, totalAmount };
  }
  if (
    typeof tx.baseAmount === 'number' &&
    Number.isFinite(tx.baseAmount) &&
    typeof tx.gstAmount === 'number' &&
    Number.isFinite(tx.gstAmount) &&
    (tx.baseAmount > 0 || totalAmount === 0)
  ) {
    return {
      baseAmount: round2(tx.baseAmount),
      gstAmount: round2(tx.gstAmount),
      totalAmount,
    };
  }
  const baseAmount = round2(totalAmount / (1 + VENDOR_GST_RATE));
  const gstAmount = round2(totalAmount - baseAmount);
  return { baseAmount, gstAmount, totalAmount };
}

export function sanitizeProjectExpenseVendorAllocations(
  raw: unknown,
): { vendorId: string; vendorName: string; amount: number }[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return [];
    }
  } else {
    return [];
  }

  const out: { vendorId: string; vendorName: string; amount: number }[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const vendorId = clampString(String(obj.vendorId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
    const vendorName = clampString(
      String(obj.vendorName ?? ''),
      BLUEPRINT_LIMITS.Vendor.vendorName.maxLength,
    );
    const amount = toNonNegNumber(
      typeof obj.amount === 'number' || typeof obj.amount === 'string' ? obj.amount : 0,
    );
    if (!vendorId || !BLUEPRINT_LIMITS.id.pattern.test(vendorId) || !vendorName || amount <= 0) {
      continue;
    }
    if (seen.has(vendorId)) continue;
    seen.add(vendorId);
    out.push({ vendorId, vendorName, amount: Math.max(0.01, amount) });
    if (out.length >= BLUEPRINT_LIMITS.ProjectExpense.maxVendorAllocations) break;
  }
  return out;
}

export function getIncomeTaxBankDelta(input: {
  recordType: string;
  bankAccountId?: string;
  amount: number;
}): number {
  const bankId = String(input.bankAccountId ?? '').trim();
  const amt = round2(Number(input.amount) || 0);
  if (!bankId || amt <= 0) return 0;
  if (input.recordType === 'Challan / Advance Tax' || input.recordType === 'Self-Assessment Tax') {
    return -amt;
  }
  if (input.recordType === 'Refund Received') {
    return amt;
  }
  return 0;
}

export function getLabourCessBankDelta(input: {
  recordType: string;
  bankAccountId?: string;
  amount: number;
}): number {
  const bankId = String(input.bankAccountId ?? '').trim();
  const amt = round2(Number(input.amount) || 0);
  if (!bankId || amt <= 0) return 0;
  if (input.recordType === 'Challan / Dept Deposit') {
    return -amt;
  }
  if (input.recordType === 'Adjustment / Refund') {
    return amt;
  }
  return 0;
}
